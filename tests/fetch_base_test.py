import contextlib
import hashlib
import importlib.util
import io
import tempfile
import unittest
from pathlib import Path
from unittest.mock import patch

spec = importlib.util.spec_from_file_location('fetch_base', Path(__file__).resolve().parents[1] / 'tools/fetch-base.py')
fetch = importlib.util.module_from_spec(spec)
spec.loader.exec_module(fetch)


class FetchTests(unittest.TestCase):
    def setUp(self):
        self.data = b'reviewed test input'
        self.source = {'url': 'https://example.test/base.ipa', 'bytes': len(self.data),
                       'sha256': hashlib.sha256(self.data).hexdigest()}

    def run_fetch(self, arguments, data=None):
        with patch('sys.argv', ['fetch-base.py'] + arguments), \
                patch.object(fetch.json, 'loads', return_value=self.source), \
                patch.object(fetch.urllib.request, 'urlopen', return_value=io.BytesIO(data if data is not None else self.data)) as request, \
                contextlib.redirect_stdout(io.StringIO()):
            fetch.main()
            return request

    def test_default_is_read_only_and_performs_no_network_request(self):
        self.run_fetch([]).assert_not_called()

    def test_existing_input_is_never_overwritten(self):
        with tempfile.TemporaryDirectory() as directory:
            output = Path(directory) / 'base.ipa'
            output.write_bytes(b'owner original')
            with self.assertRaisesRegex(ValueError, 'refusing to overwrite'):
                self.run_fetch(['--out', str(output)])
            self.assertEqual(output.read_bytes(), b'owner original')

    def test_hash_mismatch_leaves_no_output_or_temporary_file(self):
        with tempfile.TemporaryDirectory() as directory:
            output = Path(directory) / 'base.ipa'
            with self.assertRaisesRegex(ValueError, 'mismatch'):
                self.run_fetch(['--out', str(output)], b'x' * len(self.data))
            self.assertEqual(list(Path(directory).iterdir()), [])

    def test_only_verified_bytes_are_published_and_reruns_are_idempotent(self):
        with tempfile.TemporaryDirectory() as directory:
            output = Path(directory) / 'base.ipa'
            self.run_fetch(['--out', str(output)])
            self.assertEqual(output.read_bytes(), self.data)
            self.run_fetch(['--out', str(output)]).assert_not_called()


if __name__ == '__main__':
    unittest.main()
