import unittest

import server


class AlbumMatchingTests(unittest.TestCase):
    def test_exact_apostrophe_and_accent_matching(self):
        self.assertTrue(server.album_text_matches("What's Going On", False, "What’s Going On"))
        self.assertTrue(server.album_text_matches("Sibérie m'était contéee", False, "Sibérie m’était contéee (2004)"))
        self.assertTrue(server.album_text_matches("Raio X Brasil", False, "Raio X do Brasil"))

    def test_acronym_and_prefix_matching(self):
        self.assertTrue(server.album_text_matches("MMLP2", False, "The Marshall Mathers LP2"))
        self.assertTrue(server.album_text_matches("MTBMB", False, "Music to Be Murdered By (explicit)"))
        self.assertTrue(server.album_text_matches("O Glorioso Retorno", True, "O Glorioso Retorno de Quem Nunca Esteve Aqui"))
        self.assertFalse(server.album_text_matches("From Zero", False, "Hybrid Theory"))

    def test_folder_disc_segment_resolution(self):
        self.assertEqual(
            server.folder_album_segment("Michael Jackson/HIStory_ Greatest Hits, Vol. 1 (1995)/Disc 01"),
            "HIStory_ Greatest Hits, Vol. 1 (1995)",
        )
        self.assertEqual(
            server.folder_album_segment("Queen/Queen II (1974)/CD 2"),
            "Queen II (1974)",
        )

    def test_match_item_albums_detects_saved_missing_and_pending(self):
        item = {
            "id": "pilar-racionais",
            "artist": "Racionais MC's",
            "title": "Discografia Completa",
            "highlights": [
                "Raio X Brasil (1993)",
                "Sobrevivendo no Inferno (1997)",
                "Cores & Valores (2014)",
            ],
        }
        nd = [
            {"name": "Raio X do Brasil", "songCount": 8, "url": "https://example/album/1"},
            {"name": "Sobrevivendo no Inferno", "songCount": 12, "url": "https://example/album/2"},
        ]
        folders = [{"relPath": "Racionais MC's/Sobrevivendo no Inferno (1997)"}]
        pending = [{"source": "transmission", "name": "Racionais MC's - Cores e Valores (2014) [FLAC]"}]

        res = server.match_item_albums(item, nd, folders, pending)
        self.assertTrue(res["Raio X Brasil (1993)"]["present"])
        self.assertEqual(res["Raio X Brasil (1993)"]["songCount"], 8)
        self.assertTrue(res["Sobrevivendo no Inferno (1997)"]["present"])
        self.assertFalse(res["Cores & Valores (2014)"]["present"])
        self.assertTrue(res["Cores & Valores (2014)"]["pending"])
        self.assertEqual(res["Cores & Valores (2014)"]["pendingSource"], "transmission")


if __name__ == "__main__":
    unittest.main()
