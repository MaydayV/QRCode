from __future__ import annotations

import os
import platform
import re
import sqlite3
import time
import uuid
from contextlib import contextmanager
from pathlib import Path
from typing import Any, Iterable, Iterator

SERIAL_TAIL_RE = re.compile(r"^(?P<prefix>.*?)(?P<number>\d+)$")
VALID_LABEL_TYPES = {"box", "p2"}


def _normalize_text(value: Any) -> str:
    return str(value or "").strip()


def _to_positive_int(value: Any, default: int = 1) -> int:
    try:
        parsed = int(value)
    except (TypeError, ValueError):
        parsed = default
    return max(1, parsed)


def normalize_label_type(label_type: Any) -> str:
    normalized = _normalize_text(label_type).lower()
    if normalized not in VALID_LABEL_TYPES:
        raise ValueError("labelType 无效，请选择 box 或 p2。")
    return normalized


def parse_serial_tail(text: str) -> tuple[str, int, int]:
    candidate = _normalize_text(text)
    match = SERIAL_TAIL_RE.match(candidate)
    if not match:
        raise ValueError("serial 末尾必须包含数字。")
    prefix = match.group("prefix")
    number_text = match.group("number")
    return prefix, int(number_text), len(number_text)


def build_serial_value(prefix: str, number: int, width: int) -> str:
    if width <= 0:
        return f"{prefix}{number}"
    return f"{prefix}{number:0{width}d}"


def _normalize_chain_prefix(prefix: Any, vendor_code: Any, date_code: Any) -> str:
    serial_prefix = _normalize_text(prefix)
    vendor = _normalize_text(vendor_code)
    date = _normalize_text(date_code)
    full_prefix = f"{vendor}{date}"
    if full_prefix and serial_prefix.startswith(full_prefix):
        return serial_prefix[len(full_prefix) :]
    return serial_prefix


def _chain_prefix_candidates(serial_prefix: Any, vendor_code: Any, date_code: Any) -> list[str]:
    vendor = _normalize_text(vendor_code)
    date = _normalize_text(date_code)
    normalized_prefix = _normalize_chain_prefix(serial_prefix, vendor, date)
    full_prefix = f"{vendor}{date}"
    candidates = {normalized_prefix}
    if full_prefix:
        candidates.add(f"{full_prefix}{normalized_prefix}")
    return sorted(candidates)


def default_registry_path() -> Path:
    system = platform.system().lower()
    if system == "windows":
        base = os.environ.get("APPDATA")
        if base:
            return Path(base) / "Box Label Generator" / "label_history.db"
        return Path.home() / "AppData" / "Roaming" / "Box Label Generator" / "label_history.db"
    if system == "darwin":
        return Path.home() / "Library" / "Application Support" / "Box Label Generator" / "label_history.db"

    xdg_home = os.environ.get("XDG_DATA_HOME")
    if xdg_home:
        return Path(xdg_home) / "box-label-generator" / "label_history.db"
    return Path.home() / ".local" / "share" / "box-label-generator" / "label_history.db"


class CodeRegistry:
    def __init__(self, db_path: str | os.PathLike[str]) -> None:
        self.db_path = Path(db_path)
        self.db_path.parent.mkdir(parents=True, exist_ok=True)
        self._ensure_schema()

    @contextmanager
    def _connect(self) -> Iterator[sqlite3.Connection]:
        conn = sqlite3.connect(str(self.db_path))
        conn.row_factory = sqlite3.Row
        try:
            yield conn
            conn.commit()
        except Exception:
            conn.rollback()
            raise
        finally:
            conn.close()

    def _ensure_schema(self) -> None:
        schema = """
        CREATE TABLE IF NOT EXISTS code_registry (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            label_type TEXT NOT NULL CHECK(label_type IN ('box', 'p2')),
            full_code TEXT NOT NULL,
            vendor_code TEXT,
            date_code TEXT,
            serial_prefix TEXT,
            serial_number INTEGER,
            serial_width INTEGER,
            source_mode TEXT NOT NULL CHECK(source_mode IN ('manual', 'rule')),
            batch_id TEXT NOT NULL,
            created_at TEXT NOT NULL
        );

        CREATE UNIQUE INDEX IF NOT EXISTS uq_code_registry_type_code
        ON code_registry(label_type, full_code);

        CREATE INDEX IF NOT EXISTS idx_code_registry_seq_lookup
        ON code_registry(label_type, vendor_code, date_code, serial_prefix, serial_width, serial_number);
        """
        with self._connect() as conn:
            conn.executescript(schema)

    def _chain_filter(
        self,
        *,
        label_type: str,
        vendor_code: str,
        date_code: str,
        serial_prefix: str,
        serial_width: int,
    ) -> tuple[str, tuple[Any, ...]]:
        prefix_candidates = _chain_prefix_candidates(serial_prefix, vendor_code, date_code)
        placeholders = ",".join("?" for _ in prefix_candidates)
        query = (
            "WHERE label_type = ? "
            "AND COALESCE(vendor_code, '') = ? "
            "AND COALESCE(date_code, '') = ? "
            f"AND COALESCE(serial_prefix, '') IN ({placeholders}) "
            "AND COALESCE(serial_width, 0) = ?"
        )
        params: tuple[Any, ...] = (
            label_type,
            vendor_code,
            date_code,
            *prefix_candidates,
            int(serial_width),
        )
        return query, params

    def _find_latest_chain(
        self,
        *,
        label_type: str,
        vendor_code: str,
        date_code: str,
    ) -> tuple[str, int] | None:
        with self._connect() as conn:
            row = conn.execute(
                """
                SELECT serial_prefix, serial_width
                FROM code_registry
                WHERE label_type = ?
                  AND COALESCE(vendor_code, '') = ?
                  AND COALESCE(date_code, '') = ?
                  AND serial_number IS NOT NULL
                ORDER BY serial_number DESC, id DESC
                LIMIT 1
                """,
                (label_type, vendor_code, date_code),
            ).fetchone()
        if row is None:
            return None
        normalized_prefix = _normalize_chain_prefix(row["serial_prefix"], vendor_code, date_code)
        return normalized_prefix, int(row["serial_width"] or 0)

    def get_last_number(
        self,
        *,
        label_type: str,
        vendor_code: str,
        date_code: str,
        serial_prefix: str,
        serial_width: int,
    ) -> int | None:
        query, params = self._chain_filter(
            label_type=label_type,
            vendor_code=vendor_code,
            date_code=date_code,
            serial_prefix=serial_prefix,
            serial_width=serial_width,
        )
        with self._connect() as conn:
            row = conn.execute(
                f"""
                SELECT MAX(serial_number) AS max_serial
                FROM code_registry
                {query}
                  AND serial_number IS NOT NULL
                """,
                params,
            ).fetchone()
        if row is None:
            return None
        max_serial = row["max_serial"]
        if max_serial is None:
            return None
        return int(max_serial)

    def list_batches(
        self,
        label_type: Any,
        *,
        page: int = 1,
        page_size: int = 10,
    ) -> dict[str, Any]:
        label = normalize_label_type(label_type)
        safe_page_size = max(1, min(10, _to_positive_int(page_size, default=10)))
        safe_page = max(1, _to_positive_int(page, default=1))
        offset = (safe_page - 1) * safe_page_size
        with self._connect() as conn:
            count_row = conn.execute(
                """
                SELECT COUNT(DISTINCT batch_id) AS total
                FROM code_registry
                WHERE label_type = ?
                """,
                (label,),
            ).fetchone()
            total = int(count_row["total"] or 0) if count_row else 0
            rows = conn.execute(
                """
                SELECT
                    batch_id,
                    MAX(created_at) AS created_at,
                    COUNT(*) AS row_count,
                    COALESCE(MAX(vendor_code), '') AS vendor_code,
                    COALESCE(MAX(date_code), '') AS date_code,
                    COALESCE(MAX(serial_prefix), '') AS serial_prefix,
                    COALESCE(MAX(serial_width), 0) AS serial_width,
                    MIN(serial_number) AS min_serial,
                    MAX(serial_number) AS max_serial,
                    MIN(full_code) AS first_code,
                    MAX(full_code) AS last_code,
                    MAX(id) AS last_id
                FROM code_registry
                WHERE label_type = ?
                GROUP BY batch_id
                ORDER BY last_id DESC
                LIMIT ? OFFSET ?
                """,
                (label, safe_page_size, offset),
            ).fetchall()

        items: list[dict[str, Any]] = []
        for row in rows:
            items.append(
                {
                    "batchId": str(row["batch_id"] or ""),
                    "labelType": label,
                    "createdAt": str(row["created_at"] or ""),
                    "rowCount": int(row["row_count"] or 0),
                    "vendorCode": str(row["vendor_code"] or ""),
                    "dateCode": str(row["date_code"] or ""),
                    "serialPrefix": str(row["serial_prefix"] or ""),
                    "serialWidth": int(row["serial_width"] or 0),
                    "minSerial": int(row["min_serial"]) if row["min_serial"] is not None else None,
                    "maxSerial": int(row["max_serial"]) if row["max_serial"] is not None else None,
                    "firstCode": str(row["first_code"] or ""),
                    "lastCode": str(row["last_code"] or ""),
                }
            )
        total_pages = (total + safe_page_size - 1) // safe_page_size if total > 0 else 0
        return {
            "items": items,
            "total": total,
            "page": safe_page,
            "pageSize": safe_page_size,
            "totalPages": total_pages,
            "hasPrev": safe_page > 1 and total_pages > 0,
            "hasNext": safe_page < total_pages,
        }

    def delete_batch(self, label_type: Any, batch_id: Any) -> int:
        label = normalize_label_type(label_type)
        batch = _normalize_text(batch_id)
        if not batch:
            raise ValueError("batchId 不能为空。")
        with self._connect() as conn:
            cursor = conn.execute(
                """
                DELETE FROM code_registry
                WHERE label_type = ?
                  AND batch_id = ?
                """,
                (label, batch),
            )
        return int(cursor.rowcount or 0)

    def clear_chain(
        self,
        label_type: Any,
        *,
        vendor_code: Any = "",
        date_code: Any = "",
        seed_serial: Any = "",
    ) -> int:
        label = normalize_label_type(label_type)
        vendor = _normalize_text(vendor_code)
        date = _normalize_text(date_code)
        seed = _normalize_text(seed_serial)
        if not seed:
            raise ValueError("seedSerial 不能为空。")
        serial_prefix, _, serial_width = parse_serial_tail(seed)
        query, params = self._chain_filter(
            label_type=label,
            vendor_code=vendor,
            date_code=date,
            serial_prefix=serial_prefix,
            serial_width=serial_width,
        )
        with self._connect() as conn:
            cursor = conn.execute(
                f"""
                DELETE FROM code_registry
                {query}
                """,
                params,
            )
        return int(cursor.rowcount or 0)

    def preview_sequence(
        self,
        label_type: Any,
        *,
        vendor_code: Any = "",
        date_code: Any = "",
        seed_serial: Any = "",
        count: Any = 1,
        reset_to_new_chain: Any = False,
    ) -> dict[str, Any]:
        label = normalize_label_type(label_type)
        vendor = _normalize_text(vendor_code)
        date = _normalize_text(date_code)
        total = _to_positive_int(count, default=1)
        seed_text = _normalize_text(seed_serial)
        reset_chain = bool(reset_to_new_chain)

        if reset_chain and not seed_text:
            raise ValueError("重置为新流水时，seedSerial 不能为空。")

        if seed_text:
            serial_prefix, seed_number, serial_width = parse_serial_tail(seed_text)
        else:
            latest = self._find_latest_chain(label_type=label, vendor_code=vendor, date_code=date)
            if latest is None:
                raise ValueError("seedSerial 不能为空，且当前序列历史为空。")
            serial_prefix, serial_width = latest
            seed_number = self.get_last_number(
                label_type=label,
                vendor_code=vendor,
                date_code=date,
                serial_prefix=serial_prefix,
                serial_width=serial_width,
            ) or 0

        if reset_chain and seed_text:
            last_number = seed_number - 1
        else:
            last_number = self.get_last_number(
                label_type=label,
                vendor_code=vendor,
                date_code=date,
                serial_prefix=serial_prefix,
                serial_width=serial_width,
            )
            if last_number is None:
                last_number = seed_number - 1

        next_number = last_number + 1
        serials = []
        codes: list[str] = []
        for offset in range(total):
            serial_number = next_number + offset
            serial = build_serial_value(serial_prefix, serial_number, serial_width)
            full_code = f"{vendor}{date}{serial}"
            codes.append(full_code)
            serials.append(
                {
                    "row": offset + 1,
                    "number": serial_number,
                    "serial": serial,
                    "fullCode": full_code,
                }
            )

        return {
            "ok": True,
            "labelType": label,
            "vendorCode": vendor,
            "dateCode": date,
            "serialPrefix": serial_prefix,
            "serialWidth": serial_width,
            "lastNumber": last_number,
            "nextNumber": next_number,
            "serials": serials,
            "codes": codes,
            "forceNewChain": False,
        }

    def _history_codes(self, label_type: str, codes: Iterable[str]) -> set[str]:
        code_list = [code for code in codes if code]
        if not code_list:
            return set()

        placeholders = ",".join("?" for _ in code_list)
        query = (
            f"SELECT full_code FROM code_registry "
            f"WHERE label_type = ? AND full_code IN ({placeholders})"
        )
        with self._connect() as conn:
            rows = conn.execute(query, (label_type, *code_list)).fetchall()
        return {str(row["full_code"]) for row in rows}

    def check_conflicts(self, label_type: Any, codes: Iterable[Any]) -> dict[str, list[dict[str, Any]]]:
        label = normalize_label_type(label_type)
        normalized_codes = [_normalize_text(code) for code in codes]
        batch_conflicts: list[dict[str, Any]] = []
        history_conflicts: list[dict[str, Any]] = []
        seen: set[str] = set()

        for index, code in enumerate(normalized_codes, start=1):
            if not code:
                continue
            if code in seen:
                batch_conflicts.append({"row": index, "code": code, "reason": "duplicate-in-batch"})
            else:
                seen.add(code)

        history_codes = self._history_codes(label, normalized_codes)
        for index, code in enumerate(normalized_codes, start=1):
            if code and code in history_codes:
                history_conflicts.append({"row": index, "code": code, "reason": "duplicate-in-history"})

        return {"batchConflicts": batch_conflicts, "historyConflicts": history_conflicts}

    def commit_batch(
        self,
        label_type: Any,
        codes: Iterable[Any],
        *,
        vendor_code: Any = "",
        date_code: Any = "",
        source_mode: str = "manual",
        serial_meta: Iterable[dict[str, Any]] | None = None,
        skip_conflicts: bool = False,
    ) -> dict[str, Any]:
        label = normalize_label_type(label_type)
        code_list = [_normalize_text(code) for code in codes]
        if not skip_conflicts:
            conflicts = self.check_conflicts(label, code_list)
            if conflicts["batchConflicts"] or conflicts["historyConflicts"]:
                return {
                    "ok": False,
                    "inserted": 0,
                    "batchId": "",
                    **conflicts,
                }

        vendor = _normalize_text(vendor_code)
        date = _normalize_text(date_code)
        mode = _normalize_text(source_mode).lower()
        if mode not in {"manual", "rule"}:
            raise ValueError("sourceMode 无效，请选择 manual 或 rule。")

        serial_meta_list = list(serial_meta or [])
        batch_id = uuid.uuid4().hex
        created_at = time.strftime("%Y-%m-%d %H:%M:%S")
        rows: list[tuple[Any, ...]] = []

        for index, code in enumerate(code_list):
            meta = serial_meta_list[index] if index < len(serial_meta_list) else {}
            serial_prefix = meta.get("serialPrefix", meta.get("prefix"))
            serial_number = meta.get("serialNumber", meta.get("number"))
            serial_width = meta.get("serialWidth", meta.get("width"))

            if serial_prefix is None or serial_number is None or serial_width is None:
                parse_target = code
                vendor_date = f"{vendor}{date}"
                if vendor_date and parse_target.startswith(vendor_date):
                    parse_target = parse_target[len(vendor_date) :]
                try:
                    serial_prefix, serial_number, serial_width = parse_serial_tail(parse_target)
                except ValueError:
                    serial_prefix = None
                    serial_number = None
                    serial_width = None
            else:
                serial_prefix = _normalize_chain_prefix(serial_prefix, vendor, date)

            rows.append(
                (
                    label,
                    code,
                    vendor or None,
                    date or None,
                    serial_prefix,
                    serial_number,
                    serial_width,
                    mode,
                    batch_id,
                    created_at,
                )
            )

        insert_action = "INSERT OR IGNORE" if skip_conflicts else "INSERT"
        with self._connect() as conn:
            conn.executemany(
                f"""{insert_action} INTO code_registry (
                    label_type,
                    full_code,
                    vendor_code,
                    date_code,
                    serial_prefix,
                    serial_number,
                    serial_width,
                    source_mode,
                    batch_id,
                    created_at
                ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)""",
                rows,
            )

        return {"ok": True, "inserted": len(rows), "batchId": batch_id}


__all__ = [
    "CodeRegistry",
    "build_serial_value",
    "default_registry_path",
    "normalize_label_type",
    "parse_serial_tail",
]
