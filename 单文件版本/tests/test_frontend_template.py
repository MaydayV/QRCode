import unittest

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
        self.assertIn('name="msdLevel"', html)
        self.assertIn('name="rohsLevel"', html)


if __name__ == '__main__':
    unittest.main()
