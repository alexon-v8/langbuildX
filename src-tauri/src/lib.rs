use serde::Serialize;
use std::collections::HashMap;
use std::fs;
use std::time::{Duration, Instant};
use tauri_plugin_dialog::DialogExt;
use tauri_plugin_http::reqwest;

#[derive(Debug, Serialize)]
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
async fn ai_http_request(
    url: String,
    method: String,
    headers: Option<HashMap<String, String>>,
    body: Option<String>,
) -> Result<HttpResponseData, String> {
    let parsed_method = reqwest::Method::from_bytes(method.trim().to_uppercase().as_bytes())
        .map_err(|e| format!("Invalid HTTP method '{method}': {e}"))?;

    let client = reqwest::Client::builder()
        .timeout(Duration::from_secs(120))
        .build()
        .map_err(|e| format!("Failed to initialize HTTP client: {e}"))?;

    let mut request = client.request(parsed_method, &url);

    if let Some(hdrs) = headers {
        for (key, value) in hdrs {
            request = request.header(&key, &value);
        }
    }

    if let Some(payload) = body {
        request = request.body(payload);
    }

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
}

#[tauri::command]
async fn check_local_server(url: String) -> Result<u64, String> {
    let client = reqwest::Client::builder()
        .timeout(Duration::from_secs(5))
        .build()
        .map_err(|e| format!("Failed to initialize HTTP client: {e}"))?;

    let start = Instant::now();
    client
        .get(&url)
        .send()
        .await
        .map_err(|e| format!("Server unreachable at '{url}': {e}"))?;

    Ok(start.elapsed().as_millis() as u64)
}

#[cfg(desktop)]
#[tauri::command]
fn launch_llama_server(args: Vec<String>) -> Result<u32, String> {
    let child = std::process::Command::new("llama-server")
        .args(&args)
        .spawn()
        .map_err(|e| format!("Failed to launch llama-server: {e}"))?;

    Ok(child.id())
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    let builder = tauri::Builder::default()
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_fs::init())
        .plugin(tauri_plugin_http::init());

    #[cfg(desktop)]
    let builder = builder
        .plugin(tauri_plugin_shell::init())
        .invoke_handler(tauri::generate_handler![
            save_file_dialog,
            open_file_dialog,
            ai_http_request,
            check_local_server,
            launch_llama_server,
        ]);

    #[cfg(not(desktop))]
    let builder = builder.invoke_handler(tauri::generate_handler![
        save_file_dialog,
        open_file_dialog,
        ai_http_request,
        check_local_server,
    ]);

    builder
        .run(tauri::generate_context!())
        .expect("error while running langbuildX");
}
