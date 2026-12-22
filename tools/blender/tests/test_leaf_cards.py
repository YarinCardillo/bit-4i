import math
import sys
import unittest
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
import leaf_cards


class LeafCardsTest(unittest.TestCase):
    def setUp(self):
        self.centre = (0, 0, 1.6)
        self.vertices = [
            (radius * math.cos(angle), radius * math.sin(angle), 1.6 + z)
            for z, radius in ((-0.4, 0.28), (0, 0.6), (0.4, 0.28))
            for angle in (index * math.tau / 12 for index in range(12))
        ]

    def test_seed_controls_a_small_number_of_broad_sprays(self):
        cards = leaf_cards.tree_cards(self.centre, self.vertices, 7)
        self.assertEqual(len(cards), 12)
        self.assertEqual(cards, leaf_cards.tree_cards(self.centre, self.vertices, 7))
        self.assertNotEqual(cards, leaf_cards.tree_cards(self.centre, self.vertices, 8))
        self.assertEqual({card.band for card in leaf_cards.tree_cards(self.centre, self.vertices, 7)}, {0, 1, 2})

    def test_generated_quads_face_the_fixed_camera_and_span_three_art_pixels(self):
        minimum = 3 / 48  # Blender units are metres.
        camera = (-24.0374, -21.3273, 28.4594)  # glTF maps Blender (x, y, z) to (x, z, -y).
        cards = leaf_cards.tree_cards(self.centre, self.vertices, 7)
        for card in cards:
            corners = [position for position, _ in leaf_cards.card_corners(card)]
            for a, b in zip(corners, corners[1:] + corners[:1]):
                self.assertGreaterEqual(math.dist(a, b) + 1e-8, minimum)
                self.assertAlmostEqual(sum((y - x) * n for x, y, n in zip(a, b, camera)), 0)

    def test_tree_sprays_vary_rotation_and_uv_offset_with_clump_position(self):
        cards = leaf_cards.tree_cards(self.centre, self.vertices, 7)
        moved_centre = (self.centre[0] + 1, *self.centre[1:])
        moved_vertices = [(x + 1, y, z) for x, y, z in self.vertices]
        moved_cards = leaf_cards.tree_cards(moved_centre, moved_vertices, 7)
        self.assertEqual(len({card.uv_offset for card in cards}), len(cards))
        for card, moved in zip(cards, moved_cards, strict=True):
            self.assertTupleEqual(tuple(round(v, 6) for v in moved.centre),
                                  tuple(round(v, 6) for v in (card.centre[0] + 1, *card.centre[1:])))
            self.assertNotEqual(card.roll, moved.roll)
            self.assertNotEqual(card.uv_offset, moved.uv_offset)
            self.assertTrue(all(abs(offset) <= 0.1 for offset in card.uv_offset))

    def test_exported_corner_normals_point_out_from_each_smooth_proxy(self):
        tree_cards = leaf_cards.tree_cards(self.centre, self.vertices, 7)
        for card in tree_cards:
            corners = leaf_cards.card_corners(card)
            self.assertNotEqual(corners[0][1], corners[1][1])
            for point, normal in corners:
                radial = tuple(p - c for p, c in zip(point, self.centre))
                self.assertAlmostEqual(math.hypot(*normal), 1)
                self.assertAlmostEqual(sum(p * n for p, n in zip(radial, normal)), math.hypot(*radial))

if __name__ == '__main__':
    unittest.main()
