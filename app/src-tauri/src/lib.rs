mod screens;
#[cfg(desktop)]
#[cfg_attr(debug_assertions, allow(dead_code))]
mod updater;

#[cfg(desktop)]
use screens::open_screen_window;
use screens::{
    screens_displays, screens_me, screens_report, screens_report_geometry, screens_select,
    ScreensStore,
};
use tauri::{Manager, WindowEvent};

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
  let mut builder = tauri::Builder::default();

  #[cfg(desktop)]
  {
    builder = builder.plugin(tauri_plugin_single_instance::init(|app, _args, _cwd| {
      // La instancia nueva no arranca: pide a la que ya corre que abra otra
      // pantalla y termina.
      if let Err(error) = open_screen_window(app) {
        log::warn!("No se pudo abrir una pantalla nueva: {error}");
      }
    }));
  }

  builder
    .plugin(tauri_plugin_http::init())
    .plugin(tauri_plugin_notification::init())
    .manage(ScreensStore::new())
    .invoke_handler(tauri::generate_handler![
      screens_displays,
      screens_me,
      screens_report,
      screens_report_geometry,
      screens_select
    ])
    .on_window_event(|window, event| {
      if let WindowEvent::Destroyed = event {
        let app = window.app_handle();
        let store = app.state::<ScreensStore>();
        store.remove(window.label());
        store.recompute_and_emit(app);
      }
    })
    .setup(|_app| {
      #[cfg(all(debug_assertions, feature = "logging"))]
      _app.handle().plugin(
        tauri_plugin_log::Builder::default()
          .level(log::LevelFilter::Info)
          .build(),
      )?;
      // En debug no se toca el binario de target/.
      #[cfg(all(desktop, not(debug_assertions)))]
      updater::start(_app.handle().clone());
      Ok(())
    })
    .build(tauri::generate_context!())
    .expect("error while building tauri application")
    .run(|_app, _event| {
      #[cfg(desktop)]
      {
        if let tauri::RunEvent::Exit = _event {
          updater::apply_pending(_app);
        }
      }
    });
}
