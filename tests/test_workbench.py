"""Small, offline tests that can run before first-time setup."""
import hashlib
import json
from pathlib import Path
import sys
import tempfile
import unittest
from unittest.mock import patch

ROOT = Path(__file__).resolve().parents[1]
sys.path[:0] = [str(ROOT / "app"), str(ROOT / "scripts")]
import prepare
import studio
from core import media, providers, research
from core.jobs import UserError


class WorkbenchTests(unittest.TestCase):
    def test_time_range(self):
        self.assertEqual(media.time_pair({"start": -1, "end": 100}, 12), (0, 12))
        for start in [12, 15, "nan", "inf", "oops"]:
            with self.subTest(start=start), self.assertRaises(UserError):
                media.time_pair({"start": start}, 12)

    def test_export_filename(self):
        self.assertEqual(studio.safe_name("../a:b?"), "_a_b_")
        self.assertEqual(studio.safe_name(" ... "), "导出")

    def test_local_api_without_key(self):
        config = providers.configuration(dict(provider="compatible", model="vision",
                                               base="http://127.0.0.1:8080/v1/responses",
                                               protocol="responses"))
        self.assertEqual(config["base"], "http://127.0.0.1:8080/v1")
        self.assertEqual(config["key"], "")

    def test_reject_invalid_api_destinations(self):
        for base in ("http://example.org/v1", "https://example.org/v1?t=1",
                     "https://user@example.org/v1", "file:///tmp/x", "https://x/#x"):
            with self.subTest(base=base), self.assertRaises(UserError):
                providers.configuration(dict(provider="compatible", model="vision", base=base, key="test"))

    def test_codex_config_discards_api_fields(self):
        config = providers.configuration(dict(provider="codex", key="example", base="https://example.org"))
        self.assertEqual(config, {"provider": "codex", "model": ""})

    def test_private_study_requires_explicit_consent(self):
        for value in (False, None, 1, "yes"):
            with self.subTest(value=value), self.assertRaises(UserError):
                research.require({"privateStudy": value})
        research.require({"privateStudy": True})

    def test_demo_and_license_files(self):
        demo = json.loads((ROOT / "app/assets/demo.json").read_bytes())
        self.assertTrue(demo)
        self.assertTrue((ROOT / "app/licenses/来源与许可.txt").exists())
        self.assertIn(b"ftyp", (ROOT / "app/assets/demo.mp4").read_bytes()[:16])


class InstallerTests(unittest.TestCase):
    def test_manifest(self):
        specs = [prepare.PLAN["python"]]
        for group in ("windows", "media", "speech"):
            specs.extend(prepare.PLAN[group])
        self.assertEqual(len(set(s["file"] for s in specs)), len(specs))
        for spec in specs:
            self.assertTrue(spec["url"].startswith("https://"))
            self.assertRegex(spec["sha256"], r"^[0-9a-f]{64}$")
            self.assertGreater(spec["size"], 0)
            self.assertEqual(Path(spec["file"]).name, spec["file"])
            self.assertNotIn("cmlr", spec["url"].lower())

    def test_reject_unsafe_archive_paths(self):
        for path in ("../bad", "/absolute", "web/../../secret", "C:/unsafe", "x\\..\\file"):
            with self.subTest(path=path), self.assertRaises(ValueError):
                prepare.target(path)

    def test_offline_rejects_corrupt_cache_without_download(self):
        data = b"asset"
        spec = dict(file="asset", target="assets/asset", kind="file", size=len(data),
                    url="https://example.org/asset", sha256=hashlib.sha256(data).hexdigest())
        with tempfile.TemporaryDirectory() as d, patch.object(prepare, "CACHE", Path(d)), \
                patch.object(prepare, "APP", Path(d) / "app"), \
                patch.object(prepare.urllib.request, "urlopen") as request:
            path = Path(d) / spec["file"]
            path.write_bytes(b"wrong")
            with self.assertRaises(RuntimeError):
                prepare.install(spec, offline=True)
            path.write_bytes(data)
            prepare.install(spec, offline=True)
            self.assertEqual((prepare.APP / spec["target"]).read_bytes(), data)
            request.assert_not_called()


if __name__ == "__main__":
    unittest.main()
