"""Offline regression cases. No capture permissions, GUI, or log fixtures required."""
import contextlib
import io
import json
from pathlib import Path
import subprocess
import sys
import tempfile
import unittest
from unittest.mock import patch

from analyse_capture import spin_stalls, warmup_gap, layer_summary, action_summary, compare, draw_summary, main, parse, summary


def frame(t, image=1, lag=1, scan=None):
    row = f"{t+lag} frame {t} 20 20 {image} 255 1 2"
    return row if scan is None else f"{row} {t+lag} {t+lag+scan}"


def stream(base, *rows):
    return parse([f"0 mode live base={base}", *rows])


class CaptureTest(unittest.TestCase):
    def test_stall_replay_requires_images_on_both_paths(self):
        main = stream(100, *[frame(t, t) for t in range(0, 1601, 10)])
        other = stream(50, *[frame(t+50, t) for t in range(0, 1601, 15)])
        main.wall = 10000
        logs = ["desktopUI sample continuity draws 10080 10700 11500"]
        for clip in (1, 2):
            now = 9400+700*clip
            for delay in (45, 25, 16, 66, 193):
                logs.append(f"desktopUI sample continuity stall {clip} {delay} {now} {now+delay}")
                now += delay+5
        result = spin_stalls(logs, main, other)
        self.assertEqual([row["blocked_ms"] for row in result], [193, 193])
        for changed in (logs[:-1], logs[::-1], logs + [logs[-1]],
                        logs+["desktopUI sample continuity draws 10300"]):
            with self.assertRaises(ValueError):
                spin_stalls(changed, main, other)
        static = stream(50, *[frame(t+50) for t in range(0, 1601, 10)])
        with self.assertRaisesRegex(ValueError, "different pet images"):
            spin_stalls(logs, main, static)
        with self.assertRaisesRegex(ValueError, "outside capture"):
            spin_stalls(logs, main, stream(50, *[frame(t+50, t) for t in range(0, 901, 10)]))

    def test_exit_gap_uses_real_trailing_samples_from_each_clock(self):
        cues = ["1100 begin", "1200 end"]
        a = stream(1000, *[frame(i) for i in range(0, 321, 10)])
        b = stream(950, *[frame(i) for i in range(50, 251, 10)],
                   "260 status 260 1", frame(275.91875), *[frame(i) for i in range(280, 381, 10)])
        for left, right, key in [(a, b, "witness"), (b, a, "primary")]:
            row = action_summary(left, right, cues, check_exit=True)
            self.assertEqual(row[key+"_image_gap"]["ms"], 10)
            self.assertAlmostEqual(row[key+"_exit_gap"]["ms"], 25.91875)
        short = stream(950, *[frame(i) for i in range(50, 350, 10)])
        with self.assertRaisesRegex(ValueError, "witness.*exit window"):
            action_summary(a, short, cues, check_exit=True)
        self.assertNotIn("primary_exit_gap", action_summary(a, short, cues))

    def test_exit_gap_includes_intervals_crossing_both_edges(self):
        cues = ["20 begin", "200 end"]
        for start in [90, 290]:
            t = [i for i in range(0, 351, 10) if not start < i < start + 40]
            a = stream(0, *[frame(i) for i in t])
            row = action_summary(a, a, cues, check_exit=True)
            self.assertEqual(row["primary_exit_gap"]["ms"], 40)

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

    def test_layer_is_independent_of_screen_samples(self):
        a = stream(1000, frame(0), frame(10), frame(60), frame(75))
        b = stream(1001, frame(0), frame(9), frame(59), frame(74))
        window = action_summary(a, b, ["1005 begin", "1070 end"])
        layer = layer_summary(["sample spin-layer 1020000/1 1030000/1 1040000/2 1050000/3"], a, b, window)
        self.assertEqual(layer["screen_window_or_layer_ms"], 15)  # Last pair straddles end.
        self.assertEqual((layer["within_gap"],layer["objects_in_gap"]), (4,3))
        self.assertEqual(window["image_gap"]["ms"], 50)
        with self.assertRaises(ValueError):
            layer_summary(["sample spin-layer 1030000/1 1020000/2"],a,b,window)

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

    def test_action_uses_real_bracketing_samples(self):
        a = stream(1000, frame(0), frame(70), frame(120), frame(178), frame(220), "15 SPACE", "160 SPACE")
        b = stream(1100, frame(0), frame(20), frame(52), frame(78), "90 status 90 1", frame(120))
        row = action_summary(a, b, ["1110 begin", "1150 B true", "1190 end"])
        self.assertEqual(row["spaces"], 1)
        self.assertEqual(row["image_gap"], dict(ms=42, start=178, end=220))
        self.assertEqual(row["unobserved"]["ms"], 32)
        self.assertEqual(compare(a, b)["image_gap"]["ms"], 70)
        for cues in ([], ["1110 begin"], ["1110 begin", "1100 end"],
                     ["1090 begin", "1190 end"], ["1110 begin", "1221 end"],
                     ["1110 begin", "1111 begin", "1190 end"]):
            with self.assertRaises(ValueError):
                action_summary(a, b, cues)

    @unittest.skipIf(sys.platform == "win32", "macOS shell harness")
    def test_transition_must_finish_and_resume_drawing(self):
        script = Path(__file__).with_name("verify-activation.sh").resolve()
        with tempfile.TemporaryDirectory() as temporary:
            root = Path(temporary)
            draw = "desktopUI sample continuity draws " + " ".join(map(str, range(12)))
            edge = "desktopUI sample continuity edge"
            cues = ["10 enter", "600 entered", "2000 full-active false",
                    "3000 full-active true", "7420 exit", "8120 exited"]
            def check(events, rows):
                (root/"cues.log").write_text("\n".join(events)+"\n")
                (root/"cat.log").write_text("desktopUI sample continuity active run\n"
                                           + "\n".join(rows)+"\n")
                return subprocess.run(["bash", str(script), "run+hold"], cwd=root,
                                      capture_output=True).returncode
            self.assertEqual(check(cues, [draw, edge, draw]), 0)
            self.assertNotEqual(check(cues[:-1], [draw, edge, draw]), 0)
            self.assertNotEqual(check(cues, [draw, edge, draw, edge]), 0)
            self.assertNotEqual(check(cues, [draw, draw]), 0)

    def test_fullscreen_exit_regressions(self):
        # Adjacent screen and independent-window timestamps from the two
        # original exits and subsequent hardware checks. Shift the time
        # origin to 100 ms before each gap. No user input or pixels.
        cases = [
            ([61.692416, 86.692125, 99.191958, 140.858250, 165.857916],
             [61.692958, 80.905666, 100, 146.186041, 164.337625], 40.858250, False),
            ([70.833792, 91.666917, 100, 166.666083, 179.165708],
             [70.337625, 88.842708, 163.143666, 178.576500], 63.143666, False),
            ([66.666875, 91.666709, 100, 133.332709, 149.999459, 162.499209, 174.999209],
             [47.832959, 85.605209, 133.705125, 176.417042], 33.332709, True),
            ([58.333667, 75.000250, 100, 137.499625, 145.832750, 154.165917, 162.499208, 170.832542],
             [49.099750, 94.633208, 135.670708, 170.313792], 35.670708, True),
            ([50.000458, 66.667042, 75.000292, 100, 174.999250, 204.165208],
             [54.452125, 93.283375, 177.439458, 212.372875], 74.999250, False),
        ]
        for live, peer, expected, within_limit in cases:
            with self.subTest(expected=expected):
                # Use distinct stream epochs. A refresh tick, an idle
                # sample and a layer update in the gap are not images.
                a = stream(1000, "120 refresh 120 128", "115 status 115 1",
                           *(frame(t) for t in live))
                b = stream(980, *(frame(t+20) for t in peer))
                end = 1000 + int(min(live[-1], peer[-1]))
                result = action_summary(a, b, ["1075 begin", f"{end} end"])
                gap = result["image_gap"]["ms"]
                self.assertAlmostEqual(gap, expected, places=6)
                self.assertEqual(gap <= 40, within_limit)
                layer = layer_summary(["sample spin-layer 1110000/1 1120000/2"], a, b, result)
                self.assertEqual(layer["within_gap"], 2)
                self.assertEqual(result["image_gap"]["ms"], gap)

    def test_paired_capture_entry_and_exit_gaps(self):
        # Rebased hardware timestamps. An overlap below 40 ms must not
        # excuse either stream's failure. A status packet is not a frame.
        cases = [
            ([54.5039166, 79.5034166, 96.1698749, 158.6694166, 208.6689166],
             [55.8008753, 80.2268333, 100.0000003, 190.1319583, 215.4156253],
             62.4995417, 90.131958, 58.6694163),
            ([66.6668753, 75.0002503, 83.3335003, 100.0000003, 141.6658753, 149.9994586, 166.6659169],
             [63.5378326, 73.6816656, 87.0154997, 98.1282906, 139.7736656, 153.3093747, 166.2612076],
             41.665875, 41.645375, 39.7736653),
        ]
        for live, peer, plate_gap, window_gap, joint in cases:
            files = {"a": "\n".join(["0 mode live base=1000", "125 status 125 1", *map(frame, live)]),
                     "b": "\n".join(["0 mode window base=980", *(frame(t+20) for t in peer)])}
            with self.subTest(joint=joint), \
                 patch.object(sys, "argv", ["analyse_capture", "a", "b", "--json",
                                           "--max-stream-gap-ms", "40"]), \
                 patch.object(Path, "read_text", lambda p: files[str(p)]), \
                 contextlib.redirect_stdout(io.StringIO()) as stdout, contextlib.redirect_stderr(io.StringIO()):
                self.assertEqual(main(), 1)
                report = json.loads(stdout.getvalue())
                for source, expected in (("primary", plate_gap), ("witness", window_gap), ("combined", joint)):
                    self.assertAlmostEqual(report[source]["image_gap"]["ms"], expected, places=6)
                for source in ("primary", "witness"):
                    self.assertTrue(any(source + ": full stream" in msg for msg in report["errors"]))

    def test_action_gate_keeps_full_run_and_ignores_idle_as_pixels(self):
        files = {"cues": "1100 begin\n1240 end", "app": "desktopUI sample continuity draws 1900 2000 2250"}
        def check(gap, limit):
            files["test"] = "\n".join(["0 mode live base=1000", "0 wall 2000",
                                       "0 display 100", "1 refresh 120", "120 status 120 1",
                                       *(frame(t, int(t)) for t in [0, 70, 100, 100+gap, 170, 210, 240, 280])])
            cmd = ["analyse_capture", "test", "test", "--json", "--cues", "cues",
                   "--app-log", "app", "--max-action-gap-ms", str(limit), "--max-gap-ms", "90"]
            out = io.StringIO()
            with patch.object(Path, "read_text", lambda p: files[str(p)]), \
                 patch.object(sys, "argv", cmd), contextlib.redirect_stdout(out), \
                 contextlib.redirect_stderr(io.StringIO()):
                code = main()
            result = json.loads(out.getvalue())
            self.assertEqual(result["combined"]["image_gap"]["ms"], 70)
            self.assertAlmostEqual(result["action"]["image_gap"]["ms"], gap)
            self.assertEqual(result["app"]["draws"], 3)
            return code
        self.assertEqual(check(40, 40), 0)
        self.assertEqual(check(40.0004, 40), 1)
        self.assertEqual(check(42, 40), 1)
        self.assertEqual(check(42, 42), 0)

    def test_independent_window_cannot_mask_a_plate_gap(self):
        def trial(times, mode, window):
            rows = [f"{t} frame {t} 20 {i+1} {t} {t+1}" if mode == "plate" else frame(t, i)
                    for i,t in enumerate(times)]
            return "\n".join([f"0 mode {mode} base=450", f"0 started {window}", *rows])
        same = [0, 15, 40, 70, 90, 120]
        witness = trial(same, "window", "11")
        files = {"peer": witness, "cues": "460 begin\n545 end"}
        for gap, expected in [(40,0), (40.0004,1), (60,1)]:
            files["main"] = trial([0, 15, 15+gap, 90, 120], "plate", "11")
            with patch.object(sys, "argv", ["analyse_capture", "main", "peer", "--json",
                                           "--cues", "cues", "--max-action-gap-ms", "40"]), \
                 patch.object(Path, "read_text", lambda p: files[str(p)]), \
                 contextlib.redirect_stdout(io.StringIO()) as stdout, contextlib.redirect_stderr(io.StringIO()):
                self.assertEqual(main(), expected)
            action = json.loads(stdout.getvalue())["action"]
            self.assertLessEqual(action["image_gap"]["ms"], 40)
            self.assertAlmostEqual(action["primary_image_gap"]["ms"], gap)
        a = parse(trial(same, "plate", "11").splitlines())
        for mode, target in [("window", "12"), ("live", "11")]:
            with self.assertRaises(ValueError):
                compare(a, parse(trial(same, mode, target).splitlines()))

    def test_plate_cannot_mask_window_gaps(self):
        # Includes all four gaps recorded in v1.10.0, plus both sides of
        # the 40 ms boundary. An idle status and quick delivery after the
        # gap must not qualify as window images, even with a healthy plate.
        files = {"main": "\n".join(["0 mode plate base=1000", "0 started 11",
                     *(f"{t} frame {t} 20 {i+1} {t} {t+1}" for i,t in enumerate(range(0,181,15)))]),
                 "cues": "1020 begin\n1155 end"}
        for gap in (40, 40.0004, 40.212292, 41.906792, 54.269166, 72.915458):
            # The peer starts 20 ms earlier. The first interval straddles
            # the left edge of the action. Include duplicated PTS.
            files["peer"] = "\n".join(["0 mode window base=980", "0 started 11",
                frame(35, lag=gap), "52 status 52 1", "60 refresh 60 68",
                frame(35+gap), frame(35+gap), frame(110), frame(140), frame(165), frame(205)])
            with self.subTest(gap=gap), \
                 patch.object(sys, "argv", ["analyse_capture", "main", "peer", "--json",
                                           "--cues", "cues", "--max-action-gap-ms", "40"]), \
                 patch.object(Path, "read_text", lambda p: files[str(p)]), \
                 contextlib.redirect_stdout(io.StringIO()) as stdout, contextlib.redirect_stderr(io.StringIO()):
                self.assertEqual(main(), int(gap > 40))
                report = json.loads(stdout.getvalue())
                action = report["action"]
                self.assertLessEqual(action["image_gap"]["ms"], 15)
                self.assertEqual(action["primary_image_gap"]["ms"], 15)
                self.assertAlmostEqual(action["witness_image_gap"]["ms"], gap)
                if gap > 40:
                    self.assertEqual(len(report["errors"]),1)
                    self.assertIn("witness (window)", report["errors"][0])

    def test_stream_limit_includes_unpaired_warmup_and_tail(self):
        # The historical peer gap precedes both the plate and the stimulus.
        # Keep the 2 idle packets, a duplicated PTS and the app-side ticks.
        files = {"main": "\n".join(["0 mode plate base=1560", "0 started 11",
                       *(f"{t} frame {t} 20 {i+1} {t} {t+1}" for i,t in enumerate(range(0,101,20)))]),
                 "cues":"1580 begin\n1640 end"}
        for first, last in [(40, 40), (40.0004, 20), (41.354, 20), (42.184709, 20),
                            (51.026875, 20), (20, 51.026875)]:
            files["peer"] = "\n".join(["0 mode window base=1000", "0 started 11",
                frame(493.226625), frame(493.226625), "505 status 504.18 1", "512 refresh 512 520",
                "529 status 528.43 1", frame(493.226625+first),
                *(frame(t, t) for t in range(550,671,20)), frame(670+last)])
            with self.subTest(first=first,last=last), \
                 patch.object(sys, "argv", ["analyse_capture", "main", "peer", "--json", "--cues", "cues",
                                           "--max-action-gap-ms", "40", "--max-stream-gap-ms", "40"]), \
                 patch.object(Path, "read_text", lambda p: files[str(p)]), \
                 contextlib.redirect_stdout(io.StringIO()) as stdout, contextlib.redirect_stderr(io.StringIO()):
                self.assertEqual(main(), int(max(first,last)>40))
                result = json.loads(stdout.getvalue())
                self.assertLessEqual(result["combined"]["image_gap"]["ms"], 20)
                self.assertAlmostEqual(result["witness"]["image_gap"]["ms"], max(first,last))
                if result["errors"]:
                    self.assertIn("witness: full stream", result["errors"][0])

    def test_cold_window_counts_first_gap_and_crossing_but_no_idle_or_clock_ticks(self):
        plate = ["0 mode plate base=1060", "0 started 11",
                 *(f"{t} frame {t} 20 {i+1} {t} {t+1}" for i,t in enumerate(range(0,101,10)))]
        for early, crossing in [(30,30), (30.0004,20), (35.198875,20), (20,35.198875)]:
            peer = ["0 mode window base=1000", "0 started 11", "105 paired interval-ms=12",
                    frame(0), "12 status 12 1", "18 refresh 18 24", frame(early),
                    frame(50), frame(70), frame(90), "100 status 100 1", frame(90+crossing),
                    frame(144), frame(181)]
            files = {"board": "\n".join(plate), "peer": "\n".join(peer)}
            with self.subTest(early=early,crossing=crossing), \
                 patch.object(sys, "argv", ["analyse_capture", "board", "peer", "--json",
                                           "--max-stream-gap-ms","40","--max-warmup-gap-ms","30"]), \
                 patch.object(Path, "read_text", lambda p: files[str(p)]), \
                 contextlib.redirect_stdout(io.StringIO()) as stdout, contextlib.redirect_stderr(io.StringIO()):
                self.assertEqual(main(), int(max(early,crossing)>30))
                report = json.loads(stdout.getvalue())
                self.assertAlmostEqual(report["witness"]["warmup_gap"]["ms"],max(early,crossing))
                self.assertEqual(report["witness"]["image_gap"]["ms"],37)
                self.assertLessEqual(report["combined"]["image_gap"]["ms"],10)

    def test_warmup_needs_a_real_handoff_and_keeps_solo_tail(self):
        board = parse(["0 mode plate base=1050", "0 frame 0 11 1 0 1", "50 frame 50 12 2 50 51"])
        solo = ["0 mode window base=1000",frame(0),frame(30),frame(60),frame(90),frame(125.2)]
        self.assertAlmostEqual(warmup_gap(parse(solo))["ms"],35.2)
        for marker in ("", "49 paired interval-ms=12", "105 paired interval-ms=12"):
            with self.assertRaises(ValueError):
                warmup_gap(board,parse(solo+[marker]))
        with self.assertRaises(ValueError):
            parse(solo+["80 paired interval-ms=12"]*2)
        self.assertEqual(parse(solo+["80 paired interval-ms=0"]).handoff, 80)
        self.assertEqual(parse(solo+["80 paired interval-ms=8"]).handoff, 80)
        with self.assertRaises(ValueError):
            parse(solo+["80 paired interval-ms=20"])
        with self.assertRaises(ValueError):
            parse(solo+["80 paired interval-ms=8","88 paired interval-ms=12"])

    def test_reference_never_counts_as_a_pet_or_an_image(self):
        rows = ["0 mode plate base=1100 sweep=1"]
        for i,t in enumerate([0, 10, 20, 80, 90]):
            rows += [f"{t} reference {t} {i+1}", f"{t} frame {t} 35 1 {t} {t+1}"]
        result = summary(parse(rows), 90)
        self.assertEqual(result["reference_changes"], 5)
        self.assertEqual(result["image_gap"]["ms"], 60)
        self.assertIsNone(result["change_gap_ms"])
        self.assertEqual(result["hold_ms"], 90)
        for broken in (rows[:1]+rows[2::2], rows[:3]+rows[4:],
                       rows+["99 reference 99 6"], ["0 mode window base=0"]+rows[1:]):
            with self.assertRaises(ValueError):
                parse(broken)
        for invalid in ["3 reference 3 1", "0 reference 0 8", "0 reference 0 0"]:
            with self.assertRaises(ValueError):
                parse([rows[0],invalid]+rows[2:])

    def test_plate_rejects_incomplete_or_blank_frame(self):
        for row in (frame(5), "5 frame 5 0 2 5 5", "5 frame 5 102 3 5 6", "5 frame 5 102 2 9 7"):
            with self.assertRaises(ValueError):
                parse(["0 mode plate base=0", "0 frame 0 100 1 0 1", row])

    def test_canvas_and_delivery_are_independent(self):
        gap = dict(start=10,end=20)
        action = dict(start=1,end=57)
        rows = ["desktopUI sample continuity paints 1000 1057 1066",
                "desktopUI sample continuity draws 1001 1058 1068"]
        info = draw_summary(rows, 1000, gap, action)
        self.assertEqual((info["max_draw_ms"],info["max_paint_ms"],info["max_export_ms"]),(57,57,2))
        for invalid in (rows[0]+" 1090",rows[0].replace("1057","1000"),rows[0].replace("1057","1060")):
            with self.assertRaises(ValueError):
                draw_summary([invalid,rows[1]],1000,gap)
        with self.assertRaises(ValueError):
            draw_summary(rows,1000,gap,dict(start=0,end=66))
        with tempfile.TemporaryDirectory() as root:
            screen, app = (Path(root) / f for f in ("screen", "app"))
            screen.write_text("0 wall 1000\n"+frame(0)+"\n"+frame(10,2))
            for limit in (39,40,57):
                app.write_text(f"desktopUI sample continuity paints 1000 {1000+limit} 1066\n"
                               "desktopUI sample continuity draws 1028 1058 1068")
                out = io.StringIO()
                with patch.object(sys,"argv",["analyse",str(screen),"--app-log",str(app),
                                  "--max-draw-gap-ms","40","--json"]), \
                        contextlib.redirect_stdout(out), contextlib.redirect_stderr(io.StringIO()):
                    self.assertEqual(main(),int(limit>=40))
                self.assertEqual(json.loads(out.getvalue())["app"]["max_draw_ms"],30)

    def test_draw_limit_independent_of_capture(self):
        # Include recorded draws on either side of the capture window.
        with tempfile.TemporaryDirectory() as root:
            screen, app = (Path(root) / f for f in ("screen", "app"))
            screen.write_text("0 wall 1020\n"+frame(0)+"\n"+frame(10,2))
            for gap in (49,50,66,115):
                app.write_text(f"desktopUI sample continuity draws 1000 1020 1030 {1030+gap}")
                out = io.StringIO()
                with patch.object(sys, "argv", ["analyse", str(screen), "--app-log", str(app),
                                  "--max-stream-gap-ms", "30", "--max-draw-gap-ms", "50", "--json"]), \
                        contextlib.redirect_stdout(out), contextlib.redirect_stderr(io.StringIO()):
                    self.assertEqual(main(), int(gap>=50))
                data = json.loads(out.getvalue())
                self.assertEqual(data["app"]["max_draw_ms"],gap)
                self.assertEqual(data["primary"]["image_gap"]["ms"],10)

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
        for flag in ("--max-stream-gap-ms", "--max-gap-ms", "--max-unobserved-ms", "--max-hold-ms", "--min-spaces"):
            self.assertEqual(check(text, flag, "5"), 1)
        self.assertEqual(check(text + "\n" + frame(60, 2), "--max-change-ms", "65"), 0)
        for rows in [
            [frame(0), "20 status 20 1", frame(60), frame(105, 2)],
            [frame(0), frame(10, 2), "20 status 20 1", frame(118, 2)],
            [frame(0), frame(110)],
        ]:
            self.assertEqual(check("\n".join(rows), "--max-change-ms", "90"), 1)
        self.assertEqual(check(text.replace("20 20", "0 0")), 1)
        # Neither a blank packet nor a failed pixel read is an idle frame.
        for code in (0, 2):
            self.assertEqual(check(text.replace("status 20 1", f"status 20 {code}")), 1)


if __name__ == "__main__":
    unittest.main()
