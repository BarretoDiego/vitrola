import json
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from tempfile import TemporaryDirectory
import threading
import time
import unittest
from unittest.mock import patch
from urllib.error import HTTPError
from urllib.parse import parse_qs, urlencode, urlsplit
from urllib.request import Request, urlopen

from pairing import INVITE_SECONDS, PairError, Pairing, code_for


class PairingTests(unittest.TestCase):
    def setUp(self):
        temporary = TemporaryDirectory()
        self.addCleanup(temporary.cleanup)
        self.path = Path(temporary.name) / "pairing.db"
        self.pair = Pairing(self.path, "http://127.0.0.1:1", "test-library", "test-password", catalog=True)

    def invite(self):
        link = self.pair.invite("https://music.example", "Minha Discoteca")["url"]
        return parse_qs(urlsplit(link).fragment)["pair"][0]

    def server(self, handler):
        service = ThreadingHTTPServer(("127.0.0.1", 0), handler)
        thread = threading.Thread(target=service.serve_forever)
        thread.start()

        def stop():
            service.shutdown()
            service.server_close()
            thread.join()

        self.addCleanup(stop)
        return f"http://127.0.0.1:{service.server_port}"

    def test_one_use_expiry_denial_and_rotation(self):
        self.assertEqual(code_for("00112233445566778899aabbccddeeff", "ffeeddccbbaa99887766554433221100"), "557775")
        secret = self.invite()
        first = self.pair.claim({"secret": secret, "nonce": "0" * 32})["requestId"]
        self.pair.decide(first, False)
        self.assertEqual(self.pair.result(first, secret), {"status": "denied"})
        second = self.pair.claim({"secret": secret, "nonce": "1" * 32})["requestId"]
        replacement = self.invite()
        self.assertEqual(self.pair.result(second, secret), {"status": "denied"})
        with self.assertRaises(PairError) as expired, patch("pairing.time.time", return_value=time.time() + INVITE_SECONDS + 1):
            self.pair.claim({"secret": replacement, "nonce": "2" * 32})
        self.assertEqual(expired.exception.status, 410)

    def test_http_delivery_range_and_revocation(self):
        received = []
        pair = self.pair

        class Handler(BaseHTTPRequestHandler):
            def log_message(self, *_):
                pass

            def do_GET(self):
                received.append((self.path, self.headers.get("Range")))
                self.send_response(206)
                self.send_header("Content-Type", "audio/flac")
                self.send_header("Content-Range", "bytes 2-4/9")
                self.send_header("Content-Length", "3")
                self.end_headers()
                self.wfile.write(b"LaC")

        class Gateway(Handler):
            def do_GET(self):
                self.dispatch()

            do_POST = do_GET

            def dispatch(self):
                pair.handle(self)

        self.pair.upstream = self.server(Handler)
        origin = self.server(Gateway)
        root = origin + "/api/pair/v1/claims"
        secret = self.invite()
        headers = {"Content-Type": "application/json", "X-Pair-Secret": secret}
        body = json.dumps({"secret": secret, "nonce": "2" * 32, "device": "Teste"}).encode()

        def read(url, *, data=None, extra=None):
            with urlopen(Request(url, data=data, headers=headers if extra is None else extra), timeout=5) as reply:
                return json.load(reply)

        claim = read(root, data=body)
        self.assertEqual(read(root, data=body), claim)
        status = root + "/" + claim["requestId"]
        self.assertEqual(read(status), {"status": "pending"})
        self.pair.decide(claim["requestId"], True)
        with self.assertRaises(PairError) as spent:
            self.pair.claim({"secret": secret, "nonce": "3" * 32})
        self.assertEqual(spent.exception.status, 410)
        approved = read(status)
        self.assertTrue(approved["catalog"])
        self.assertEqual(read(status), approved)
        with self.assertRaises(HTTPError) as wrong_secret:
            read(status, extra={"X-Pair-Secret": "f" * 32})
        self.assertEqual(wrong_secret.exception.code, 410)
        wrong_secret.exception.close()
        read(status + "/ack", data=b"{}")
        self.assertEqual(read(status), {"status": "approved"})
        # A restart reloads the device registry without persisting its clear-text key.
        pair = Pairing(self.path, self.pair.upstream, "test-library", "test-password")
        query = urlencode({"apiKey": approved["key"], "id": "track", "u": "injected", "p": "ignored"})
        media = origin + "/paired/rest/stream.view?" + query
        with urlopen(Request(media, headers={"Range": "bytes=2-4"}), timeout=5) as reply:
            self.assertEqual((reply.status, reply.headers["Content-Range"], reply.read()), (206, "bytes 2-4/9", b"LaC"))
        path, byte_range = received[-1]
        params = parse_qs(urlsplit(path).query)
        self.assertEqual((params["u"], params["id"], byte_range), (["test-library"], ["track"], "bytes=2-4"))
        self.assertTrue({"apiKey", "p"}.isdisjoint(params))
        with self.assertRaises(HTTPError) as forbidden:
            read(origin + "/paired/rest/createUser.view?" + query)
        self.assertEqual(forbidden.exception.code, 403)
        forbidden.exception.close()
        pair.revoke(claim["requestId"])
        with self.assertRaises(HTTPError) as revoked:
            read(media)
        self.assertEqual(revoked.exception.code, 401)
        revoked.exception.close()


if __name__ == "__main__":
    unittest.main()
