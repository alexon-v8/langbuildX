use serde::Serialize;
use std::sync::{Arc, Mutex};

#[cfg(desktop)]
use std::io::{BufRead, BufReader};
#[cfg(desktop)]
use std::path::Path;
#[cfg(desktop)]
use std::process::{Child, Command, Stdio};

#[cfg(desktop)]
const MAX_RECENT_LOGS: usize = 200;

const SHELL_METACHARS: &[char] = &[';', '&', '|', '`', '$', '<', '>', '\n', '\r', '\0'];

#[derive(Debug, Clone, Serialize)]
pub struct LocalAiBinaries {
    pub litert_lm: bool,
    pub llama_server: bool,
    pub ollama: bool,
}

#[derive(Debug, Clone, Serialize)]
pub struct StartManagedLlamaResult {
    pub pid: u32,
    pub port: Option<u16>,
    pub status: String,
}

#[derive(Debug, Clone, Serialize)]
pub struct ManagedLlamaStatus {
    pub running: bool,
    pub pid: Option<u32>,
    pub port: Option<u16>,
    pub model_id: Option<String>,
    pub logs: Vec<String>,
}

#[derive(Default)]
struct ManagedChildState {
    #[cfg(desktop)]
    child: Option<Child>,
    pid: Option<u32>,
    port: Option<u16>,
    model_id: Option<String>,
    recent_logs: Vec<String>,
}

#[derive(Default)]
pub struct AiRuntimeManager {
    state: Arc<Mutex<ManagedChildState>>,
}

fn contains_shell_metachar(value: &str) -> bool {
    value.chars().any(|c| SHELL_METACHARS.contains(&c))
}

/// Strictly validate arguments destined for `llama-server`.
/// Only whitelists `-m`, `-hf`, `--port`, `-c`, and `-ngl` with bounded values
/// and rejects shell metacharacters.
pub fn validate_llama_args(args: &[String]) -> Result<Vec<String>, String> {
    let mut validated = Vec::with_capacity(args.len());
    let mut i = 0;

    while i < args.len() {
        let flag = args[i].as_str();
        match flag {
            "-m" | "-hf" | "--port" | "-c" | "-ngl" => {
                let Some(value) = args.get(i + 1) else {
                    return Err(format!("Flag '{flag}' requires a value."));
                };
                if value.is_empty() {
                    return Err(format!("Flag '{flag}' value cannot be empty."));
                }
                if contains_shell_metachar(value) {
                    return Err(format!(
                        "Flag '{flag}' value contains disallowed shell metacharacters."
                    ));
                }

                match flag {
                    "--port" => {
                        let port: u16 = value.parse().map_err(|_| {
                            format!("Invalid port '{value}': must be an integer in 1024..=65535.")
                        })?;
                        if port < 1024 {
                            return Err(format!(
                                "Port '{port}' out of allowed range (1024..=65535)."
                            ));
                        }
                    }
                    "-c" => {
                        let ctx: u32 = value.parse().map_err(|_| {
                            format!(
                                "Invalid context size '{value}': must be an integer in 256..=131072."
                            )
                        })?;
                        if !(256..=131072).contains(&ctx) {
                            return Err(format!(
                                "Context size '{ctx}' out of allowed range (256..=131072)."
                            ));
                        }
                    }
                    "-ngl" => {
                        let ngl: u32 = value.parse().map_err(|_| {
                            format!(
                                "Invalid GPU layer count '{value}': must be an integer in 0..=999."
                            )
                        })?;
                        if ngl > 999 {
                            return Err(format!(
                                "GPU layer count '{ngl}' out of allowed range (0..=999)."
                            ));
                        }
                    }
                    _ => {}
                }

                validated.push(flag.to_string());
                validated.push(value.to_string());
                i += 2;
            }
            _ => {
                return Err(format!("Disallowed or unknown flag: '{flag}'."));
            }
        }
    }

    Ok(validated)
}

/// Strictly validate arguments destined for `litert-lm`.
/// Only whitelists `-m`, `--model`, `--port`, `--backend`, and `--max-tokens`
/// with bounded values and rejects shell metacharacters.
pub fn validate_litert_args(args: &[String]) -> Result<Vec<String>, String> {
    let mut validated = Vec::with_capacity(args.len());
    let mut i = 0;

    while i < args.len() {
        let flag = args[i].as_str();
        match flag {
            "-m" | "--model" | "--port" | "--backend" | "--max-tokens" => {
                let Some(value) = args.get(i + 1) else {
                    return Err(format!("Flag '{flag}' requires a value."));
                };
                if value.is_empty() {
                    return Err(format!("Flag '{flag}' value cannot be empty."));
                }
                if contains_shell_metachar(value) {
                    return Err(format!(
                        "Flag '{flag}' value contains disallowed shell metacharacters."
                    ));
                }

                match flag {
                    "--port" => {
                        let port: u16 = value.parse().map_err(|_| {
                            format!("Invalid port '{value}': must be an integer in 1024..=65535.")
                        })?;
                        if port < 1024 {
                            return Err(format!(
                                "Port '{port}' out of allowed range (1024..=65535)."
                            ));
                        }
                    }
                    "--max-tokens" => {
                        let max_tokens: u32 = value.parse().map_err(|_| {
                            format!(
                                "Invalid max tokens '{value}': must be an integer in 1..=131072."
                            )
                        })?;
                        if !(1..=131072).contains(&max_tokens) {
                            return Err(format!(
                                "Max tokens '{max_tokens}' out of allowed range (1..=131072)."
                            ));
                        }
                    }
                    "--backend" => {
                        let lower = value.to_ascii_lowercase();
                        if !matches!(lower.as_str(), "cpu" | "gpu" | "npu" | "auto") {
                            return Err(format!(
                                "Invalid backend '{value}': must be one of cpu, gpu, npu, auto."
                            ));
                        }
                    }
                    _ => {}
                }

                validated.push(flag.to_string());
                validated.push(value.to_string());
                i += 2;
            }
            _ => {
                return Err(format!("Disallowed or unknown flag: '{flag}'."));
            }
        }
    }

    Ok(validated)
}

#[cfg(desktop)]
fn extract_flag_value<'a>(args: &'a [String], flag: &str) -> Option<&'a str> {
    let mut i = 0;
    while i + 1 < args.len() {
        if args[i] == flag {
            return Some(args[i + 1].as_str());
        }
        i += 2;
    }
    None
}

#[cfg(desktop)]
fn is_executable_file(path: &Path) -> bool {
    if !path.is_file() {
        return false;
    }
    #[cfg(unix)]
    {
        use std::os::unix::fs::PermissionsExt;
        if let Ok(meta) = std::fs::metadata(path) {
            return meta.permissions().mode() & 0o111 != 0;
        }
        false
    }
    #[cfg(not(unix))]
    {
        true
    }
}

#[cfg(desktop)]
fn find_binary_on_path(binary_name: &str) -> bool {
    let Some(path_var) = std::env::var_os("PATH") else {
        return false;
    };

    #[cfg(windows)]
    let candidates: Vec<String> = {
        let mut names = vec![binary_name.to_string()];
        if let Some(pathext) = std::env::var_os("PATHEXT") {
            for ext in pathext.to_string_lossy().split(';') {
                let ext = ext.trim();
                if !ext.is_empty() {
                    names.push(format!("{binary_name}{ext}"));
                }
            }
        } else {
            names.push(format!("{binary_name}.exe"));
        }
        names
    };

    #[cfg(not(windows))]
    let candidates = vec![binary_name.to_string()];

    for dir in std::env::split_paths(&path_var) {
        for candidate in &candidates {
            if is_executable_file(&dir.join(candidate)) {
                return true;
            }
        }
    }
    false
}

#[cfg(desktop)]
fn push_log_line(state: &mut ManagedChildState, expected_pid: u32, prefix: &str, line: String) {
    if state.pid != Some(expected_pid) {
        return;
    }
    state.recent_logs.push(format!("[{prefix}] {line}"));
    if state.recent_logs.len() > MAX_RECENT_LOGS {
        let drain_count = state.recent_logs.len() - MAX_RECENT_LOGS;
        state.recent_logs.drain(0..drain_count);
    }
}

#[cfg(desktop)]
fn stop_locked(state: &mut ManagedChildState) -> bool {
    let had_child = state.child.is_some();
    if let Some(mut child) = state.child.take() {
        let _ = child.kill();
        let _ = child.wait();
    }
    state.pid = None;
    state.port = None;
    state.model_id = None;
    had_child
}

impl AiRuntimeManager {
    /// Cleanly terminate any tracked child process on application exit.
    /// Idempotent when no child is running.
    pub fn shutdown(&self) {
        #[cfg(desktop)]
        if let Ok(mut guard) = self.state.lock() {
            let _ = stop_locked(&mut guard);
        }
    }
}

#[tauri::command]
pub fn detect_local_ai_binaries() -> LocalAiBinaries {
    #[cfg(desktop)]
    {
        LocalAiBinaries {
            litert_lm: find_binary_on_path("litert-lm"),
            llama_server: find_binary_on_path("llama-server"),
            ollama: find_binary_on_path("ollama"),
        }
    }
    #[cfg(not(desktop))]
    {
        LocalAiBinaries {
            litert_lm: false,
            llama_server: false,
            ollama: false,
        }
    }
}

#[tauri::command]
pub fn start_managed_backend(
    backend: String,
    args: Vec<String>,
    state: tauri::State<'_, AiRuntimeManager>,
) -> Result<StartManagedLlamaResult, String> {
    let (binary_name, validated) = match backend.trim() {
        "llama-server" => ("llama-server", validate_llama_args(&args)?),
        "litert-lm" => ("litert-lm", validate_litert_args(&args)?),
        other => {
            return Err(format!(
                "Unsupported managed backend '{other}': expected 'llama-server' or 'litert-lm'."
            ));
        }
    };

    #[cfg(desktop)]
    {
        let port = extract_flag_value(&validated, "--port").and_then(|v| v.parse::<u16>().ok());
        let model_id = extract_flag_value(&validated, "-hf")
            .or_else(|| extract_flag_value(&validated, "--model"))
            .or_else(|| extract_flag_value(&validated, "-m"))
            .map(ToOwned::to_owned);

        // Ensure any previously tracked child is cleanly terminated first.
        {
            let mut guard = state
                .state
                .lock()
                .map_err(|_| "AI runtime state lock poisoned.".to_string())?;
            let _ = stop_locked(&mut guard);
            guard.recent_logs.clear();
        }

        let mut child = Command::new(binary_name)
            .args(&validated)
            .stdout(Stdio::piped())
            .stderr(Stdio::piped())
            .spawn()
            .map_err(|e| format!("Failed to start {binary_name}: {e}"))?;

        let pid = child.id();
        let stdout = child.stdout.take();
        let stderr = child.stderr.take();

        {
            let mut guard = state
                .state
                .lock()
                .map_err(|_| {
                    let _ = child.kill();
                    let _ = child.wait();
                    "AI runtime state lock poisoned.".to_string()
                })?;
            guard.child = Some(child);
            guard.pid = Some(pid);
            guard.port = port;
            guard.model_id = model_id;
        }

        if let Some(out) = stdout {
            let state_arc = Arc::clone(&state.state);
            std::thread::spawn(move || {
                let reader = BufReader::new(out);
                for line in reader.lines().map_while(Result::ok) {
                    if let Ok(mut guard) = state_arc.lock() {
                        push_log_line(&mut guard, pid, "stdout", line);
                    }
                }
            });
        }

        if let Some(err) = stderr {
            let state_arc = Arc::clone(&state.state);
            std::thread::spawn(move || {
                let reader = BufReader::new(err);
                for line in reader.lines().map_while(Result::ok) {
                    if let Ok(mut guard) = state_arc.lock() {
                        push_log_line(&mut guard, pid, "stderr", line);
                    }
                }
            });
        }

        Ok(StartManagedLlamaResult {
            pid,
            port,
            status: "starting".to_string(),
        })
    }

    #[cfg(not(desktop))]
    {
        let _ = (binary_name, validated, state);
        Err(format!(
            "Managed local {backend} runtime is only supported on desktop platforms."
        ))
    }
}

#[tauri::command]
pub fn start_managed_llama(
    args: Vec<String>,
    state: tauri::State<'_, AiRuntimeManager>,
) -> Result<StartManagedLlamaResult, String> {
    start_managed_backend("llama-server".to_string(), args, state)
}

#[tauri::command]
pub fn stop_managed_llama(state: tauri::State<'_, AiRuntimeManager>) -> Result<bool, String> {
    #[cfg(desktop)]
    {
        let mut guard = state
            .state
            .lock()
            .map_err(|_| "AI runtime state lock poisoned.".to_string())?;
        Ok(stop_locked(&mut guard))
    }

    #[cfg(not(desktop))]
    {
        let _ = state;
        Ok(false)
    }
}

#[tauri::command]
pub fn get_managed_llama_status(
    state: tauri::State<'_, AiRuntimeManager>,
) -> Result<ManagedLlamaStatus, String> {
    #[cfg(desktop)]
    {
        let mut guard = state
            .state
            .lock()
            .map_err(|_| "AI runtime state lock poisoned.".to_string())?;

        let running = if let Some(child) = guard.child.as_mut() {
            match child.try_wait() {
                Ok(None) => true,
                Ok(Some(_)) | Err(_) => {
                    guard.child = None;
                    guard.pid = None;
                    false
                }
            }
        } else {
            false
        };

        Ok(ManagedLlamaStatus {
            running,
            pid: guard.pid,
            port: guard.port,
            model_id: guard.model_id.clone(),
            logs: guard.recent_logs.clone(),
        })
    }

    #[cfg(not(desktop))]
    {
        let _ = state;
        Ok(ManagedLlamaStatus {
            running: false,
            pid: None,
            port: None,
            model_id: None,
            logs: Vec::new(),
        })
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn s(items: &[&str]) -> Vec<String> {
        items.iter().map(|x| x.to_string()).collect()
    }

    #[test]
    fn validate_accepts_valid_args() {
        let args = s(&[
            "-hf",
            "ggml-org/gemma-4-E2B-GGUF",
            "--port",
            "8080",
            "-c",
            "4096",
            "-ngl",
            "0",
        ]);
        let res = validate_llama_args(&args);
        assert_eq!(res.unwrap(), args);
    }

    #[test]
    fn validate_rejects_unknown_flags() {
        assert!(validate_llama_args(&s(&["--exec", "id"])).is_err());
        assert!(validate_llama_args(&s(&["--evil", "1"])).is_err());
    }

    #[test]
    fn validate_rejects_shell_metacharacters() {
        assert!(validate_llama_args(&s(&["-m", "foo; rm -rf /"])).is_err());
        assert!(validate_llama_args(&s(&["-hf", "$(whoami)"])).is_err());
        assert!(validate_llama_args(&s(&["-m", "a|b"])).is_err());
    }

    #[test]
    fn validate_rejects_out_of_range_port() {
        assert!(validate_llama_args(&s(&["--port", "80"])).is_err());
        assert!(validate_llama_args(&s(&["--port", "99999"])).is_err());
    }

    #[test]
    fn shutdown_is_idempotent_when_no_child_running() {
        let mgr = AiRuntimeManager::default();
        mgr.shutdown();
        mgr.shutdown();
    }

    #[test]
    fn validate_litert_accepts_valid_args() {
        let args = s(&[
            "--model",
            "gemma-4-E2B.litertlm",
            "--port",
            "8081",
            "--backend",
            "gpu",
            "--max-tokens",
            "4096",
        ]);
        let res = validate_litert_args(&args);
        assert_eq!(res.unwrap(), args);
    }

    #[test]
    fn validate_litert_rejects_unknown_flags() {
        assert!(validate_litert_args(&s(&["--exec", "id"])).is_err());
        assert!(validate_litert_args(&s(&["-hf", "repo"])).is_err());
    }

    #[test]
    fn validate_litert_rejects_shell_metacharacters() {
        assert!(validate_litert_args(&s(&["-m", "foo; rm -rf /"])).is_err());
        assert!(validate_litert_args(&s(&["--model", "$(whoami)"])).is_err());
        assert!(validate_litert_args(&s(&["--model", "a|b"])).is_err());
    }

    #[test]
    fn validate_litert_rejects_out_of_range_port() {
        assert!(validate_litert_args(&s(&["--port", "80"])).is_err());
        assert!(validate_litert_args(&s(&["--port", "99999"])).is_err());
    }
}
