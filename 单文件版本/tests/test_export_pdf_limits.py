import base64
import io
import unittest
import zipfile

from app.main import create_app

_BASE_PNG = base64.b64decode(
    "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+iXkQAAAAASUVORK5CYII="
)


def _multipart_images(count: int) -> list[tuple[io.BytesIO, str]]:
    return [
        (io.BytesIO(_BASE_PNG), f"label-{index:03d}.png")
        for index in range(1, count + 1)
    ]


class ExportPdfLimitTests(unittest.TestCase):
    def setUp(self):
        app = create_app()
        app.config.update(TESTING=True)
        self.client = app.test_client()

    def test_sync_export_returns_413_when_image_count_exceeds_threshold(self):
        response = self.client.post(
            "/api/export-pdf-a4",
            data={
                "mode": "box",
                "images": _multipart_images(161),
            },
            content_type="multipart/form-data",
        )

        self.assertEqual(response.status_code, 413)
        payload = response.get_json()
        self.assertFalse(payload["ok"])
        self.assertEqual(payload["limit"], 160)
        self.assertTrue(
            "后台导出" in payload["error"] or "同步导出上限" in payload["error"],
        )

    def test_large_sync_export_returns_zip_with_expected_pdf_count(self):
        response = self.client.post(
            "/api/export-pdf-a4",
            data={
                "mode": "p2",
                "images": _multipart_images(33),
            },
            content_type="multipart/form-data",
        )

        self.assertEqual(response.status_code, 200)
        self.assertEqual(response.mimetype, "application/zip")

        with zipfile.ZipFile(io.BytesIO(response.data), mode="r") as zf:
            names = sorted(zf.namelist())
            self.assertEqual(len(names), 2)
            self.assertTrue(all(name.endswith(".pdf") for name in names))
            self.assertTrue(zf.read(names[0]).startswith(b"%PDF-"))
            self.assertTrue(zf.read(names[1]).startswith(b"%PDF-"))


if __name__ == "__main__":
    unittest.main()
