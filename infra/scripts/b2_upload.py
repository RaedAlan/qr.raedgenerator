"""Upload one encrypted Smart QR archive to private B2 storage using the native v4 API."""
import base64
import hashlib
import http.client
import json
import os
import re
import stat
import sys
from pathlib import Path
from urllib.parse import urlsplit

# Two production snapshots per day for 30 days at this ceiling use 6 GB.
LIMIT = {"smartqr-stage": 10_000_000, "smartqr-prod": 100_000_000}
AUTHORIZE = "https://api.backblazeb2.com/b2api/v4/b2_authorize_account"


def require(condition):
    if not condition:
        raise ValueError("Backup validation failed")


def read_key(path):
    require(path.is_absolute() and path.suffix == ".key")
    with os.fdopen(os.open(path, os.O_RDONLY | os.O_NOFOLLOW | os.O_NONBLOCK)) as stream:
        info = os.fstat(stream.fileno())
        require(stat.S_ISREG(info.st_mode) and info.st_uid == os.geteuid()
                and stat.S_IMODE(info.st_mode) == 0o600 and info.st_size < 4096)
        key = json.load(stream)
    require(set(key) == {"bucketId", "keyId", "applicationKey"})
    for entry in key.values():
        require(isinstance(entry, str) and re.fullmatch(r"[A-Za-z0-9_+/=-]{8,256}", entry))
    return key


def request(url, token, headers=None, body=None):
    # HTTPSConnection does not follow redirects or send credentials via a proxy.
    parsed = urlsplit(url)
    connection = http.client.HTTPSConnection(parsed.hostname, timeout=60)
    try:
        target = parsed.path + ("?" + parsed.query if parsed.query else "")
        connection.request("GET" if body is None else "POST", target, body,
                           {"Authorization": token, **(headers or {})})
        response = connection.getresponse()
        require(response.status == 200)
        return json.loads(response.read(65536))
    finally:
        connection.close()


def upload(project, archive, key):
    require(project in LIMIT and re.fullmatch(project + r"-[0-9]{8}T[0-9]{6}Z\.dump\.gpg", archive.name))
    require(not archive.is_symlink() and archive.is_file())
    with archive.open("rb") as stream:
        size = os.fstat(stream.fileno()).st_size
        require(0 < size <= LIMIT[project])
        # Reject accidental plaintext. The actual encryption boundary is backup.sh.
        require(stream.read(1) in (b"\x84", b"\x85", b"\x86", b"\xc1"))
        stream.seek(0)
        sha1 = hashlib.sha1(usedforsecurity=False)  # Required B2 transport checksum.
        digest = hashlib.sha256()
        for block in iter(lambda: stream.read(256 * 1024), b""):
            sha1.update(block)
            digest.update(block)
        stream.seek(0)

        prefix = project + "/"
        bucket = key["bucketId"]
        basic = base64.b64encode((key["keyId"] + ":" + key["applicationKey"]).encode()).decode()
        auth = request(AUTHORIZE, "Basic " + basic)
        storage = auth["apiInfo"]["storageApi"]
        allowed = storage["allowed"]
        require(allowed["capabilities"] == ["writeFiles"] and allowed["namePrefix"] == prefix
                and len(allowed["buckets"]) == 1 and allowed["buckets"][0]["id"] == bucket)
        api = storage["apiUrl"]
        require(re.fullmatch(r"https://api[0-9]+\.backblazeb2\.com", api))
        target = request(api + "/b2api/v4/b2_get_upload_url", auth["authorizationToken"],
                         {"Content-Type": "application/json"}, json.dumps({"bucketId": bucket}).encode())
        require(target["bucketId"] == bucket)
        url = target["uploadUrl"]
        require(re.fullmatch(r"https://[a-z0-9-]+\.backblaze(?:b2)?\.com/b2api/v[0-9]+/b2_upload_file(?:[/?][^\s#]*)?", url))
        name = prefix + archive.name
        receipt = request(url, target["authorizationToken"], {
            "Content-Type": "application/octet-stream",
            "Content-Length": str(size),
            "X-Bz-File-Name": name,
            "X-Bz-Content-Sha1": sha1.hexdigest(),
            "X-Bz-Info-sha256": digest.hexdigest(),
        }, stream)
        require(receipt["action"] == "upload" and receipt["bucketId"] == bucket
                and receipt["fileName"] == name and receipt["contentLength"] == size
                and receipt["contentSha1"] == sha1.hexdigest() and receipt["fileId"]
                and receipt["fileInfo"]["sha256"] == digest.hexdigest())
        return digest.hexdigest()


if __name__ == "__main__":
    try:
        result = upload(os.environ["COMPOSE_PROJECT_NAME"], Path(sys.argv[1]),
                        read_key(Path(os.environ["B2_KEY_FILE"])))
    except Exception:
        # Provider response bodies, URLs and error details can contain credentials.
        sys.exit("B2 transfer failed. Check archive, key permissions, scope, network and account limits.")
    print("B2 upload acknowledged. Ciphertext SHA-256", result)
