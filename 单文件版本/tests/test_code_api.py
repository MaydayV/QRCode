import io
import tempfile
import unittest
import base64
import zipfile
from pathlib import Path

from app.code_registry import CodeRegistry
from app.main import create_app

_BASE_PNG = base64.b64decode(
    "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+iXkQAAAAASUVORK5CYII="
)


class CodeApiTests(unittest.TestCase):
    def setUp(self):
        self._tmpdir = tempfile.TemporaryDirectory()
        self.db_path = Path(self._tmpdir.name) / 'code_registry.db'
        app = create_app()
        app.config.update(TESTING=True, CODE_REGISTRY_PATH=str(self.db_path))
        self.client = app.test_client()

    def tearDown(self):
        self._tmpdir.cleanup()

    def test_preview_sequence_endpoint_returns_next_serials(self):
        response = self.client.post(
            '/api/code/preview-sequence',
            json={
                'labelType': 'box',
                'vendorCode': 'V001',
                'dateCode': '0323',
                'seedSerial': 'BOX0001',
                'count': 2,
            },
        )

        self.assertEqual(response.status_code, 200)
        payload = response.get_json()
        self.assertTrue(payload['ok'])
        self.assertEqual(payload['lastNumber'], 0)
        self.assertEqual(payload['nextNumber'], 1)
        self.assertEqual(
            [item['fullCode'] for item in payload['serials']],
            ['V0010323BOX0001', 'V0010323BOX0002'],
        )

    def test_preview_sequence_reset_to_new_chain_requires_seed(self):
        response = self.client.post(
            '/api/code/preview-sequence',
            json={
                'labelType': 'box',
                'vendorCode': 'V001',
                'dateCode': '0323',
                'seedSerial': '',
                'count': 1,
                'resetToNewChain': True,
            },
        )
        self.assertEqual(response.status_code, 400)
        payload = response.get_json()
        self.assertFalse(payload['ok'])
        self.assertIn('seedSerial', payload['error'])

    def test_barcode_endpoint_normalizes_fullwidth_ascii(self):
        response = self.client.get('/api/barcode?text=PA．01．002．0041&scale=8&height=28')
        self.assertEqual(response.status_code, 200)
        self.assertEqual(response.content_type, 'image/png')

    def test_barcode_endpoint_returns_400_for_unsupported_characters(self):
        response = self.client.get('/api/barcode?text=P测试123&scale=8&height=28')
        self.assertEqual(response.status_code, 400)
        payload = response.get_json()
        self.assertIsInstance(payload, dict)
        self.assertIn('error', payload)

    def test_barcode_endpoint_strips_zero_width_characters(self):
        response = self.client.get('/api/barcode?text=1P%E2%80%8C0402WGF1742TCE&scale=8&height=28')
        self.assertEqual(response.status_code, 200)
        self.assertEqual(response.content_type, 'image/png')

    def test_commit_batch_endpoint_rejects_duplicate_history(self):
        response = self.client.post(
            '/api/code/commit-batch',
            json={
                'labelType': 'box',
                'vendorCode': 'V001',
                'dateCode': '0323',
                'sourceMode': 'rule',
                'codes': ['BOX0001', 'BOX0002'],
            },
        )

        self.assertEqual(response.status_code, 200)
        payload = response.get_json()
        self.assertTrue(payload['ok'])
        self.assertEqual(payload['inserted'], 2)
        self.assertTrue(payload['batchId'])

        duplicate_response = self.client.post(
            '/api/code/commit-batch',
            json={
                'labelType': 'box',
                'vendorCode': 'V001',
                'dateCode': '0323',
                'sourceMode': 'rule',
                'codes': ['BOX0001', 'BOX0002'],
            },
        )

        self.assertEqual(duplicate_response.status_code, 409)
        duplicate_payload = duplicate_response.get_json()
        self.assertFalse(duplicate_payload['ok'])
        self.assertEqual(duplicate_payload['historyConflicts'][0]['row'], 1)
        self.assertEqual(duplicate_payload['historyConflicts'][0]['reason'], 'duplicate-in-history')

    def test_import_table_reports_conflicts_with_line_numbers(self):
        registry = CodeRegistry(self.db_path)
        registry.commit_batch(
            label_type='box',
            codes=['B0001'],
            vendor_code='V001',
            date_code='0323',
            source_mode='manual',
        )

        csv_text = (
            'BOX ID,P/N,QTY,MPN (QVL),Maker,4L,MITAC P/N description\n'
            'B0001,P0001,1000,RC0402,YAGEO,TW,dup-from-history\n'
        )
        response = self.client.post(
            '/api/import-table',
            data={
                'mode': 'box',
                'file': (io.BytesIO(csv_text.encode('utf-8')), 'box.csv'),
            },
            content_type='multipart/form-data',
        )

        self.assertEqual(response.status_code, 200)
        payload = response.get_json()
        self.assertTrue(payload['ok'])
        self.assertEqual(payload['rowCount'], 1)
        self.assertEqual(payload['conflicts'][0]['row'], 2)
        self.assertEqual(payload['conflicts'][0]['reason'], 'duplicate-in-history')

    def test_export_pdf_a4_endpoint_accepts_multipart_images(self):
        response = self.client.post(
            '/api/export-pdf-a4',
            data={
                'mode': 'box',
                'images': (io.BytesIO(_BASE_PNG), 'label-001.png'),
            },
            content_type='multipart/form-data',
        )

        self.assertEqual(response.status_code, 200)
        self.assertEqual(response.mimetype, 'application/pdf')
        self.assertTrue(response.data.startswith(b'%PDF-'))

    def test_export_pdf_a4_endpoint_returns_zip_when_exceeds_single_page_capacity(self):
        images = [(io.BytesIO(_BASE_PNG), f'label-{idx:03d}.png') for idx in range(33)]
        response = self.client.post(
            '/api/export-pdf-a4',
            data={
                'mode': 'p2',
                'images': images,
            },
            content_type='multipart/form-data',
        )

        self.assertEqual(response.status_code, 200)
        self.assertEqual(response.mimetype, 'application/zip')

        zip_bytes = io.BytesIO(response.data)
        with zipfile.ZipFile(zip_bytes, 'r') as zf:
            names = sorted(zf.namelist())
            self.assertEqual(len(names), 2)
            self.assertTrue(all(name.endswith('.pdf') for name in names))
            first_pdf = zf.read(names[0])
            second_pdf = zf.read(names[1])
            self.assertTrue(first_pdf.startswith(b'%PDF-'))
            self.assertTrue(second_pdf.startswith(b'%PDF-'))

    def test_code_history_can_list_and_delete_batch(self):
        batch_id = ''
        for idx in range(12):
            commit = self.client.post(
                '/api/code/commit-batch',
                json={
                    'labelType': 'box',
                    'vendorCode': '195262',
                    'dateCode': '5130',
                    'sourceMode': 'rule',
                    'codes': [f'1952625130BOX{idx + 1:04d}'],
                },
            )
            self.assertEqual(commit.status_code, 200)
            if idx == 0:
                batch_id = commit.get_json()['batchId']

        history_response = self.client.get('/api/code/history?labelType=box&page=1&pageSize=10')
        self.assertEqual(history_response.status_code, 200)
        history_payload = history_response.get_json()
        self.assertTrue(history_payload['ok'])
        self.assertEqual(history_payload['page'], 1)
        self.assertEqual(history_payload['pageSize'], 10)
        self.assertEqual(history_payload['total'], 12)
        self.assertEqual(history_payload['totalPages'], 2)
        self.assertEqual(len(history_payload['items']), 10)
        self.assertTrue(history_payload['hasNext'])
        self.assertFalse(history_payload['hasPrev'])

        page2 = self.client.get('/api/code/history?labelType=box&page=2&pageSize=10').get_json()
        self.assertEqual(page2['page'], 2)
        self.assertEqual(len(page2['items']), 2)
        self.assertFalse(page2['hasNext'])
        self.assertTrue(page2['hasPrev'])
        self.assertTrue(any(item['batchId'] == batch_id for item in page2['items']))

        delete_response = self.client.post(
            '/api/code/history/delete-batch',
            json={'labelType': 'box', 'batchId': batch_id},
        )
        self.assertEqual(delete_response.status_code, 200)
        self.assertEqual(delete_response.get_json()['deleted'], 1)

        history_after = self.client.get('/api/code/history?labelType=box&page=1&pageSize=10').get_json()
        self.assertFalse(any(item['batchId'] == batch_id for item in history_after['items']))

    def test_code_history_can_clear_current_chain_by_seed_serial(self):
        self.client.post(
            '/api/code/commit-batch',
            json={
                'labelType': 'box',
                'vendorCode': '195262',
                'dateCode': '5130',
                'sourceMode': 'rule',
                'codes': ['1952625130BOX0001', '1952625130BOX0002'],
            },
        )

        clear_response = self.client.post(
            '/api/code/history/clear-chain',
            json={
                'labelType': 'box',
                'vendorCode': '195262',
                'dateCode': '5130',
                'seedSerial': 'BOX0001',
            },
        )
        self.assertEqual(clear_response.status_code, 200)
        self.assertEqual(clear_response.get_json()['deleted'], 2)

        preview_response = self.client.post(
            '/api/code/preview-sequence',
            json={
                'labelType': 'box',
                'vendorCode': '195262',
                'dateCode': '5130',
                'seedSerial': 'BOX0001',
                'count': 1,
                'resetToNewChain': True,
            },
        )
        self.assertEqual(preview_response.status_code, 200)
        payload = preview_response.get_json()
        self.assertEqual(payload['serials'][0]['fullCode'], '1952625130BOX0001')


if __name__ == '__main__':
    unittest.main()
