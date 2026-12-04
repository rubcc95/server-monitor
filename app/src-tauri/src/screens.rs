//! Coordinacion de las ventanas del escritorio.
//!
//! Rust es la unica fuente de verdad de que ventanas existen y de cual manda,
//! pero no conoce nada del servidor ni del estado de la app: solo decide el
//! lider de red (la ventana que abre el SSE), el presentador de logs y que
//! carriles de servidor pinta cada ventana.

use std::collections::HashMap;
use std::sync::Mutex;

use serde::Serialize;
use tauri::{AppHandle, Emitter, Manager, State, Window};
#[cfg(desktop)]
use tauri::{WebviewUrl, WebviewWindowBuilder};

/// Reparto que recibe cada ventana.
#[derive(Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ScreenRole {
    /// Esta ventana es la que muestra el feed de logs/alertas.
    pub presenter: bool,
    /// Carriles de servidor asignados a esta ventana (indices globales).
    pub lanes: Vec<u32>,
    /// Columnas (carriles) que ocupa esta ventana en el dashboard.
    pub columns: u32,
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
            columns: 0,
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

/// Estado al que hay que devolver la ventana al salir de /dashboard.
#[derive(Clone, Copy)]
struct FullscreenRestore {
    /// Si estaba en fullscreen antes de entrar.
    fullscreen: bool,
    /// Si estaba maximizada: en Windows hay que restaurarla para entrar en
    /// fullscreen y volver a maximizarla al salir.
    maximized: bool,
}

#[derive(Clone)]
struct WindowMeta {
    route: String,
    visible: bool,
    /// `None`: no debemos el fullscreen a /dashboard. `Some(estado_previo)`:
    /// lo pusimos nosotros y hay que devolverla a ese estado al salir.
    fullscreen_from_dashboard: Option<FullscreenRestore>,
    /// Columnas que caben en esta ventana segun su ancho fisico y CSS.
    columns: u32,
}

struct Inner {
    /// Ventanas en orden de creacion.
    order: Vec<String>,
    windows: HashMap<String, WindowMeta>,
    /// Carriles actuales (pueden cambiar con la seleccion manual).
    lanes: HashMap<String, Vec<u32>>,
    /// Reparto actual (ventana y columnas), para reconstruir carriles al cambiar.
    layout: Vec<(String, u32)>,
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
                layout: Vec::new(),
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
                // Hasta que la ventana informe de su geometria, se mantiene el
                // reparto de siempre (dos columnas).
                columns: 2,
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
    #[cfg(desktop)]
    fn begin_dashboard_fullscreen(&self, label: &str, was_fullscreen: bool, was_maximized: bool) {
        let mut inner = self.inner.lock().unwrap();
        Self::ensure(&mut inner, label);
        if let Some(meta) = inner.windows.get_mut(label) {
            meta.fullscreen_from_dashboard = Some(FullscreenRestore {
                fullscreen: was_fullscreen,
                maximized: was_maximized,
            });
        }
    }

    /// Consume la marca: devuelve el estado al que hay que volver, si lo pusimos
    /// nosotros. Asi nunca se restaura dos veces.
    #[cfg(desktop)]
    fn end_dashboard_fullscreen(&self, label: &str) -> Option<FullscreenRestore> {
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

    /// Columnas que tiene asignadas ahora mismo una ventana.
    pub fn columns(&self, label: &str) -> u32 {
        let inner = self.inner.lock().unwrap();
        inner.windows.get(label).map(|meta| meta.columns).unwrap_or(2)
    }

    /// Actualiza las columnas de una ventana. Devuelve si han cambiado.
    pub fn set_columns(&self, label: &str, columns: u32) -> bool {
        let mut inner = self.inner.lock().unwrap();
        Self::ensure(&mut inner, label);
        match inner.windows.get_mut(label) {
            Some(meta) if meta.columns != columns => {
                meta.columns = columns;
                true
            }
            _ => false,
        }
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

        // Cada ventana ocupa tantos carriles como columnas le caben. El reparto
        // se reconstruye cuando cambia la lista de ventanas o sus columnas.
        let layout = dashboard
            .iter()
            .map(|label| {
                let columns = inner
                    .windows
                    .get(label)
                    .map(|meta| meta.columns.max(1))
                    .unwrap_or(2);
                (label.clone(), columns)
            })
            .collect::<Vec<_>>();

        if layout != inner.layout {
            inner.layout = layout.clone();
            inner.lanes.clear();
            let mut next_lane = 0u32;
            for (label, columns) in layout.iter() {
                let lanes = (next_lane..next_lane + *columns).collect::<Vec<_>>();
                inner.lanes.insert(label.clone(), lanes);
                next_lane += *columns;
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

        let lane_count = inner
            .lanes
            .values()
            .map(|lanes| lanes.len() as u32)
            .sum::<u32>();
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
                    columns: inner
                        .lanes
                        .get(label)
                        .map(|lanes| lanes.len() as u32)
                        .unwrap_or(0),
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

// ---------------------------------------------------------------------------
// Columnas del dashboard segun el ancho real de la pantalla.
//
// El contenido escala con CSS px, asi que ese es el criterio que decide si
// "cabe". El ancho fisico (EDID) actua como suelo: evita que un 4K pequenio
// saque seis columnas de 10 cm. Los umbrales estan calibrados para que un
// portatil de 31 cm y un monitor de 53 cm queden ambos en dos columnas.
// ---------------------------------------------------------------------------
#[cfg(desktop)]
const COL_CSS_BASE: f64 = 1200.0;
#[cfg(desktop)]
const COL_CSS_STEP: f64 = 800.0;
#[cfg(desktop)]
const COL_MM_BASE: f64 = 290.0;
#[cfg(desktop)]
const COL_MM_STEP: f64 = 260.0;
/// Margen para no parpadear al arrastrar el borde de la ventana.
#[cfg(desktop)]
const COL_HYSTERESIS: f64 = 0.03;

/// Columnas que caben en un ancho dado. 2 desde `base`; cada columna extra
/// necesita `step` mas.
#[cfg(desktop)]
fn columns_from(width: f64, base: f64, step: f64) -> u32 {
    if width < base {
        1
    } else {
        2 + ((width - base) / step).floor() as u32
    }
}

/// Ancho minimo para que quepan `n` columnas.
#[cfg(desktop)]
fn columns_bound(n: u32, base: f64, step: f64) -> f64 {
    base + (n.max(2) - 2) as f64 * step
}

/// Combina ambos criterios y aplica histeresis respecto al valor anterior.
#[cfg(desktop)]
fn choose_columns(css: f64, mm: Option<f64>, previous: u32) -> u32 {
    let raw_css = columns_from(css, COL_CSS_BASE, COL_CSS_STEP);
    let raw = mm.map_or(raw_css, |width| {
        raw_css.min(columns_from(width, COL_MM_BASE, COL_MM_STEP))
    });

    let columns = if previous == 0 || raw == previous {
        raw
    } else if raw > previous {
        // Para subir de escalon hay que superar el umbral con margen.
        let needed = previous + 1;
        let css_ok = css >= columns_bound(needed, COL_CSS_BASE, COL_CSS_STEP) * (1.0 + COL_HYSTERESIS);
        let mm_ok = mm.map_or(true, |width| {
            width >= columns_bound(needed, COL_MM_BASE, COL_MM_STEP) * (1.0 + COL_HYSTERESIS)
        });
        if css_ok && mm_ok { raw } else { previous }
    } else {
        // Para bajar basta con que un criterio se quede corto.
        let css_small = css < columns_bound(previous, COL_CSS_BASE, COL_CSS_STEP) * (1.0 - COL_HYSTERESIS);
        let mm_small = mm.map_or(false, |width| {
            width < columns_bound(previous, COL_MM_BASE, COL_MM_STEP) * (1.0 - COL_HYSTERESIS)
        });
        if css_small || mm_small { raw } else { previous }
    };

    columns.max(1)
}

/// Pantalla detectada, para el ajuste local de columnas del dashboard.
#[derive(Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct DisplayEntry {
    /// Identidad estable mientras no cambie el modelo ni el tamano fisico.
    pub key: String,
    pub name: String,
    pub width_mm: i32,
    pub height_mm: i32,
    pub width: u32,
    pub height: u32,
    pub scale_factor: f32,
    /// La pantalla que contiene la ventana que hizo la consulta.
    pub is_current: bool,
}

/// Clave local de una pantalla. Los monitores identicos comparten clave.
#[cfg(desktop)]
fn display_key(display: &display_info::DisplayInfo) -> String {
    let name = if display.friendly_name.is_empty() {
        display.name.as_str()
    } else {
        display.friendly_name.as_str()
    };

    if display.width_mm > 0 && display.height_mm > 0 {
        format!("{name}|{}x{}", display.width_mm, display.height_mm)
    } else {
        format!("{name}|{}x{}", display.width, display.height)
    }
}

/// Monitor que contiene la ventana (por su esquina superior izquierda).
#[cfg(desktop)]
fn current_display(window: &Window) -> Option<display_info::DisplayInfo> {
    use display_info::DisplayInfo;

    let position = window.outer_position().ok()?;
    DisplayInfo::from_point(position.x, position.y)
        .ok()
        .or_else(|| {
            DisplayInfo::all()
                .ok()?
                .into_iter()
                .find(|display| display.is_primary)
        })
}

/// Ancho fisico de la ventana en mm, proporcional al monitor que la contiene.
#[cfg(desktop)]
fn display_width_mm(display: &display_info::DisplayInfo, window_px: u32) -> Option<f64> {
    if display.width_mm <= 0 || display.width == 0 {
        return None;
    }

    Some(display.width_mm as f64 * window_px as f64 / display.width as f64)
}

#[cfg(desktop)]
fn measure_columns(
    window: &Window,
    previous: u32,
    overrides: Option<&HashMap<String, u32>>,
) -> Option<u32> {
    let scale = window.scale_factor().ok()?;
    let inner = window.inner_size().ok()?;
    if scale <= 0.0 || inner.width == 0 {
        return None;
    }

    let display = current_display(window);
    let mm = display
        .as_ref()
        .and_then(|display| display_width_mm(display, inner.width));

    // El ajuste local del dispositivo manda sobre el calculo automatico.
    if let (Some(display), Some(overrides)) = (display.as_ref(), overrides) {
        if let Some(columns) = overrides.get(&display_key(display)) {
            return Some((*columns).clamp(1, 64));
        }
    }

    let css = inner.width as f64 / scale;
    Some(choose_columns(css, mm, previous))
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

/// Pantallas conectadas, para elegir columnas en los ajustes.
#[tauri::command]
pub fn screens_displays(window: Window) -> Vec<DisplayEntry> {
    #[cfg(desktop)]
    {
        use display_info::DisplayInfo;

        let current = current_display(&window).map(|display| display_key(&display));
        let Ok(displays) = DisplayInfo::all() else {
            return Vec::new();
        };

        displays
            .iter()
            .map(|display| {
                let key = display_key(display);
                DisplayEntry {
                    name: if display.friendly_name.is_empty() {
                        display.name.clone()
                    } else {
                        display.friendly_name.clone()
                    },
                    width_mm: display.width_mm,
                    height_mm: display.height_mm,
                    width: display.width,
                    height: display.height,
                    scale_factor: display.scale_factor,
                    is_current: current.as_deref() == Some(key.as_str()),
                    key,
                }
            })
            .collect()
    }

    #[cfg(not(desktop))]
    {
        let _ = window;
        Vec::new()
    }
}

/// Recalcula las columnas de esta ventana a partir de su tamano actual. La
/// llama el frontend al entrar en el dashboard y tras redimensionar o mover la
/// ventana. `overrides` es el ajuste local (clave de pantalla -> columnas).
#[tauri::command]
pub fn screens_report_geometry(
    window: Window,
    store: State<'_, ScreensStore>,
    overrides: Option<HashMap<String, u32>>,
) -> ScreensSnapshot {
    let label = window.label().to_string();

    #[cfg(desktop)]
    {
        let previous = store.columns(&label);
        if let Some(columns) = measure_columns(&window, previous, overrides.as_ref()) {
            if store.set_columns(&label, columns) {
                store.recompute_and_emit(window.app_handle());
            }
        }
    }

    #[cfg(not(desktop))]
    let _ = &overrides;

    store.snapshot(&label)
}

/// Pone la ventana en fullscreen real al entrar en /dashboard y la devuelve a
/// su tamanio anterior al salir. Solo actua en la transicion, para no pelearse
/// con un cambio de fullscreen hecho a mano en cada reporte de visibilidad.
fn sync_dashboard_fullscreen(window: &Window, store: &ScreensStore, before: &str, after: &str) {
    // En movil no existe fullscreen de ventana: el dashboard ocupa la pantalla
    // entera por si mismo.
    #[cfg(desktop)]
    {
        let label = window.label();

        if after == "/dashboard" && before != "/dashboard" {
            // Se guarda el estado real antes de entrar: al salir se vuelve a el.
            let was_fullscreen = window.is_fullscreen().unwrap_or(false);
            // En Windows, tao conserva el estilo WS_MAXIMIZE al entrar en
            // fullscreen desde una ventana maximizada: el SO recorta la ventana
            // al area de trabajo y la franja de la barra de tareas queda sin
            // pintar (banda negra). Se restaura antes y se maximiza al salir.
            let was_maximized = cfg!(windows) && window.is_maximized().unwrap_or(false);
            if was_maximized {
                let _ = window.unmaximize();
            }
            if window.set_fullscreen(true).is_ok() {
                store.begin_dashboard_fullscreen(label, was_fullscreen, was_maximized);
            } else if was_maximized {
                // El fullscreen fallo: no dejar la ventana restaurada.
                let _ = window.maximize();
            }
        } else if before == "/dashboard" && after != "/dashboard" {
            if let Some(previous) = store.end_dashboard_fullscreen(label) {
                let _ = window.set_fullscreen(previous.fullscreen);
                if previous.maximized {
                    let _ = window.maximize();
                }
            }
        }
    }

    #[cfg(not(desktop))]
    let _ = (window, store, before, after);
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
