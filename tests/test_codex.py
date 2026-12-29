"""No login, API or real Codex invocation required."""
from pathlib import Path
import sys
import unittest
from unittest.mock import patch

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "app"))
from core import codex_link as link

old=("legacy",);new=("current",);partial=("partial",)
versions={"legacy":"0.130.0-alpha.5","current":"0.180.0-alpha.5.1","partial":"0.194.0"}
def fake_probe(cmd,args,*_):
    if args==['--version']:return 0,'codex-cli '+versions[cmd[0]]
    if args==['exec','--help']:
        if cmd==partial:return 0,'--ephemeral --ignore-user-config'
        return 0,'--ephemeral --ignore-user-config --image --output-last-message'
    if args==['login','status']:
        if cmd==old:return 1,'Error loading configuration: config.toml unknown variant'
        return 0,'Logged in using ChatGPT'
    raise AssertionError(args)
class CodexTests(unittest.TestCase):
  def test_discovery(self):
    with patch.object(link,"_probe",side_effect=fake_probe),patch.object(link,"_key",return_value=((0,0),)):
        for pool in [[old,new],[new,old],[old,partial,new],[partial,new,old]]:
            with patch.object(link,"programs",return_value=pool):
                self.assertEqual(link.select()['cmd'], new)
                self.assertEqual(link.status()['state'], 'signed_in')
        with patch.object(link,"programs",return_value=[partial]):
            self.assertEqual(link.status()['state'], 'incompatible')
        with patch.object(link,"programs",return_value=[old]):
            self.assertEqual(link.status()['state'], 'unknown')
        with patch.object(link,"programs",return_value=[]):
            self.assertEqual(link.status()['state'], 'missing')

  def test_diagnostics(self):
    examples=[
        ('Error loading configuration: unknown variant ultra','兼容'),
        ('ERROR: 401 unauthorized','登录'),('Error: usage limit reached','限制'),
        ('ERROR: model is not supported by the current account','默认模型'),
        ('ERROR: Failed to connect to the server','网络'),('ERROR: 403 forbidden','权限'),
        ('ERROR: 503 server error','服务暂时'),('ERROR: Image inputs not supported','图片')]
    for msg,needle in examples:
        note=link.failure(msg+' test-id-never-display')
        self.assertIn(needle, note)
        self.assertNotIn('test-id-never-display', note)

  def test_version_order(self):
    versions = ["0.181.0","0.181.0-alpha.16","0.181.0-alpha.3","0.99.0"]
    self.assertEqual(sorted(versions,key=link._order,reverse=True), versions)


if __name__ == "__main__":
    unittest.main()
