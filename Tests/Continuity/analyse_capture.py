#!/usr/bin/env python3
"""Analyse Cat display and window capture logs. All times are milliseconds on the primary PTS clock.

Use one log or two simultaneous captures of the same window. An idle status
describes the stream, without providing pixel evidence. Repeated pixels alone
cannot distinguish a deliberately stationary subject from a renderer stall.
"""
import argparse
from bisect import bisect_left, bisect_right
from dataclasses import dataclass, field
import json
import math
from pathlib import Path
import sys


@dataclass
class Frame:
    pts: float
    image: tuple
    entry: float
    end: float
    timed: bool


@dataclass
class Stream:
    mode: str = None
    base: float = None
    window: str = None
    wall: float = None
    frames: list = field(default_factory=list)
    idle: list = field(default_factory=list)
    status: list = field(default_factory=list)
    spaces: list = field(default_factory=list)
    reference: list = field(default_factory=list)
    sweep: bool = False
    handoff: float = None


def number(s):
    x = float(s)
    if not math.isfinite(x):
        raise ValueError("non-finite timestamp")
    return x


def parse(lines):
    data = Stream()
    for index, line in enumerate(lines, 1):
        parts = line.split()
        if len(parts) < 2:
            continue
        kind = parts[1]
        try:
            if kind == "mode":
                if data.mode is not None:
                    raise ValueError("duplicate capture mode")
                data.mode = parts[2]
                data.sweep = "sweep=1" in parts[3:]
                for part in parts[2:]:
                    if part.startswith("base="):
                        if data.base is not None:
                            raise ValueError("multiple capture epochs")
                        data.base = number(part[5:])
            elif kind == "wall":
                data.wall = number(parts[2])
            elif kind == "paired":
                if data.handoff is not None or parts[2:] not in (["interval-ms=0"], ["interval-ms=12"], ["interval-ms=8"]):
                    raise ValueError("invalid or duplicate plate handoff")
                data.handoff = number(parts[0])
            elif kind == "started":
                data.window = parts[2]
            elif kind == "SPACE":
                data.spaces.append(number(parts[0]))
            elif kind == "status":
                pts, code = number(parts[2]), int(parts[3])
                if code == 1:
                    data.idle.append(pts)
                else:
                    data.status.append((pts, code))
            elif kind == "reference":
                if data.mode != "plate" or len(parts) != 4:
                    raise ValueError("unexpected reference mark")
                serial = int(parts[3])
                previous = data.reference[-1][1] if data.reference else 0
                if serial < 1 or serial not in (previous, previous+1):
                    raise ValueError("invalid reference counter")
                data.reference.append((number(parts[2]), serial))
            elif kind == "frame":
                pts = number(parts[2])
                if data.mode == "plate":
                    # In an opaque display region only the foreground area and
                    # change counter are measured. There is no window alpha.
                    if len(parts) != 7:
                        raise ValueError("expected frame pts foreground serial entry end")
                    image = tuple(map(int, parts[3:5]))
                    previous = data.frames[-1].image[1] if data.frames else 0
                    if image[0] <= 0 or image[1] not in (previous, previous+1) or image[1] < 1:
                        raise ValueError("missing plate foreground or invalid counter")
                    timed = True
                else:
                    # Old logs print after hashing. New logs append callback entry and scan end.
                    if len(parts) not in (9, 11):
                        raise ValueError("expected frame pts opacity foreground hash alpha x0 x1 [entry end]")
                    image = tuple(map(int, parts[3:9]))
                    timed = len(parts) == 11
                entry, end = map(number, parts[-2:]) if timed else (number(parts[0]),) * 2
                if end < entry:
                    raise ValueError("scan end precedes callback entry")
                if data.frames and pts < data.frames[-1].pts:
                    raise ValueError("non-monotonic frame PTS")
                data.frames.append(Frame(pts, image, entry, end, timed))
            elif kind in ("STOP", "timeout"):
                raise ValueError("capture stopped unexpectedly")
        except (ValueError, IndexError) as error:
            raise ValueError(f"line {index} ({kind}): {error}") from error
    if not data.frames or data.frames[-1].pts <= data.frames[0].pts:
        raise ValueError("need at least two distinct image timestamps")
    if len({f.timed for f in data.frames}) != 1:
        raise ValueError("mixed callback timing formats")
    if data.sweep or data.reference:
        if (len(data.reference) != len(data.frames)
                or any(t != f.pts for (t,_),f in zip(data.reference,data.frames))):
            raise ValueError("missing or misaligned reference mark")
    return data


def largest(times):
    a, b = max(zip(times, times[1:]), key=lambda pair: pair[1] - pair[0])
    # Compare unrounded gaps. Rounding to milliseconds can turn a
    # genuine near-threshold failure into an apparent pass.
    return dict(ms=b-a, start=round(a, 6), end=round(b, 6))


def summary(data, threshold):
    frames = data.frames
    pts = [f.pts for f in frames]
    pairs = list(zip(frames, frames[1:]))
    a, b = max(pairs, key=lambda ab: ab[1].pts - ab[0].pts)
    changes = [pts[0]] + [r.pts for l, r in pairs if l.image != r.image]
    # Equal PTS re-deliveries add no elapsed time. Never extend a hold over
    # unobserved time, idle packets, a transparent sample or a capture break.
    repeats = 0
    start = pts[0]
    hold = 0
    breaks = sorted(data.idle + [p for p, _ in data.status])
    index = 0
    for l, r in pairs:
        while index < len(breaks) and breaks[index] <= l.pts:
            index += 1
        repeated = l.image == r.image and r.pts > l.pts and r.image[0] > 0
        if repeated:
            repeats += 1
        if (not repeated or r.pts-l.pts > threshold
                or (index < len(breaks) and breaks[index] < r.pts)):
            if l.pts != r.pts or l.image != r.image:
                start = r.pts
        else:
            hold = max(hold, r.pts-start)
    idle = sorted(t for t in data.idle if pts[0] <= t <= pts[-1])
    # Count only consecutive, explicitly idle samples. A long silence is unknown.
    idle_span = 0
    last = first = None
    for t, is_idle in sorted([(t, True) for t in idle] +
                             [(t, False) for t in pts] +
                             [(t, False) for t, _ in data.status]):
        if not is_idle:
            last = None
            continue
        if last is None or t-last > threshold:
            first = t
        idle_span = max(idle_span, t-first)
        last = t
    # The rim is a separate instrument. The marker cannot turn a
    # repeated pet image into a new one or supply a missing timestamp.
    reference = {}
    if data.reference:
        moved = [t for i,(t,n) in enumerate(data.reference)
                 if not i or n != data.reference[i-1][1]]
        reference = dict(reference_changes=len(moved),
                         reference_gap_ms=largest(moved+[pts[-1]])["ms"])
    return dict(
        **reference, frames=len(frames), spaces=len(data.spaces), idle=len(data.idle), idle_ms=round(idle_span, 3),
        other_status=len(data.status),
        # ScreenCaptureKit can also emit an explicit blank packet with
        # no image. A failed read of a complete sample must not disappear.
        blank=sum(f.image[0] == 0 for f in frames) + sum(code == 2 for _,code in data.status),
        unreadable=sum(code == 0 for _,code in data.status),
        no_foreground=sum(f.image[0 if data.mode == "plate" else 1] == 0 for f in frames),
        duplicate_pts=sum(l.pts == r.pts for l, r in pairs),
        repeated_images=repeats, hold_ms=round(hold, 3),
        tail_ms=round(pts[-1]-changes[-1],3),
        change_gap_ms=largest(changes)["ms"] if len(changes) > 1 else None,
        image_gap=largest(pts), unobserved=largest(sorted(pts + idle)),
        delay_basis="entry" if frames[0].timed else "post_scan",
        delay_ms=round(max(f.entry-f.pts for f in frames), 3),
        scan_ms=round(max(f.end-f.entry for f in frames), 3) if frames[0].timed else None,
        at_image_gap=dict(delay_before_ms=round(a.entry-a.pts, 3),
                          delay_after_ms=round(b.entry-b.pts, 3),
                          arrival_delta_ms=round(b.entry-a.entry, 3)))


def compare(primary, witness):
    if primary.mode == "plate" and (witness.mode != "window" or
                                    not primary.window or not witness.window):
        raise ValueError("display plate requires the paired independent window")
    if primary.base is None or witness.base is None:
        raise ValueError("paired capture requires mode base= timestamps")
    if primary.window and witness.window and primary.window != witness.window:
        raise ValueError("different captured windows")
    offset = witness.base-primary.base
    times = [f.pts for f in primary.frames]
    lo, hi = times[0], times[-1]
    second = [(f.pts+offset, f.image) for f in witness.frames if lo <= f.pts+offset <= hi]
    if len(second) < 2 or second[0][0] == second[-1][0]:
        raise ValueError("insufficient simultaneous samples after base alignment")
    # Primary defines the full test interval. Preserve unpaired edges and do not
    # invent a visual transition by comparing hashes from two different streams.
    combined = sorted(times + [p for p, _ in second])
    idle = [t for t in primary.idle if lo <= t <= hi]
    idle += [t+offset for t in witness.idle if lo <= t+offset <= hi]
    a, b = max(zip(primary.frames, primary.frames[1:]), key=lambda ab: ab[1].pts-ab[0].pts)
    # Integer PTS in older logs truncates each stream independently by <1 ms.
    inside = [image for p, image in second if a.pts+1 < p < b.pts-1]
    return dict(offset_ms=round(offset, 3), witness_frames=len(second),
                in_primary_gap=len(inside),
                new_images_in_primary_gap=len(set(inside) - {a.image, b.image}),
                image_gap=largest(combined), unobserved=largest(sorted(combined+idle)))


def warmup_gap(primary, witness=None):
    """Use real image times, including both sides of the pacing change."""
    if witness is None:
        if primary.mode != "window" or primary.handoff is not None:
            raise ValueError("expected a single unpaired test window")
        return largest([f.pts for f in primary.frames])
    if primary.mode != "plate" or witness.mode != "window" or witness.handoff is None:
        raise ValueError("missing window and plate handoff")
    if primary.base is None or witness.base is None:
        raise ValueError("missing clock in paired warm-up")
    times = [f.pts for f in witness.frames]
    offset = primary.base-witness.base
    if not (times[0] < primary.frames[0].pts+offset < witness.handoff
            < primary.frames[-1].pts+offset and witness.handoff < times[-1]):
        raise ValueError("handoff outside paired coverage")
    # Include the first subsequent image even if the acknowledgement
    # coincides with the rounded timestamp of the previous one.
    return largest(times[:bisect_right(times, witness.handoff)+1])


def action_summary(primary, witness, cues, *, check_exit=False):
    """Keep real samples bracketing the stimulus, including any gap crossing its edges."""
    markers = [(row[1], number(row[0])) for row in map(str.split, cues)
               if len(row) == 2 and row[1] in ("begin", "end")]
    if [name for name, _ in markers] != ["begin", "end"] or markers[1][1] <= markers[0][1]:
        raise ValueError("expected one ordered begin/end pair in stimulus log")
    if primary.base is None or witness.base is None:
        raise ValueError("action window requires both capture epochs")
    start, end = (value - primary.base for _, value in markers)
    def spanning_gap(times):
        # Never insert the begin/end markers as if they were delivered images.
        return largest(times[bisect_right(times, start)-1:bisect_left(times, end)+1])

    exit_gaps = {}
    images, idle, counts, gaps = [], [], [], []
    for name, stream in (("primary", primary), ("witness", witness)):
        delta = stream.base - primary.base
        times = [f.pts + delta for f in stream.frames]
        if times[0] > start or times[-1] < end:
            raise ValueError(f"{name} does not cover entire action window")
        samples = times[bisect_left(times, start):bisect_right(times, end)]
        if len(samples) < 2 or samples[0] == samples[-1]:
            raise ValueError(f"{name} has insufficient action samples")
        counts.append(len(samples))
        gaps.append(spanning_gap(times))
        if check_exit:
            # The helper writes "end" just before it exits. Its window can
            # disappear AFTER the action, while a new app acquires focus.
            # Require actual frames on either side, including the two
            # intervals spanning the boundaries. Never use idle packets.
            lo, hi = end-100, end+100
            if times[0] > lo or times[-1] < hi:
                raise ValueError(f"{name} does not cover entire exit window")
            exit_gaps[name + "_exit_gap"] = largest(
                times[bisect_right(times, lo)-1:bisect_left(times, hi)+1])
        images.extend(times)
        idle.extend(t + delta for t in stream.idle)

    # Neither route can conceal an interruption on the other. Keep the
    # aggregate as a separate diagnostic, aligned to the primary clock.
    return dict(start=round(start, 3), end=round(end, 3), primary_image_gap=gaps[0],
                witness_image_gap=gaps[1], **exit_gaps,
                primary_frames=counts[0], witness_frames=counts[1],
                spaces=sum(start <= t <= end for t in primary.spaces),
                image_gap=spanning_gap(sorted(images)), unobserved=spanning_gap(sorted(images + idle)))


def layer_summary(lines, primary, witness, action):
    """Report observed presentation contents separately from WindowServer samples."""
    samples = []
    for line in lines:
        if not line.startswith("sample spin-layer "):
            continue
        for record in line.split()[2:]:
            stamp, identity = record.split("/")
            t = number(stamp)/1000-primary.base
            key = int(identity)
            if key <= 0 or (samples and (t <= samples[-1][0] or key < samples[-1][1])):
                raise ValueError("invalid presentation-layer record")
            samples.append((t, key))
    start, end = action["start"], action["end"]
    in_window = [(t,k) for t,k in samples if start <= t <= end]
    gap = action["image_gap"]
    inside = [(t,k) for t,k in in_window if gap["start"] < t < gap["end"]]
    # These are actual layer observations. An identity change does not
    # establish a pixel change or prove the monitor displayed that image.
    times = sorted(f.pts + (stream.base-primary.base) for stream in (primary,witness)
                   for f in stream.frames)
    times = sorted(times + [t for t,_ in in_window])
    coverage = largest(times[bisect_right(times,start)-1:bisect_left(times,end)+1])
    return dict(readings=len(in_window), image_objects=len({k for _,k in in_window}),
                within_gap=len(inside), objects_in_gap=len({k for _,k in inside}),
                screen_window_or_layer_ms=coverage["ms"])


def spin_stalls(lines, primary, witness):
    """Verify two real renderer stalls using only the two image timelines."""
    if primary.wall is None or primary.base is None or witness.base is None:
        raise ValueError("missing capture clocks")
    pattern = [(n, d) for n in (1, 2) for d in (45, 25, 16, 66, 193)]
    spans = []
    for line in lines:
        marker = " sample continuity stall "
        if marker not in line:
            continue
        fields = line.split(marker, 1)[1].split()
        if len(fields) != 4:
            raise ValueError("invalid stall record")
        clip, duration, start, end = map(int, fields)
        if end-start < duration or (spans and start < spans[-1][-1]):
            raise ValueError("short or overlapping stall")
        spans.append((clip, duration, start, end))
    if [(n, d) for n, d, _, _ in spans] != pattern:
        raise ValueError("missing or reordered stall sequence")
    draws = [number(t) for line in lines if " sample continuity draws " in line
             for t in line.split(" sample continuity draws ", 1)[1].split()]
    result = []
    for clip, duration, start, end in spans:
        if duration != 193:
            continue
        if not draws or draws[0] > start or draws[-1] <= end or any(start+1 < t < end-1 for t in draws):
            raise ValueError("missing uninterrupted renderer stall")
        counts = []
        for stream in (primary, witness):
            offset = primary.wall + (stream.base-primary.base)
            if (not stream.frames or stream.frames[0].pts+offset > start or
                    stream.frames[-1].pts+offset < end):
                raise ValueError("stall outside capture coverage")
            # A repeated image, a sweep, a layer observation or an idle
            # packet cannot establish that the pet changed on screen.
            content = {f.image for f in stream.frames if start+2 < f.pts+offset < end-2}
            if len(content) < 4:
                raise ValueError("insufficient different pet images during renderer stall")
            counts.append(len(content))
        result.append(dict(clip=clip, blocked_ms=end-start, plate=counts[0], window=counts[1]))
    return result


def draw_summary(lines, wall, gap, action=None):
    # Use only recorded draws. Neither their time nor their count can
    # establish whether WindowServer actually displayed those images.
    if wall is None:
        raise ValueError("missing primary wall clock")
    stamps = [number(t)-wall for line in lines if " sample continuity draws " in line
              for t in line.split(" sample continuity draws ", 1)[1].split()]
    if len(stamps) < 2 or any(b < a for a, b in zip(stamps, stamps[1:])):
        raise ValueError("missing or non-monotonic app draw timestamps")
    start, end = gap["start"], gap["end"]
    covered = stamps[0] <= start and stamps[-1] >= end
    inside = sum(start+1 < t < end-1 for t in stamps)
    result = dict(draws=len(stamps), max_draw_ms=largest(stamps)["ms"],
                  draws_in_image_gap=inside if covered else None)
    paints = [number(t)-wall for line in lines if " sample continuity paints " in line
              for t in line.split(" sample continuity paints ", 1)[1].split()]
    # Logs from older versions contain only post-export timestamps.
    if paints:
        if len(paints) != len(stamps) or any(p > d for p,d in zip(paints, stamps)) or any(
                d > p for d,p in zip(stamps, paints[1:])):
            raise ValueError("missing or misaligned canvas paints")
        result["max_paint_ms"] = largest(paints)["ms"]
        result["max_export_ms"] = max(d-p for p,d in zip(paints, stamps))
    if action is not None:
        for times in (stamps, paints) if paints else (stamps,):
            if times[0] > action["start"] or times[-1] < action["end"]:
                raise ValueError("web draw logs do not cover the entire action")
    return result


def describe(name, row):
    gap = row["image_gap"]
    if "frames" in row:
        print(f"{name} frames={row['frames']} spaces={row['spaces']} idle={row['idle']} "
              f"idle_span={row['idle_ms']} other_status={row['other_status']} "
              f"blank={row['blank']} no_foreground={row['no_foreground']} "
              f"duplicate_pts={row['duplicate_pts']} repeated={row['repeated_images']} "
              f"hold={row['hold_ms']} change_gap={row['change_gap_ms']} "
              f"delay({row['delay_basis']})={row['delay_ms']} scan={row['scan_ms']}")
        if "warmup_gap" in row:
            print(f"  startup through handoff or solo run={row['warmup_gap']['ms']:.6f} ms")
        if "reference_changes" in row:
            print(f"  rim changes={row['reference_changes']} max_interval={row['reference_gap_ms']:.6f}")
        lag = row["at_image_gap"]
        detail = (f"delay={lag['delay_before_ms']}→{lag['delay_after_ms']} "
                  f"arrival_delta={lag['arrival_delta_ms']}")
    elif name == "action":
        detail = (f"window=[{row['start']},{row['end']}] spaces={row['spaces']} "
                  f"primary_frames={row['primary_frames']} witness_frames={row['witness_frames']} "
                  f"primary_action_gap={row['primary_image_gap']['ms']:.6f} "
                  f"witness_action_gap={row['witness_image_gap']['ms']:.6f}")
        if "primary_exit_gap" in row:
            detail += (f" primary_exit_gap={row['primary_exit_gap']['ms']:.6f} "
                       f"witness_exit_gap={row['witness_exit_gap']['ms']:.6f}")
    else:
        detail = (f"offset={row['offset_ms']} samples_in_primary_gap={row['in_primary_gap']} "
                  f"new_images={row['new_images_in_primary_gap']}")
    unseen = row["unobserved"]
    print(f"  {name} image_gap={gap['ms']:.6f} [{gap['start']},{gap['end']}] "
          f"unobserved={unseen['ms']:.6f} [{unseen['start']},{unseen['end']}] {detail}")


def main():
    p = argparse.ArgumentParser(description=__doc__)
    p.add_argument("primary", type=Path)
    p.add_argument("witness", type=Path, nargs="?")
    p.add_argument("--json", action="store_true")
    p.add_argument("--split-ms", type=number, default=50, help="break a repeated-image run after this sample gap")
    p.add_argument("--max-gap-ms", type=number, help="limit remaining image gap, using both streams if supplied")
    p.add_argument("--max-unobserved-ms", type=number, help="limit gaps without either an image or idle status")
    p.add_argument("--max-hold-ms", type=number, help="limit sampled identical image spans per stream")
    p.add_argument("--max-change-ms", type=number, help="require new image content within this interval on each stream")
    p.add_argument("--min-spaces", type=int, default=0)
    p.add_argument("--max-draw-gap-ms", type=number,
                   help="fail at or above this interval between recorded draws, independent of screen samples")
    p.add_argument("--app-log", type=Path, help="compare app draw timestamps without filling image gaps")
    p.add_argument("--cues", type=Path, help="Stimulus log with monotonic begin/end markers")
    p.add_argument("--max-warmup-gap-ms", type=number,
                   help="limit the independent window through the plate handoff, or the entire solo check")
    p.add_argument("--max-stream-gap-ms", type=number,
                   help="limit each stream from its first to last image, including unpaired warm-up and tail")
    p.add_argument("--max-exit-gap-ms", type=number,
                   help="fail at this gap on either route within 100 ms of the end cue, including teardown")
    p.add_argument("--max-action-gap-ms", type=number, help="limit image gaps on each route overlapping the stimulus")
    p.add_argument("--require-layer", action="store_true", help="require presentation images for spin tests")
    p.add_argument("--spin-stalls", action="store_true", help="verify intentional renderer stalls separately")
    args = p.parse_args()
    if args.spin_stalls and (not args.app_log or not args.witness or not args.max_warmup_gap_ms):
        p.error("--spin-stalls requires paired captures, a warm-up check and an app log")
    if args.max_draw_gap_ms is not None and (not args.app_log or args.max_draw_gap_ms <= 0):
        p.error("--max-draw-gap-ms requires --app-log and a positive limit")
    if args.require_layer and not (args.cues and args.app_log):
        p.error("--require-layer needs --app-log and --cues")
    if args.cues and not args.witness:
        p.error("--cues requires a witness capture")
    if args.max_exit_gap_ms is not None and (not args.cues or args.max_exit_gap_ms <= 0):
        p.error("--max-exit-gap-ms requires --cues and a positive limit")
    if args.max_action_gap_ms is not None and (not args.cues or args.max_action_gap_ms <= 0):
        p.error("--max-action-gap-ms requires --cues and a positive limit")
    if args.max_warmup_gap_ms is not None and args.max_warmup_gap_ms <= 0:
        p.error("--max-warmup-gap-ms must be positive")
    if args.max_stream_gap_ms is not None and args.max_stream_gap_ms <= 0:
        p.error("--max-stream-gap-ms must be positive")
    if args.split_ms <= 0:
        p.error("--split-ms must be positive")
    try:
        primary = parse(args.primary.read_text().splitlines())
        out = {"primary": summary(primary, args.split_ms)}
        if args.witness:
            witness = parse(args.witness.read_text().splitlines())
            out["witness"] = summary(witness, args.split_ms)
            out["combined"] = compare(primary, witness)
            if args.cues:
                out["action"] = action_summary(primary, witness, args.cues.read_text().splitlines(),
                                               check_exit=args.max_exit_gap_ms is not None)
        if args.max_warmup_gap_ms is not None:
            gap = warmup_gap(primary, witness if args.witness else None)
            out["witness" if args.witness else "primary"]["warmup_gap"] = gap
        if args.app_log:
            lines = args.app_log.read_text().splitlines()
            gap = out.get("action", out.get("combined", out["primary"]))["image_gap"]
            out["app"] = draw_summary(lines, primary.wall, gap,
                                      out.get("action") if args.max_draw_gap_ms is not None else None)
            if args.spin_stalls:
                out["app"]["injected"] = spin_stalls(lines, primary, witness)
            if args.cues:
                out["layer"] = layer_summary(lines, primary, witness, out["action"])
    except (OSError, ValueError) as error:
        p.error(str(error))

    errors = []
    if args.max_draw_gap_ms is not None and out["app"]["max_draw_ms"] >= args.max_draw_gap_ms:
        errors.append(f"app: drawing interval {out['app']['max_draw_ms']:.6f} ms "
                      f"reaches limit {args.max_draw_gap_ms:g} ms")
    if args.max_draw_gap_ms is not None and out["app"].get("max_paint_ms", 0) >= args.max_draw_gap_ms:
        errors.append(f"app: canvas paint interval {out['app']['max_paint_ms']:.6f} ms "
                      f"reaches limit {args.max_draw_gap_ms:g} ms")
    if args.require_layer and out["layer"]["image_objects"] < 2:
        errors.append("missing native spin layer evidence")
    if len(primary.spaces) < args.min_spaces:
        errors.append("insufficient SPACE events")
    elif args.cues and out["action"]["spaces"] < args.min_spaces:
        errors.append("insufficient SPACE events inside action window")
    if args.max_exit_gap_ms is not None:
        for name in ("primary", "witness"):
            gap = out["action"][name + "_exit_gap"]
            if gap["ms"] >= args.max_exit_gap_ms:
                errors.append(f"{name}: exit image gap {gap['ms']:.6f} ms reaches limit "
                              f"{args.max_exit_gap_ms:.6f} ms [{gap['start']},{gap['end']}]")
    if args.max_action_gap_ms is not None:
        for name, source in (("primary", primary), ("witness", witness)):
            gap = out["action"][name + "_image_gap"]
            if gap["ms"] > args.max_action_gap_ms:
                errors.append(f"{name} ({source.mode}): action image gap "
                              f"{gap['ms']:.6f} ms exceeds {args.max_action_gap_ms:g} ms "
                              f"[{gap['start']},{gap['end']}]")
    if args.max_stream_gap_ms is not None:
        # Use each untrimmed local timeline. A later-starting stream, idle
        # packets and refresh ticks cannot cover a hole in another stream.
        for name in ("primary", "witness"):
            if name not in out:
                continue
            gap = out[name]["image_gap"]
            if gap["ms"] > args.max_stream_gap_ms:
                errors.append(f"{name}: full stream image gap {gap['ms']:.6f} ms "
                              f"exceeds {args.max_stream_gap_ms:g} ms [{gap['start']},{gap['end']}]")
    coverage = out.get("combined", out["primary"])
    if args.max_gap_ms is not None and coverage["image_gap"]["ms"] > args.max_gap_ms:
        errors.append("remaining image gap exceeds limit")
    if args.max_unobserved_ms is not None and coverage["unobserved"]["ms"] > args.max_unobserved_ms:
        errors.append("unobserved interval exceeds limit")
    for name, row in out.items():
        if not args.json:
            if name in ("app", "layer"):
                print(name, row)
            else:
                describe(name, row)
        if "warmup_gap" in row and row["warmup_gap"]["ms"] > args.max_warmup_gap_ms:
            gap = row["warmup_gap"]
            errors.append(f"{name}: window warm-up gap {gap['ms']:.6f} ms "
                          f"exceeds {args.max_warmup_gap_ms:g} ms [{gap['start']},{gap['end']}]")
        if row.get("blank") or row.get("no_foreground"):
            errors.append(f"{name}: empty sample")
        if "reference_changes" in row and (row["reference_changes"] < 3 or
                (args.max_change_ms is not None and row["reference_gap_ms"] > args.max_change_ms)):
            errors.append(f"{name}: display reference stopped")
        if row.get("unreadable"):
            errors.append(f"{name}: complete sample without readable pixels")
        if args.max_change_ms is not None and "frames" in row:
            # Idle packets must not hide a stall. Count leading/trailing
            # unchanged pixels too, even if the last frame never changes.
            if row["change_gap_ms"] is None or max(row["change_gap_ms"],row["tail_ms"]) > args.max_change_ms:
                errors.append(f"{name}: no new image within limit")
        if args.max_hold_ms is not None and row.get("hold_ms", 0) > args.max_hold_ms:
            errors.append(f"{name}: repeated image span exceeds limit")
    if args.json:
        print(json.dumps(dict(out, errors=errors), ensure_ascii=False))
    for error in errors:
        print("ERROR", error, file=sys.stderr)
    return int(bool(errors))


if __name__ == "__main__":
    sys.exit(main())
