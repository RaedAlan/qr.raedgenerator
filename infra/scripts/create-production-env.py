"""Create a new private release.env. Run from a verified root-owned release."""
import getpass
import os
from pathlib import Path
import re
import secrets
import stat
import sys
import warnings


def require(ok):
    if not ok:
        raise ValueError("Invalid private configuration")


def values(path):
    result = {}
    for line in path.read_text().splitlines():
        if line and not line.startswith("#"):
            name, sep, value = line.partition("=")
            require(sep and name not in result)
            result[name] = value
    return result


def provision(template, stage, directory, release, key):
    require(re.fullmatch(r"[a-f0-9]{7,40}", release))
    require(not directory.is_symlink() and directory.is_dir())
    require(directory.stat().st_uid == os.geteuid() and stat.S_IMODE(directory.stat().st_mode) == 0o700)
    require(stage.is_file() and not stage.is_symlink() and stat.S_IMODE(stage.stat().st_mode) == 0o600)
    old = values(stage)
    config = values(template)
    require(set(config) == {"APP_HOST", "REDIRECT_HOST", "MAIL_FROM", "RESEND_API_KEY",
                            "DB_PASSWORD", "API_PASSWORD", "RESOURCE_LIMIT", "TLS_DIR",
                            "HTTPS_PORT", "INDEXABLE", "RELEASE"})
    require(config["INDEXABLE"] == "false" and config["TLS_DIR"] == "/etc/smartqr/smartqr-prod/tls")
    require(1024 < int(config["HTTPS_PORT"]) < 65536 and config["HTTPS_PORT"] != old["HTTPS_PORT"])
    require(config["RESOURCE_LIMIT"].isdigit() and int(config["RESOURCE_LIMIT"]) > 0)
    require(re.fullmatch(r"[\w.+-]+@[a-z0-9.-]+", config["MAIL_FROM"]))
    require(config["APP_HOST"] != config["REDIRECT_HOST"])
    for name in ["APP_HOST", "REDIRECT_HOST"]:
        host = config[name]
        require(re.fullmatch(r"[a-z0-9][a-z0-9.-]*\.[a-z]{2,63}", host))
        require(host not in [old["APP_HOST"], old["REDIRECT_HOST"]])
        require(not host.endswith((".test", ".invalid", ".localhost", ".example", "example.com")))
    require(re.fullmatch(r"re_[a-zA-Z0-9_-]{16,}", key) and key != old["RESEND_API_KEY"])
    require(all(not config[name] for name in ["RESEND_API_KEY", "API_PASSWORD", "DB_PASSWORD"]))
    config.update(RELEASE=release, RESEND_API_KEY=key,
                  DB_PASSWORD=secrets.token_hex(32), API_PASSWORD=secrets.token_hex(32))
    require(len({config["DB_PASSWORD"], config["API_PASSWORD"], old["DB_PASSWORD"], old["API_PASSWORD"]}) == 4)
    path = directory / "release.env"
    with os.fdopen(os.open(path, os.O_WRONLY | os.O_CREAT | os.O_EXCL, 0o600), "w") as output:
        output.writelines(f"{name}={value}\n" for name, value in config.items())
        output.flush()
        os.fsync(output.fileno())


if __name__ == "__main__":
    try:
        require(len(sys.argv) == 3 and os.geteuid() == 0 and sys.stdin.isatty())
        warnings.simplefilter("error", getpass.GetPassWarning)
        template = Path(__file__).resolve().parents[1] / "production.env.example"
        provision(template, Path(sys.argv[2]), Path("/etc/smartqr/prod"), sys.argv[1],
                  getpass.getpass("Production sending-only Resend key (hidden): "))
        print("Created private configuration. No containers started or mail sent.")
    except Exception:
        sys.exit("Configuration refused. Check approved template, release, staging reference, key and protected paths.")
