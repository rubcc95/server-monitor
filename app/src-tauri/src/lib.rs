mod screens;
#[cfg(desktop)]
#[cfg_attr(debug_assertions, allow(dead_code))]
mod updater;

#[cfg(desktop)]
use screens::open_screen_window;
use std::collections::HashMap;
use std::sync::Mutex;

use screens::{
    screens_displays, screens_me, screens_report, screens_report_geometry, screens_select,
    ScreensStore,
};
use tauri::{Manager, State, Window, WindowEvent};

/// Ruta inicial pendiente por ventana (se consume una sola vez al arrancar).
struct StartRoutes(Mutex<HashMap<String, String>>);

impl StartRoutes {
  fn new(initial: Option<String>) -> Self {
    let mut map = HashMap::new();
    if let Some(route) = initial {
      map.insert("main".to_string(), route);
    }
    Self(Mutex::new(map))
  }

  #[cfg(desktop)]
  fn set(&self, label: String, route: String) {
    if let Ok(mut map) = self.0.lock() {
      map.insert(label, route);
    }
  }

  fn take(&self, label: &str) -> Option<String> {
    self.0.lock().ok()?.remove(label)
  }
}

#[cfg(desktop)]
fn route_from_args<I, S>(args: I) -> Option<String>
where
  I: IntoIterator<Item = S>,
  S: AsRef<str>,
{
  if args
    .into_iter()
    .skip(1)
    .any(|arg| matches!(arg.as_ref(), "-d" | "--dashboard"))
  {
    Some("/dashboard".to_string())
  } else {
    None
  }
}

#[tauri::command]
fn take_initial_route(window: Window, routes: State<'_, StartRoutes>) -> Option<String> {
  routes.take(window.label())
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
  #[cfg(desktop)]
  let initial_route = route_from_args(std::env::args());
  #[cfg(not(desktop))]
  let initial_route: Option<String> = None;

  let mut builder = tauri::Builder::default();

  #[cfg(desktop)]
  {
    builder = builder.plugin(tauri_plugin_single_instance::init(|app, args, _cwd| {
      // La instancia nueva no arranca: pide a la que ya corre que abra otra
      // pantalla y termina. Si llega `-d` / `--dashboard`, arranca en `/dashboard`.
      let route = route_from_args(args);
      match open_screen_window(app) {
        Ok(label) => {
          if let Some(route) = route {
            app.state::<StartRoutes>().set(label, route);
          }
        }
        Err(error) => {
          log::warn!("No se pudo abrir una pantalla nueva: {error}");
        }
      }
    }));
  }

  #[cfg(desktop)]
  {
    builder = builder.manage(updater::UpdaterState::default());
  }

  let builder = builder
    .plugin(tauri_plugin_http::init())
    .plugin(tauri_plugin_notification::init())
    .manage(ScreensStore::new())
    .manage(StartRoutes::new(initial_route));

  #[cfg(desktop)]
  let builder = builder.invoke_handler(tauri::generate_handler![
    screens_displays,
    screens_me,
    screens_report,
    screens_report_geometry,
    screens_select,
    take_initial_route,
    updater::updater_status,
    updater::updater_install
  ]);

  #[cfg(not(desktop))]
  let builder = builder.invoke_handler(tauri::generate_handler![
    screens_displays,
    screens_me,
    screens_report,
    screens_report_geometry,
    screens_select,
    take_initial_route
  ]);

  builder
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
    .run(|_app, _event| {});
}
