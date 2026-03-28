import unittest
import re
from threading import Event

from app.main import create_app


class FrontendTemplateTests(unittest.TestCase):
    def setUp(self):
        app = create_app()
        app.config.update(TESTING=True)
        self.client = app.test_client()

    def _get_index_html(self):
        response = self.client.get('/')
        self.assertEqual(response.status_code, 200)
        data = response.get_data(as_text=True)
        response.close()
        return data

    def _get_app_js(self):
        response = self.client.get('/static/js/app.js')
        self.assertEqual(response.status_code, 200)
        data = response.get_data(as_text=True)
        response.close()
        return data

    def _get_app_css(self):
        response = self.client.get('/static/css/app.css')
        self.assertEqual(response.status_code, 200)
        data = response.get_data(as_text=True)
        response.close()
        return data

    def _get_mini_app_js(self):
        response = self.client.get('/static/js/mini_app.js')
        self.assertEqual(response.status_code, 200)
        data = response.get_data(as_text=True)
        response.close()
        return data

    def test_index_uses_external_assets(self):
        html = self._get_index_html()
        self.assertIn('<link rel="stylesheet" href="/static/css/app.css">', html)
        self.assertIn('<script src="/static/js/app.js" defer></script>', html)
        self.assertNotIn('<style>', html)
        self.assertNotIn('</style>', html)
        self.assertNotIn('<script>', html)

    def test_index_contains_compliance_options(self):
        html = self._get_index_html()
        js = self._get_app_js()
        self.assertIn('data-mode="box"', html)
        self.assertIn('data-mode="p2"', html)
        self.assertIn('name="msdLevel"', js)
        self.assertIn('name="rohsLevel"', js)
        self.assertIn('id="shutdownAppBtn"', html)

    def test_index_contains_intro_panel_copy(self):
        html = self._get_index_html()
        self.assertIn('class="intro-panel"', html)
        self.assertIn('离线运行，不联网', html)
        self.assertIn('功能亮点', html)
        self.assertIn('id="openMiniLabelPageBtn"', html)

    def test_mini_label_entry_is_floating_top_right(self):
        css = self._get_app_css()
        self.assertIn('.mini-nav-btn {', css)
        self.assertIn('position: fixed;', css)
        self.assertIn('top: 16px;', css)
        self.assertIn('right: 20px;', css)

    def test_shutdown_button_is_in_form_actions_and_export_in_results_header(self):
        html = self._get_index_html()
        form_html = html.split('<form id="codeForm">', 1)[1].split('</form>', 1)[0]
        self.assertIn('id="shutdownAppBtn"', form_html)
        self.assertIn('<span class="icon">⚠️</span>', form_html)
        self.assertRegex(
            html,
            re.compile(r'<div class="results-header">[\s\S]*id="exportZipBtn"'),
        )

    def test_compliance_caption_uses_span(self):
        js = self._get_app_js()
        self.assertNotIn('<label class="compliance-caption"', js)
        self.assertIn('<span class="compliance-caption">RoHS</span>', js)
        self.assertIn('<span class="compliance-caption">MSD</span>', js)

    def test_mode_tabs_do_not_use_global_primary_button_selector(self):
        html = self._get_index_html()
        css = self._get_app_css()
        self.assertNotIn('button:not(.btn-soft)', css)
        self.assertIn('class="btn-primary"', html)

    def test_intro_contact_removed_from_top_panel(self):
        html = self._get_index_html()
        css = self._get_app_css()
        self.assertIn('class="intro-panel"', html)
        self.assertNotIn('微信 <code>mayday_my5</code>', html)
        self.assertNotIn('开发者支持', html)
        self.assertIn('grid-template-columns: repeat(4, minmax(160px, 1fr));', css)

    def test_card_pill_is_truncated_but_copy_uses_full_payload(self):
        js = self._get_app_js()
        self.assertIn('const shortText = shortenCodeDisplay(pillText);', js)
        self.assertIn("pill.dataset.fullCode = pillText;", js)
        self.assertIn("copyToClipboard(pill.dataset.fullCode || pillText)", js)

    def test_export_uses_chunked_session_upload(self):
        js = self._get_app_js()
        self.assertIn("const EXPORT_CHUNK_SIZE = 30;", js)
        self.assertIn("'/api/export-zip/session/start'", js)
        self.assertIn("`/api/export-zip/session/${encodeURIComponent(sessionId)}/append`", js)
        self.assertIn("`/api/export-zip/session/${encodeURIComponent(sessionId)}/finish`", js)
        self.assertIn("const chunkForm = new FormData();", js)
        self.assertNotIn("files: latestGeneratedLabels.map(item => ({", js)

    def test_preview_limit_and_summary_marker_exist(self):
        html = self._get_index_html()
        js = self._get_app_js()
        self.assertIn("const MAX_PREVIEW_CARDS = 40;", js)
        self.assertIn("id=\"previewSummary\" class=\"preview-summary\" hidden", html)
        self.assertIn("updatePreviewSummary(rowCount);", js)
        self.assertIn("为保证浏览器流畅，默认仅显示前", js)
        self.assertIn("点击“一键导出 ZIP”将全部", js)

    def test_generation_estimate_ui_marker_exists(self):
        html = self._get_index_html()
        js = self._get_app_js()
        self.assertIn("id=\"estimateText\" class=\"estimate-text\"", html)
        self.assertIn("function updateEstimateText()", js)
        self.assertIn("function formatEstimateDuration(seconds)", js)

    def test_export_pdf_background_flow_markers_exist(self):
        html = self._get_index_html()
        js = self._get_app_js()
        self.assertIn("id=\"exportProgress\"", html)
        self.assertIn("id=\"exportProgressBar\"", html)
        self.assertIn("id=\"exportProgressStage\"", html)
        self.assertIn("const PDF_ASYNC_THRESHOLD = 160;", js)
        self.assertIn("function startBackgroundPdfExport(", js)
        self.assertIn("function pollPdfJobStatus(", js)
        self.assertIn("/api/export-pdf-a4/jobs/start", js)
        self.assertIn("/api/export-pdf-a4/jobs/", js)
        self.assertIn("/api/export-pdf-a4/jobs/${encodeURIComponent(jobId)}/abort", js)

    def test_index_contains_import_controls(self):
        html = self._get_index_html()
        js = self._get_app_js()
        self.assertIn('id="importDataBtn"', html)
        self.assertIn('id="importTemplateLink"', html)
        self.assertIn('id="importFileInput"', html)
        self.assertIn("accept='.xlsx,.xls,.xlsm,.csv'", html)
        self.assertIn("function handleImportClick()", js)
        self.assertIn("function downloadImportTemplate()", js)

    def test_index_contains_shared_sequence_controls(self):
        html = self._get_index_html()
        js = self._get_app_js()
        css = self._get_app_css()
        self.assertIn('id="sharedSequencePanel"', html)
        self.assertIn('id="vendorCodeInput"', html)
        self.assertIn('maxlength="6"', html)
        self.assertIn('id="dateCodeInput"', html)
        self.assertIn('id="sequenceModeSelect"', html)
        self.assertIn('id="seedSerialInput"', html)
        self.assertIn('id="resetSequenceBtn"', html)
        self.assertIn('id="viewHistoryBtn"', html)
        self.assertIn('id="clearChainBtn"', html)
        self.assertIn('id="sequenceHistoryPanel"', html)
        self.assertIn('重置为新流水', html)
        self.assertIn('id="sequenceConflictPanel"', html)
        self.assertIn('id="exportPdfBtn"', html)
        self.assertIn('class="shared-sequence-row shared-sequence-row-top"', html)
        self.assertIn('class="shared-sequence-row shared-sequence-row-bottom"', html)
        self.assertIn('class="import-tools import-tools-inline"', html)
        self.assertIn('previewSequenceAllocation(', js)
        self.assertIn('checkSequenceConflicts(', js)
        self.assertIn('commitSequenceBatch(', js)
        self.assertIn('function exportPdfA4()', js)
        self.assertIn('/api/code/preview-sequence', js)
        self.assertIn('/api/code/check-conflicts', js)
        self.assertIn('/api/code/commit-batch', js)
        self.assertIn('SEQUENCE_HISTORY_PAGE_SIZE = 10', js)
        self.assertIn('renderHistoryPagination(', js)
        self.assertIn('function commitManualBatch(', js)
        self.assertIn('sourceMode: SEQUENCE_MODE_MANUAL', js)
        self.assertIn('/api/export-pdf-a4', js)
        self.assertIn('.shared-sequence-panel', css)
        self.assertIn('.shared-sequence-row', css)
        self.assertIn('applyRuleModeDerivedColumns(modeDef, textareas)', js)
        self.assertIn('.field-hidden-by-rule', css)

    def test_mpn_chinese_validation_marker_exists(self):
        js = self._get_app_js()
        self.assertIn('function validateMpnEncoding(modeDef, columns, textareas)', js)
        self.assertIn('MPN (QVL) 是编码字段，不支持中文', js)

    def test_index_contains_startup_policy_modal(self):
        html = self._get_index_html()
        js = self._get_app_js()
        css = self._get_app_css()
        self.assertIn('id="policyModal"', html)
        self.assertIn('id="policyAgreeCheckbox"', html)
        self.assertIn('id="acceptPolicyBtn"', html)
        self.assertIn('id="rejectPolicyBtn"', html)
        self.assertIn('使用须知、隐私政策与版权声明', html)
        self.assertIn('我已阅读并同意以上条款', html)
        self.assertIn('const POLICY_TIMEOUT_SECONDS = 30;', js)
        self.assertIn('function startStartupPolicyGuard()', js)
        self.assertIn('function rejectPolicyAndExit(', js)
        self.assertIn('.policy-modal-overlay', css)

    def test_p2_coo_and_ref_have_same_vertical_spacing_as_maker_to_coo(self):
        js = self._get_app_js()
        self.assertIn('cooText: { x: 104.0, y: 170.9 }', js)
        self.assertIn('refText: { x: 104.0, y: 184.4 }', js)

    def test_p2_qr_payload_contains_maker_segment(self):
        js = self._get_app_js()
        self.assertIn(
            "const makerQrPayload = `M${makerBase.toUpperCase().replace(/\\s+/g, '')}`;",
            js,
        )
        self.assertIn(
            "const qrPayloadParts = [sCode, pCode, mpnCode, dateCode, lotCode, qtyCode, makerQrPayload, cooCode, refCode];",
            js,
        )

    def test_box_coo_display_uses_raw_value_but_qr_uses_prefixed_code(self):
        js = self._get_app_js()
        self.assertIn("const fourLCode = fourLValue ? `4L${fourLValue}` : '';", js)
        self.assertIn("const cooText = fourLValue || 'N/A';", js)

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

    def test_mini_label_page_uses_own_template_assets(self):
        response = self.client.get('/mini-label')
        self.assertEqual(response.status_code, 200)
        html = response.get_data(as_text=True)
        response.close()

        self.assertIn('普通物料小标签生成', html)
        self.assertIn('id="miniImportDataBtn"', html)
        self.assertIn('id="miniForm"', html)
        self.assertIn('<link rel="stylesheet" href="/static/css/mini_app.css">', html)
        self.assertIn('<script src="/static/js/mini_app.js" defer></script>', html)

    def test_mini_label_pn_has_barcode_and_compact_lower_sections(self):
        js = self._get_mini_app_js()
        self.assertIn('const pnBarcode = await makeBarcode(pn', js)
        self.assertIn('drawBarcodeNoStretch(', js)
        self.assertIn('const section2H = Math.round(innerH * 0.18);', js)
        self.assertNotIn('ctx.moveTo(margin, split2Y);', js)


if __name__ == '__main__':
    unittest.main()
