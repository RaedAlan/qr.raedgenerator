import os
from pathlib import Path
import shutil
import subprocess
import tempfile
import unittest
from unittest.mock import patch

import heartbeat


URL = "https://incidents.betterstack.com/api/v1/heartbeat/placeholder-only"
SCRIPTS = Path(__file__).resolve().parent


class Heartbeat(unittest.TestCase):
    @patch("heartbeat.ping")
    def test_missing_command(self, ping):
        with self.assertRaisesRegex(SystemExit, "heartbeat.py drill"):
            heartbeat.main([])
        ping.assert_not_called()

    @patch("heartbeat.http.client.HTTPSConnection")
    def test_status_only(self, connection):
        http = connection.return_value
        http.getresponse.return_value.status = 200
        for state, suffix in [(False, ""), (True, "/fail")]:
            heartbeat.ping(URL, state)
            connection.assert_called_with("incidents.betterstack.com", timeout=10)
            http.request.assert_called_with("GET", "/api/v1/heartbeat/placeholder-only" + suffix)
        http.getresponse.return_value.status = 302
        with self.assertRaises(RuntimeError):
            heartbeat.ping(URL, False)
        self.assertEqual(http.request.call_count, 3)
        self.assertEqual(http.close.call_count, 3)

    @patch("heartbeat.http.client.HTTPSConnection")
    def test_bad_destinations(self, connection):
        for url in [URL.replace("https:", "http:"), URL + "?other", URL + "/fail",
                    URL.replace(".com", ".com@other.test"), URL + "\n"]:
            with self.assertRaises(ValueError):
                heartbeat.ping(url, False)
        connection.assert_not_called()

    @patch("heartbeat.ping")
    def test_drill(self, ping):
        with patch("sys.stdin.isatty", return_value=True), patch("getpass.getpass", return_value=URL), \
                patch("builtins.input"):
            heartbeat.main(["drill"])
        self.assertEqual([call.args[1] for call in ping.call_args_list], [False, True, False])

    def test_key(self):
        with tempfile.TemporaryDirectory() as folder:
            path = Path(folder) / "monitor.key"
            with patch("sys.stdin.isatty", return_value=True), patch("getpass.getpass", return_value=URL):
                heartbeat.main(["save", str(path)])
                with self.assertRaises(FileExistsError):
                    heartbeat.main(["save", str(path)])
            self.assertEqual(heartbeat.read_key(path), URL)
            path.chmod(0o644)
            with self.assertRaises(ValueError):
                heartbeat.read_key(path)

    def test_wrapper(self):
        with tempfile.TemporaryDirectory() as folder:
            work = Path(folder)
            scripts = work / "infra" / "scripts"
            scripts.mkdir(parents=True)
            shutil.copyfile(SCRIPTS / "run", work / "run")
            (work / "ops.env").write_text(f'RELEASE_DIR="{work}"\nMONITOR_HEARTBEAT_FILE=/monitor.key\n'
                                          'BACKUP_HEARTBEAT_FILE=/backup.key\n')
            (scripts / "heartbeat.py").write_text("import sys; print(*sys.argv[1:])")
            for job, code, status in [("backup", 0, "ok"), ("monitor", 7, "fail")]:
                (scripts / (job + ".sh")).write_text(f"exit {code}\n")
                result = subprocess.run(["bash", str(work / "run"), job], capture_output=True, text=True)
                self.assertEqual(result.returncode, code, result.stderr)
                self.assertEqual(result.stdout.strip(), f"/{job}.key {status}")
            (scripts / "heartbeat.py").write_text("raise SystemExit(1)")
            self.assertEqual(subprocess.run(["bash", str(work / "run"), "backup"]).returncode, 1)


if __name__ == "__main__":
    unittest.main()
