#!/usr/bin/env python3
"""Local HTTP/SSE bridge connecting LangBuildX to the Google Antigravity Python SDK.

Usage:
    python3 scripts/antigravity-forge-bridge.py

Environment variables:
    HOST            Bind address (default: 127.0.0.1)
    PORT            Bind port    (default: 8787)
    GEMINI_API_KEY  API key for hosted Gemini models (or use Vertex AI / local LiteRT)
    AGY_MODEL       Optional model override for LocalAgentConfig

Endpoints:
    GET  /health    Returns { "ok": true, "sdk": "google-antigravity", "skills": [...] }
    POST /forge     Streams Server-Sent Events (text/event-stream) matching the
                    unified LangBuildX Forge Agent event protocol.
    OPTIONS /*      CORS preflight for localhost, GitHub Pages, and Tauri origins.

Install the SDK when ready to run real forge sessions:
    pip install google-antigravity
"""

from __future__ import annotations

import asyncio
import importlib.util
import json
import os
import re
import signal
import sys
import threading
from http import HTTPStatus
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from typing import Any

REPO_ROOT = Path(__file__).resolve().parent.parent
SKILLS_DIR = REPO_ROOT / "skills"
SDK_PACKAGE_NAME = "google-antigravity"
SDK_MODULE_NAME = "google.antigravity"

DEFAULT_HOST = os.environ.get("HOST", "127.0.0.1")
DEFAULT_PORT = int(os.environ.get("PORT", "8787"))

INSTALL_HINT = (
    "Google Antigravity Python SDK is not installed. "
    "Install it with `pip install google-antigravity`, set GEMINI_API_KEY "
    "(or configure Vertex AI / local LiteRT), and restart this bridge."
)

ALLOWED_ORIGIN_PATTERNS = (
    re.compile(r"^http://localhost(?::\d+)?$"),
    re.compile(r"^http://127\.0\.0\.1(?::\d+)?$"),
    re.compile(r"^https://localhost(?::\d+)?$"),
    re.compile(r"^https://127\.0\.0\.1(?::\d+)?$"),
    re.compile(r"^https://[a-zA-Z0-9-]+\.github\.io$"),
    re.compile(r"^tauri://localhost$"),
    re.compile(r"^https?://tauri\.localhost$"),
)

SYSTEM_INSTRUCTIONS = """\
You are the LangBuildX Language Forge Agent running over the local Google Antigravity SDK bridge.
Your job is to design, implement, verify, and refine custom domain-specific programming languages
inside an isolated virtual workspace using the provided tools and the Agent Skills in `skills/`.

Workflow:
1. Call `load_skill` for relevant skills before writing code (e.g. `requirements-architect`,
   `compiler-engineer`, `domain-runtime-builder`, `ide-integrator`, `qa-verifier`).
2. If the user's request is genuinely ambiguous, call `ask_clarification` once with concise options.
3. Inspect existing files with `list_files` and `read_file` when evolving an existing language.
4. Write all language bundle files (`language.manifest.json`, `lang/compiler.js`, `lang/runtime.js`,
   `tests.json`, and entry program `main.<ext>`) using `write_files`.
5. Call `compile_and_test` to validate bundle structure and syntax before finishing.
6. Only call `complete_forge` once the bundle passes validation, summarizing the language and files.
"""


def is_sdk_installed() -> bool:
    """Return True if the `google.antigravity` package is importable."""
    try:
        return importlib.util.find_spec("google.antigravity") is not None
    except (ImportError, ModuleNotFoundError, ValueError):
        return False


def parse_frontmatter(text: str) -> tuple[dict[str, str], str]:
    """Parse minimal YAML frontmatter (key: value) from a SKILL.md string."""
    meta: dict[str, str] = {}
    if not text.startswith("---"):
        return meta, text
    parts = text.split("---", 2)
    if len(parts) < 3:
        return meta, text
    raw_frontmatter, body = parts[1], parts[2].lstrip("\r\n")
    for line in raw_frontmatter.splitlines():
        line = line.strip()
        if not line or line.startswith("#") or ":" not in line:
            continue
        key, value = line.split(":", 1)
        meta[key.strip()] = value.strip().strip('"').strip("'")
    return meta, body


def discover_skills(skills_dir: Path = SKILLS_DIR) -> list[dict[str, Any]]:
    """Dynamically load metadata for all `skills/<name>/SKILL.md` files."""
    if not skills_dir.is_dir():
        return []

    skills: list[dict[str, Any]] = []
    for entry in sorted(skills_dir.iterdir()):
        if not entry.is_dir():
            continue
        skill_md = entry / "SKILL.md"
        if not skill_md.is_file():
            continue
        try:
            content = skill_md.read_text(encoding="utf-8")
        except OSError:
            continue
        meta, body = parse_frontmatter(content)
        preview = " ".join(body.split())[:180]
        skills.append(
            {
                "name": meta.get("name") or entry.name,
                "folder": entry.name,
                "description": meta.get("description", ""),
                "path": str(skill_md),
                "preview": preview,
                "content": content,
            }
        )
    return skills


def is_origin_allowed(origin: str | None) -> bool:
    """Allow localhost, GitHub Pages, and Tauri desktop origins."""
    if not origin:
        return False
    return any(pattern.match(origin) for pattern in ALLOWED_ORIGIN_PATTERNS)


def format_sse_event(payload: dict[str, Any]) -> bytes:
    """Serialize a JSON event payload as a single SSE frame."""
    return f"data: {json.dumps(payload, ensure_ascii=False)}\n\n".encode("utf-8")


def validate_staging_bundle(files: dict[str, str]) -> dict[str, Any]:
    """Run lightweight structural validation on staged language files."""
    required = ("language.manifest.json", "lang/compiler.js", "lang/runtime.js")
    passed = 0
    total = len(required) + 1
    issues: list[str] = []

    for rel_path in required:
        if rel_path in files and isinstance(files[rel_path], str) and files[rel_path].strip():
            passed += 1
        else:
            issues.append(f"Missing or empty required file: {rel_path}")

    manifest_raw = files.get("language.manifest.json", "")
    if manifest_raw:
        try:
            parsed = json.loads(manifest_raw)
            if isinstance(parsed, dict) and parsed.get("name"):
                passed += 1
            else:
                issues.append("language.manifest.json must be a JSON object with a 'name' field")
        except json.JSONDecodeError as exc:
            issues.append(f"Invalid JSON in language.manifest.json: {exc}")
    else:
        issues.append("Cannot parse language.manifest.json (file missing)")

    ok = passed == total and not issues
    summary = (
        f"Validated {passed}/{total} bundle checks successfully."
        if ok
        else f"Validation found {len(issues)} issue(s): " + "; ".join(issues)
    )
    return {"ok": ok, "passed": passed, "total": total, "summary": summary, "issues": issues}


async def run_antigravity_forge(
    request_data: dict[str, Any],
    emit: Any,
    disconnect_event: threading.Event,
) -> None:
    """Execute a live forge session using the Google Antigravity Python SDK."""
    from google.antigravity import Agent, AntigravityCancelledError, LocalAgentConfig

    prompt = str(request_data.get("prompt") or "").strip()
    if not prompt:
        emit({"type": "error", "message": "Request body must include a non-empty 'prompt'."})
        return

    initial_files = request_data.get("files") or {}
    staging_files: dict[str, str] = (
        {str(k): str(v) for k, v in initial_files.items() if isinstance(k, str)}
        if isinstance(initial_files, dict)
        else {}
    )
    skills = discover_skills(SKILLS_DIR)
    skills_by_name = {s["name"]: s for s in skills}
    skills_by_folder = {s["folder"]: s for s in skills}
    final_result: dict[str, Any] = {}

    def load_skill(name: str) -> str:
        """Load the full SKILL.md instructions for a LangBuildX forge skill."""
        skill = skills_by_name.get(name) or skills_by_folder.get(name)
        if not skill:
            available = ", ".join(s["name"] for s in skills) or "(none found)"
            return f"Skill '{name}' not found. Available skills: {available}"
        emit(
            {
                "type": "skill_loaded",
                "name": skill["name"],
                "preview": skill["preview"],
            }
        )
        return skill["content"]

    def list_files() -> list[str]:
        """List all file paths currently present in the isolated staging workspace."""
        return sorted(staging_files.keys())

    def read_file(path: str) -> str:
        """Read a file from the isolated staging workspace."""
        if path not in staging_files:
            return f"File not found: {path}"
        return staging_files[path]

    def write_files(files_json: str) -> str:
        """Write one or more files into the isolated staging workspace.

        Args:
            files_json: JSON object mapping relative file paths to string file contents.
        """
        try:
            payload = json.loads(files_json)
        except json.JSONDecodeError as exc:
            return f"Invalid JSON for write_files: {exc}"
        if not isinstance(payload, dict):
            return "write_files expects a JSON object of { path: content }."
        written: list[str] = []
        for path, content in payload.items():
            clean_path = str(path).lstrip("/")
            if not clean_path or ".." in Path(clean_path).parts:
                continue
            text = content if isinstance(content, str) else json.dumps(content, indent=2)
            staging_files[clean_path] = text
            written.append(clean_path)
            emit({"type": "file_written", "path": clean_path, "size": len(text.encode("utf-8"))})
        return f"Wrote {len(written)} file(s): {', '.join(written)}"

    def compile_and_test() -> str:
        """Validate the staged language bundle structure and manifest JSON."""
        result = validate_staging_bundle(staging_files)
        emit(
            {
                "type": "test_result",
                "ok": result["ok"],
                "passed": result["passed"],
                "total": result["total"],
                "summary": result["summary"],
            }
        )
        return json.dumps(result)

    def ask_clarification(questions_json: str) -> str:
        """Emit clarification questions to the client UI and continue with best defaults.

        Args:
            questions_json: JSON array of question objects or strings.
        """
        try:
            questions = json.loads(questions_json)
            if not isinstance(questions, list):
                questions = [questions]
        except json.JSONDecodeError:
            questions = [questions_json]
        emit({"type": "clarification", "questions": questions})
        return (
            "Clarification questions forwarded to the user. "
            "Proceed with sensible, documented defaults in this non-blocking SSE stream."
        )

    def complete_forge(summary: str, explanation: str = "") -> str:
        """Finalize the forge run after compile_and_test succeeds."""
        validation = validate_staging_bundle(staging_files)
        if not validation["ok"]:
            emit(
                {
                    "type": "test_result",
                    "ok": False,
                    "passed": validation["passed"],
                    "total": validation["total"],
                    "summary": validation["summary"],
                }
            )
            return f"Cannot complete forge yet: {validation['summary']}"
        final_result.update(
            {
                "ok": True,
                "summary": summary,
                "explanation": explanation or summary,
                "files": dict(staging_files),
            }
        )
        return "Forge completed and accepted."

    emit(
        {
            "type": "status",
            "stage": "init",
            "message": f"Starting Google Antigravity SDK agent ({len(skills)} skill(s) discovered).",
        }
    )

    config_kwargs: dict[str, Any] = {
        "tools": [
            load_skill,
            list_files,
            read_file,
            write_files,
            compile_and_test,
            ask_clarification,
            complete_forge,
        ],
        "system_instructions": SYSTEM_INSTRUCTIONS,
    }
    if SKILLS_DIR.is_dir():
        config_kwargs["skills_paths"] = [str(SKILLS_DIR)]
    model_override = request_data.get("model") or os.environ.get("AGY_MODEL")
    if model_override:
        config_kwargs["model"] = str(model_override)

    config = LocalAgentConfig(**config_kwargs)

    workspace_note = (
        f"Existing workspace files: {', '.join(sorted(staging_files.keys()))}"
        if staging_files
        else "The workspace is currently empty (blank slate)."
    )
    full_prompt = f"{workspace_note}\n\nUser request:\n{prompt}"

    async with Agent(config) as agent:
        response = await agent.chat(full_prompt)

        async def watch_disconnect() -> None:
            while not disconnect_event.is_set():
                await asyncio.sleep(0.2)
            await response.cancel()

        watcher = asyncio.create_task(watch_disconnect())
        accumulated_text: list[str] = []
        try:
            async for token in response:
                if disconnect_event.is_set():
                    await response.cancel()
                    break
                text = str(token)
                accumulated_text.append(text)
                emit({"type": "token", "text": text})
        except AntigravityCancelledError:
            return
        finally:
            watcher.cancel()
            try:
                await watcher
            except (asyncio.CancelledError, Exception):
                pass

    if disconnect_event.is_set():
        return

    if final_result:
        emit({"type": "complete", **final_result})
    else:
        validation = validate_staging_bundle(staging_files)
        emit(
            {
                "type": "complete",
                "ok": validation["ok"],
                "summary": validation["summary"],
                "files": dict(staging_files),
                "explanation": "".join(accumulated_text).strip() or validation["summary"],
            }
        )


class ForgeBridgeHandler(BaseHTTPRequestHandler):
    """HTTP request handler exposing /health and SSE /forge endpoints."""

    protocol_version = "HTTP/1.1"

    def log_message(self, format: str, *args: Any) -> None:
        sys.stderr.write(f"[antigravity-bridge] {self.address_string()} - {format % args}\n")

    def _apply_cors_headers(self) -> None:
        origin = self.headers.get("Origin")
        if is_origin_allowed(origin):
            self.send_header("Access-Control-Allow-Origin", origin)
            self.send_header("Vary", "Origin")
        elif not origin:
            self.send_header("Access-Control-Allow-Origin", "*")
        self.send_header("Access-Control-Allow-Methods", "GET, POST, OPTIONS")
        self.send_header("Access-Control-Allow-Headers", "Content-Type, Authorization, X-Requested-With")
        self.send_header("Access-Control-Max-Age", "600")

    def _send_json(self, status: int, body: dict[str, Any]) -> None:
        raw = json.dumps(body, ensure_ascii=False).encode("utf-8")
        self.send_response(status)
        self._apply_cors_headers()
        self.send_header("Content-Type", "application/json; charset=utf-8")
        self.send_header("Content-Length", str(len(raw)))
        self.end_headers()
        self.wfile.write(raw)

    def do_OPTIONS(self) -> None:  # noqa: N802
        self.send_response(HTTPStatus.NO_CONTENT)
        self._apply_cors_headers()
        self.send_header("Content-Length", "0")
        self.end_headers()

    def do_GET(self) -> None:  # noqa: N802
        path = self.path.split("?", 1)[0]
        if path == "/health":
            skills = discover_skills(SKILLS_DIR)
            self._send_json(
                HTTPStatus.OK,
                {
                    "ok": True,
                    "sdk": SDK_PACKAGE_NAME,
                    "sdkInstalled": is_sdk_installed(),
                    "skills": [
                        {
                            "name": s["name"],
                            "description": s["description"],
                        }
                        for s in skills
                    ],
                },
            )
            return
        self._send_json(HTTPStatus.NOT_FOUND, {"ok": False, "error": f"Unknown route: {path}"})

    def do_POST(self) -> None:  # noqa: N802
        path = self.path.split("?", 1)[0]
        if path != "/forge":
            self._send_json(HTTPStatus.NOT_FOUND, {"ok": False, "error": f"Unknown route: {path}"})
            return

        content_length = int(self.headers.get("Content-Length") or "0")
        raw_body = self.rfile.read(content_length) if content_length > 0 else b"{}"
        try:
            request_data = json.loads(raw_body.decode("utf-8"))
        except (UnicodeDecodeError, json.JSONDecodeError) as exc:
            self._send_json(HTTPStatus.BAD_REQUEST, {"ok": False, "error": f"Invalid JSON body: {exc}"})
            return

        if not isinstance(request_data, dict):
            self._send_json(HTTPStatus.BAD_REQUEST, {"ok": False, "error": "JSON body must be an object."})
            return

        # Start SSE stream
        self.send_response(HTTPStatus.OK)
        self._apply_cors_headers()
        self.send_header("Content-Type", "text/event-stream; charset=utf-8")
        self.send_header("Cache-Control", "no-cache, no-transform")
        self.send_header("Connection", "close")
        self.send_header("X-Accel-Buffering", "no")
        self.end_headers()

        disconnect_event = threading.Event()
        write_lock = threading.Lock()

        def emit(event: dict[str, Any]) -> None:
            if disconnect_event.is_set():
                return
            frame = format_sse_event(event)
            with write_lock:
                try:
                    self.wfile.write(frame)
                    self.wfile.flush()
                except (BrokenPipeError, ConnectionResetError, OSError):
                    disconnect_event.set()

        if not is_sdk_installed():
            emit(
                {
                    "type": "status",
                    "stage": "preflight",
                    "message": "Checking Google Antigravity Python SDK availability...",
                }
            )
            emit({"type": "error", "message": INSTALL_HINT})
            return

        try:
            asyncio.run(run_antigravity_forge(request_data, emit, disconnect_event))
        except Exception as exc:
            emit({"type": "error", "message": f"Antigravity forge error: {exc}"})


def main() -> int:
    host = DEFAULT_HOST
    port = DEFAULT_PORT
    skills = discover_skills(SKILLS_DIR)
    sdk_ready = is_sdk_installed()

    server = ThreadingHTTPServer((host, port), ForgeBridgeHandler)

    def _shutdown(_signum: int, _frame: Any) -> None:
        sys.stderr.write("\n[antigravity-bridge] Shutting down...\n")
        threading.Thread(target=server.shutdown, daemon=True).start()

    signal.signal(signal.SIGINT, _shutdown)
    signal.signal(signal.SIGTERM, _shutdown)

    print(f"LangBuildX Google Antigravity Bridge listening on http://{host}:{port}")
    print(f"  GET  http://{host}:{port}/health")
    print(f"  POST http://{host}:{port}/forge  (SSE text/event-stream)")
    print(f"  Skills directory: {SKILLS_DIR} ({len(skills)} skill(s) discovered)")
    if sdk_ready:
        print(f"  SDK status: {SDK_PACKAGE_NAME} is installed.")
    else:
        print(f"  SDK status: NOT installed.")
        print(f"  Install hint: pip install {SDK_PACKAGE_NAME}")
    print()

    try:
        server.serve_forever()
    finally:
        server.server_close()
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
