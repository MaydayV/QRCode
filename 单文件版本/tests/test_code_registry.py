import os
import sqlite3
import tempfile
import unittest
from pathlib import Path

from app.code_registry import CodeRegistry, parse_serial_tail


class CodeRegistryTests(unittest.TestCase):
    def test_parse_serial_tail_parses_numeric_suffix(self):
        self.assertEqual(parse_serial_tail('00001'), ('', 1, 5))
        self.assertEqual(parse_serial_tail('CPU0001'), ('CPU', 1, 4))

    def test_parse_serial_tail_rejects_missing_numeric_suffix(self):
        with self.assertRaises(ValueError):
            parse_serial_tail('CPU')

    def test_preview_sequence_uses_remaining_history_and_keeps_label_types_independent(self):
        with tempfile.TemporaryDirectory() as tmpdir:
            db_path = Path(tmpdir) / 'code_registry.db'
            registry = CodeRegistry(db_path)

            registry.commit_batch(
                label_type='box',
                codes=['BOX0001', 'BOX0002'],
                vendor_code='V001',
                date_code='0323',
                source_mode='rule',
            )
            registry.commit_batch(
                label_type='p2',
                codes=['P20001'],
                vendor_code='V001',
                date_code='0323',
                source_mode='rule',
            )

            with sqlite3.connect(db_path) as conn:
                conn.execute(
                    "DELETE FROM code_registry WHERE label_type = ? AND full_code = ?",
                    ('box', 'BOX0002'),
                )
                conn.commit()

            box_preview = registry.preview_sequence(
                label_type='box',
                vendor_code='V001',
                date_code='0323',
                seed_serial='BOX0001',
                count=2,
            )
            p2_preview = registry.preview_sequence(
                label_type='p2',
                vendor_code='V001',
                date_code='0323',
                seed_serial='P20001',
                count=1,
            )

            self.assertEqual(box_preview['lastNumber'], 1)
            self.assertEqual(box_preview['nextNumber'], 2)
            self.assertEqual(
                [item['fullCode'] for item in box_preview['serials']],
                ['V0010323BOX0002', 'V0010323BOX0003'],
            )
            self.assertEqual(p2_preview['nextNumber'], 20002)
            self.assertEqual([item['fullCode'] for item in p2_preview['serials']], ['V0010323P20002'])

    def test_preview_sequence_reset_to_new_chain_requires_seed_and_starts_from_seed(self):
        with tempfile.TemporaryDirectory() as tmpdir:
            db_path = Path(tmpdir) / 'code_registry.db'
            registry = CodeRegistry(db_path)
            registry.commit_batch(
                label_type='box',
                codes=['V0010323BOX0008'],
                vendor_code='V001',
                date_code='0323',
                source_mode='rule',
            )

            with self.assertRaises(ValueError):
                registry.preview_sequence(
                    label_type='box',
                    vendor_code='V001',
                    date_code='0323',
                    seed_serial='',
                    count=1,
                    reset_to_new_chain=True,
                )

            preview = registry.preview_sequence(
                label_type='box',
                vendor_code='V001',
                date_code='0323',
                seed_serial='BOX0005',
                count=2,
                reset_to_new_chain=True,
            )
            self.assertEqual(preview['lastNumber'], 4)
            self.assertEqual(preview['nextNumber'], 5)
            self.assertEqual(
                [item['fullCode'] for item in preview['serials']],
                ['V0010323BOX0005', 'V0010323BOX0006'],
            )

    def test_check_conflicts_reports_batch_and_history_rows(self):
        with tempfile.TemporaryDirectory() as tmpdir:
            db_path = Path(tmpdir) / 'code_registry.db'
            registry = CodeRegistry(db_path)
            registry.commit_batch(
                label_type='box',
                codes=['BOX0001'],
                vendor_code='V001',
                date_code='0323',
                source_mode='manual',
            )

            payload = registry.check_conflicts('box', ['BOX0002', 'BOX0002', 'BOX0001'])

            self.assertEqual(payload['batchConflicts'], [
                {'row': 2, 'code': 'BOX0002', 'reason': 'duplicate-in-batch'}
            ])
            self.assertEqual(payload['historyConflicts'], [
                {'row': 3, 'code': 'BOX0001', 'reason': 'duplicate-in-history'}
            ])


if __name__ == '__main__':
    unittest.main()
