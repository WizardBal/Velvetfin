import json
import sys
import tempfile
import unittest
import zipfile
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / 'tools' / 'rig'))
try:
    from run_discovery import baseline_identity
finally:
    sys.path.remove(str(ROOT / 'tools' / 'rig'))


class TrustedBaselineTest(unittest.TestCase):
    def test_matching_version_is_not_sufficient(self):
        with tempfile.TemporaryDirectory(dir=ROOT / '.test-results') as directory:
            archive = Path(directory) / 'fake.zip'
            with zipfile.ZipFile(archive, 'w') as output:
                output.writestr('plugin/meta.json', json.dumps({'version': '1.2.0.19'}))
                output.writestr('plugin/Jellyfin.Plugin.Velvetfin.dll', b'untrusted')
            with self.assertRaisesRegex(ValueError, 'trusted'):
                baseline_identity(archive)


if __name__ == '__main__':
    unittest.main()
