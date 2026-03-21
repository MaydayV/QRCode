import unittest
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
        self.assertIn('name="msdLevel"', html)
        self.assertIn('name="rohsLevel"', html)
        self.assertIn('id="shutdownAppBtn"', html)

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
