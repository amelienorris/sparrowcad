//! SparrowCAD desktop shell.
//!
//! The UI is the same as the browser build. On desktop it first tries the
//! native geometry service (geometry-service/), started here as a child
//! process; its stdio is bridged to the UI with two commands. If the binary is
//! missing or cannot start, the UI falls back to the WebAssembly service.

mod geometry;

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    tauri::Builder::default()
        .manage(geometry::Geometry::default())
        .invoke_handler(tauri::generate_handler![
            geometry::geometry_start,
            geometry::geometry_send
        ])
        .build(tauri::generate_context!())
        .expect("error while building SparrowCAD")
        .run(|app, event| {
            if let tauri::RunEvent::Exit = event {
                use tauri::Manager;
                app.state::<geometry::Geometry>().stop();
            }
        });
}
