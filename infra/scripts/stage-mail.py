"""Install a sending-only key interactively on the private staging host."""
import getpass
import os
from pathlib import Path
import re
import stat
import subprocess
import sys
import tempfile


def replace_config(path, text):
    with tempfile.NamedTemporaryFile(dir=path.parent, mode="w", delete=False) as file:
        file.write(text)
        file.flush()
        os.fsync(file.fileno())
    os.replace(file.name, path)


def update(path, key, restart):
    if path.is_symlink() or stat.S_IMODE(path.stat().st_mode) != 0o600:
        raise ValueError("Expected a private staging environment file")
    current = path.read_text()
    if not re.fullmatch(r"re_[a-zA-Z0-9_-]{16,200}", key):
        raise ValueError("Unexpected key format")
    if not re.search(r"^INDEXABLE=false$", current, re.M) or not re.search(r"^HTTPS_PORT=18443$", current, re.M):
        raise ValueError("Expected restricted staging")
    changed, count = re.subn(r"^RESEND_API_KEY=.*$", "RESEND_API_KEY=" + key, current, flags=re.M)
    if count != 1:
        raise ValueError("Expected one sending key")
    replace_config(path, changed)
    try:
        restart()
    except BaseException:
        replace_config(path, current)
        print("Restored previous configuration. Restarting previous API.", file=sys.stderr)
        restart()
        raise


if __name__ == "__main__":
    if not sys.stdin.isatty():
        sys.exit("Run interactively over SSH")
    root = Path.home() / "smartqr-stage"
    envfile = root / "private/stage.env"
    version = re.search(r"^RELEASE=([a-f0-9]{7,40})$", envfile.read_text(), re.M)
    if not version:
        sys.exit("Missing release SHA")
    release = root / version[1]
    subprocess.run(["sudo", "-v"], check=True)

    def restart_api():
        subprocess.run(["sudo", "docker", "compose", "--env-file", str(envfile),
                        "-p", "smartqr-stage", "-f", "compose.production.yaml", "up",
                        "-d", "--wait", "--no-deps", "--no-build", "--force-recreate", "api"],
                       cwd=release, check=True, timeout=120)

    update(envfile, getpass.getpass("Staging Resend key (hidden): "), restart_api)
    print("Staging API is healthy. Inbox delivery still needs verification.")
