"""No live credentials, DNS requests or real API calls."""
import hashlib
import json
import os
import tempfile
import unittest
from pathlib import Path
from unittest.mock import patch

import b2_upload as client


class Transfer(unittest.TestCase):
    def setUp(self):
        folder = tempfile.TemporaryDirectory()
        self.addCleanup(folder.cleanup)
        self.folder = Path(folder.name)
        self.key = dict(bucketId="testbucket", keyId="dummyKeyId", applicationKey="dummySecret")
        self.file = self.folder / "smartqr-stage-20261216T000000Z.dump.gpg"
        self.data = b"\x85" + b"synthetic fixture" * 20000
        self.file.write_bytes(self.data)
        self.allowed = dict(buckets=[{"id": "testbucket"}], capabilities=["writeFiles"],
                            namePrefix="smartqr-stage/")
        self.storage = dict(apiUrl="https://api001.backblazeb2.com", allowed=self.allowed)
        self.target = dict(bucketId="testbucket", authorizationToken="upload-token",
                           uploadUrl="https://pod-001.backblaze.com/b2api/v4/b2_upload_file?bucket=testbucket")
        self.sha = hashlib.sha256(self.data).hexdigest()
        self.receipt = dict(bucketId="testbucket", action="upload", fileId="test-id",
                            fileName="smartqr-stage/" + self.file.name, contentLength=len(self.data),
                            contentSha1=hashlib.sha1(self.data, usedforsecurity=False).hexdigest(),
                            fileInfo={"sha256": self.sha})
        mock = patch.object(client.http.client, "HTTPSConnection")
        self.connection = mock.start()
        self.addCleanup(mock.stop)
        self.http = self.connection.return_value
        self.http.getresponse.return_value.status = 200

    def send(self):
        responses = [dict(authorizationToken="account-token", apiInfo={"storageApi": self.storage}),
                     self.target, self.receipt]
        self.http.getresponse.return_value.read.side_effect = [json.dumps(r).encode() for r in responses]
        return client.upload("smartqr-stage", self.file, self.key)

    def test_upload(self):
        def verify(method, path, body, headers):
            if path.startswith("/b2api/v4/b2_upload_file"):
                self.assertEqual(method, "POST")
                self.assertEqual(headers["Authorization"], "upload-token")
                self.assertEqual(headers["X-Bz-File-Name"], self.receipt["fileName"])
                self.assertEqual(headers["X-Bz-Info-sha256"], self.sha)
                self.assertEqual(body.read(), self.data)
        self.http.request.side_effect = verify
        self.assertEqual(self.send(), self.sha)
        self.assertEqual(self.http.request.call_count, 3)
        self.assertEqual(self.http.close.call_count, 3)

    def test_scope(self):
        for field, value in [("capabilities", ["writeFiles", "deleteFiles"]),
                             ("namePrefix", "smartqr-prod/"), ("buckets", [{"id": "other"}]),
                             ("buckets", [{"id": "testbucket"}, {"id": "other"}])]:
            with patch.dict(self.allowed, {field: value}), self.assertRaises(ValueError):
                self.send()
        self.assertEqual(self.http.request.call_count, 4)

    def test_destination(self):
        for target, field, value in [(self.storage, "apiUrl", "https://api001.backblazeb2.com.invalid"),
                                     (self.target, "uploadUrl", "https://pod.backblaze.com@invalid/upload"),
                                     (self.target, "bucketId", "other")]:
            with patch.dict(target, {field: value}), self.assertRaises(ValueError):
                self.send()
        self.http.getresponse.return_value.status = 307
        with self.assertRaises(ValueError):
            self.send()
        self.assertEqual(self.http.request.call_count, 6)

    def test_receipt(self):
        for field, value in [("contentLength", 2), ("fileName", "wrong"), ("contentSha1", "bad"),
                             ("fileInfo", {"sha256": "bad"}), ("bucketId", "wrong"), ("fileId", "")]:
            with patch.dict(self.receipt, {field: value}), self.assertRaises(ValueError):
                self.send()

    def test_archive(self):
        for data in [b"", b"plain dump", b"\x85" + bytes(client.LIMIT["smartqr-stage"])]:
            self.file.write_bytes(data)
            with self.assertRaises(ValueError):
                self.send()
        self.connection.assert_not_called()

    @unittest.skipUnless(os.name == "posix", "POSIX mode checks run on Linux")
    def test_private_key_file(self):
        path = self.folder / "fixture.key"
        path.write_text(json.dumps(self.key))
        path.chmod(0o644)
        with self.assertRaises(ValueError):
            client.read_key(path)
        path.chmod(0o600)
        self.assertEqual(client.read_key(path), self.key)
        link = self.folder / "link.key"
        link.symlink_to(path)
        with self.assertRaises(OSError):
            client.read_key(link)


if __name__ == "__main__":
    unittest.main()
