import io
import unittest
import zipfile

from app.main import create_app


def _png_stub(seed: int) -> bytes:
    # Minimal fake PNG payload; backend does not parse PNG, it only stores bytes in zip.
    return b"\x89PNG\r\n\x1a\n" + f"stub-{seed}".encode("utf-8")


class ExportZipSessionApiTests(unittest.TestCase):
    def setUp(self):
        app = create_app()
        app.config.update(TESTING=True)
        self.client = app.test_client()

    def test_session_start_append_finish_roundtrip(self):
        start = self.client.post("/api/export-zip/session/start")
        self.assertEqual(start.status_code, 200)
        payload = start.get_json()
        self.assertTrue(payload["ok"])
        session_id = payload["sessionId"]
        self.assertTrue(session_id)

        append = self.client.post(
            f"/api/export-zip/session/{session_id}/append",
            data={
                "files": [
                    (io.BytesIO(_png_stub(1)), "first.png"),
                    (io.BytesIO(_png_stub(2)), "first.png"),
                ]
            },
            content_type="multipart/form-data",
        )
        self.assertEqual(append.status_code, 200)
        append_payload = append.get_json()
        self.assertTrue(append_payload["ok"])
        self.assertEqual(append_payload["written"], 2)
        self.assertEqual(append_payload["totalWritten"], 2)

        finish = self.client.post(f"/api/export-zip/session/{session_id}/finish")
        self.assertEqual(finish.status_code, 200)
        self.assertEqual(finish.mimetype, "application/zip")

        with zipfile.ZipFile(io.BytesIO(finish.data), mode="r") as zf:
            names = sorted(zf.namelist())
            self.assertEqual(len(names), 2)
            self.assertEqual(names[0], "first-1.png")
            self.assertEqual(names[1], "first.png")
            for name in names:
                self.assertTrue(zf.read(name).startswith(b"\x89PNG\r\n\x1a\n"))

        # Session should be cleaned after finish.
        append_after_finish = self.client.post(
            f"/api/export-zip/session/{session_id}/append",
            data={"files": [(io.BytesIO(_png_stub(3)), "later.png")]},
            content_type="multipart/form-data",
        )
        self.assertEqual(append_after_finish.status_code, 404)

    def test_invalid_session_returns_404(self):
        append = self.client.post(
            "/api/export-zip/session/not-found/append",
            data={"files": [(io.BytesIO(_png_stub(1)), "x.png")]},
            content_type="multipart/form-data",
        )
        self.assertEqual(append.status_code, 404)

        finish = self.client.post("/api/export-zip/session/not-found/finish")
        self.assertEqual(finish.status_code, 404)

        abort = self.client.post("/api/export-zip/session/not-found/abort")
        self.assertEqual(abort.status_code, 404)

    def test_abort_cleans_session(self):
        start = self.client.post("/api/export-zip/session/start")
        self.assertEqual(start.status_code, 200)
        session_id = start.get_json()["sessionId"]

        abort = self.client.post(f"/api/export-zip/session/{session_id}/abort")
        self.assertEqual(abort.status_code, 200)
        self.assertTrue(abort.get_json()["ok"])

        finish_after_abort = self.client.post(f"/api/export-zip/session/{session_id}/finish")
        self.assertEqual(finish_after_abort.status_code, 404)


if __name__ == "__main__":
    unittest.main()
