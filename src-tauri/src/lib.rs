use serde::Serialize;
use std::collections::HashMap;
use std::fs;
use std::future::{poll_fn, Future};
use std::path::{Path, PathBuf};
use std::pin::pin;
use std::sync::{Arc, Mutex};
use std::task::Poll;
use std::time::{Duration, Instant};
use tauri::Emitter;
use tauri::Manager;
use tauri_plugin_dialog::DialogExt;
use tauri_plugin_http::reqwest;

mod ai_manager;

#[derive(Debug, Clone, Serialize)]
pub struct OpenedFile {
    pub name: String,
    pub path: String,
    pub content: String,
}

#[derive(Debug, Serialize)]
pub struct HttpResponseData {
    pub status: u16,
    pub status_text: String,
    pub ok: bool,
    pub body: String,
}

pub struct HttpState {
    client: reqwest::Client,
    check_client: reqwest::Client,
    in_flight: Arc<Mutex<HashMap<String, tauri::async_runtime::Sender<()>>>>,
}

impl Default for HttpState {
    fn default() -> Self {
        let client = reqwest::Client::builder()
            .timeout(Duration::from_secs(120))
            .build()
            .unwrap_or_else(|_| reqwest::Client::new());
        let check_client = reqwest::Client::builder()
            .timeout(Duration::from_secs(5))
            .build()
            .unwrap_or_else(|_| reqwest::Client::new());
        Self {
            client,
            check_client,
            in_flight: Arc::new(Mutex::new(HashMap::new())),
        }
    }
}

#[derive(Default)]
pub struct PendingOpenFile(Mutex<Option<OpenedFile>>);

struct InFlightGuard {
    in_flight: Arc<Mutex<HashMap<String, tauri::async_runtime::Sender<()>>>>,
    request_id: String,
}

impl Drop for InFlightGuard {
    fn drop(&mut self) {
        if let Ok(mut map) = self.in_flight.lock() {
            map.remove(&self.request_id);
        }
    }
}

fn is_supported_langpack_path(path: &Path) -> bool {
    let Some(file_name) = path.file_name().and_then(|n| n.to_str()) else {
        return false;
    };
    let lower = file_name.to_ascii_lowercase();
    lower.ends_with(".lbx") || lower.ends_with(".langpack.json")
}

fn read_langpack_file(path: &Path) -> Option<OpenedFile> {
    if !is_supported_langpack_path(path) || !path.is_file() {
        return None;
    }
    let content = fs::read_to_string(path).ok()?;
    let name = path
        .file_name()
        .map(|n| n.to_string_lossy().into_owned())
        .unwrap_or_else(|| path.to_string_lossy().into_owned());
    Some(OpenedFile {
        name,
        path: path.to_string_lossy().into_owned(),
        content,
    })
}

#[tauri::command]
fn take_pending_open_file(
    state: tauri::State<'_, PendingOpenFile>,
) -> Result<Option<OpenedFile>, String> {
    let mut pending = state
        .0
        .lock()
        .map_err(|_| "Pending open-file lock poisoned.".to_string())?;
    Ok(pending.take())
}

#[tauri::command]
async fn save_file_dialog(
    app: tauri::AppHandle,
    filename: String,
    content: String,
    filter_name: String,
    extensions: Vec<String>,
) -> Result<Option<String>, String> {
    let selected = tauri::async_runtime::spawn_blocking(move || {
        let mut builder = app.dialog().file().set_file_name(&filename);
        if !extensions.is_empty() {
            let ext_refs: Vec<&str> = extensions.iter().map(String::as_str).collect();
            builder = builder.add_filter(&filter_name, &ext_refs);
        }
        builder.blocking_save_file()
    })
    .await
    .map_err(|e| format!("Failed to open save dialog: {e}"))?;

    let Some(file_path) = selected else {
        return Ok(None);
    };

    let path = file_path
        .into_path()
        .map_err(|e| format!("Selected path is not a local filesystem path: {e}"))?;

    fs::write(&path, content.as_bytes())
        .map_err(|e| format!("Failed to write file '{}': {e}", path.display()))?;

    Ok(Some(path.to_string_lossy().into_owned()))
}

#[tauri::command]
async fn open_file_dialog(
    app: tauri::AppHandle,
    filter_name: String,
    extensions: Vec<String>,
) -> Result<Option<OpenedFile>, String> {
    let selected = tauri::async_runtime::spawn_blocking(move || {
        let mut builder = app.dialog().file();
        if !extensions.is_empty() {
            let ext_refs: Vec<&str> = extensions.iter().map(String::as_str).collect();
            builder = builder.add_filter(&filter_name, &ext_refs);
        }
        builder.blocking_pick_file()
    })
    .await
    .map_err(|e| format!("Failed to open file dialog: {e}"))?;

    let Some(file_path) = selected else {
        return Ok(None);
    };

    let path = file_path
        .into_path()
        .map_err(|e| format!("Selected path is not a local filesystem path: {e}"))?;

    let content = fs::read_to_string(&path)
        .map_err(|e| format!("Failed to read file '{}': {e}", path.display()))?;

    let name = path
        .file_name()
        .map(|n| n.to_string_lossy().into_owned())
        .unwrap_or_else(|| path.to_string_lossy().into_owned());

    Ok(Some(OpenedFile {
        name,
        path: path.to_string_lossy().into_owned(),
        content,
    }))
}

#[tauri::command]
fn cancel_ai_request(
    request_id: String,
    state: tauri::State<'_, HttpState>,
) -> Result<bool, String> {
    let sender = {
        let mut map = state
            .in_flight
            .lock()
            .map_err(|_| "HTTP cancellation registry lock poisoned.".to_string())?;
        map.remove(&request_id)
    };
    if let Some(tx) = sender {
        let _ = tx.try_send(());
        Ok(true)
    } else {
        Ok(false)
    }
}

#[tauri::command]
async fn ai_http_request(
    url: String,
    method: String,
    headers: Option<HashMap<String, String>>,
    body: Option<String>,
    request_id: Option<String>,
    state: tauri::State<'_, HttpState>,
) -> Result<HttpResponseData, String> {
    let parsed_method = reqwest::Method::from_bytes(method.trim().to_uppercase().as_bytes())
        .map_err(|e| format!("Invalid HTTP method '{method}': {e}"))?;

    let mut request = state.client.request(parsed_method, &url);

    if let Some(hdrs) = headers {
        for (key, value) in hdrs {
            request = request.header(&key, &value);
        }
    }

    if let Some(payload) = body {
        request = request.body(payload);
    }

    let send_and_read = async move {
        let response = request
            .send()
            .await
            .map_err(|e| format!("Network request failed: {e}"))?;

        let status = response.status();
        let status_code = status.as_u16();
        let status_text = status.canonical_reason().unwrap_or("").to_string();
        let ok = status.is_success();
        let response_body = response
            .text()
            .await
            .map_err(|e| format!("Failed to read response body: {e}"))?;

        Ok(HttpResponseData {
            status: status_code,
            status_text,
            ok,
            body: response_body,
        })
    };

    if let Some(id) = request_id.filter(|s| !s.is_empty()) {
        let (tx, mut rx) = tauri::async_runtime::channel::<()>(1);
        {
            let mut map = state
                .in_flight
                .lock()
                .map_err(|_| "HTTP cancellation registry lock poisoned.".to_string())?;
            map.insert(id.clone(), tx);
        }
        let _guard = InFlightGuard {
            in_flight: Arc::clone(&state.in_flight),
            request_id: id,
        };

        let mut req_fut = pin!(send_and_read);
        let mut cancel_fut = pin!(async {
            let _ = rx.recv().await;
        });

        poll_fn(|cx| {
            if let Poll::Ready(()) = cancel_fut.as_mut().poll(cx) {
                return Poll::Ready(Err("Request cancelled.".to_string()));
            }
            req_fut.as_mut().poll(cx)
        })
        .await
    } else {
        send_and_read.await
    }
}

#[tauri::command]
async fn check_local_server(
    url: String,
    state: tauri::State<'_, HttpState>,
) -> Result<u64, String> {
    let start = Instant::now();
    state
        .check_client
        .get(&url)
        .send()
        .await
        .map_err(|e| format!("Server unreachable at '{url}': {e}"))?;

    Ok(start.elapsed().as_millis() as u64)
}

#[cfg(desktop)]
#[derive(Debug, Clone, Serialize)]
struct OAuthCallbackPayload {
    code: String,
    provider: String,
}

#[cfg(desktop)]
fn percent_decode(input: &str) -> String {
    let bytes = input.as_bytes();
    let mut out = Vec::with_capacity(bytes.len());
    let mut i = 0;
    while i < bytes.len() {
        match bytes[i] {
            b'%' if i + 2 < bytes.len() => {
                if let (Some(h), Some(l)) = (
                    (bytes[i + 1] as char).to_digit(16),
                    (bytes[i + 2] as char).to_digit(16),
                ) {
                    out.push(((h << 4) | l) as u8);
                    i += 3;
                    continue;
                }
                out.push(bytes[i]);
                i += 1;
            }
            b'+' => {
                out.push(b' ');
                i += 1;
            }
            b => {
                out.push(b);
                i += 1;
            }
        }
    }
    String::from_utf8_lossy(&out).into_owned()
}

#[cfg(desktop)]
fn extract_query_param(request_line: &str, key: &str) -> Option<String> {
    let path = request_line.split_whitespace().nth(1)?;
    let query = path.split_once('?')?.1;
    for pair in query.split('&') {
        if let Some((k, v)) = pair.split_once('=') {
            if k == key {
                return Some(percent_decode(v));
            }
        }
    }
    None
}

#[cfg(desktop)]
#[tauri::command]
async fn start_oauth_loopback(app: tauri::AppHandle) -> Result<String, String> {
    use std::io::{BufRead, BufReader, Write};
    use std::net::TcpListener;

    let listener = TcpListener::bind("127.0.0.1:0")
        .map_err(|e| format!("Failed to bind local OAuth loopback socket: {e}"))?;
    listener
        .set_nonblocking(true)
        .map_err(|e| format!("Failed to configure OAuth loopback socket: {e}"))?;
    let port = listener
        .local_addr()
        .map_err(|e| format!("Failed to read OAuth loopback socket address: {e}"))?
        .port();
    let callback_url = format!("http://127.0.0.1:{port}/callback");

    std::thread::spawn(move || {
        let deadline = Instant::now() + Duration::from_secs(180);
        let stream = loop {
            match listener.accept() {
                Ok((stream, _)) => break Some(stream),
                Err(err) if err.kind() == std::io::ErrorKind::WouldBlock => {
                    if Instant::now() >= deadline {
                        break None;
                    }
                    std::thread::sleep(Duration::from_millis(100));
                }
                Err(_) => break None,
            }
        };

        let Some(mut stream) = stream else {
            return;
        };

        let _ = stream.set_nonblocking(false);
        let _ = stream.set_read_timeout(Some(Duration::from_secs(10)));
        let _ = stream.set_write_timeout(Some(Duration::from_secs(10)));

        let mut request_line = String::new();
        {
            let mut reader = BufReader::new(&stream);
            let _ = reader.read_line(&mut request_line);
        }

        let code = extract_query_param(&request_line, "code");
        let html = if code.is_some() {
            "<!doctype html><html><head><meta charset=\"utf-8\"><title>langbuildX OAuth</title></head><body style=\"font-family:system-ui,sans-serif;text-align:center;padding:3rem;\"><h2>Connected to langbuildX &mdash; you can close this tab</h2></body></html>"
        } else {
            "<!doctype html><html><head><meta charset=\"utf-8\"><title>langbuildX OAuth</title></head><body style=\"font-family:system-ui,sans-serif;text-align:center;padding:3rem;\"><h2>Authorization incomplete</h2><p>No authorization code was received. You can close this tab and try again in langbuildX.</p></body></html>"
        };

        let response = format!(
            "HTTP/1.1 200 OK\r\nContent-Type: text/html; charset=utf-8\r\nContent-Length: {}\r\nConnection: close\r\n\r\n{}",
            html.len(),
            html
        );
        let _ = stream.write_all(response.as_bytes());
        let _ = stream.flush();

        if let Some(code) = code {
            let _ = app.emit(
                "oauth-callback",
                OAuthCallbackPayload {
                    code,
                    provider: "openrouter".to_string(),
                },
            );
        }
    });

    Ok(callback_url)
}

#[cfg(not(desktop))]
#[tauri::command]
async fn start_oauth_loopback(_app: tauri::AppHandle) -> Result<String, String> {
    Err("Desktop OAuth loopback is only available on desktop platforms.".to_string())
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    let builder = tauri::Builder::default()
        .manage(HttpState::default())
        .manage(PendingOpenFile::default())
        .manage(ai_manager::AiRuntimeManager::default())
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_fs::init())
        .plugin(tauri_plugin_http::init())
        .setup(|app| {
            let mut initial_file: Option<OpenedFile> = None;
            for arg in std::env::args_os().skip(1) {
                let path = PathBuf::from(arg);
                if let Some(opened) = read_langpack_file(&path) {
                    initial_file = Some(opened);
                    break;
                }
            }
            if let Some(opened) = initial_file {
                if let Some(pending) = app.try_state::<PendingOpenFile>() {
                    if let Ok(mut guard) = pending.0.lock() {
                        *guard = Some(opened);
                    }
                }
            }
            Ok(())
        });

    #[cfg(desktop)]
    let builder = builder.plugin(tauri_plugin_shell::init());

    let app = builder
        .invoke_handler(tauri::generate_handler![
            save_file_dialog,
            open_file_dialog,
            ai_http_request,
            cancel_ai_request,
            check_local_server,
            take_pending_open_file,
            start_oauth_loopback,
            ai_manager::detect_local_ai_binaries,
            ai_manager::start_managed_llama,
            ai_manager::start_managed_backend,
            ai_manager::stop_managed_llama,
            ai_manager::get_managed_llama_status,
        ])
        .build(tauri::generate_context!())
        .expect("error while building langbuildX");

    app.run(|app_handle, event| {
        if let tauri::RunEvent::Exit = &event {
            if let Some(mgr) = app_handle.try_state::<ai_manager::AiRuntimeManager>() {
                mgr.shutdown();
            }
        }
        #[cfg(any(target_os = "macos", target_os = "ios", target_os = "android"))]
        if let tauri::RunEvent::Opened { urls } = event {
            for url in urls {
                if let Ok(path) = url.to_file_path() {
                    if let Some(opened) = read_langpack_file(&path) {
                        let _ = app_handle.emit("open-langpack-file", opened);
                        break;
                    }
                }
            }
        }
    });
}
