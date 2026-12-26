"""Offline regression cases. No capture permissions, GUI, or log fixtures required."""
import contextlib
import io
import json
from pathlib import Path
import sys
import unittest
from unittest.mock import patch

from analyse_capture import compare, draw_summary, main, parse, summary


def frame(t, image=1, lag=1, scan=None):
    row = f"{t+lag} frame {t} 20 20 {image} 255 1 2"
    return row if scan is None else f"{row} {t+lag} {t+lag+scan}"


def stream(base, *rows):
    return parse([f"0 mode live base={base}", *rows])


class CaptureTest(unittest.TestCase):
    def test_missing_samples_are_not_a_hold(self):
        # Reproduce the old 109 ms gap, where log records arrived 1.3 ms apart.
        old = stream(0, frame(3934, 1, 110.5), frame(4043, 2, 2.8), frame(4051, 2))
        row = summary(old, 50)
        self.assertEqual(row["image_gap"]["ms"], 109)
        self.assertEqual(row["hold_ms"], 8)
        self.assertEqual(row["delay_basis"], "post_scan")
        self.assertEqual(row["at_image_gap"]["arrival_delta_ms"], 1.3)
        self.assertIsNone(row["scan_ms"])
        same = stream(0, frame(0), frame(10), frame(130), frame(145))
        self.assertEqual(summary(same, 50)["hold_ms"], 15)

    def test_idle_and_duplicate_pts(self):
        data = stream(0, frame(0), frame(10), frame(10), "20 status 20 1",
                      "30 status 30 1", frame(40), frame(50), frame(60), frame(70, 2))
        row = summary(data, 50)
        self.assertEqual((row["idle"], row["idle_ms"]), (2, 10))
        self.assertEqual((row["duplicate_pts"], row["hold_ms"]), (1, 20))
        self.assertEqual(row["change_gap_ms"], 70)
        self.assertEqual((row["image_gap"]["ms"], row["unobserved"]["ms"]), (30, 10))

    def test_draws_do_not_fill_missing_images(self):
        gap = dict(ms=109, start=0, end=109)
        line = "desktopUI sample continuity draws "
        result = draw_summary([line+"1000 1010 1030 1080 1110"], 1000, gap)
        self.assertEqual((result["max_draw_ms"], result["draws_in_image_gap"]), (50, 3))
        self.assertEqual(gap["ms"], 109)
        self.assertIsNone(draw_summary([line+"1030 1080"], 1000, gap)["draws_in_image_gap"])
        with self.assertRaises(ValueError):
            draw_summary([line+"1001 1000"], 1000, gap)

    def test_entry_and_scan(self):
        data = stream(0, frame(0, lag=-1, scan=3), frame(20, lag=8, scan=1.25))
        row = summary(data, 50)
        self.assertEqual((row["delay_basis"], row["delay_ms"], row["scan_ms"]), ("entry", 8, 3))

    def test_pair_keeps_primary_edges_and_excludes_rounded_endpoints(self):
        a = stream(1000, frame(0), frame(80, 3), frame(130))
        b = stream(900.5, frame(100), frame(120, 2), frame(140, 2), frame(160, 3), frame(180, 3))
        result = compare(a, b)
        self.assertEqual(result["offset_ms"], -99.5)
        self.assertEqual(result["in_primary_gap"], 3)
        self.assertEqual(result["new_images_in_primary_gap"], 1)
        self.assertEqual(result["image_gap"], dict(start=80.5, end=130, ms=49.5))

    def test_invalid_data(self):
        for lines in ([], [frame(0)], [frame(10), frame(0)], [frame(0), frame(0)],
                      ["0 frame 1"], [frame(0), frame(10, scan=2)], ["0 STOP"]):
            with self.assertRaises(ValueError):
                parse(lines)
        a = stream(0, frame(0), frame(40))
        with self.assertRaises(ValueError):
            compare(a, stream(1000, frame(0), frame(40)))
        with self.assertRaises(ValueError):
            compare(a, parse([frame(0), frame(40)]))

    def test_cli_regression_limits(self):
        text = "\n".join([frame(0), "20 status 20 1", frame(40), frame(50), "50 SPACE"])
        def check(data, *args):
            out = io.StringIO()
            with patch.object(Path, "read_text", return_value=data), \
                 patch.object(sys, "argv", ["analyse_capture", "test.log", "--json", *args]), \
                 contextlib.redirect_stdout(out), contextlib.redirect_stderr(io.StringIO()):
                code = main()
            self.assertEqual(bool(code), bool(json.loads(out.getvalue())["errors"]))
            return code
        self.assertEqual(check(text, "--max-unobserved-ms", "20", "--min-spaces", "1"), 0)
        for flag in ("--max-gap-ms", "--max-unobserved-ms", "--max-hold-ms", "--min-spaces"):
            self.assertEqual(check(text, flag, "5"), 1)
        self.assertEqual(check(text + "\n" + frame(60, 2), "--max-change-ms", "65"), 0)
        for rows in [
            [frame(0), "20 status 20 1", frame(60), frame(105, 2)],
            [frame(0), frame(10, 2), "20 status 20 1", frame(118, 2)],
            [frame(0), frame(110)],
        ]:
            self.assertEqual(check("\n".join(rows), "--max-change-ms", "90"), 1)
        self.assertEqual(check(text.replace("20 20", "0 0")), 1)


if __name__ == "__main__":
    unittest.main()
