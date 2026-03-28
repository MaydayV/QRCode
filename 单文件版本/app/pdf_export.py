from __future__ import annotations

import io
from dataclasses import dataclass
from pathlib import Path
from typing import Any, Iterable, Mapping

from reportlab.lib.pagesizes import A4
from reportlab.lib.units import mm
from reportlab.lib.utils import ImageReader
from reportlab.pdfgen import canvas


class PDFExportError(ValueError):
    """Raised when PDF export input cannot be rendered."""


@dataclass(frozen=True)
class LayoutSpec:
    mode: str
    columns: int
    rows: int
    cell_width_mm: float
    cell_height_mm: float

    @property
    def capacity(self) -> int:
        return self.columns * self.rows

    @property
    def cell_width_pt(self) -> float:
        return self.cell_width_mm * mm

    @property
    def cell_height_pt(self) -> float:
        return self.cell_height_mm * mm


BOX_LAYOUT = LayoutSpec(mode="box", columns=2, rows=4, cell_width_mm=100.0, cell_height_mm=60.0)
P2_LAYOUT = LayoutSpec(mode="p2", columns=4, rows=8, cell_width_mm=50.0, cell_height_mm=30.0)
MINI_LAYOUT = LayoutSpec(mode="mini", columns=3, rows=7, cell_width_mm=60.0, cell_height_mm=40.0)

LAYOUTS: dict[str, LayoutSpec] = {
    BOX_LAYOUT.mode: BOX_LAYOUT,
    P2_LAYOUT.mode: P2_LAYOUT,
    MINI_LAYOUT.mode: MINI_LAYOUT,
}

DEFAULT_STROKE_COLOR = (0.72, 0.72, 0.72)
DEFAULT_STROKE_WIDTH_MM = 0.18


def _normalize_mode(mode: str) -> str:
    key = (mode or "").strip().casefold()
    if key not in LAYOUTS:
        raise PDFExportError(f"Unsupported export mode: {mode!r}")
    return key


def _normalize_options(options: Mapping[str, Any] | None) -> dict[str, Any]:
    return dict(options or {})


def _normalize_png_bytes(image: Any, index: int) -> bytes:
    if isinstance(image, (bytes, bytearray, memoryview)):
        payload = bytes(image)
        if payload:
            return payload
        raise PDFExportError(f"Image {index} is empty")
    raise PDFExportError(f"Image {index} must be PNG bytes")


def _normalize_image_path(image: Any, index: int) -> Path:
    if isinstance(image, (str, Path)):
        path = Path(image)
    else:
        raise PDFExportError(f"Image {index} must be a file path")
    if not path.is_file():
        raise PDFExportError(f"Image {index} path does not exist: {path!r}")
    return path


def _page_origin(page_width_pt: float, page_height_pt: float, layout: LayoutSpec) -> tuple[float, float]:
    content_width_pt = layout.columns * layout.cell_width_pt
    content_height_pt = layout.rows * layout.cell_height_pt
    left_margin = (page_width_pt - content_width_pt) / 2.0
    bottom_margin = (page_height_pt - content_height_pt) / 2.0
    return left_margin, bottom_margin


def _draw_grid(canvas_obj: canvas.Canvas, layout: LayoutSpec, left_margin: float, bottom_margin: float) -> None:
    canvas_obj.setStrokeColorRGB(*DEFAULT_STROKE_COLOR)
    canvas_obj.setLineWidth(DEFAULT_STROKE_WIDTH_MM * mm)

    for row in range(layout.rows):
        cell_y = bottom_margin + (layout.rows - 1 - row) * layout.cell_height_pt
        for col in range(layout.columns):
            cell_x = left_margin + col * layout.cell_width_pt
            canvas_obj.rect(cell_x, cell_y, layout.cell_width_pt, layout.cell_height_pt, stroke=1, fill=0)


def _draw_images(
    canvas_obj: canvas.Canvas,
    layout: LayoutSpec,
    left_margin: float,
    bottom_margin: float,
    images: list[Any],
    reader_factory,
) -> None:
    for index, image in enumerate(images):
        row = index // layout.columns
        col = index % layout.columns
        cell_x = left_margin + col * layout.cell_width_pt
        cell_y = bottom_margin + (layout.rows - 1 - row) * layout.cell_height_pt
        reader = reader_factory(image)
        image_width_pt, image_height_pt = _safe_reader_size(reader, layout.cell_width_pt, layout.cell_height_pt)
        if should_rotate_image_for_layout(layout.mode, image_width=image_width_pt, image_height=image_height_pt):
            _draw_rotated_fit(
                canvas_obj,
                reader,
                cell_x=cell_x,
                cell_y=cell_y,
                cell_width=layout.cell_width_pt,
                cell_height=layout.cell_height_pt,
                image_width=image_width_pt,
                image_height=image_height_pt,
            )
            continue
        _draw_fit(
            canvas_obj,
            reader,
            cell_x=cell_x,
            cell_y=cell_y,
            cell_width=layout.cell_width_pt,
            cell_height=layout.cell_height_pt,
            image_width=image_width_pt,
            image_height=image_height_pt,
        )


def _safe_reader_size(reader: Any, fallback_width: float, fallback_height: float) -> tuple[float, float]:
    try:
        width, height = reader.getSize()
        width_value = float(width)
        height_value = float(height)
        if width_value > 0 and height_value > 0:
            return width_value, height_value
    except Exception:
        pass
    return float(fallback_width), float(fallback_height)


def should_rotate_image_for_layout(mode: str, *, image_width: float, image_height: float) -> bool:
    if str(mode or "").strip().lower() != "box":
        return False
    return float(image_height) > float(image_width)


def _draw_fit(
    canvas_obj: canvas.Canvas,
    reader: Any,
    *,
    cell_x: float,
    cell_y: float,
    cell_width: float,
    cell_height: float,
    image_width: float,
    image_height: float,
) -> None:
    scale = min(cell_width / image_width, cell_height / image_height)
    draw_width = image_width * scale
    draw_height = image_height * scale
    draw_x = cell_x + (cell_width - draw_width) / 2.0
    draw_y = cell_y + (cell_height - draw_height) / 2.0
    canvas_obj.drawImage(
        reader,
        draw_x,
        draw_y,
        width=draw_width,
        height=draw_height,
        preserveAspectRatio=False,
        mask="auto",
    )


def _draw_rotated_fit(
    canvas_obj: canvas.Canvas,
    reader: Any,
    *,
    cell_x: float,
    cell_y: float,
    cell_width: float,
    cell_height: float,
    image_width: float,
    image_height: float,
) -> None:
    scale = min(cell_width / image_height, cell_height / image_width)
    draw_width = image_width * scale
    draw_height = image_height * scale
    center_x = cell_x + cell_width / 2.0
    center_y = cell_y + cell_height / 2.0
    canvas_obj.saveState()
    canvas_obj.translate(center_x, center_y)
    canvas_obj.rotate(90)
    canvas_obj.drawImage(
        reader,
        -draw_width / 2.0,
        -draw_height / 2.0,
        width=draw_width,
        height=draw_height,
        preserveAspectRatio=False,
        mask="auto",
    )
    canvas_obj.restoreState()


def _apply_metadata(canvas_obj: canvas.Canvas, options: Mapping[str, Any]) -> None:
    title = options.get("title")
    if title:
        canvas_obj.setTitle(str(title))

    author = options.get("author")
    if author:
        canvas_obj.setAuthor(str(author))

    subject = options.get("subject")
    if subject:
        canvas_obj.setSubject(str(subject))

    keywords = options.get("keywords")
    if keywords:
        if isinstance(keywords, (list, tuple, set)):
            canvas_obj.setKeywords(", ".join(str(item) for item in keywords))
        else:
            canvas_obj.setKeywords(str(keywords))


def _build_a4_pdf(
    mode: str,
    images: Iterable[Any],
    options: Mapping[str, Any] | None,
    reader_factory,
) -> bytes:
    """
    Build an A4 imposition PDF from an iterable of image sources.

    The PDF uses fixed grid layouts for the supported modes:
    - box: 2 x 4 labels, each 100 x 60 mm
    - p2: 4 x 8 labels, each 50 x 30 mm
    - mini: 3 x 7 labels, each 60 x 40 mm
    """

    normalized_mode = _normalize_mode(mode)
    layout = LAYOUTS[normalized_mode]
    normalized_options = _normalize_options(options)

    image_list = list(images)
    if not image_list:
        raise PDFExportError("At least one PNG image is required")

    page_width_pt, page_height_pt = A4
    left_margin, bottom_margin = _page_origin(page_width_pt, page_height_pt, layout)

    buffer = io.BytesIO()
    pdf = canvas.Canvas(buffer, pagesize=A4, pageCompression=1)
    _apply_metadata(pdf, normalized_options)

    total = len(image_list)
    for page_start in range(0, total, layout.capacity):
        page_images = image_list[page_start : page_start + layout.capacity]
        _draw_grid(pdf, layout, left_margin, bottom_margin)
        _draw_images(pdf, layout, left_margin, bottom_margin, page_images, reader_factory)
        if page_start + layout.capacity < total:
            pdf.showPage()

    pdf.save()
    return buffer.getvalue()


def build_a4_pdf(mode: str, images: Iterable[Any], options: Mapping[str, Any] | None = None) -> bytes:
    return _build_a4_pdf(
        mode,
        [_normalize_png_bytes(image, index) for index, image in enumerate(images)],
        options,
        lambda image: ImageReader(io.BytesIO(image)),
    )


def build_a4_pdf_from_paths(
    mode: str,
    image_paths: Iterable[Any],
    options: Mapping[str, Any] | None = None,
) -> bytes:
    return _build_a4_pdf(
        mode,
        [_normalize_image_path(image, index) for index, image in enumerate(image_paths)],
        options,
        lambda image_path: ImageReader(str(image_path)),
    )


__all__ = [
    "A4",
    "BOX_LAYOUT",
    "DEFAULT_STROKE_COLOR",
    "DEFAULT_STROKE_WIDTH_MM",
    "LAYOUTS",
    "LayoutSpec",
    "P2_LAYOUT",
    "PDFExportError",
    "build_a4_pdf",
    "build_a4_pdf_from_paths",
    "should_rotate_image_for_layout",
]
