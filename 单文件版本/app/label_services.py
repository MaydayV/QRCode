from __future__ import annotations

import io
import unicodedata
from typing import Iterable, Tuple


_CODE128_PUNCT_REPLACEMENTS = str.maketrans(
    {
        "–": "-",
        "—": "-",
        "−": "-",
        "‐": "-",
        "‑": "-",
        "“": '"',
        "”": '"',
        "‘": "'",
        "’": "'",
    }
)


def normalize_code128_text(text: str) -> str:
    normalized = unicodedata.normalize("NFKC", str(text or ""))
    normalized = normalized.translate(_CODE128_PUNCT_REPLACEMENTS)
    normalized = "".join(
        ch
        for ch in normalized
        if unicodedata.category(ch) not in {"Cc", "Cf", "Cs", "Co", "Cn"}
    )
    return normalized.strip()


def _require_dependency(package_name: str, exc: Exception) -> RuntimeError:
    error = RuntimeError(
        f"Missing dependency '{package_name}'. Install requirements.txt before running the server."
    )
    error.__cause__ = exc
    return error


def _to_int(value: object, default: int) -> int:
    try:
        return int(str(value).strip())
    except (TypeError, ValueError, AttributeError):
        return default


def _parse_size(value: object, default: Tuple[int, int]) -> Tuple[int, int]:
    if value is None:
        return default

    text = str(value).strip().lower().replace(" ", "")
    if not text:
        return default

    if "x" in text:
        left, right = text.split("x", 1)
        return max(1, _to_int(left, default[0])), max(1, _to_int(right, default[1]))

    side = max(1, _to_int(text, default[0]))
    return side, side


def _pick_first(values: Iterable[tuple[str, object]], *names: str, default: str = "") -> str:
    lookup = {key.lower(): value for key, value in values}
    for name in names:
        raw = lookup.get(name.lower())
        if raw is None:
            continue
        text = str(raw).strip()
        if text:
            return text
    return default


def generate_code128_png(
    text: str,
    *,
    scale: int = 8,
    height: int = 28,
    include_text: bool = False,
) -> bytes:
    """
    Render a Code128 barcode as PNG bytes using local Python dependencies.

    The scale/height parameters are interpreted in a pragmatic way so the API can
    stay compatible with the current frontend's bwipjs-style query arguments.
    """

    text = normalize_code128_text(text)
    if not text:
        raise ValueError("barcode text is required")

    try:
        from barcode import get_barcode_class
        from barcode.writer import ImageWriter
    except Exception as exc:  # pragma: no cover - import guard
        raise _require_dependency("python-barcode[pillow]", exc)

    writer = ImageWriter()
    barcode_cls = get_barcode_class("code128")
    try:
        barcode = barcode_cls(text, writer=writer)
    except Exception as exc:
        detail = str(exc) or "包含不支持字符"
        if "not valid for Code 128" in detail:
            detail = detail.split(":", 1)[-1].strip()
        raise ValueError(f"条码内容包含不支持字符：{detail}") from exc

    output = io.BytesIO()
    writer_options = {
        # Code128 bar width and height are tuned for clarity rather than a 1:1
        # bwipjs pixel match. The frontend only needs a clean PNG image.
        "module_width": max(0.12, float(scale) * 0.12),
        "module_height": max(8.0, float(height) * 0.85),
        "quiet_zone": 6.5,
        "font_size": 10 if include_text else 1,
        "write_text": include_text,
        "text_distance": 2.0,
        "background": "white",
        "foreground": "black",
    }
    barcode.write(output, options=writer_options)
    png_bytes = output.getvalue()

    # Trim white margins so the visible bars align with frontend layout anchors.
    try:
        from PIL import Image
    except Exception:
        return png_bytes

    with Image.open(io.BytesIO(png_bytes)) as image:
        gray = image.convert("L")
        bbox = gray.point(lambda p: 0 if p > 245 else 255).getbbox()
        if not bbox:
            return png_bytes
        cropped = image.crop(bbox)
        out = io.BytesIO()
        cropped.save(out, format="PNG")
        return out.getvalue()


def generate_qrcode_png(
    text: str,
    *,
    size: Tuple[int, int] = (300, 300),
    border: int = 4,
) -> bytes:
    """
    Render a QR code as PNG bytes using local Python dependencies.
    """

    if not text:
        raise ValueError("qrcode text is required")

    try:
        import qrcode
        from PIL import Image
    except Exception as exc:  # pragma: no cover - import guard
        raise _require_dependency("qrcode[pil]", exc)

    error_correction = qrcode.constants.ERROR_CORRECT_M
    qr = qrcode.QRCode(
        version=None,
        error_correction=error_correction,
        box_size=10,
        border=max(0, int(border)),
    )
    qr.add_data(text)
    qr.make(fit=True)

    image = qr.make_image(fill_color="black", back_color="white").convert("RGB")
    if size and tuple(size) != image.size:
        try:
            resample = Image.Resampling.NEAREST
        except AttributeError:  # pragma: no cover - older Pillow fallback
            resample = Image.NEAREST
        image = image.resize((max(1, size[0]), max(1, size[1])), resample)

    output = io.BytesIO()
    image.save(output, format="PNG")
    return output.getvalue()


__all__ = [
    "generate_code128_png",
    "generate_qrcode_png",
    "normalize_code128_text",
    "_parse_size",
    "_pick_first",
    "_to_int",
]
