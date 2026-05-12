from __future__ import annotations

import argparse
import base64
import binascii
import csv
import datetime as dt
import io
import logging
import os
import re
import sys
import threading
import time
import uuid
import webbrowser
import zipfile
from pathlib import Path
from typing import Any

from flask import Flask, Response, abort, jsonify, request, send_file
from werkzeug.serving import make_server

from app.code_registry import CodeRegistry, default_registry_path
from app.label_services import (
    _parse_size,
    _pick_first,
    _to_int,
    generate_code128_png,
    generate_qrcode_png,
)
from app.pdf_export import LAYOUTS, PDFExportError, build_a4_pdf
from app.pdf_export_job import PdfExportJobStore

LOGGER = logging.getLogger("qrcode-tool")

FRONTEND_TEMPLATE_FILES = [
    Path("app/templates/index.html"),
    Path("templates/index.html"),
]

MINI_FRONTEND_TEMPLATE_FILES = [
    Path("app/templates/mini_label.html"),
    Path("templates/mini_label.html"),
]

PREFERRED_HTML_FILES = [
    "双击运行直接使用.html",
    "index_v3.0.html",
    "index_v2.0.html",
    "index_v1.0.html",
]

HTML_REWRITES = (
    (re.compile(r"https://bwipjs-api\.metafloor\.com/\?"), "/api/barcode?"),
    (re.compile(r"https://api\.qrserver\.com/v1/create-qr-code/\?"), "/api/qrcode?"),
)

IMPORT_HEADERS_BY_MODE: dict[str, list[str]] = {
    "box": [
        "BOX ID",
        "P/N",
        "QTY",
        "MPN (QVL)",
        "Maker",
        "4L",
        "MITAC P/N description",
    ],
    "p2": [
        "P2",
        "PN",
        "QTY",
        "MPN (QVL)",
        "DATE",
        "Lot No.",
        "Manufacturer",
        "4L",
        "REF",
    ],
    "mini": [
        "PN",
        "QTY",
        "MPN (QVL)",
    ],
}


class ServerController:
    """
    Manage lifecycle hooks for the local web server.

    - Allows explicit shutdown from the web page.
    - Auto-shuts down after browser inactivity to avoid background zombie processes.
    """

    def __init__(
        self,
        *,
        idle_timeout_seconds: int = 120,
        startup_grace_seconds: int = 90,
        enable_idle_shutdown: bool = False,
    ) -> None:
        now = time.time()
        self._lock = threading.Lock()
        self._server = None
        self._started_at = now
        self._last_heartbeat = now
        self._idle_timeout_seconds = max(30, int(idle_timeout_seconds))
        self._startup_grace_seconds = max(15, int(startup_grace_seconds))
        self._enable_idle_shutdown = bool(enable_idle_shutdown)
        self._shutdown_requested = False

    def attach_server(self, server) -> None:
        now = time.time()
        with self._lock:
            self._server = server
            self._started_at = now
            self._last_heartbeat = now

    def set_idle_shutdown_enabled(self, enabled: bool) -> None:
        with self._lock:
            self._enable_idle_shutdown = bool(enabled)

    def note_heartbeat(self, client_id: str = "") -> None:
        del client_id  # reserved for future per-client tracking
        with self._lock:
            self._last_heartbeat = time.time()

    def should_idle_shutdown(self, now_ts: float | None = None) -> bool:
        now = now_ts or time.time()
        with self._lock:
            if not self._enable_idle_shutdown or self._shutdown_requested:
                return False
            if (now - self._started_at) < self._startup_grace_seconds:
                return False
            return (now - self._last_heartbeat) > self._idle_timeout_seconds

    def request_shutdown(self, reason: str = "manual") -> bool:
        with self._lock:
            if self._shutdown_requested:
                return False
            server = self._server
            if server is None:
                return False
            self._shutdown_requested = True

        LOGGER.info("Shutting down server (%s)", reason)
        server.shutdown()
        return True


def project_root() -> Path:
    bundle_root = getattr(sys, "_MEIPASS", None)
    if bundle_root:
        return Path(bundle_root).resolve()
    return Path(__file__).resolve().parent.parent


def default_frontend_file() -> Path:
    root = project_root()
    for rel in FRONTEND_TEMPLATE_FILES:
        candidate = root / rel
        if candidate.is_file():
            return candidate

    files = available_html_files()
    if files:
        return files[0]
    raise FileNotFoundError("No HTML frontend file found in the project root.")


def mini_frontend_file() -> Path:
    root = project_root()
    for rel in MINI_FRONTEND_TEMPLATE_FILES:
        candidate = root / rel
        if candidate.is_file():
            return candidate
    raise FileNotFoundError("No mini label HTML frontend file found in the project root.")


def available_html_files() -> list[Path]:
    root = project_root()
    found = [root / name for name in PREFERRED_HTML_FILES if (root / name).is_file()]
    if found:
        return found
    return sorted(root.glob("*.html"))


def _rewrite_frontend_html(text: str) -> str:
    rewritten = text
    for pattern, replacement in HTML_REWRITES:
        rewritten = pattern.sub(replacement, rewritten)
    return rewritten


def _render_html_file(path: Path) -> Response:
    html = path.read_text(encoding="utf-8")
    html = _rewrite_frontend_html(html)
    return Response(html, mimetype="text/html; charset=utf-8")


def _json_or_form_payload() -> dict[str, Any]:
    payload: dict[str, Any] = {}
    payload.update(request.args.to_dict(flat=True))
    payload.update(request.form.to_dict(flat=True))

    json_body = request.get_json(silent=True)
    if isinstance(json_body, dict):
        payload.update(json_body)
    return payload


def _decode_base64_data_url(data: str) -> bytes:
    text = data.strip()
    if not text:
        return b""
    if text.startswith("data:") and "," in text:
        text = text.split(",", 1)[1]
    text = text.strip()
    if not text:
        return b""
    text += "=" * (-len(text) % 4)
    try:
        return base64.b64decode(text, validate=False)
    except (ValueError, binascii.Error):
        return b""


def _normalize_import_header(text: str) -> str:
    return re.sub(r"\s+", "", (text or "").strip()).casefold()


def _normalize_import_cell(value: Any) -> str:
    if value is None:
        return ""
    if isinstance(value, bool):
        return "TRUE" if value else "FALSE"
    if isinstance(value, dt.datetime):
        return value.strftime("%Y-%m-%d %H:%M:%S")
    if isinstance(value, dt.date):
        return value.strftime("%Y-%m-%d")
    if isinstance(value, int):
        return str(value)
    if isinstance(value, float):
        if value.is_integer():
            return str(int(value))
        return format(value, "g")
    if isinstance(value, bytes):
        try:
            return value.decode("utf-8").strip()
        except UnicodeDecodeError:
            return value.decode("latin1", errors="ignore").strip()
    return str(value).strip()


def _parse_csv_rows(raw: bytes) -> list[list[Any]]:
    text = ""
    for encoding in ("utf-8-sig", "gb18030", "latin1"):
        try:
            text = raw.decode(encoding)
            break
        except UnicodeDecodeError:
            continue
    reader = csv.reader(io.StringIO(text))
    return [list(row) for row in reader]


def _parse_xlsx_rows(raw: bytes) -> list[list[Any]]:
    try:
        from openpyxl import load_workbook
    except ImportError as exc:  # pragma: no cover - dependency should exist in packaged builds
        raise RuntimeError("缺少 openpyxl 依赖，无法读取 xlsx/xlsm 文件。") from exc

    workbook = load_workbook(io.BytesIO(raw), read_only=True, data_only=True)
    try:
        sheet = workbook.worksheets[0]
        return [list(row) for row in sheet.iter_rows(values_only=True)]
    finally:
        workbook.close()


def _parse_xls_rows(raw: bytes) -> list[list[Any]]:
    try:
        import xlrd
    except ImportError as exc:  # pragma: no cover - dependency should exist in packaged builds
        raise RuntimeError("缺少 xlrd 依赖，无法读取 xls 文件。") from exc

    workbook = xlrd.open_workbook(file_contents=raw)
    sheet = workbook.sheet_by_index(0)
    return [sheet.row_values(idx) for idx in range(sheet.nrows)]


def _load_import_rows(filename: str, payload: bytes) -> list[list[Any]]:
    suffix = Path(filename or "").suffix.lower()
    if suffix == ".csv":
        return _parse_csv_rows(payload)
    if suffix in {".xlsx", ".xlsm"}:
        return _parse_xlsx_rows(payload)
    if suffix == ".xls":
        return _parse_xls_rows(payload)
    raise ValueError("仅支持导入 .xlsx / .xls / .xlsm / .csv 文件。")


def _safe_png_filename(name: str, index: int) -> str:
    cleaned = re.sub(r"[^\w\-.()\u4e00-\u9fff]+", "_", name.strip())
    cleaned = cleaned.strip("._ ")
    if not cleaned:
        cleaned = f"label-{index:03d}"
    if not cleaned.lower().endswith(".png"):
        cleaned = f"{cleaned}.png"
    return cleaned


class ExportZipSession:
    def __init__(self) -> None:
        self._lock = threading.Lock()
        self._zip_buffer = io.BytesIO()
        self._zip_file = zipfile.ZipFile(self._zip_buffer, mode="w", compression=zipfile.ZIP_DEFLATED)
        self._seen_names: set[str] = set()
        self._written = 0
        self.created_at = time.time()
        self.last_touched = self.created_at
        self.closed = False

    @property
    def written(self) -> int:
        return self._written

    def append_file(self, filename: str, content: bytes) -> bool:
        if not content:
            return False

        with self._lock:
            if self.closed:
                return False
            self.last_touched = time.time()

            safe_name = _safe_png_filename(filename, self._written + 1)
            if safe_name in self._seen_names:
                stem = safe_name[:-4]
                suffix = 1
                while f"{stem}-{suffix}.png" in self._seen_names:
                    suffix += 1
                safe_name = f"{stem}-{suffix}.png"

            self._zip_file.writestr(safe_name, content)
            self._seen_names.add(safe_name)
            self._written += 1
            return True

    def finalize(self) -> bytes:
        with self._lock:
            if not self.closed:
                self._zip_file.close()
                self.closed = True
            self.last_touched = time.time()
            self._zip_buffer.seek(0)
            return self._zip_buffer.getvalue()

    def close(self) -> None:
        with self._lock:
            if self.closed:
                return
            self._zip_file.close()
            self.closed = True
            self.last_touched = time.time()


class ExportZipSessionStore:
    def __init__(self, *, ttl_seconds: int = 1800) -> None:
        self._ttl_seconds = max(60, int(ttl_seconds))
        self._lock = threading.Lock()
        self._sessions: dict[str, ExportZipSession] = {}

    def _cleanup_expired_locked(self) -> None:
        now = time.time()
        expired = [
            sid
            for sid, session in self._sessions.items()
            if (now - session.last_touched) > self._ttl_seconds
        ]
        for sid in expired:
            session = self._sessions.pop(sid, None)
            if session is not None:
                session.close()

    def create(self) -> str:
        with self._lock:
            self._cleanup_expired_locked()
            sid = uuid.uuid4().hex
            self._sessions[sid] = ExportZipSession()
            return sid

    def get(self, session_id: str) -> ExportZipSession | None:
        with self._lock:
            self._cleanup_expired_locked()
            return self._sessions.get(session_id)

    def pop(self, session_id: str) -> ExportZipSession | None:
        with self._lock:
            self._cleanup_expired_locked()
            return self._sessions.pop(session_id, None)

    def abort(self, session_id: str) -> bool:
        session = self.pop(session_id)
        if session is None:
            return False
        session.close()
        return True


def _code_registry_for_app(app: Flask) -> CodeRegistry:
    registry_path = app.config.get("CODE_REGISTRY_PATH") or os.environ.get("CODE_REGISTRY_PATH")
    if registry_path:
        path = Path(str(registry_path))
    else:
        path = default_registry_path()

    cache = app.extensions.setdefault("code_registry", {})
    key = str(path)
    registry = cache.get(key)
    if registry is None:
        registry = CodeRegistry(path)
        cache[key] = registry
    return registry


def _json_payload() -> dict[str, Any]:
    payload = request.get_json(silent=True)
    return payload if isinstance(payload, dict) else {}


def _to_bool(value: Any) -> bool:
    if isinstance(value, bool):
        return value
    text = str(value or "").strip().lower()
    return text in {"1", "true", "yes", "on"}


def create_app(server_controller: ServerController | None = None) -> Flask:
    app = Flask(__name__)
    app.config["JSON_AS_ASCII"] = False
    app.config["SERVER_CONTROLLER"] = server_controller
    session_store = ExportZipSessionStore(ttl_seconds=1800)
    job_store = PdfExportJobStore(
        ttl_seconds=int(app.config.get("PDF_EXPORT_JOB_TTL_SECONDS", 1800)),
        chunk_size=int(app.config.get("PDF_EXPORT_JOB_CHUNK_SIZE", 30)),
        sync_limit=int(app.config.get("PDF_EXPORT_SYNC_LIMIT", 160)),
        base_dir=app.config.get("PDF_EXPORT_JOB_DIR"),
    )
    app.extensions["pdf_export_jobs"] = job_store

    @app.get("/healthz")
    def healthz() -> Response:
        return jsonify({"ok": True})

    @app.get("/")
    def index() -> Response:
        return _render_html_file(default_frontend_file())

    @app.get("/mini-label")
    def mini_label_page() -> Response:
        return _render_html_file(mini_frontend_file())

    @app.get("/<path:filename>")
    def html_pages(filename: str) -> Response:
        root = project_root()
        candidate = root / filename
        if candidate.is_file() and candidate.suffix.lower() == ".html":
            return _render_html_file(candidate)
        abort(404)

    @app.post("/api/heartbeat")
    def api_heartbeat() -> Response:
        payload = request.get_json(silent=True)
        client_id = ""
        if isinstance(payload, dict):
            client_id = str(payload.get("clientId") or "").strip()
        if server_controller is not None:
            server_controller.note_heartbeat(client_id)
        return jsonify({"ok": True})

    @app.post("/api/shutdown")
    def api_shutdown() -> Response:
        if server_controller is None:
            return jsonify({"ok": False, "error": "shutdown controller unavailable"}), 503
        threading.Thread(
            target=server_controller.request_shutdown,
            kwargs={"reason": "requested-from-web"},
            daemon=True,
        ).start()
        return jsonify({"ok": True})

    @app.post("/api/import-table")
    def api_import_table() -> Response:
        mode = str(request.form.get("mode") or "").strip().lower()
        expected_headers = IMPORT_HEADERS_BY_MODE.get(mode)
        if not expected_headers:
            return jsonify({"ok": False, "error": "mode 无效，请选择 BOX ID 或 P2。"}), 400

        file_item = request.files.get("file")
        if file_item is None or not file_item.filename:
            return jsonify({"ok": False, "error": "请选择要导入的文件。"}), 400

        try:
            payload = file_item.read()
            rows = _load_import_rows(file_item.filename, payload)
        except ValueError as exc:
            return jsonify({"ok": False, "error": str(exc)}), 400
        except RuntimeError as exc:
            return jsonify({"ok": False, "error": str(exc)}), 500
        except Exception:
            return jsonify({"ok": False, "error": "文件解析失败，请确认格式正确。"}), 400

        if not rows:
            return jsonify({"ok": False, "error": "文件内容为空。"}), 400

        header_row = [_normalize_import_cell(cell) for cell in rows[0]]
        if len(header_row) < len(expected_headers):
            return (
                jsonify(
                    {
                        "ok": False,
                        "error": "表头列数不足，请使用示例模板并保持列顺序一致。",
                        "expectedHeaders": expected_headers,
                    }
                ),
                400,
            )

        actual_headers = header_row[: len(expected_headers)]
        expected_normalized = [_normalize_import_header(v) for v in expected_headers]
        actual_normalized = [_normalize_import_header(v) for v in actual_headers]
        if actual_normalized != expected_normalized:
            return (
                jsonify(
                    {
                        "ok": False,
                        "error": "表头顺序不匹配，请按页面输入框顺序填写后重试。",
                        "expectedHeaders": expected_headers,
                        "actualHeaders": actual_headers,
                    }
                ),
                400,
            )

        columns: list[list[str]] = [[] for _ in expected_headers]
        row_count = 0
        for row in rows[1:]:
            converted = [
                _normalize_import_cell(row[idx]) if idx < len(row) else ""
                for idx in range(len(expected_headers))
            ]
            if not any(converted):
                continue
            row_count += 1
            for idx, value in enumerate(converted):
                columns[idx].append(value)

        conflicts: list[dict[str, Any]] = []
        if mode in {"box", "p2"}:
            try:
                registry = _code_registry_for_app(app)
                conflict_payload = registry.check_conflicts(mode, columns[0] if columns else [])
                for item in conflict_payload["batchConflicts"]:
                    conflicts.append(
                        {
                            "row": item["row"] + 1,
                            "code": item["code"],
                            "reason": item["reason"],
                        }
                    )
                for item in conflict_payload["historyConflicts"]:
                    conflicts.append(
                        {
                            "row": item["row"] + 1,
                            "code": item["code"],
                            "reason": item["reason"],
                        }
                    )
            except Exception:
                conflicts = []

        return jsonify(
            {
                "ok": True,
                "mode": mode,
                "expectedHeaders": expected_headers,
                "rowCount": row_count,
                "columns": columns,
                "conflicts": conflicts,
                "hasConflicts": bool(conflicts),
            }
        )

    @app.post("/api/code/preview-sequence")
    def api_code_preview_sequence() -> Response:
        payload = _json_payload()
        label_type = payload.get("labelType")
        vendor_code = payload.get("vendorCode", "")
        date_code = payload.get("dateCode", "")
        seed_serial = payload.get("seedSerial", "")
        count = payload.get("count", 1)
        reset_to_new_chain = _to_bool(payload.get("resetToNewChain", False))

        try:
            registry = _code_registry_for_app(app)
            result = registry.preview_sequence(
                label_type,
                vendor_code=vendor_code,
                date_code=date_code,
                seed_serial=seed_serial,
                count=count,
                reset_to_new_chain=reset_to_new_chain,
            )
        except ValueError as exc:
            return jsonify({"ok": False, "error": str(exc)}), 400

        return jsonify(result)

    @app.post("/api/code/check-conflicts")
    def api_code_check_conflicts() -> Response:
        payload = _json_payload()
        codes = payload.get("codes")
        if not isinstance(codes, list):
            return jsonify({"ok": False, "error": "codes 必须是数组。"}), 400

        try:
            registry = _code_registry_for_app(app)
            result = registry.check_conflicts(payload.get("labelType"), codes)
        except ValueError as exc:
            return jsonify({"ok": False, "error": str(exc)}), 400

        return jsonify({"ok": True, **result})

    @app.post("/api/code/commit-batch")
    def api_code_commit_batch() -> Response:
        payload = _json_payload()
        codes = payload.get("codes")
        if not isinstance(codes, list):
            return jsonify({"ok": False, "error": "codes 必须是数组。"}), 400

        serial_meta = payload.get("serialMeta")
        if serial_meta is not None and not isinstance(serial_meta, list):
            return jsonify({"ok": False, "error": "serialMeta 必须是数组。"}), 400

        try:
            registry = _code_registry_for_app(app)
            result = registry.commit_batch(
                payload.get("labelType"),
                codes,
                vendor_code=payload.get("vendorCode", ""),
                date_code=payload.get("dateCode", ""),
                source_mode=payload.get("sourceMode", "manual"),
                serial_meta=serial_meta,
                skip_conflicts=_to_bool(payload.get("skipConflicts", False)),
            )
        except ValueError as exc:
            return jsonify({"ok": False, "error": str(exc)}), 400

        if not result.get("ok"):
            return jsonify(result), 409

        return jsonify(result)

    @app.get("/api/code/history")
    def api_code_history() -> Response:
        payload = _json_or_form_payload()
        label_type = payload.get("labelType")
        page = max(1, _to_int(payload.get("page"), 1))
        page_size = max(1, min(10, _to_int(payload.get("pageSize"), _to_int(payload.get("limit"), 10))))
        try:
            registry = _code_registry_for_app(app)
            result = registry.list_batches(label_type, page=page, page_size=page_size)
        except ValueError as exc:
            return jsonify({"ok": False, "error": str(exc)}), 400
        return jsonify({"ok": True, "labelType": str(label_type or "").lower(), **result})

    @app.post("/api/code/history/delete-batch")
    def api_code_history_delete_batch() -> Response:
        payload = _json_payload()
        batch_id = payload.get("batchId", "")
        try:
            registry = _code_registry_for_app(app)
            deleted = registry.delete_batch(payload.get("labelType"), batch_id)
        except ValueError as exc:
            return jsonify({"ok": False, "error": str(exc)}), 400
        return jsonify({"ok": True, "deleted": deleted, "batchId": str(batch_id or "")})

    @app.post("/api/code/history/clear-chain")
    def api_code_history_clear_chain() -> Response:
        payload = _json_payload()
        try:
            registry = _code_registry_for_app(app)
            deleted = registry.clear_chain(
                payload.get("labelType"),
                vendor_code=payload.get("vendorCode", ""),
                date_code=payload.get("dateCode", ""),
                seed_serial=payload.get("seedSerial", ""),
            )
        except ValueError as exc:
            return jsonify({"ok": False, "error": str(exc)}), 400
        return jsonify({"ok": True, "deleted": deleted})

    @app.route("/api/barcode", methods=["GET", "POST"])
    def api_barcode() -> Response:
        payload = _json_or_form_payload()
        text = _pick_first(
            payload.items(),
            "text",
            "data",
            "value",
            "code",
            default="",
        )
        if not text:
            return jsonify({"error": "missing barcode text"}), 400

        scale = _to_int(payload.get("scale"), 8)
        height = _to_int(payload.get("height"), 28)
        include_text = str(payload.get("includetext", "false")).lower() in {"1", "true", "yes", "on"}

        try:
            png = generate_code128_png(text, scale=scale, height=height, include_text=include_text)
        except ValueError as exc:
            return jsonify({"error": str(exc)}), 400
        return send_file(
            io.BytesIO(png),
            mimetype="image/png",
            download_name="barcode.png",
            max_age=0,
            etag=False,
        )

    @app.route("/api/qrcode", methods=["GET", "POST"])
    def api_qrcode() -> Response:
        payload = _json_or_form_payload()
        text = _pick_first(
            payload.items(),
            "data",
            "text",
            "value",
            default="",
        )
        if not text:
            return jsonify({"error": "missing qrcode data"}), 400

        size = _parse_size(payload.get("size"), (300, 300))
        border = _to_int(payload.get("margin", payload.get("border", 0)), 0)

        png = generate_qrcode_png(text, size=size, border=border)
        return send_file(
            io.BytesIO(png),
            mimetype="image/png",
            download_name="qrcode.png",
            max_age=0,
            etag=False,
        )

    @app.post("/api/export-zip/session/start")
    def api_export_zip_session_start() -> Response:
        session_id = session_store.create()
        return jsonify({"ok": True, "sessionId": session_id})

    @app.post("/api/export-zip/session/<session_id>/append")
    def api_export_zip_session_append(session_id: str) -> Response:
        session = session_store.get(session_id)
        if session is None:
            return jsonify({"ok": False, "error": "session not found"}), 404

        uploaded_files = request.files.getlist("files")
        if not uploaded_files:
            return jsonify({"ok": False, "error": "no files uploaded"}), 400

        written = 0
        for idx, file_item in enumerate(uploaded_files, start=1):
            filename = file_item.filename or f"label-{idx:03d}.png"
            payload = file_item.read()
            if session.append_file(filename, payload):
                written += 1

        return jsonify({"ok": True, "written": written, "totalWritten": session.written})

    @app.post("/api/export-zip/session/<session_id>/finish")
    def api_export_zip_session_finish(session_id: str) -> Response:
        session = session_store.pop(session_id)
        if session is None:
            return jsonify({"ok": False, "error": "session not found"}), 404

        if session.written == 0:
            session.close()
            return jsonify({"ok": False, "error": "no valid PNG payload to export"}), 400

        zip_bytes = session.finalize()
        zip_name = f"labels-{dt.datetime.now().strftime('%Y%m%d-%H%M%S')}.zip"
        return send_file(
            io.BytesIO(zip_bytes),
            mimetype="application/zip",
            as_attachment=True,
            download_name=zip_name,
            max_age=0,
            etag=False,
        )

    @app.post("/api/export-zip/session/<session_id>/abort")
    def api_export_zip_session_abort(session_id: str) -> Response:
        if not session_store.abort(session_id):
            return jsonify({"ok": False, "error": "session not found"}), 404
        return jsonify({"ok": True})

    @app.post("/api/export-zip")
    def api_export_zip() -> Response:
        payload = request.get_json(silent=True)
        if not isinstance(payload, dict):
            return jsonify({"error": "invalid JSON payload"}), 400

        files = payload.get("files")
        if not isinstance(files, list) or not files:
            return jsonify({"error": "files must be a non-empty array"}), 400

        zip_buffer = io.BytesIO()
        seen_names: set[str] = set()
        written = 0

        with zipfile.ZipFile(zip_buffer, mode="w", compression=zipfile.ZIP_DEFLATED) as zf:
            for idx, item in enumerate(files, start=1):
                if not isinstance(item, dict):
                    continue

                raw_name = str(item.get("filename") or f"label-{idx:03d}.png")
                filename = _safe_png_filename(raw_name, idx)
                if filename in seen_names:
                    stem = filename[:-4]
                    suffix = 1
                    while f"{stem}-{suffix}.png" in seen_names:
                        suffix += 1
                    filename = f"{stem}-{suffix}.png"

                data_url = str(item.get("dataUrl") or item.get("image") or "")
                image_bytes = _decode_base64_data_url(data_url)
                if not image_bytes:
                    continue

                zf.writestr(filename, image_bytes)
                seen_names.add(filename)
                written += 1

        if written == 0:
            return jsonify({"error": "no valid PNG payload to export"}), 400

        zip_buffer.seek(0)
        zip_name = f"labels-{dt.datetime.now().strftime('%Y%m%d-%H%M%S')}.zip"
        return send_file(
            zip_buffer,
            mimetype="application/zip",
            as_attachment=True,
            download_name=zip_name,
            max_age=0,
            etag=False,
        )

    @app.post("/api/export-pdf-a4")
    def api_export_pdf_a4() -> Response:
        mode = str(
            request.form.get("mode")
            or request.args.get("mode")
            or request.values.get("mode")
            or ""
        ).strip().lower()

        image_bytes: list[bytes] = []
        image_items = request.files.getlist("images")
        if image_items:
            if len(image_items) > job_store.sync_limit:
                return (
                    jsonify(
                        {
                            "ok": False,
                            "error": "标签数量超过同步导出上限，请使用后台导出。",
                            "limit": job_store.sync_limit,
                        }
                    ),
                    413,
                )
            for file_item in image_items:
                payload = file_item.read()
                if payload:
                    image_bytes.append(payload)

        if not image_bytes:
            payload = request.get_json(silent=True)
            if isinstance(payload, dict):
                mode = mode or str(payload.get("mode") or "").strip().lower()
                images = payload.get("images")
                if isinstance(images, list):
                    if len(images) > job_store.sync_limit:
                        return (
                            jsonify(
                                {
                                    "ok": False,
                                    "error": "标签数量超过同步导出上限，请使用后台导出。",
                                    "limit": job_store.sync_limit,
                                }
                            ),
                            413,
                        )
                    for item in images:
                        if isinstance(item, dict):
                            data = _decode_base64_data_url(str(item.get("dataUrl") or item.get("image") or ""))
                        else:
                            data = _decode_base64_data_url(str(item or ""))
                        if data:
                            image_bytes.append(data)

        if len(image_bytes) > job_store.sync_limit:
            return (
                jsonify(
                    {
                        "ok": False,
                        "error": "标签数量超过同步导出上限，请使用后台导出。",
                        "limit": job_store.sync_limit,
                    }
                ),
                413,
            )

        if not mode:
            return jsonify({"ok": False, "error": "mode 不能为空（box 或 p2）。"}), 400
        if mode not in LAYOUTS:
            return jsonify({"ok": False, "error": "mode 无效，请选择 box 或 p2。"}), 400
        if not image_bytes:
            return jsonify({"ok": False, "error": "请至少上传一张 PNG 标签图。"}), 400

        try:
            layout = LAYOUTS[mode]
            chunks = [
                image_bytes[idx : idx + layout.capacity]
                for idx in range(0, len(image_bytes), layout.capacity)
            ]

            if len(chunks) <= 1:
                pdf_bytes = build_a4_pdf(
                    mode,
                    image_bytes,
                    options={
                        "title": f"{mode.upper()} labels A4",
                        "author": "Box Label Generator",
                        "subject": "A4 labels export",
                    },
                )
                pdf_name = f"labels-{dt.datetime.now().strftime('%Y%m%d-%H%M%S')}.pdf"
                return send_file(
                    io.BytesIO(pdf_bytes),
                    mimetype="application/pdf",
                    as_attachment=True,
                    download_name=pdf_name,
                    max_age=0,
                    etag=False,
                )

            timestamp = dt.datetime.now().strftime("%Y%m%d-%H%M%S")
            zip_buffer = io.BytesIO()
            with zipfile.ZipFile(zip_buffer, mode="w", compression=zipfile.ZIP_DEFLATED) as zf:
                total = len(chunks)
                for idx, chunk_images in enumerate(chunks, start=1):
                    chunk_pdf = build_a4_pdf(
                        mode,
                        chunk_images,
                        options={
                            "title": f"{mode.upper()} labels A4 #{idx}",
                            "author": "Box Label Generator",
                            "subject": "A4 labels export",
                        },
                    )
                    zf.writestr(f"{mode}-a4-{idx:03d}-of-{total:03d}.pdf", chunk_pdf)
            zip_buffer.seek(0)
            zip_name = f"labels-a4-{mode}-{timestamp}.zip"
            return send_file(
                zip_buffer,
                mimetype="application/zip",
                as_attachment=True,
                download_name=zip_name,
                max_age=0,
                etag=False,
            )
        except PDFExportError as exc:
            return jsonify({"ok": False, "error": str(exc)}), 400
        except Exception:
            return jsonify({"ok": False, "error": "A4 PDF 生成失败，请稍后重试。"}), 500

    @app.post("/api/export-pdf-a4/jobs/start")
    def api_export_pdf_a4_jobs_start() -> Response:
        payload = _json_payload()
        try:
            job = job_store.create(payload.get("mode"), payload.get("total"))
        except ValueError as exc:
            return jsonify({"ok": False, "error": str(exc)}), 400

        response_payload = job.snapshot()
        response_payload.update(
            {
                "chunkSize": job.chunk_size,
                "syncLimit": job.sync_limit,
            }
        )
        return jsonify(response_payload)

    @app.post("/api/export-pdf-a4/jobs/<job_id>/append")
    def api_export_pdf_a4_jobs_append(job_id: str) -> Response:
        job = job_store.get(job_id)
        if job is None:
            return jsonify({"ok": False, "error": "job not found"}), 404

        files = request.files.getlist("images")
        if not files:
            return jsonify({"ok": False, "error": "请选择要上传的 PNG 图像。"}), 400

        try:
            payload = job.append_files(files)
        except ValueError as exc:
            status_code = 409 if "任务当前状态" in str(exc) or "不能继续上传" in str(exc) else 400
            return jsonify({"ok": False, "error": str(exc)}), status_code

        return jsonify(payload)

    @app.post("/api/export-pdf-a4/jobs/<job_id>/seal")
    def api_export_pdf_a4_jobs_seal(job_id: str) -> Response:
        job = job_store.get(job_id)
        if job is None:
            return jsonify({"ok": False, "error": "job not found"}), 404

        try:
            payload = job.seal()
        except ValueError as exc:
            status_code = 409 if "任务当前状态" in str(exc) or "不能继续上传" in str(exc) else 400
            return jsonify({"ok": False, "error": str(exc)}), status_code

        return jsonify(payload)

    @app.get("/api/export-pdf-a4/jobs/<job_id>/status")
    def api_export_pdf_a4_jobs_status(job_id: str) -> Response:
        job = job_store.get(job_id)
        if job is None:
            return jsonify({"ok": False, "error": "job not found"}), 404
        return jsonify(job.snapshot())

    @app.get("/api/export-pdf-a4/jobs/<job_id>/download")
    def api_export_pdf_a4_jobs_download(job_id: str) -> Response:
        job = job_store.get(job_id)
        if job is None:
            return jsonify({"ok": False, "error": "job not found"}), 404
        if job.status != "ready" or job.output_path is None or not job.output_path.exists():
            return jsonify(job.snapshot() | {"ok": False, "error": "任务尚未完成，暂不可下载。"}), 409

        return send_file(
            job.output_path,
            mimetype=job.output_mimetype or "application/octet-stream",
            as_attachment=True,
            download_name=job.output_name or job.output_path.name,
            max_age=0,
            etag=False,
        )

    @app.post("/api/export-pdf-a4/jobs/<job_id>/abort")
    def api_export_pdf_a4_jobs_abort(job_id: str) -> Response:
        job = job_store.get(job_id)
        if job is None:
            return jsonify({"ok": False, "error": "job not found"}), 404
        payload = job.abort()
        return jsonify(payload)

    return app


def _open_browser(url: str) -> None:
    webbrowser.open_new_tab(url)


def _serve_forever(server) -> None:
    try:
        server.serve_forever()
    finally:
        server.server_close()


def run_server(
    *,
    host: str = "127.0.0.1",
    port: int = 0,
    open_browser: bool = True,
    gui: bool = False,
) -> int:
    server_controller = ServerController()
    app = create_app(server_controller=server_controller)
    server = make_server(host, port, app)
    server_controller.attach_server(server)
    actual_port = int(server.server_port)
    url = f"http://{host}:{actual_port}/"

    thread = threading.Thread(target=_serve_forever, args=(server,), daemon=True)
    thread.start()

    LOGGER.info("Serving Box Label Generator at %s", url)

    if gui:
        try:
            import webview

            webview.create_window("Box Label Generator", url)
            webview.start(debug=False)
            return 0
        except Exception as exc:  # pragma: no cover - optional dependency
            LOGGER.warning("pywebview unavailable, falling back to browser mode: %s", exc)

    if open_browser:
        server_controller.set_idle_shutdown_enabled(True)
        _open_browser(url)

    try:
        while thread.is_alive():
            if server_controller.should_idle_shutdown():
                server_controller.request_shutdown(reason="browser-inactive-timeout")
            time.sleep(0.2)
    except KeyboardInterrupt:
        server_controller.request_shutdown(reason="keyboard-interrupt")
        thread.join(timeout=2.0)

    return 0


def build_argument_parser() -> argparse.ArgumentParser:
    parser = argparse.ArgumentParser(description="Box Label Generator local server")
    parser.add_argument("--host", default=os.environ.get("APP_HOST", "127.0.0.1"))
    parser.add_argument("--port", type=int, default=_to_int(os.environ.get("APP_PORT"), 0))
    parser.add_argument("--no-browser", action="store_true", help="Do not auto-open the browser")
    parser.add_argument("--gui", action="store_true", help="Open the app in pywebview instead of the browser")
    return parser


def main(argv: list[str] | None = None) -> int:
    logging.basicConfig(level=logging.INFO, format="%(levelname)s %(message)s")
    parser = build_argument_parser()
    args = parser.parse_args(argv)
    return run_server(
        host=args.host,
        port=args.port,
        open_browser=not args.no_browser,
        gui=args.gui,
    )


if __name__ == "__main__":  # pragma: no cover - manual entrypoint
    raise SystemExit(main())
