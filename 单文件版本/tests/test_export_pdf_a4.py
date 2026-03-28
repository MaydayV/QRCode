import base64
import tempfile
import re
import unittest
from pathlib import Path

from app.pdf_export import build_a4_pdf, build_a4_pdf_from_paths, should_rotate_image_for_layout


_BASE_PNG = base64.b64decode(
    "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+iXkQAAAAASUVORK5CYII="
)


def _png_bytes() -> bytes:
    return _BASE_PNG


class ExportPdfA4Tests(unittest.TestCase):
    def test_build_a4_pdf_box_paginates_after_eight_labels(self):
        images = [_png_bytes() for _ in range(9)]

        pdf_bytes = build_a4_pdf("box", images, options={"title": "BOX export"})

        self.assertIsInstance(pdf_bytes, bytes)
        self.assertTrue(pdf_bytes.startswith(b"%PDF-"))
        self.assertIn(b"%%EOF", pdf_bytes)
        self.assertEqual(len(re.findall(rb"/Type /Page(?!s)", pdf_bytes)), 2)

    def test_build_a4_pdf_p2_paginates_after_thirty_two_labels(self):
        images = [_png_bytes() for _ in range(33)]

        pdf_bytes = build_a4_pdf("p2", images, options={"title": "P2 export"})

        self.assertIsInstance(pdf_bytes, bytes)
        self.assertTrue(pdf_bytes.startswith(b"%PDF-"))
        self.assertIn(b"%%EOF", pdf_bytes)
        self.assertEqual(len(re.findall(rb"/Type /Page(?!s)", pdf_bytes)), 2)

    def test_build_a4_pdf_mini_paginates_after_twenty_one_labels(self):
        images = [_png_bytes() for _ in range(22)]

        pdf_bytes = build_a4_pdf("mini", images, options={"title": "MINI export"})

        self.assertIsInstance(pdf_bytes, bytes)
        self.assertTrue(pdf_bytes.startswith(b"%PDF-"))
        self.assertIn(b"%%EOF", pdf_bytes)
        self.assertEqual(len(re.findall(rb"/Type /Page(?!s)", pdf_bytes)), 2)

    def test_build_a4_pdf_mini_keeps_twenty_one_labels_in_single_page(self):
        images = [_png_bytes() for _ in range(21)]

        pdf_bytes = build_a4_pdf("mini", images, options={"title": "MINI export 21"})

        self.assertIsInstance(pdf_bytes, bytes)
        self.assertTrue(pdf_bytes.startswith(b"%PDF-"))
        self.assertIn(b"%%EOF", pdf_bytes)
        self.assertEqual(len(re.findall(rb"/Type /Page(?!s)", pdf_bytes)), 1)

    def test_build_a4_pdf_from_paths_box_paginates_after_eight_labels(self):
        with tempfile.TemporaryDirectory() as tmpdir:
            paths = []
            for idx in range(9):
                path = Path(tmpdir) / f"label-{idx:03d}.png"
                path.write_bytes(_png_bytes())
                paths.append(path)

            pdf_bytes = build_a4_pdf_from_paths("box", paths, options={"title": "BOX path export"})

        self.assertIsInstance(pdf_bytes, bytes)
        self.assertTrue(pdf_bytes.startswith(b"%PDF-"))
        self.assertIn(b"%%EOF", pdf_bytes)
        self.assertEqual(len(re.findall(rb"/Type /Page(?!s)", pdf_bytes)), 2)

    def test_should_rotate_image_for_layout_rotates_only_box_portrait(self):
        self.assertTrue(should_rotate_image_for_layout("box", image_width=1700, image_height=2368))
        self.assertFalse(should_rotate_image_for_layout("box", image_width=3200, image_height=2300))
        self.assertFalse(should_rotate_image_for_layout("p2", image_width=1700, image_height=2368))
        self.assertFalse(should_rotate_image_for_layout("mini", image_width=1700, image_height=2368))


if __name__ == "__main__":
    unittest.main()
