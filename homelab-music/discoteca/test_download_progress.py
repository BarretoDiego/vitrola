import io
import unittest
from unittest import mock

import server


class FakeResponse(io.BytesIO):
    def __init__(self, body: bytes, length: int | None):
        super().__init__(body)
        self.headers = {"Content-Length": str(length)} if length is not None else {}


class DownloadProgressTests(unittest.TestCase):
    def test_job_reports_fraction_when_size_is_known(self):
        job = server.add_job("direct", "teste", item_id="item", album_key="album")
        out = io.BytesIO()
        server.copy_with_progress(FakeResponse(b"x" * 1000, 1000), out, job, "faixa")
        self.assertEqual(job["albumKey"], "album")
        self.assertEqual(job["receivedBytes"], 1000)
        self.assertEqual(job["totalBytes"], 1000)
        self.assertEqual(job["progress"], 1.0)

    def test_progress_stays_unknown_without_content_length_until_the_end(self):
        job = server.add_job("direct", "teste")
        server.update_job(job, received=10, total=0)
        self.assertIsNone(job["progress"])
        self.assertEqual(job["totalBytes"], 0)
        server.copy_with_progress(FakeResponse(b"x" * 300, None), io.BytesIO(), job, "faixa")
        # Ao terminar, o total passa a ser o que chegou e a fração fecha em 100%.
        self.assertEqual(job["totalBytes"], 300)
        self.assertEqual(job["progress"], 1.0)

    def test_album_request_marks_album_and_rolls_back_on_failure(self):
        job = server.add_job("direct", "teste", item_id="item", album_key="album")
        calls = []
        with mock.patch.object(server, "update_album_state", side_effect=lambda i, a, p: calls.append((i, a, p["status"]))), \
             mock.patch.object(server, "validate_public_url", side_effect=ValueError("Host nao permitido")):
            server.direct_download_worker("https://exemplo.invalid/a.zip", "Artista - Album", "item", job, "album")
        self.assertEqual(calls, [("item", "album", "a_baixar")])
        self.assertEqual(job["status"], "error")


if __name__ == "__main__":
    unittest.main()
