import unittest
import re
from threading import Event

from app.main import create_app


class FrontendTemplateTests(unittest.TestCase):
    def setUp(self):
        app = create_app()
        app.config.update(TESTING=True)
        self.client = app.test_client()

    def test_index_contains_compliance_options(self):
        response = self.client.get('/')
        self.assertEqual(response.status_code, 200)
        html = response.get_data(as_text=True)
        self.assertIn('data-mode="box"', html)
        self.assertIn('data-mode="p2"', html)
        self.assertIn('name="msdLevel"', html)
        self.assertIn('name="rohsLevel"', html)
        self.assertIn('id="shutdownAppBtn"', html)

    def test_index_contains_intro_panel_copy(self):
        response = self.client.get('/')
        self.assertEqual(response.status_code, 200)
        html = response.get_data(as_text=True)
        self.assertIn('class="intro-panel"', html)
        self.assertIn('离线运行，不联网', html)
        self.assertIn('功能亮点', html)

    def test_shutdown_button_is_in_form_actions_and_export_in_results_header(self):
        response = self.client.get('/')
        self.assertEqual(response.status_code, 200)
        html = response.get_data(as_text=True)
        form_html = html.split('<form id="codeForm">', 1)[1].split('</form>', 1)[0]
        self.assertIn('id="shutdownAppBtn"', form_html)
        self.assertIn('<span class="icon">⚠️</span>', form_html)
        self.assertRegex(
            html,
            re.compile(r'<div class="results-header">[\s\S]*id="exportZipBtn"'),
        )

    def test_compliance_caption_uses_span(self):
        response = self.client.get('/')
        self.assertEqual(response.status_code, 200)
        html = response.get_data(as_text=True)
        self.assertNotIn('<label class="compliance-caption"', html)
        self.assertIn('<span class="compliance-caption">RoHS</span>', html)
        self.assertIn('<span class="compliance-caption">MSD</span>', html)

    def test_mode_tabs_do_not_use_global_primary_button_selector(self):
        response = self.client.get('/')
        self.assertEqual(response.status_code, 200)
        html = response.get_data(as_text=True)
        self.assertNotIn('button:not(.btn-soft)', html)
        self.assertIn('class="btn-primary"', html)

    def test_intro_contact_removed_from_top_panel(self):
        response = self.client.get('/')
        self.assertEqual(response.status_code, 200)
        html = response.get_data(as_text=True)
        self.assertIn('class="intro-panel"', html)
        self.assertNotIn('微信 <code>mayday_my5</code>', html)
        self.assertNotIn('开发者支持', html)
        self.assertIn('grid-template-columns: repeat(4, minmax(160px, 1fr));', html)

    def test_card_pill_is_truncated_but_copy_uses_full_payload(self):
        response = self.client.get('/')
        self.assertEqual(response.status_code, 200)
        html = response.get_data(as_text=True)
        self.assertIn('const shortText = shortenCodeDisplay(pillText);', html)
        self.assertIn("pill.dataset.fullCode = pillText;", html)
        self.assertIn("copyToClipboard(pill.dataset.fullCode || pillText)", html)

    def test_export_uses_chunked_session_upload(self):
        response = self.client.get('/')
        self.assertEqual(response.status_code, 200)
        html = response.get_data(as_text=True)
        self.assertIn("const EXPORT_CHUNK_SIZE = 30;", html)
        self.assertIn("'/api/export-zip/session/start'", html)
        self.assertIn("`/api/export-zip/session/${encodeURIComponent(sessionId)}/append`", html)
        self.assertIn("`/api/export-zip/session/${encodeURIComponent(sessionId)}/finish`", html)
        self.assertIn("const chunkForm = new FormData();", html)
        self.assertNotIn("files: latestGeneratedLabels.map(item => ({", html)

    def test_preview_limit_and_summary_marker_exist(self):
        response = self.client.get('/')
        self.assertEqual(response.status_code, 200)
        html = response.get_data(as_text=True)
        self.assertIn("const MAX_PREVIEW_CARDS = 40;", html)
        self.assertIn("id=\"previewSummary\" class=\"preview-summary\" hidden", html)
        self.assertIn("updatePreviewSummary(rowCount);", html)

    def test_generation_estimate_ui_marker_exists(self):
        response = self.client.get('/')
        self.assertEqual(response.status_code, 200)
        html = response.get_data(as_text=True)
        self.assertIn("id=\"estimateText\" class=\"estimate-text\"", html)
        self.assertIn("function updateEstimateText()", html)
        self.assertIn("function formatEstimateDuration(seconds)", html)

    def test_p2_coo_and_ref_have_same_vertical_spacing_as_maker_to_coo(self):
        response = self.client.get('/')
        self.assertEqual(response.status_code, 200)
        html = response.get_data(as_text=True)
        self.assertIn('cooText: { x: 104.0, y: 170.9 }', html)
        self.assertIn('refText: { x: 104.0, y: 184.4 }', html)

    def test_p2_qr_payload_contains_maker_segment(self):
        response = self.client.get('/')
        self.assertEqual(response.status_code, 200)
        html = response.get_data(as_text=True)
        self.assertIn(
            "const makerQrPayload = `M${makerBase.toUpperCase().replace(/\\s+/g, '')}`;",
            html,
        )
        self.assertIn(
            "const qrPayloadParts = [sCode, pCode, mpnCode, dateCode, lotCode, qtyCode, makerQrPayload, cooCode, refCode];",
            html,
        )

    def test_shutdown_endpoint_without_controller_returns_503(self):
        response = self.client.post('/api/shutdown')
        self.assertEqual(response.status_code, 503)

    def test_shutdown_endpoint_calls_controller(self):
        class DummyController:
            def __init__(self):
                self.shutdown_called = Event()

            def request_shutdown(self, reason: str = "manual") -> bool:
                self.shutdown_called.set()
                return True

        app = create_app(server_controller=DummyController())
        app.config.update(TESTING=True)
        client = app.test_client()

        response = client.post('/api/shutdown')
        self.assertEqual(response.status_code, 200)
        self.assertTrue(app.config["SERVER_CONTROLLER"].shutdown_called.wait(0.2))


if __name__ == '__main__':
    unittest.main()
