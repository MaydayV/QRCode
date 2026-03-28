import io
import tempfile
import unittest
import warnings
from pathlib import Path

from app.main import create_app

warnings.filterwarnings("ignore", category=ResourceWarning)


class ImportTableApiTests(unittest.TestCase):
    def setUp(self):
        self._tmpdir = tempfile.TemporaryDirectory()
        app = create_app()
        app.config.update(TESTING=True, CODE_REGISTRY_PATH=str(Path(self._tmpdir.name) / 'code_registry.db'))
        self.client = app.test_client()

    def tearDown(self):
        self._tmpdir.cleanup()

    def test_box_csv_import_returns_columns(self):
        csv_text = (
            'BOX ID,P/N,QTY,MPN (QVL),Maker,4L,MITAC P/N description\n'
            'B0001,P0001,1000,RC0402,YAGEO,TW,desc-1\n'
            'B0002,P0002,2000,RC0402,VISHAY,CN,desc-2\n'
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
        self.assertEqual(payload['rowCount'], 2)
        self.assertEqual(payload['columns'][0], ['B0001', 'B0002'])
        self.assertEqual(payload['columns'][1], ['P0001', 'P0002'])
        self.assertEqual(payload['columns'][2], ['1000', '2000'])
        self.assertEqual(payload['columns'][6], ['desc-1', 'desc-2'])

    def test_box_xlsx_import_returns_columns(self):
        from openpyxl import Workbook

        workbook = Workbook()
        sheet = workbook.active
        sheet.append(['BOX ID', 'P/N', 'QTY', 'MPN (QVL)', 'Maker', '4L', 'MITAC P/N description'])
        sheet.append(['B0003', 'P0003', 3000, 'RC0402', 'YAGEO', 'TW', 'desc-3'])
        sheet.append(['B0004', 'P0004', 4000, 'RC0402', 'VISHAY', 'CN', 'desc-4'])

        bio = io.BytesIO()
        workbook.save(bio)
        bio.seek(0)

        response = self.client.post(
            '/api/import-table',
            data={
                'mode': 'box',
                'file': (bio, 'box.xlsx'),
            },
            content_type='multipart/form-data',
        )

        self.assertEqual(response.status_code, 200)
        payload = response.get_json()
        self.assertTrue(payload['ok'])
        self.assertEqual(payload['rowCount'], 2)
        self.assertEqual(payload['columns'][0], ['B0003', 'B0004'])
        self.assertEqual(payload['columns'][2], ['3000', '4000'])

    def test_p2_csv_import_returns_columns(self):
        csv_text = (
            'P2,PN,QTY,MPN (QVL),DATE,Lot No.,Manufacturer,4L,REF\n'
            '359111500401FA,271061220106,4000,RC0402FR-0722RL,1504,150411A,YAGEO,TW,R0000000\n'
        )
        response = self.client.post(
            '/api/import-table',
            data={
                'mode': 'p2',
                'file': (io.BytesIO(csv_text.encode('utf-8')), 'p2.csv'),
            },
            content_type='multipart/form-data',
        )

        self.assertEqual(response.status_code, 200)
        payload = response.get_json()
        self.assertTrue(payload['ok'])
        self.assertEqual(payload['rowCount'], 1)
        self.assertEqual(payload['columns'][0], ['359111500401FA'])
        self.assertEqual(payload['columns'][4], ['1504'])
        self.assertEqual(payload['columns'][8], ['R0000000'])

    def test_mini_csv_import_returns_columns(self):
        csv_text = (
            'PN,QTY,MPN (QVL)\n'
            '271061220106,4000,RC0402FR-0722RL\n'
        )
        response = self.client.post(
            '/api/import-table',
            data={
                'mode': 'mini',
                'file': (io.BytesIO(csv_text.encode('utf-8')), 'mini.csv'),
            },
            content_type='multipart/form-data',
        )

        self.assertEqual(response.status_code, 200)
        payload = response.get_json()
        self.assertTrue(payload['ok'])
        self.assertEqual(payload['rowCount'], 1)
        self.assertEqual(payload['columns'][0], ['271061220106'])
        self.assertEqual(payload['columns'][1], ['4000'])
        self.assertEqual(payload['columns'][2], ['RC0402FR-0722RL'])

    def test_import_rejects_invalid_header_order(self):
        csv_text = (
            'BOX ID,QTY,P/N,MPN (QVL),Maker,4L,MITAC P/N description\n'
            'B0001,1000,P0001,RC0402,YAGEO,TW,desc\n'
        )
        response = self.client.post(
            '/api/import-table',
            data={
                'mode': 'box',
                'file': (io.BytesIO(csv_text.encode('utf-8')), 'bad.csv'),
            },
            content_type='multipart/form-data',
        )

        self.assertEqual(response.status_code, 400)
        payload = response.get_json()
        self.assertFalse(payload['ok'])
        self.assertIn('expectedHeaders', payload)


if __name__ == '__main__':
    unittest.main()
