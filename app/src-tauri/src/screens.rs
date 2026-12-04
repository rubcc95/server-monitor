//! Coordinacion de las ventanas del escritorio.
//!
//! Rust es la unica fuente de verdad de que ventanas existen y de cual manda,
//! pero no conoce nada del servidor ni del estado de la app: solo decide el
//! lider de red (la ventana que abre el SSE), el presentador de logs y que
//! carriles de servidor pinta cada ventana.

use std::collections::HashMap;
use std::sync::Mutex;

use serde::Serialize;
use tauri::{AppHandle, Emitter, Manager, State, WebviewUrl, WebviewWindowBuilder, Window};

/// Reparto que recibe cada ventana.
#[derive(Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ScreenRole {
    /// Esta ventana es la que muestra el feed de logs/alertas.
    pub presenter: bool,
    /// Carriles de servidor asignados a esta ventana (indices globales).
    pub lanes: Vec<u32>,
    /// Numero total de carriles del reparto.
    pub lane_count: u32,
    /// Carriles de cada ventana, para saber que servidores hay en otras pantallas.
    pub lane_owners: HashMap<String, Vec<u32>>,
    /// Esta ventana lanza las notificaciones del sistema.
    pub notifier: bool,
    /// Hay alguna ventana de la app visible.
    pub any_visible: bool,
    /// La ventana esta en fullscreen por estar en /dashboard.
    pub fullscreen: bool,
}

impl ScreenRole {
    fn empty() -> Self {
        Self {
            presenter: false,
            lanes: Vec::new(),
            lane_count: 0,
            lane_owners: HashMap::new(),
            notifier: false,
            any_visible: false,
            fullscreen: false,
        }
    }
}

#[derive(Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ScreensSnapshot {
    pub leader: String,
    pub term: u64,
    pub role: ScreenRole,
}

#[derive(Clone, Serialize)]
pub struct LeaderPayload {
    pub leader: String,
    pub term: u64,
}

#[derive(Clone)]
struct WindowMeta {
    route: String,
    visible: bool,
    /// `None`: no debemos el fullscreen a /dashboard. `Some(estado_previo)`:
    /// lo pusimos nosotros y hay que devolverla a ese estado al salir.
    fullscreen_from_dashboard: Option<bool>,
}

struct Inner {
    /// Ventanas en orden de creacion.
    order: Vec<String>,
    windows: HashMap<String, WindowMeta>,
    /// Carriles actuales (pueden cambiar con la seleccion manual).
    lanes: HashMap<String, Vec<u32>>,
    /// Ultima lista de ventanas en /dashboard, para detectar altas y bajas.
    dashboard: Vec<String>,
    roles: HashMap<String, ScreenRole>,
    /// Ventana que muestra el feed; se mantiene mientras siga visible en el dashboard.
    presenter: Option<String>,
    leader: String,
    term: u64,
    /// El lider cambio y aun no se ha anunciado a las ventanas.
    pending_leader_change: bool,
}

pub struct ScreensStore {
    inner: Mutex<Inner>,
}

impl Default for ScreensStore {
    fn default() -> Self {
        Self::new()
    }
}

impl ScreensStore {
    pub fn new() -> Self {
        Self {
            inner: Mutex::new(Inner {
                order: Vec::new(),
                windows: HashMap::new(),
                lanes: HashMap::new(),
                dashboard: Vec::new(),
                roles: HashMap::new(),
                presenter: None,
                leader: String::new(),
                term: 0,
                pending_leader_change: false,
            }),
        }
    }

    fn ensure(inner: &mut Inner, label: &str) {
        if inner.windows.contains_key(label) {
            return;
        }
        inner.windows.insert(
            label.to_string(),
            WindowMeta {
                route: String::new(),
                visible: true,
                fullscreen_from_dashboard: None,
            },
        );
        inner.order.push(label.to_string());
    }

    /// Registra la ventana si es la primera vez que se sabe de ella.
    pub fn touch(&self, label: &str) {
        let mut inner = self.inner.lock().unwrap();
        Self::ensure(&mut inner, label);
        Self::recompute(&mut inner);
    }

    /// Actualiza ruta y visibilidad de una ventana. Devuelve la ruta anterior,
    /// para detectar la entrada y la salida del dashboard.
    pub fn report(&self, label: &str, route: &str, visible: bool) -> String {
        let mut inner = self.inner.lock().unwrap();
        Self::ensure(&mut inner, label);
        let previous = inner
            .windows
            .get(label)
            .map(|meta| meta.route.clone())
            .unwrap_or_default();
        if let Some(meta) = inner.windows.get_mut(label) {
            meta.route = route.to_string();
            meta.visible = visible;
        }
        Self::recompute(&mut inner);
        previous
    }

    /// Anota que el fullscreen actual lo puso la entrada en /dashboard.
    fn begin_dashboard_fullscreen(&self, label: &str, was_fullscreen: bool) {
        let mut inner = self.inner.lock().unwrap();
        Self::ensure(&mut inner, label);
        if let Some(meta) = inner.windows.get_mut(label) {
            meta.fullscreen_from_dashboard = Some(was_fullscreen);
        }
    }

    /// Consume la marca: devuelve el estado al que hay que volver, si lo pusimos
    /// nosotros. Asi nunca se restaura dos veces.
    fn end_dashboard_fullscreen(&self, label: &str) -> Option<bool> {
        let mut inner = self.inner.lock().unwrap();
        inner
            .windows
            .get_mut(label)
            .and_then(|meta| meta.fullscreen_from_dashboard.take())
    }

    pub fn remove(&self, label: &str) {
        let mut inner = self.inner.lock().unwrap();
        inner.windows.remove(label);
        inner.order.retain(|item| item != label);
        inner.lanes.remove(label);
        inner.roles.remove(label);
        Self::recompute(&mut inner);
    }

    /// Intercambia dos carriles (seleccion manual de un servidor).
    pub fn select(&self, label: &str, from_lane: u32, target_lane: u32) {
        if from_lane == target_lane {
            return;
        }
        let mut inner = self.inner.lock().unwrap();
        Self::ensure(&mut inner, label);

        let from_owner = inner
            .lanes
            .iter()
            .find(|(_, lanes)| lanes.contains(&from_lane))
            .map(|(owner, _)| owner.clone());
        if from_owner.as_deref() != Some(label) {
            return;
        }
        let target_owner = inner
            .lanes
            .iter()
            .find(|(_, lanes)| lanes.contains(&target_lane))
            .map(|(owner, _)| owner.clone());
        let Some(target_owner) = target_owner else {
            return;
        };

        if target_owner == label {
            if let Some(lanes) = inner.lanes.get_mut(label) {
                for lane in lanes.iter_mut() {
                    if *lane == from_lane {
                        *lane = target_lane;
                    } else if *lane == target_lane {
                        *lane = from_lane;
                    }
                }
            }
        } else {
            if let Some(lanes) = inner.lanes.get_mut(label) {
                for lane in lanes.iter_mut() {
                    if *lane == from_lane {
                        *lane = target_lane;
                    }
                }
            }
            if let Some(lanes) = inner.lanes.get_mut(&target_owner) {
                for lane in lanes.iter_mut() {
                    if *lane == target_lane {
                        *lane = from_lane;
                    }
                }
            }
        }

        Self::recompute(&mut inner);
    }

    pub fn snapshot(&self, label: &str) -> ScreensSnapshot {
        let mut inner = self.inner.lock().unwrap();
        Self::ensure(&mut inner, label);
        Self::recompute(&mut inner);
        ScreensSnapshot {
            leader: inner.leader.clone(),
            term: inner.term,
            role: inner
                .roles
                .get(label)
                .cloned()
                .unwrap_or_else(ScreenRole::empty),
        }
    }

    /// Recalcula roles y difunde los cambios a todas las ventanas.
    pub fn recompute_and_emit(&self, app: &AppHandle) {
        let (leader_changed, leader, term, roles) = {
            let mut inner = self.inner.lock().unwrap();
            Self::recompute(&mut inner);
            let leader_changed = std::mem::take(&mut inner.pending_leader_change);
            let roles = inner
                .roles
                .iter()
                .map(|(label, role)| (label.clone(), role.clone()))
                .collect::<Vec<_>>();
            (
                leader_changed,
                inner.leader.clone(),
                inner.term,
                roles,
            )
        };

        if leader_changed {
            let _ = app.emit(
                "screens:leader",
                LeaderPayload {
                    leader,
                    term,
                },
            );
        }
        for (label, role) in roles {
            let _ = app.emit_to(label, "screens:update", role);
        }
    }

    /// Recalcula el censo, el lider, el presentador y los carriles.
    /// Devuelve si el lider ha cambiado.
    fn recompute(inner: &mut Inner) -> bool {
        let order = inner.order.clone();

        let dashboard = order
            .iter()
            .filter(|label| {
                inner
                    .windows
                    .get(*label)
                    .map(|meta| meta.route == "/dashboard")
                    .unwrap_or(false)
            })
            .cloned()
            .collect::<Vec<_>>();

        if dashboard != inner.dashboard {
            inner.dashboard = dashboard.clone();
            inner.lanes.clear();
            for (index, label) in dashboard.iter().enumerate() {
                let base = (index as u32) * 2;
                inner.lanes.insert(label.clone(), vec![base, base + 1]);
            }
        }

        let new_leader = if inner.windows.contains_key("main") {
            "main".to_string()
        } else {
            order.first().cloned().unwrap_or_default()
        };
        let mut leader_changed = false;
        if new_leader != inner.leader {
            inner.leader = new_leader.clone();
            inner.term += 1;
            inner.pending_leader_change = true;
            leader_changed = true;
        }

        // El presentador es pegajoso: no cambia porque la ventana que lo tenia
        // vuelva al dashboard o se restaure. Solo se elige otro si la actual
        // dejo el dashboard o se oculto.
        let keep_presenter = inner
            .presenter
            .as_ref()
            .and_then(|label| inner.windows.get(label))
            .map(|meta| meta.route == "/dashboard" && meta.visible)
            .unwrap_or(false);

        if !keep_presenter {
            inner.presenter = dashboard
                .iter()
                .find(|label| {
                    inner
                        .windows
                        .get(*label)
                        .map(|meta| meta.visible)
                        .unwrap_or(false)
                })
                .or_else(|| dashboard.first())
                .cloned();
        }
        let presenter = inner.presenter.clone();

        let notifier = if inner.windows.contains_key("main") {
            "main".to_string()
        } else {
            order.first().cloned().unwrap_or_default()
        };
        let any_visible = order
            .iter()
            .any(|label| {
                inner
                    .windows
                    .get(label)
                    .map(|meta| meta.visible)
                    .unwrap_or(false)
            });

        let lane_count = dashboard.len() as u32 * 2;
        let lane_owners = inner.lanes.clone();

        let mut roles = HashMap::new();
        for label in order.iter() {
            let fullscreen = inner
                .windows
                .get(label)
                .map(|meta| meta.fullscreen_from_dashboard.is_some())
                .unwrap_or(false);
            roles.insert(
                label.clone(),
                ScreenRole {
                    presenter: presenter.as_deref() == Some(label.as_str()),
                    lanes: inner.lanes.get(label).cloned().unwrap_or_default(),
                    lane_count,
                    lane_owners: lane_owners.clone(),
                    notifier: notifier == label.as_str(),
                    any_visible,
                    fullscreen,
                },
            );
        }
        inner.roles = roles;

        leader_changed
    }
}

#[tauri::command]
pub fn screens_me(window: Window, store: State<'_, ScreensStore>) -> ScreensSnapshot {
    let label = window.label().to_string();
    store.touch(&label);
    store.recompute_and_emit(window.app_handle());
    store.snapshot(&label)
}

#[tauri::command]
pub fn screens_report(
    window: Window,
    store: State<'_, ScreensStore>,
    route: String,
    visible: bool,
) -> ScreensSnapshot {
    let label = window.label().to_string();
    let previous = store.report(&label, &route, visible);
    sync_dashboard_fullscreen(&window, &store, &previous, &route);
    store.recompute_and_emit(window.app_handle());
    store.snapshot(&label)
}

/// Pone la ventana en fullscreen real al entrar en /dashboard y la devuelve a
/// su tamanio anterior al salir. Solo actua en la transicion, para no pelearse
/// con un cambio de fullscreen hecho a mano en cada reporte de visibilidad.
fn sync_dashboard_fullscreen(window: &Window, store: &ScreensStore, before: &str, after: &str) {
    let label = window.label();

    if after == "/dashboard" && before != "/dashboard" {
        // Se guarda el estado real antes de entrar: al salir se vuelve a el.
        let was_fullscreen = window.is_fullscreen().unwrap_or(false);
        if window.set_fullscreen(true).is_ok() {
            store.begin_dashboard_fullscreen(label, was_fullscreen);
        }
    } else if before == "/dashboard" && after != "/dashboard" {
        if let Some(was_fullscreen) = store.end_dashboard_fullscreen(label) {
            let _ = window.set_fullscreen(was_fullscreen);
        }
    }
}

#[tauri::command]
pub fn screens_select(
    window: Window,
    store: State<'_, ScreensStore>,
    from_lane: u32,
    target_lane: u32,
) -> ScreensSnapshot {
    let label = window.label().to_string();
    store.select(&label, from_lane, target_lane);
    store.recompute_and_emit(window.app_handle());
    store.snapshot(&label)
}

/// Abre siempre una pantalla nueva. Si queda algun monitor libre la coloca
/// alli maximizada; si todos estan ocupados la abre windowed, dejando que el
/// sistema decida posicion y tamano. La usa el arranque de una segunda
/// instancia del ejecutable.
#[cfg(desktop)]
pub fn open_screen_window(app: &AppHandle) -> Result<String, String> {
    let store = app.state::<ScreensStore>();

    // Monitores que ya ocupa alguna ventana de la app (posicion y tamano).
    let occupied = app
        .webview_windows()
        .values()
        .filter_map(|view| view.current_monitor().ok().flatten())
        .map(|monitor| {
            (
                monitor.position().x,
                monitor.position().y,
                monitor.size().width,
                monitor.size().height,
            )
        })
        .collect::<Vec<_>>();

    let free = app
        .available_monitors()
        .map_err(|error| error.to_string())?
        .into_iter()
        .find(|monitor| {
            !occupied.contains(&(
                monitor.position().x,
                monitor.position().y,
                monitor.size().width,
                monitor.size().height,
            ))
        });

    let mut index = 2;
    let mut label = format!("screen-{index}");
    while app.get_webview_window(&label).is_some() {
        index += 1;
        label = format!("screen-{index}");
    }

    // Sin script de arranque: Tauri resuelve `index.html` a la raiz de la
    // app, asi que la ventana nueva pinta la ruta inicial ("/").
    let mut builder =
        WebviewWindowBuilder::new(app, label.clone(), WebviewUrl::App("index.html".into()))
            .title("Server Monitor")
            // Sin barra del sistema: la cabecera de la app (y los controles de
            // ventana) ocupan su lugar.
            .decorations(false)
            .visible(true);

    if let Some(target) = free {
        let scale = target.scale_factor();
        let x = target.position().x as f64 / scale;
        let y = target.position().y as f64 / scale;
        let width = target.size().width as f64 / scale;
        let height = target.size().height as f64 / scale;

        builder = builder
            .inner_size(width, height)
            .position(x, y)
            .maximized(true);
    }

    let window = builder.build().map_err(|error| error.to_string())?;
    let _ = window.set_focus();

    // La ventana nueva arranca en la ruta inicial, no en /dashboard.
    let _ = store.report(&label, "/", true);
    store.recompute_and_emit(app);

    Ok(label)
}
