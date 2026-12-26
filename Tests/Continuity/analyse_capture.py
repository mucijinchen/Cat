#!/usr/bin/env python3
"""Analyse Cat ScreenCaptureKit logs. All times are milliseconds on the primary PTS clock.

Use one log or two simultaneous captures of the same window. An idle status
describes the stream, without providing pixel evidence. Repeated pixels alone
cannot distinguish a deliberately stationary subject from a renderer stall.
"""
import argparse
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
    base: float = None
    window: str = None
    wall: float = None
    frames: list = field(default_factory=list)
    idle: list = field(default_factory=list)
    status: list = field(default_factory=list)
    spaces: list = field(default_factory=list)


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
                for part in parts[2:]:
                    if part.startswith("base="):
                        if data.base is not None:
                            raise ValueError("multiple capture epochs")
                        data.base = number(part[5:])
            elif kind == "wall":
                data.wall = number(parts[2])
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
            elif kind == "frame":
                # Old logs print after hashing. New logs append callback entry and scan end.
                if len(parts) not in (9, 11):
                    raise ValueError("expected frame pts opacity foreground hash alpha x0 x1 [entry end]")
                pts = number(parts[2])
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
    return data


def largest(times):
    a, b = max(zip(times, times[1:]), key=lambda pair: pair[1] - pair[0])
    return dict(ms=round(b-a, 3), start=round(a, 3), end=round(b, 3))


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
    return dict(
        frames=len(frames), spaces=len(data.spaces), idle=len(data.idle), idle_ms=round(idle_span, 3),
        other_status=len(data.status), blank=sum(f.image[0] == 0 for f in frames),
        no_foreground=sum(f.image[1] == 0 for f in frames),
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


def draw_summary(lines, wall, gap):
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
    return dict(draws=len(stamps), max_draw_ms=largest(stamps)["ms"],
                draws_in_image_gap=inside if covered else None)


def describe(name, row):
    gap = row["image_gap"]
    if "frames" in row:
        print(f"{name} frames={row['frames']} spaces={row['spaces']} idle={row['idle']} "
              f"idle_span={row['idle_ms']} other_status={row['other_status']} "
              f"blank={row['blank']} no_foreground={row['no_foreground']} "
              f"duplicate_pts={row['duplicate_pts']} repeated={row['repeated_images']} "
              f"hold={row['hold_ms']} change_gap={row['change_gap_ms']} "
              f"delay({row['delay_basis']})={row['delay_ms']} scan={row['scan_ms']}")
        lag = row["at_image_gap"]
        detail = (f"delay={lag['delay_before_ms']}→{lag['delay_after_ms']} "
                  f"arrival_delta={lag['arrival_delta_ms']}")
    else:
        detail = (f"offset={row['offset_ms']} samples_in_primary_gap={row['in_primary_gap']} "
                  f"new_images={row['new_images_in_primary_gap']}")
    unseen = row["unobserved"]
    print(f"  {name} image_gap={gap['ms']} [{gap['start']},{gap['end']}] "
          f"unobserved={unseen['ms']} [{unseen['start']},{unseen['end']}] {detail}")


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
    p.add_argument("--app-log", type=Path, help="compare app draw timestamps without filling image gaps")
    args = p.parse_args()
    if args.split_ms <= 0:
        p.error("--split-ms must be positive")
    try:
        primary = parse(args.primary.read_text().splitlines())
        out = {"primary": summary(primary, args.split_ms)}
        if args.witness:
            witness = parse(args.witness.read_text().splitlines())
            out["witness"] = summary(witness, args.split_ms)
            out["combined"] = compare(primary, witness)
        if args.app_log:
            gap = out.get("combined", out["primary"])["image_gap"]
            out["app"] = draw_summary(args.app_log.read_text().splitlines(), primary.wall, gap)
    except (OSError, ValueError) as error:
        p.error(str(error))

    errors = []
    if len(primary.spaces) < args.min_spaces:
        errors.append("insufficient SPACE events")
    coverage = out.get("combined", out["primary"])
    if args.max_gap_ms is not None and coverage["image_gap"]["ms"] > args.max_gap_ms:
        errors.append("remaining image gap exceeds limit")
    if args.max_unobserved_ms is not None and coverage["unobserved"]["ms"] > args.max_unobserved_ms:
        errors.append("unobserved interval exceeds limit")
    for name, row in out.items():
        if not args.json:
            if name == "app":
                print("app", row)
            else:
                describe(name, row)
        if row.get("blank") or row.get("no_foreground"):
            errors.append(f"{name}: empty sample")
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
