//! SparrowCAD desktop shell.
//!
//! Today the UI runs the geometry service as WebAssembly in a Web Worker,
//! exactly as in the browser. The next step is to start the native C++
//! geometry service (geometry-service/) as a sidecar process here and bridge
//! its stdio to the UI over the same protocol.

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    tauri::Builder::default()
        .run(tauri::generate_context!())
        .expect("error while running SparrowCAD");
}
