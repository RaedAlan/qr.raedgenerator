from pathlib import Path
import runpy
import stat
import tempfile
import unittest

scripts = Path(__file__).resolve().parent
helper = runpy.run_path(str(scripts / "create-production-env.py"))
template = scripts.parent / "production.env.example"


class PrivateEnv(unittest.TestCase):
    def setUp(self):
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.root = Path(tmp.name)
        self.stage = self.root / "stage.env"
        self.stage.write_text("APP_HOST=staging.test\nREDIRECT_HOST=go.staging.test\nHTTPS_PORT=18443\n"
                              "DB_PASSWORD=fake-one\nAPI_PASSWORD=fake-two\nRESEND_API_KEY=re_" + "a"*32 + "\n")
        self.stage.chmod(0o600)
        self.target = self.root / "release.env"

    def create(self, source=template, key="re_" + "b"*32):
        helper["provision"](source, self.stage, self.root, "5de261f", key)

    def test_separation_and_no_overwrite(self):
        self.create()
        config = helper["values"](self.target)
        self.assertEqual(stat.S_IMODE(self.target.stat().st_mode), 0o600)
        self.assertNotEqual(config["DB_PASSWORD"], config["API_PASSWORD"])
        self.assertEqual(len(config["API_PASSWORD"]), 64)
        self.assertEqual(config["INDEXABLE"], "false")
        with self.assertRaises(FileExistsError):
            self.create()
        self.assertEqual(helper["values"](self.target), config)

    def test_refusals(self):
        for key in ["", "re_" + "a"*32, "re_invalid", "re_" + "c"*32 + "\nOTHER=value"]:
            with self.assertRaises(ValueError):
                self.create(key=key)
        source = self.root / "bad.env"
        for setting in ["INDEXABLE=true", "APP_HOST=staging.test", "HTTPS_PORT=18443",
                        "APP_HOST=app.test", "DB_PASSWORD=preset", "PUBLIC_IPV4=0.0.0.0"]:
            name, value = setting.split("=")
            config = helper["values"](template)
            config[name] = value
            source.write_text("".join(f"{k}={v}\n" for k, v in config.items()))
            with self.assertRaises(ValueError):
                self.create(source)
        self.stage.chmod(0o644)
        with self.assertRaises(ValueError):
            self.create()
        self.assertFalse(self.target.exists())


if __name__ == "__main__":
    unittest.main()
