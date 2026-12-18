//! Application de bureau SOMACHAME.
//!
//! Au démarrage, lance le moteur Python embarqué (`somachame-moteur`, un
//! exécutable PyInstaller) sur un port libre de 127.0.0.1. L'interface React
//! récupère son adresse par la commande `api_url`. Le moteur surveille ce
//! processus et s'arrête seul quand l'application se ferme.

use std::sync::Mutex;

use base64::Engine;
use tauri::{AppHandle, Manager, RunEvent, State};
use tauri_plugin_dialog::DialogExt;
use tauri_plugin_shell::process::{CommandChild, CommandEvent};
use tauri_plugin_shell::ShellExt;

struct Moteur {
    url: String,
    processus: Mutex<Option<CommandChild>>,
}

fn port_libre() -> u16 {
    std::net::TcpListener::bind("127.0.0.1:0")
        .and_then(|l| l.local_addr())
        .map(|a| a.port())
        .unwrap_or(8765)
}

/// Adresse du moteur Python, ex. `http://127.0.0.1:51234`.
#[tauri::command]
fn api_url(moteur: State<Moteur>) -> String {
    moteur.url.clone()
}

/// Demande où enregistrer un classeur (fenêtre « Enregistrer sous ») puis
/// l'écrit. Renvoie le chemin choisi, ou `None` si l'utilisateur annule.
#[tauri::command]
async fn enregistrer(app: AppHandle, nom: String, contenu: String) -> Result<Option<String>, String> {
    let octets = base64::engine::general_purpose::STANDARD
        .decode(contenu)
        .map_err(|e| format!("Fichier reçu illisible : {e}"))?;
    let choix = app
        .dialog()
        .file()
        .set_title("Enregistrer le canevas")
        .set_file_name(&nom)
        .add_filter("Classeur Excel", &["xlsx"])
        .blocking_save_file();
    let Some(chemin) = choix else { return Ok(None) };
    let chemin = chemin.into_path().map_err(|e| e.to_string())?;
    std::fs::write(&chemin, octets).map_err(|e| format!("Écriture impossible : {e}"))?;
    Ok(Some(chemin.display().to_string()))
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    let app = tauri::Builder::default()
        .plugin(tauri_plugin_shell::init())
        .plugin(tauri_plugin_dialog::init())
        .setup(|app| {
            let port = port_libre();
            let (mut sorties, processus) = app
                .shell()
                .sidecar("somachame-moteur")?
                .args([
                    "--port".to_string(),
                    port.to_string(),
                    "--parent-pid".to_string(),
                    std::process::id().to_string(),
                ])
                .spawn()?;
            // Vider les sorties du moteur, sinon il se bloquerait une fois le tampon plein.
            tauri::async_runtime::spawn(async move {
                while let Some(ev) = sorties.recv().await {
                    if let CommandEvent::Stdout(l) | CommandEvent::Stderr(l) = ev {
                        eprintln!("[moteur] {}", String::from_utf8_lossy(&l).trim_end());
                    }
                }
            });
            app.manage(Moteur {
                url: format!("http://127.0.0.1:{port}"),
                processus: Mutex::new(Some(processus)),
            });
            Ok(())
        })
        .invoke_handler(tauri::generate_handler![api_url, enregistrer])
        .build(tauri::generate_context!())
        .expect("échec du démarrage de l'application");

    app.run(|app, ev| {
        if let RunEvent::Exit = ev {
            if let Some(p) = app.state::<Moteur>().processus.lock().unwrap().take() {
                let _ = p.kill();
            }
        }
    });
}
