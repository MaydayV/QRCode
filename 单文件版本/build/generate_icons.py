from __future__ import annotations

import shutil
import subprocess
from pathlib import Path

from PIL import Image, ImageDraw, ImageFilter


ROOT = Path(__file__).resolve().parent.parent
ICON_DIR = ROOT / "build" / "icons"
ICONSET_DIR = ICON_DIR / "icon.iconset"


def _lerp(a: int, b: int, t: float) -> int:
    return int(round(a + (b - a) * t))


def _vertical_gradient(size: int, top: tuple[int, int, int], bottom: tuple[int, int, int]) -> Image.Image:
    img = Image.new("RGBA", (size, size), (0, 0, 0, 0))
    px = img.load()
    for y in range(size):
        t = y / max(1, size - 1)
        r = _lerp(top[0], bottom[0], t)
        g = _lerp(top[1], bottom[1], t)
        b = _lerp(top[2], bottom[2], t)
        for x in range(size):
            px[x, y] = (r, g, b, 255)
    return img


def build_master_icon(size: int = 1024) -> Image.Image:
    canvas = Image.new("RGBA", (size, size), (0, 0, 0, 0))
    draw = ImageDraw.Draw(canvas)

    pad = int(size * 0.08)
    radius = int(size * 0.21)
    frame = (pad, pad, size - pad, size - pad)

    # Shadow
    shadow = Image.new("RGBA", (size, size), (0, 0, 0, 0))
    shadow_draw = ImageDraw.Draw(shadow)
    shadow_offset = int(size * 0.02)
    shadow_frame = (
        frame[0],
        frame[1] + shadow_offset,
        frame[2],
        frame[3] + shadow_offset,
    )
    shadow_draw.rounded_rectangle(shadow_frame, radius=radius, fill=(34, 74, 160, 90))
    shadow = shadow.filter(ImageFilter.GaussianBlur(radius=int(size * 0.025)))
    canvas.alpha_composite(shadow)

    # Rounded blue background
    bg = _vertical_gradient(size, (242, 248, 255), (209, 227, 255))
    mask = Image.new("L", (size, size), 0)
    ImageDraw.Draw(mask).rounded_rectangle(frame, radius=radius, fill=255)
    canvas.paste(bg, (0, 0), mask)
    draw.rounded_rectangle(frame, radius=radius, outline=(165, 194, 245, 255), width=int(size * 0.012))

    # Box faces
    x1, y1 = int(size * 0.24), int(size * 0.36)
    x2, y2 = int(size * 0.77), int(size * 0.78)
    top_peak_y = int(size * 0.22)

    front = (x1, y1, x2, y2)
    draw.rounded_rectangle(front, radius=int(size * 0.05), fill=(214, 162, 94, 255), outline=(150, 100, 45, 255), width=int(size * 0.014))

    right_face = [
        (x2, y1 + int(size * 0.01)),
        (x2 + int(size * 0.08), y1 + int(size * 0.06)),
        (x2 + int(size * 0.08), y2 - int(size * 0.03)),
        (x2, y2),
    ]
    draw.polygon(right_face, fill=(187, 133, 68, 255), outline=(150, 100, 45, 255))

    top_face = [
        (x1, y1),
        (int(size * 0.50), top_peak_y),
        (x2, y1),
        (int(size * 0.50), int(size * 0.49)),
    ]
    draw.polygon(top_face, fill=(232, 192, 124, 255), outline=(150, 100, 45, 255))

    # Packing tape
    tape = [
        (int(size * 0.46), int(size * 0.30)),
        (int(size * 0.53), int(size * 0.27)),
        (int(size * 0.53), y2),
        (int(size * 0.46), y2),
    ]
    draw.polygon(tape, fill=(246, 225, 176, 255))
    draw.line([(int(size * 0.495), int(size * 0.28)), (int(size * 0.495), y2)], fill=(226, 199, 140, 255), width=int(size * 0.006))

    # Front label (to indicate "label generator")
    label_box = (int(size * 0.36), int(size * 0.57), int(size * 0.65), int(size * 0.71))
    draw.rounded_rectangle(label_box, radius=int(size * 0.018), fill=(255, 255, 255, 255), outline=(170, 184, 211, 255), width=int(size * 0.006))
    bx = label_box[0] + int(size * 0.02)
    by = label_box[1] + int(size * 0.03)
    bar_h = int(size * 0.06)
    widths = [6, 3, 4, 7, 2, 5, 3, 6, 2, 7, 4, 3, 6, 2, 5]
    unit = max(1, int(size * 0.003))
    for i, w in enumerate(widths):
        ww = w * unit
        if i % 2 == 0:
            draw.rectangle((bx, by, bx + ww, by + bar_h), fill=(35, 47, 68, 255))
        bx += ww + unit

    # small folded corner detail
    fold = [
        (label_box[2] - int(size * 0.03), label_box[1]),
        (label_box[2], label_box[1]),
        (label_box[2], label_box[1] + int(size * 0.03)),
    ]
    draw.polygon(fold, fill=(232, 238, 250, 255))

    return canvas


def write_svg(path: Path) -> None:
    svg = """<svg width="1024" height="1024" viewBox="0 0 1024 1024" xmlns="http://www.w3.org/2000/svg">
  <defs>
    <linearGradient id="bg" x1="0" y1="0" x2="0" y2="1">
      <stop offset="0%" stop-color="#F2F8FF"/>
      <stop offset="100%" stop-color="#D1E3FF"/>
    </linearGradient>
  </defs>
  <rect x="82" y="82" width="860" height="860" rx="210" fill="url(#bg)" stroke="#A5C2F5" stroke-width="12"/>
  <rect x="245" y="370" width="540" height="420" rx="52" fill="#D6A25E" stroke="#96642D" stroke-width="14"/>
  <polygon points="245,370 512,226 785,370 512,500" fill="#E8C07C" stroke="#96642D" stroke-width="14"/>
  <polygon points="785,380 867,432 867,758 785,790" fill="#BB8544" stroke="#96642D" stroke-width="12"/>
  <polygon points="470,310 540,278 540,790 470,790" fill="#F6E1B0"/>
  <rect x="368" y="585" width="296" height="144" rx="18" fill="#FFFFFF" stroke="#AAB8D3" stroke-width="6"/>
  <g fill="#233044">
    <rect x="390" y="612" width="10" height="62"/>
    <rect x="408" y="612" width="6" height="62"/>
    <rect x="419" y="612" width="8" height="62"/>
    <rect x="433" y="612" width="12" height="62"/>
    <rect x="451" y="612" width="5" height="62"/>
    <rect x="462" y="612" width="10" height="62"/>
    <rect x="478" y="612" width="6" height="62"/>
    <rect x="489" y="612" width="10" height="62"/>
    <rect x="505" y="612" width="5" height="62"/>
    <rect x="516" y="612" width="12" height="62"/>
    <rect x="534" y="612" width="8" height="62"/>
    <rect x="548" y="612" width="6" height="62"/>
    <rect x="560" y="612" width="10" height="62"/>
  </g>
</svg>
"""
    path.write_text(svg, encoding="utf-8")


def generate_icons() -> None:
    ICON_DIR.mkdir(parents=True, exist_ok=True)
    ICONSET_DIR.mkdir(parents=True, exist_ok=True)

    master = build_master_icon(1024)

    output_sizes = [16, 32, 128, 256, 512, 1024]
    for size in output_sizes:
        master.resize((size, size), Image.Resampling.LANCZOS).save(ICON_DIR / f"tag-label-{size}.png", format="PNG")

    iconset_map = {
        "icon_16x16.png": 16,
        "icon_16x16@2x.png": 32,
        "icon_32x32.png": 32,
        "icon_32x32@2x.png": 64,
        "icon_128x128.png": 128,
        "icon_128x128@2x.png": 256,
        "icon_256x256.png": 256,
        "icon_256x256@2x.png": 512,
        "icon_512x512.png": 512,
        "icon_512x512@2x.png": 1024,
    }
    for filename, size in iconset_map.items():
        master.resize((size, size), Image.Resampling.LANCZOS).save(ICONSET_DIR / filename, format="PNG")

    ico_path = ICON_DIR / "tag-label.ico"
    master.save(
        ico_path,
        format="ICO",
        sizes=[(16, 16), (24, 24), (32, 32), (48, 48), (64, 64), (128, 128), (256, 256)],
    )

    write_svg(ICON_DIR / "box-label.svg")

    iconutil = shutil.which("iconutil")
    if iconutil:
        subprocess.run(
            [iconutil, "-c", "icns", str(ICONSET_DIR), "-o", str(ICON_DIR / "tag-label.icns")],
            check=True,
        )
    else:
        print("iconutil not found; skipped icns generation")


if __name__ == "__main__":
    generate_icons()
