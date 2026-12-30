//! Auto-actualizacion del binario de escritorio.
//!
//! Consulta las releases de GitHub, descarga el binario de esta plataforma
//! junto al ejecutable (`<exe>.new`) y, al salir la app, lo pone en lugar del
//! actual. El siguiente arranque ya es la version nueva.

use std::fs;
use std::io::Write;
use std::path::{Path, PathBuf};
use std::sync::Mutex;
use std::time::{Duration, Instant};

use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha256};
use tauri::{AppHandle, Emitter, Manager, State};
use tauri_plugin_http::reqwest;

// Lista de releases (no solo `latest`): la ultima release no siempre trae el
// binario de escritorio, porque desktop.yml solo compila si cambia app/.
const RELEASES_URL: &str =
    "https://api.github.com/repos/rubcc95/server-monitor/releases?per_page=30";
const USER_AGENT: &str = "server-monitor-updater";
const CHECK_INTERVAL: Duration = Duration::from_secs(6 * 60 * 60);
const PROGRESS_EMIT_INTERVAL: Duration = Duration::from_millis(150);

type Res<T> = Result<T, Box<dyn std::error::Error>>;

/// Estado visible de la autoactualizacion en la barra de ventana.
#[derive(Clone, Debug, Default, Serialize)]
#[serde(tag = "status", rename_all = "camelCase")]
pub enum UpdateStatus {
    #[default]
    Idle,
    Downloading {
        version: String,
        downloaded: u64,
        total: u64,
    },
    Ready {
        version: String,
    },
    Error {
        message: String,
    },
}

/// Actualizacion descargada y lista para aplicarse cuando el usuario pulse.
#[derive(Default)]
pub struct UpdaterState {
    staged: Mutex<Option<(String, PathBuf)>>,
    status: Mutex<UpdateStatus>,
}

fn set_status(app: &AppHandle, status: UpdateStatus) {
    if let Some(state) = app.try_state::<UpdaterState>() {
        if let Ok(mut current) = state.status.lock() {
            *current = status.clone();
        }
    }
    let _ = app.emit("updater-status", status);
}

#[derive(Deserialize)]
struct Release {
    tag_name: String,
    #[serde(default)]
    draft: bool,
    #[serde(default)]
    prerelease: bool,
    assets: Vec<Asset>,
}

#[derive(Deserialize)]
struct Asset {
    name: String,
    browser_download_url: String,
    size: u64,
    digest: Option<String>,
}

/// Nombre del asset de la release para esta plataforma (ver desktop.yml).
fn asset_name() -> Option<&'static str> {
    match (std::env::consts::OS, std::env::consts::ARCH) {
        ("windows", "x86_64") => Some("server-monitor-app-windows-x64.exe"),
        ("linux", "x86_64") => Some("server-monitor-app-linux-x64"),
        ("macos", "aarch64") => Some("server-monitor-app-macos-arm64"),
        _ => None,
    }
}

fn with_suffix(path: &Path, suffix: &str) -> PathBuf {
    let mut name = path.as_os_str().to_owned();
    name.push(suffix);
    PathBuf::from(name)
}

/// "v1.2.3" / "1.2.3-beta" -> (1, 2, 3). Ignora prerelease y build.
fn parse_version(v: &str) -> Option<(u64, u64, u64)> {
    let core = v.trim().trim_start_matches('v');
    let core = core.split(['-', '+']).next()?;
    let mut parts = core.split('.');
    let mut next = || -> Option<u64> {
        match parts.next() {
            Some(p) => p.parse().ok(),
            None => Some(0),
        }
    };
    Some((next()?, next()?, next()?))
}

/// Arranca el updater: limpia restos y comprueba al inicio y periodicamente.
pub fn start(app: AppHandle) {
    if let Ok(exe) = std::env::current_exe() {
        // `.old` es el binario anterior en Windows; `.new` es una descarga de
        // una sesion previa que no llego a aplicarse (se vuelve a descargar).
        let _ = fs::remove_file(with_suffix(&exe, ".old"));
        let _ = fs::remove_file(with_suffix(&exe, ".new"));
    }

    std::thread::spawn(move || loop {
        if let Err(error) = tauri::async_runtime::block_on(check(&app)) {
            log::warn!("Updater: {error}");
        }
        std::thread::sleep(CHECK_INTERVAL);
    });
}

async fn check(app: &AppHandle) -> Res<()> {
    let Some(asset_name) = asset_name() else {
        return Ok(());
    };

    let client = reqwest::Client::builder().user_agent(USER_AGENT).build()?;
    let body = client
        .get(RELEASES_URL)
        .header("Accept", "application/vnd.github+json")
        .send()
        .await?
        .error_for_status()?
        .bytes()
        .await?;
    let releases: Vec<Release> = serde_json::from_slice(&body)?;

    let state = app.state::<UpdaterState>();
    let current = app.package_info().version.to_string();
    let installed = state
        .staged
        .lock()
        .unwrap()
        .as_ref()
        .map(|(v, _)| v.clone())
        .unwrap_or(current);

    let local = parse_version(&installed)
        .ok_or_else(|| format!("version no valida: {installed}"))?;

    // La version mas alta publicada (no borrador ni prerelease) que traiga
    // binario para esta plataforma.
    let best = releases
        .iter()
        .filter(|r| !r.draft && !r.prerelease)
        .filter_map(|r| {
            let version = parse_version(&r.tag_name)?;
            let asset = r.assets.iter().find(|a| a.name == asset_name)?;
            Some((version, r, asset))
        })
        .max_by_key(|(version, _, _)| *version);

    let Some((remote, release, asset)) = best else {
        return Ok(());
    };
    if remote <= local {
        return Ok(());
    }

    let exe = std::env::current_exe()?;
    let target = with_suffix(&exe, ".new");
    let version = release.tag_name.clone();
    log::info!("Updater: descargando {} ({})", version, asset.name);
    set_status(
        app,
        UpdateStatus::Downloading {
            version: version.clone(),
            downloaded: 0,
            total: asset.size,
        },
    );

    if let Err(error) = download(app, &client, asset, &target, &version).await {
        let _ = fs::remove_file(&target);
        set_status(
            app,
            UpdateStatus::Error {
                message: error.to_string(),
            },
        );
        return Err(error);
    }

    *state.staged.lock().unwrap() = Some((version.clone(), target));
    set_status(app, UpdateStatus::Ready { version: version.clone() });
    log::info!("Updater: {} lista, esperando confirmacion del usuario", version);
    Ok(())
}

async fn download(
    app: &AppHandle,
    client: &reqwest::Client,
    asset: &Asset,
    target: &Path,
    version: &str,
) -> Res<()> {
    let mut response = client
        .get(&asset.browser_download_url)
        .send()
        .await?
        .error_for_status()?;

    let mut file = fs::File::create(target)?;
    let mut hasher = Sha256::new();
    let mut size = 0u64;
    let mut last_emit = Instant::now();
    let mut last_pct: u64 = 0;

    while let Some(chunk) = response.chunk().await? {
        hasher.update(&chunk);
        file.write_all(&chunk)?;
        size += chunk.len() as u64;

        let pct = if asset.size > 0 {
            (size * 100) / asset.size
        } else {
            0
        };
        if pct != last_pct || last_emit.elapsed() >= PROGRESS_EMIT_INTERVAL {
            last_pct = pct;
            last_emit = Instant::now();
            set_status(
                app,
                UpdateStatus::Downloading {
                    version: version.to_string(),
                    downloaded: size,
                    total: asset.size,
                },
            );
        }
    }
    file.sync_all()?;
    drop(file);

    if size != asset.size {
        return Err(format!("tamano incorrecto: {size} != {}", asset.size).into());
    }
    if let Some(expected) = asset.digest.as_deref().and_then(|d| d.strip_prefix("sha256:")) {
        let actual: String = hasher.finalize().iter().map(|b| format!("{b:02x}")).collect();
        if !actual.eq_ignore_ascii_case(expected) {
            return Err("sha256 no coincide".into());
        }
    }

    #[cfg(unix)]
    {
        use std::os::unix::fs::PermissionsExt;
        fs::set_permissions(target, fs::Permissions::from_mode(0o755))?;
    }
    Ok(())
}

#[tauri::command]
pub fn updater_status(state: State<'_, UpdaterState>) -> UpdateStatus {
    state
        .status
        .lock()
        .map(|current| current.clone())
        .unwrap_or_default()
}

/// Instala la actualizacion ya descargada y reinicia la aplicacion.
#[tauri::command]
pub fn updater_install(app: AppHandle) -> Result<(), String> {
    let state = app.state::<UpdaterState>();
    let Some((version, staged)) = state
        .staged
        .lock()
        .map_err(|_| "estado del actualizador bloqueado".to_string())?
        .take()
    else {
        return Err("No hay ninguna actualizacion pendiente".to_string());
    };

    match replace(&staged) {
        Ok(()) => {
            log::info!("Updater: instalada {version}, reiniciando");
            app.restart();
        }
        Err(error) => {
            let message = format!("no se pudo instalar {version}: {error}");
            log::warn!("Updater: {message}");
            let _ = fs::remove_file(&staged);
            set_status(
                &app,
                UpdateStatus::Error {
                    message: message.clone(),
                },
            );
            Err(message)
        }
    }
}

fn replace(staged: &Path) -> Res<()> {
    let exe = std::env::current_exe()?;

    // En Windows no se puede sobrescribir un .exe en ejecucion, pero si
    // renombrarlo. El `.old` se borra en el siguiente arranque.
    #[cfg(windows)]
    {
        let old = with_suffix(&exe, ".old");
        let _ = fs::remove_file(&old);
        fs::rename(&exe, &old)?;
        if let Err(error) = fs::rename(staged, &exe) {
            let _ = fs::rename(&old, &exe);
            return Err(error.into());
        }
    }

    // En Unix el rename sobre el binario en ejecucion es atomico.
    #[cfg(not(windows))]
    fs::rename(staged, &exe)?;

    Ok(())
}
