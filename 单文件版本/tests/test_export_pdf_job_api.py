import base64
import io
import time
import unittest
import zipfile

from app.main import create_app

_BASE_PNG = base64.b64decode(
    "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+iXkQAAAAASUVORK5CYII="
)


def _multipart_images(count: int, *, prefix: str = "label") -> list[tuple[io.BytesIO, str]]:
    return [
        (io.BytesIO(_BASE_PNG), f"{prefix}-{index:03d}.png")
        for index in range(1, count + 1)
    ]


class ExportPdfJobApiTests(unittest.TestCase):
    def setUp(self):
        app = create_app()
        app.config.update(TESTING=True)
        self.client = app.test_client()

    def _start_job(self, *, mode: str, total: int) -> str:
        response = self.client.post(
            "/api/export-pdf-a4/jobs/start",
            json={"mode": mode, "total": total},
        )
        self.assertEqual(response.status_code, 200)

        payload = response.get_json()
        self.assertTrue(payload["ok"])
        self.assertTrue(payload["jobId"])
        self.assertEqual(payload["chunkSize"], 30)
        self.assertEqual(payload["syncLimit"], 160)
        return payload["jobId"]

    def _append_images(self, job_id: str, *, images: list[tuple[io.BytesIO, str]]) -> dict[str, object]:
        response = self.client.post(
            f"/api/export-pdf-a4/jobs/{job_id}/append",
            data={"images": images},
            content_type="multipart/form-data",
        )
        self.assertEqual(response.status_code, 200)

        payload = response.get_json()
        self.assertTrue(payload["ok"])
        return payload

    def _wait_for_terminal_status(self, job_id: str, *, timeout_seconds: float = 5.0) -> dict[str, object]:
        deadline = time.monotonic() + timeout_seconds
        last_payload: dict[str, object] | None = None
        while time.monotonic() < deadline:
            response = self.client.get(f"/api/export-pdf-a4/jobs/{job_id}/status")
            self.assertEqual(response.status_code, 200)

            payload = response.get_json()
            self.assertTrue(payload["ok"])
            last_payload = payload
            if payload["status"] in {"ready", "error", "aborted"}:
                return payload
            time.sleep(0.1)

        self.fail(f"job {job_id} did not reach a terminal status; last payload={last_payload}")

    def test_job_lifecycle_downloads_zip_for_large_batch(self):
        job_id = self._start_job(mode="p2", total=33)

        first_chunk = self._append_images(job_id, images=_multipart_images(30))
        self.assertEqual(first_chunk["uploaded"], 30)
        self.assertEqual(first_chunk["total"], 33)
        self.assertGreaterEqual(first_chunk["progress"], 0)

        second_chunk = self._append_images(job_id, images=_multipart_images(3, prefix="tail"))
        self.assertEqual(second_chunk["uploaded"], 33)
        self.assertEqual(second_chunk["total"], 33)
        self.assertEqual(second_chunk["progress"], 50)

        seal = self.client.post(f"/api/export-pdf-a4/jobs/{job_id}/seal")
        self.assertEqual(seal.status_code, 200)
        seal_payload = seal.get_json()
        self.assertTrue(seal_payload["ok"])
        self.assertEqual(seal_payload["status"], "processing")

        terminal_payload = self._wait_for_terminal_status(job_id)
        self.assertEqual(terminal_payload["status"], "ready")

        download = self.client.get(f"/api/export-pdf-a4/jobs/{job_id}/download")
        self.assertEqual(download.status_code, 200)
        self.assertIn(download.mimetype, {"application/pdf", "application/zip"})

        try:
            if download.mimetype == "application/zip":
                with zipfile.ZipFile(io.BytesIO(download.data), mode="r") as zf:
                    names = sorted(zf.namelist())
                    self.assertEqual(len(names), 2)
                    self.assertTrue(all(name.endswith(".pdf") for name in names))
                    self.assertTrue(zf.read(names[0]).startswith(b"%PDF-"))
                    self.assertTrue(zf.read(names[1]).startswith(b"%PDF-"))
            else:
                self.assertTrue(download.data.startswith(b"%PDF-"))
        finally:
            download.close()

    def test_abort_stops_job_and_prevents_download(self):
        job_id = self._start_job(mode="box", total=1)
        self._append_images(job_id, images=_multipart_images(1, prefix="abort"))

        abort = self.client.post(f"/api/export-pdf-a4/jobs/{job_id}/abort")
        self.assertIn(abort.status_code, {200, 204})
        if abort.status_code == 200:
            self.assertTrue(abort.get_json()["ok"])

        status = self.client.get(f"/api/export-pdf-a4/jobs/{job_id}/status")
        if status.status_code == 200:
            status_payload = status.get_json()
            self.assertTrue(status_payload["ok"])
            self.assertEqual(status_payload["status"], "aborted")
        else:
            self.assertEqual(status.status_code, 404)

        download = self.client.get(f"/api/export-pdf-a4/jobs/{job_id}/download")
        self.assertIn(download.status_code, {404, 409})

    def test_seal_rejects_when_uploaded_count_is_less_than_total(self):
        job_id = self._start_job(mode="p2", total=3)
        self._append_images(job_id, images=_multipart_images(2, prefix="partial"))

        seal = self.client.post(f"/api/export-pdf-a4/jobs/{job_id}/seal")
        self.assertEqual(seal.status_code, 400)
        payload = seal.get_json()
        self.assertFalse(payload["ok"])
        self.assertIn("上传", payload["error"])

    def test_append_rejects_non_png_file(self):
        job_id = self._start_job(mode="box", total=1)
        bad_file = (io.BytesIO(b"not-a-png"), "bad.txt")
        response = self.client.post(
            f"/api/export-pdf-a4/jobs/{job_id}/append",
            data={"images": [bad_file]},
            content_type="multipart/form-data",
        )
        self.assertEqual(response.status_code, 400)
        payload = response.get_json()
        self.assertFalse(payload["ok"])
        self.assertIn("PNG", payload["error"])


if __name__ == "__main__":
    unittest.main()
