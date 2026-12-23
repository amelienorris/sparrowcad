//! Runs the native geometry service and relays its newline-delimited JSON.
//!
//! The binary is looked up in this order:
//! 1. `SPARROW_NATIVE_GEOMETRY` (a full path),
//! 2. the installer's copy in the app resources (`native/`, with its libraries),
//! 3. next to the app executable (`sparrow-geometry` / `sparrow-geometry.exe`),
//! 4. in debug builds, the repo's `geometry-service/build` folder.
//!
//! The installed binary looks for its libraries in its own folder, so the Open
//! CASCADE libraries shipped beside it are used even where none are installed
//! (see the install rules in `geometry-service/CMakeLists.txt`).

use std::io::{BufRead, BufReader, Write};
use std::path::PathBuf;
use std::process::{Child, ChildStdin, Command, Stdio};
use std::sync::Mutex;

use tauri::ipc::Channel;
use tauri::{AppHandle, Manager, State};

#[derive(Default)]
pub struct Geometry {
    child: Mutex<Option<Child>>,
    stdin: Mutex<Option<ChildStdin>>,
}

impl Geometry {
    pub fn stop(&self) {
        self.stdin.lock().unwrap().take();
        if let Some(mut child) = self.child.lock().unwrap().take() {
            let _ = child.kill();
            let _ = child.wait();
        }
    }
}

const EXE: &str = if cfg!(windows) {
    "sparrow-geometry.exe"
} else {
    "sparrow-geometry"
};

fn candidates(app: &AppHandle) -> Vec<PathBuf> {
    let mut out = Vec::new();
    if let Some(p) = std::env::var_os("SPARROW_NATIVE_GEOMETRY") {
        out.push(PathBuf::from(p));
    }
    if let Ok(res) = app.path().resource_dir() {
        out.push(res.join("native").join(EXE));
    }
    if let Some(dir) = std::env::current_exe()
        .ok()
        .and_then(|e| e.parent().map(PathBuf::from))
    {
        out.push(dir.join(EXE));
    }
    if cfg!(debug_assertions) {
        let build =
            PathBuf::from(env!("CARGO_MANIFEST_DIR")).join("../../../geometry-service/build");
        for sub in ["", "Release", "Debug", "RelWithDebInfo"] {
            out.push(build.join(sub).join(EXE));
        }
    }
    out
}

/// Starts the service (once) and streams each stdout line to `on_message`.
/// An empty string means the service stopped. Returns the binary's path.
#[tauri::command]
pub fn geometry_start(
    app: AppHandle,
    state: State<'_, Geometry>,
    on_message: Channel<String>,
) -> Result<String, String> {
    state.stop();
    let path = candidates(&app)
        .into_iter()
        .find(|p| p.is_file())
        .ok_or_else(|| "native geometry service not found".to_string())?;

    let mut cmd = Command::new(&path);
    cmd.stdin(Stdio::piped())
        .stdout(Stdio::piped())
        .stderr(Stdio::inherit());
    #[cfg(windows)]
    {
        use std::os::windows::process::CommandExt;
        const CREATE_NO_WINDOW: u32 = 0x0800_0000;
        cmd.creation_flags(CREATE_NO_WINDOW);
    }
    let mut child = cmd
        .spawn()
        .map_err(|e| format!("could not start {}: {e}", path.display()))?;
    let stdout = child.stdout.take().ok_or("no stdout")?;
    *state.stdin.lock().unwrap() = child.stdin.take();
    *state.child.lock().unwrap() = Some(child);

    std::thread::spawn(move || {
        for line in BufReader::new(stdout).lines() {
            match line {
                Ok(l) if l.is_empty() => continue,
                Ok(l) => {
                    if on_message.send(l).is_err() {
                        break;
                    }
                }
                Err(_) => break,
            }
        }
        let _ = on_message.send(String::new());
    });
    Ok(path.display().to_string())
}

/// Writes one request envelope (a JSON line) to the service.
#[tauri::command]
pub fn geometry_send(state: State<'_, Geometry>, line: String) -> Result<(), String> {
    let mut guard = state.stdin.lock().unwrap();
    let stdin = guard.as_mut().ok_or("geometry service is not running")?;
    stdin
        .write_all(line.as_bytes())
        .and_then(|_| stdin.write_all(b"\n"))
        .and_then(|_| stdin.flush())
        .map_err(|e| format!("geometry service stopped: {e}"))
}
