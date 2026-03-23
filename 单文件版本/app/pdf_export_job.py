from __future__ import annotations

import datetime as dt
import math
import shutil
import tempfile
import threading
import time
import uuid
import zipfile
from dataclasses import dataclass, field
from pathlib import Path
from typing import Any, Iterable

from werkzeug.datastructures import FileStorage

from app.pdf_export import LAYOUTS, PDFExportError, build_a4_pdf_from_paths

EXPORT_JOB_STATUSES = {"uploading", "processing", "ready", "error", "aborted"}
PNG_SIGNATURE = b"\x89PNG\r\n\x1a\n"


def _normalize_mode(mode: str) -> str:
    key = (mode or "").strip().casefold()
    if key not in LAYOUTS:
        raise ValueError("mode 无效，请选择 box 或 p2。")
    return key


def _coerce_total(value: Any) -> int:
    try:
        total = int(value)
    except (TypeError, ValueError) as exc:
        raise ValueError("total 必须是正整数。") from exc
    if total <= 0:
        raise ValueError("total 必须是正整数。")
    return total


def _coerce_limit(value: Any, default: int) -> int:
    try:
        parsed = int(value)
    except (TypeError, ValueError):
        return default
    return max(1, parsed)


@dataclass
class PdfExportJob:
    job_id: str
    mode: str
    total: int
    chunk_size: int
    sync_limit: int
    temp_dir: Path
    created_at: float = field(default_factory=time.time)
    last_touched: float = field(default_factory=time.time)
    status: str = "uploading"
    uploaded: int = 0
    processed: int = 0
    message: str = ""
    error: str = ""
    sealed: bool = False
    output_path: Path | None = None
    output_name: str | None = None
    output_mimetype: str | None = None
    _lock: threading.RLock = field(default_factory=threading.RLock, repr=False, compare=False)
    _worker: threading.Thread | None = field(default=None, repr=False, compare=False)
    _abort_requested: bool = field(default=False, repr=False, compare=False)

    def __post_init__(self) -> None:
        self.mode = _normalize_mode(self.mode)
        self.total = _coerce_total(self.total)
        self.chunk_size = max(1, int(self.chunk_size))
        self.sync_limit = max(1, int(self.sync_limit))
        self.temp_dir = Path(self.temp_dir)
        self.temp_dir.mkdir(parents=True, exist_ok=True)
        (self.temp_dir / "images").mkdir(parents=True, exist_ok=True)
        (self.temp_dir / "output").mkdir(parents=True, exist_ok=True)

    @property
    def image_dir(self) -> Path:
        return self.temp_dir / "images"

    def touch(self) -> None:
        with self._lock:
            self.last_touched = time.time()

    def _progress_locked(self) -> int:
        if self.status == "ready":
            return 100
        if self.total <= 0:
            return 0
        if self.status == "uploading":
            return min(50, round((self.uploaded / self.total) * 50))
        if self.status == "processing":
            return min(99, 50 + round((self.processed / self.total) * 50))
        if self.status in {"error", "aborted"}:
            return min(100, round((max(self.uploaded, self.processed) / self.total) * 100))
        return 0

    def _snapshot_locked(self) -> dict[str, Any]:
        return {
            "ok": True,
            "jobId": self.job_id,
            "mode": self.mode,
            "state": self.status,
            "status": self.status,
            "uploaded": self.uploaded,
            "total": self.total,
            "processed": self.processed,
            "progress": self._progress_locked(),
            "message": self.message,
            "error": self.error,
            "sealed": self.sealed,
            "downloadReady": self.status == "ready",
            "downloadName": self.output_name,
            "downloadMimeType": self.output_mimetype,
            "createdAt": self.created_at,
            "updatedAt": self.last_touched,
        }

    def snapshot(self) -> dict[str, Any]:
        with self._lock:
            self.last_touched = time.time()
            return self._snapshot_locked()

    def _set_status_locked(self, status: str, *, message: str = "", error: str = "") -> None:
        if status not in EXPORT_JOB_STATUSES:
            raise ValueError(f"Unsupported job status: {status}")
        self.status = status
        self.message = message
        self.error = error
        self.last_touched = time.time()

    def _ensure_uploading_locked(self) -> None:
        if self.status != "uploading" or self.sealed or self._abort_requested:
            raise ValueError(f"任务当前状态为 {self.status}，不能继续上传。")

    def append_files(self, files: Iterable[FileStorage]) -> dict[str, Any]:
        files_list = [item for item in files if item is not None and str(getattr(item, "filename", "")).strip()]
        if not files_list:
            raise ValueError("请选择要上传的 PNG 图像。")

        with self._lock:
            self._ensure_uploading_locked()
            remaining = self.total - self.uploaded
            if len(files_list) > remaining:
                raise ValueError("上传数量超过任务总数。")

            for file_item in files_list:
                self._validate_png_file(file_item)

            for file_item in files_list:
                target_index = self.uploaded + 1
                target_path = self.image_dir / f"{target_index:06d}.png"
                file_item.save(str(target_path))
                if not target_path.exists() or target_path.stat().st_size <= 0:
                    target_path.unlink(missing_ok=True)
                    raise ValueError("上传的 PNG 不能为空。")
                self.uploaded += 1

            self.last_touched = time.time()
            return self._snapshot_locked()

    def _validate_png_file(self, file_item: FileStorage) -> None:
        stream = getattr(file_item, "stream", None)
        if stream is None:
            raise ValueError("上传文件无效，请重新选择 PNG 图像。")
        try:
            position = stream.tell()
            header = stream.read(len(PNG_SIGNATURE))
            stream.seek(position)
        except Exception as exc:
            raise ValueError("无法读取上传文件，请重新选择 PNG 图像。") from exc
        if header != PNG_SIGNATURE:
            raise ValueError("仅支持 PNG 图像上传。")

    def seal(self) -> dict[str, Any]:
        with self._lock:
            self._ensure_uploading_locked()
            if self.uploaded <= 0:
                raise ValueError("请至少上传一张 PNG 标签图。")
            if self.uploaded < self.total:
                raise ValueError(f"尚有 {self.total - self.uploaded} 张未上传，不能开始导出。")
            self.sealed = True
            self._set_status_locked("processing", message="正在生成 PDF。")
            worker = self._worker
            if worker is None or not worker.is_alive():
                self._worker = threading.Thread(target=self._run_processing, name=f"a4-export-{self.job_id}", daemon=True)
                self._worker.start()
            return self._snapshot_locked()

    def _abort_requested_locked(self) -> bool:
        return self._abort_requested or self.status == "aborted"

    def abort(self) -> dict[str, Any]:
        with self._lock:
            self._abort_requested = True
            self.sealed = True
            self._set_status_locked("aborted", message="任务已取消。")
            worker_alive = self._worker is not None and self._worker.is_alive()
            snapshot = self._snapshot_locked()

        if not worker_alive:
            self.cleanup()

        return snapshot

    def cleanup(self) -> None:
        shutil.rmtree(self.temp_dir, ignore_errors=True)

    def _build_chunk_output_name(self, chunk_index: int, total_chunks: int) -> str:
        return f"{self.mode}-a4-{chunk_index:03d}-of-{total_chunks:03d}.pdf"

    def _run_processing(self) -> None:
        try:
            with self._lock:
                if self._abort_requested_locked():
                    return
                image_paths = sorted(self.image_dir.glob("*.png"))
                if not image_paths:
                    self._set_status_locked("error", error="没有可导出的 PNG 文件。")
                    return
                layout = LAYOUTS[self.mode]
                total_images = len(image_paths)
                total_chunks = math.ceil(total_images / layout.capacity)
                timestamp = dt.datetime.now().strftime("%Y%m%d-%H%M%S")
                self.message = "正在生成 PDF。"
                self.last_touched = time.time()

            output_path = self.temp_dir / "output" / f"labels-a4-{self.mode}-{timestamp}.{'pdf' if total_chunks <= 1 else 'zip'}"

            if total_chunks <= 1:
                pdf_bytes = build_a4_pdf_from_paths(
                    self.mode,
                    image_paths,
                    options={
                        "title": f"{self.mode.upper()} labels A4",
                        "author": "Box Label Generator",
                        "subject": "A4 labels export",
                    },
                )
                with self._lock:
                    if self._abort_requested_locked():
                        return
                output_path.write_bytes(pdf_bytes)
                with self._lock:
                    self.output_path = output_path
                    self.output_name = output_path.name
                    self.output_mimetype = "application/pdf"
                    self.processed = total_images
                    self._set_status_locked("ready", message="任务已完成。")
                return

            with zipfile.ZipFile(output_path, mode="w", compression=zipfile.ZIP_DEFLATED) as zf:
                for chunk_index, start in enumerate(range(0, total_images, layout.capacity), start=1):
                    with self._lock:
                        if self._abort_requested_locked():
                            return
                    chunk_paths = image_paths[start : start + layout.capacity]
                    chunk_pdf = build_a4_pdf_from_paths(
                        self.mode,
                        chunk_paths,
                        options={
                            "title": f"{self.mode.upper()} labels A4 #{chunk_index}",
                            "author": "Box Label Generator",
                            "subject": "A4 labels export",
                        },
                    )
                    zf.writestr(self._build_chunk_output_name(chunk_index, total_chunks), chunk_pdf)
                    with self._lock:
                        self.processed = min(total_images, start + len(chunk_paths))
                        self.message = f"正在生成 PDF（{chunk_index}/{total_chunks}）。"
                        self.last_touched = time.time()

            with self._lock:
                if self._abort_requested_locked():
                    return
                self.output_path = output_path
                self.output_name = output_path.name
                self.output_mimetype = "application/zip"
                self.processed = total_images
                self._set_status_locked("ready", message="任务已完成。")
        except PDFExportError as exc:
            with self._lock:
                if self.status != "aborted":
                    self._set_status_locked("error", error=str(exc))
        except Exception as exc:  # pragma: no cover - defensive fallback
            with self._lock:
                if self.status != "aborted":
                    self._set_status_locked("error", error=str(exc) or "A4 PDF 生成失败。")
        finally:
            with self._lock:
                should_cleanup = self.status in {"error", "aborted"}
            if should_cleanup:
                self.cleanup()


class PdfExportJobStore:
    def __init__(
        self,
        *,
        ttl_seconds: int = 1800,
        chunk_size: int = 30,
        sync_limit: int = 160,
        base_dir: str | Path | None = None,
    ) -> None:
        self.ttl_seconds = max(60, int(ttl_seconds))
        self.chunk_size = max(1, int(chunk_size))
        self.sync_limit = max(1, int(sync_limit))
        self.base_dir = Path(base_dir) if base_dir else None
        self._lock = threading.Lock()
        self._jobs: dict[str, PdfExportJob] = {}

    def _cleanup_expired_locked(self) -> None:
        now = time.time()
        expired = [
            job_id
            for job_id, job in self._jobs.items()
            if (now - job.last_touched) > self.ttl_seconds
        ]
        for job_id in expired:
            job = self._jobs.pop(job_id, None)
            if job is not None:
                job.cleanup()

    def create(self, mode: str, total: Any) -> PdfExportJob:
        normalized_mode = _normalize_mode(mode)
        normalized_total = _coerce_total(total)
        temp_dir = Path(
            tempfile.mkdtemp(
                prefix="a4-export-job-",
                dir=str(self.base_dir) if self.base_dir else None,
            )
        )
        with self._lock:
            self._cleanup_expired_locked()
            job_id = uuid.uuid4().hex
            job = PdfExportJob(
                job_id=job_id,
                mode=normalized_mode,
                total=normalized_total,
                chunk_size=self.chunk_size,
                sync_limit=self.sync_limit,
                temp_dir=temp_dir,
            )
            self._jobs[job_id] = job
            return job

    def get(self, job_id: str) -> PdfExportJob | None:
        with self._lock:
            self._cleanup_expired_locked()
            job = self._jobs.get(job_id)
        if job is not None:
            job.touch()
        return job

    def pop(self, job_id: str) -> PdfExportJob | None:
        with self._lock:
            self._cleanup_expired_locked()
            job = self._jobs.pop(job_id, None)
        return job

    def abort(self, job_id: str) -> bool:
        job = self.get(job_id)
        if job is None:
            return False
        job.abort()
        return True


__all__ = [
    "EXPORT_JOB_STATUSES",
    "PdfExportJob",
    "PdfExportJobStore",
]
