import unittest
from pathlib import Path


class PackagingScriptsTests(unittest.TestCase):
    def setUp(self):
        self.root = Path(__file__).resolve().parent.parent

    def test_windows_build_script_bundles_static_assets(self):
        script = (self.root / 'build' / 'build_windows.bat').read_text(encoding='utf-8')
        self.assertIn('app\\\\static', script)
        self.assertRegex(script, r'--add-data\s+"%[^%]*%;app\\\\static"')

    def test_macos_build_script_bundles_static_assets(self):
        script = (self.root / 'build' / 'build_macos.sh').read_text(encoding='utf-8')
        self.assertIn('app/static', script)
        self.assertIn('app/static:app/static', script)


if __name__ == '__main__':
    unittest.main()
