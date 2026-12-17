"""Better Stack heartbeat. Send only success/failure, never command output."""
import getpass
import http.client
import os
from pathlib import Path
import re
import stat
import sys
import warnings


def parse(url):
    match = re.fullmatch(r"https://((?:incidents|uptime)\.betterstack\.com)(/api/v1/heartbeat/[A-Za-z0-9_-]{12,160})", url)
    if not match:
        raise ValueError("Invalid heartbeat address")
    return match.groups()


def ping(url, failed):
    host, path = parse(url)
    conn = http.client.HTTPSConnection(host, timeout=10)
    try:
        conn.request("GET", path + ("/fail" if failed else ""))
        response = conn.getresponse()
        if not 200 <= response.status < 300:
            raise RuntimeError("Unexpected acknowledgement")
    finally:
        conn.close()


def read_key(path):
    if not path.is_absolute() or path.suffix != ".key":
        raise ValueError("Expected absolute credential path")
    with os.fdopen(os.open(path, os.O_RDONLY | os.O_NOFOLLOW | os.O_NONBLOCK)) as handle:
        info = os.fstat(handle.fileno())
        if (not stat.S_ISREG(info.st_mode) or stat.S_IMODE(info.st_mode) != 0o600
                or info.st_uid != os.geteuid() or info.st_size > 512):
            raise ValueError("Invalid credential permissions")
        return handle.read().strip()


def main(args):
    if not args:
        sys.exit("To test alerts, run python -I infra/scripts/heartbeat.py drill\n"
                 "Enter the dedicated drill URL only at the hidden prompt.")
    if args == ["drill"] or (len(args) == 2 and args[0] == "save"):
        if not sys.stdin.isatty():
            raise ValueError("Interactive terminal required")
        warnings.simplefilter("error", getpass.GetPassWarning)
        url = getpass.getpass("Dedicated heartbeat URL (hidden): ").strip()
        parse(url)
        if args[0] == "save":
            path = Path(args[1])
            if not path.is_absolute() or path.suffix != ".key":
                raise ValueError("Expected .key path")
            with os.fdopen(os.open(path, os.O_CREAT | os.O_EXCL | os.O_WRONLY, 0o600), "w") as handle:
                handle.write(url + "\n")
            print("Saved locally. No request sent.")
            return
        ping(url, False)
        print("Initial heartbeat accepted. Sending a test failure.")
        ping(url, True)
        input("Check your alert inbox. Press Enter to report recovery. ")
        ping(url, False)
        print("Recovery accepted. Confirm email delivery separately. Pause the drill after the missing-run test.")
    elif len(args) == 2 and args[1] in ("ok", "fail"):
        ping(read_key(Path(args[0])), args[1] == "fail")
    else:
        raise ValueError("Invalid invocation")


if __name__ == "__main__":
    try:
        main(sys.argv[1:])
    except Exception:
        sys.exit("Heartbeat failed. Check credentials, permissions, connection and provider status.")
