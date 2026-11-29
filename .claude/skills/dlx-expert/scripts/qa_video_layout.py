#!/usr/bin/env python3
"""Layout QA for videos: reads the layout sidecar written by templates/remotion-ad/render.mjs
(<video>.layout.json: per frame, the boxes of every text / device screen / overlay / mask) and FAILs on:

  safe-zone      text outside the 9:16 safe zone (1080x1920: y 270..1250, >=65px from left/right;
                 scaled by percent for other 9:16 sizes - references/marketing-video.md)
  text-on-screen text that intersects a device-screen box (text drawn on the site inside the phone, or hidden
                 behind it). Text inside the screen element / tagged screen-text is screen content and is exempt.
                 An intersection that is fully covered by an opaque qa('mask') band is not on the screen.
  overlay        a tap ring / cursor / finger box intersecting any text (including screen text).

A problem that lasts less than --min-sec (safe-zone / text-on-screen, default 0.2s: slide-in transitions) is a WARN.
Usage: qa_video_layout.py <layout.json> [--video-duration SEC] [--min-sec 0.2]

Fallback when there is no sidecar (video not made with the template):
       qa_video_layout.py --ocr <video> [--ocr-dir DIR]
OCR (tesseract heb+eng) on frames every 0.5s; FAILs only on text found in the SAME place in >= 2 consecutive samples,
with high confidence, inside the top band (y<270), the side margins, or - only for large text (>=48px) - the
bottom band (y>1250). Deliberately conservative: small text, low-confidence words and one-off detections are ignored,
so a PASS here does NOT prove the safe zone is clean (a human still checks the review pages).

Output: one line per finding, starting with FAIL / WARN / PASS. Exit 1 on any FAIL, 2 on a bad file.
"""
import argparse
import concurrent.futures as cf
import json
import os
import subprocess
import sys

TOL = 2.0          # px: rounding / anti-aliasing tolerance at the zone edges
MIN_OVERLAP = 6.0  # px in both directions before two boxes count as overlapping


def inter(a, b):
    x1, y1 = max(a[0], b[0]), max(a[1], b[1])
    x2, y2 = min(a[0] + a[2], b[0] + b[2]), min(a[1] + a[3], b[1] + b[3])
    return (x1, y1, x2 - x1, y2 - y1) if x2 > x1 and y2 > y1 else None


def overlaps(a, b, m=MIN_OVERLAP):
    i = inter(a, b)
    return i if i and i[2] >= m and i[3] >= m else None


def circle_hits(circle_box, rect, depth=4.0):
    """True when the circle inscribed in circle_box reaches at least `depth` px into rect."""
    cx, cy = circle_box[0] + circle_box[2] / 2, circle_box[1] + circle_box[3] / 2
    r = min(circle_box[2], circle_box[3]) / 2
    nx = min(max(cx, rect[0]), rect[0] + rect[2])
    ny = min(max(cy, rect[1]), rect[1] + rect[3])
    return ((cx - nx) ** 2 + (cy - ny) ** 2) ** 0.5 <= r - depth


def covers(outer, inner):
    return (outer[0] - TOL <= inner[0] and outer[1] - TOL <= inner[1]
            and outer[0] + outer[2] + TOL >= inner[0] + inner[2] and outer[1] + outer[3] + TOL >= inner[1] + inner[3])


def fmt_box(b):
    return "x=%d y=%d w=%d h=%d" % tuple(round(v) for v in b)


def ocr_words(png, scale):
    """tesseract words of one frame as (text, conf, box in full-resolution px)."""
    r = subprocess.run(["tesseract", png, "-", "-l", "heb+eng", "--psm", "11", "tsv"],
                       capture_output=True, text=True, check=False,
                       env={**os.environ, "OMP_THREAD_LIMIT": "1"})  # parallel tesseracts with OpenMP threads crawl
    words = []
    for line in r.stdout.splitlines()[1:]:
        p = line.split("\t")
        if len(p) < 12 or not p[11].strip():
            continue
        try:
            conf = float(p[10])
            x, y, w, h = (int(v) * scale for v in p[6:10])
        except ValueError:
            continue
        words.append((p[11].strip(), conf, (x, y, w, h)))
    return words


def run_ocr(video, outdir):
    probe = subprocess.run(["ffprobe", "-v", "error", "-select_streams", "v:0", "-show_entries", "stream=width,height",
                            "-show_entries", "format=duration", "-of", "json", video], capture_output=True, text=True)
    try:
        meta = json.loads(probe.stdout)
        W, H = meta["streams"][0]["width"], meta["streams"][0]["height"]
        dur = float(meta["format"]["duration"])
    except Exception:  # noqa: BLE001
        print("WARN ocr: cannot probe %s - OCR fallback skipped" % video)
        return 0
    if abs(W / H - 9 / 16) > 0.02:
        print("WARN ocr: %dx%d is not 9:16 - safe-zone OCR fallback not applied" % (W, H))
        return 0
    os.makedirs(outdir, exist_ok=True)
    for f in os.listdir(outdir):
        if f.startswith("ocr_") and f.endswith(".png"):
            os.remove(os.path.join(outdir, f))
    step = max(0.5, dur / 80)  # every 0.5s, at most ~80 frames
    sw = 540
    subprocess.run(["ffmpeg", "-v", "error", "-y", "-i", video, "-vf", "fps=1/%.3f,scale=%d:-2" % (step, sw),
                    os.path.join(outdir, "ocr_%04d.png")], check=False)
    pngs = sorted(f for f in os.listdir(outdir) if f.startswith("ocr_") and f.endswith(".png"))
    if not pngs:
        print("WARN ocr: no frames extracted - OCR fallback skipped")
        return 0
    scale = W / sw
    with cf.ThreadPoolExecutor(max_workers=os.cpu_count() or 2) as ex:
        per_frame = list(ex.map(lambda f: ocr_words(os.path.join(outdir, f), scale), pngs))
    top, bottom, side = round(H * 0.1406), round(H * 0.651), round(W * 0.0602)
    flagged = []  # per frame: list of (word, box, why)
    for words in per_frame:
        hits = []
        for text, conf, (x, y, w, h) in words:
            if conf < 70 or sum(c.isalnum() for c in text) < 3 or not 24 <= h <= 400 or w < 0.8 * h:
                continue
            cy = y + h / 2
            why = None
            if cy < top:
                why = "centre y %d < %d" % (cy, top)
            elif cy > bottom and h >= 48:
                why = "centre y %d > %d" % (cy, bottom)
            elif x < side - 15 or x + w > W - side + 15:
                why = "x %d-%d inside the %dpx side margin" % (x, x + w, side)
            if why:
                hits.append((text, (x, y, w, h), why))
        flagged.append(hits)
    # keep only detections that repeat at the same place in the next sample
    found, nfail = {}, 0
    for i in range(len(flagged) - 1):
        for text, b, why in flagged[i]:
            for _t2, b2, _w2 in flagged[i + 1]:
                ov = inter(b, b2)
                if ov and ov[2] * ov[3] >= 0.3 * min(b[2] * b[3], b2[2] * b2[3]):
                    key = (round(b[0] / 40), round(b[1] / 40))
                    found.setdefault(key, (i * step, text, b, why))
                    break
    # one finding per line of text: merge words of the same sample whose boxes share a row
    merged = []
    for t, text, b, why in sorted(found.values(), key=lambda v: (v[0], v[2][1], v[2][0])):
        last = merged[-1] if merged else None
        if last and last[0] == t and min(b[1] + b[3], last[2][1] + last[2][3]) - max(b[1], last[2][1]) > 0.5 * min(b[3], last[2][3]):
            lb = last[2]
            x1, y1 = min(lb[0], b[0]), min(lb[1], b[1])
            box = (x1, y1, max(lb[0] + lb[2], b[0] + b[2]) - x1, max(lb[1] + lb[3], b[1] + b[3]) - y1)
            rtl = any("\u0590" <= c <= "\u05ff" for c in text)  # Hebrew reads right to left
            merged[-1] = (t, text + " " + last[1] if rtl else last[1] + " " + text, box, last[3])
        else:
            merged.append((t, text, b, why))
    for t, text, b, why in merged:
        nfail += 1
        print("FAIL ocr text outside the safe zone (no layout sidecar, OCR): '%s' at ~t=%.1fs %s - %s"
              % (text, t, fmt_box(b), why))
    if not nfail:
        print("PASS ocr: no large, clear text found in the unsafe bands (%d frames every %.1fs; conservative check)"
              % (len(pngs), step))
    return 1 if nfail else 0


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("layout", nargs="?")
    ap.add_argument("--video-duration", type=float)
    ap.add_argument("--min-sec", type=float, default=0.2)
    ap.add_argument("--ocr", metavar="VIDEO", help="no sidecar: OCR fallback on the video itself")
    ap.add_argument("--ocr-dir", default="./qa_video_out/ocr")
    a = ap.parse_args()
    if a.ocr:
        return run_ocr(a.ocr, a.ocr_dir)
    if not a.layout:
        ap.error("layout.json or --ocr VIDEO is required")
    try:
        d = json.load(open(a.layout, encoding="utf-8"))
        W, H, fps = d["width"], d["height"], d["fps"]
        frames = d["frames"]
    except Exception as e:  # noqa: BLE001
        print("FAIL layout: cannot read sidecar %s (%s)" % (a.layout, e))
        return 2
    out = []
    n_meas, n_total = len(frames), d.get("durationInFrames") or len(frames)
    if n_meas == 0:
        print("FAIL layout: sidecar has no measured frames - <QaProbe /> missing from the composition?")
        return 1
    if n_meas < n_total:
        out.append("WARN layout: only %d/%d frames measured" % (n_meas, n_total))
    for err in d.get("errors", [])[:3]:
        out.append("WARN layout: probe error: %s" % err)
    if a.video_duration is not None:
        ldur = n_total / fps
        if abs(ldur - a.video_duration) > 0.25:
            out.append("WARN layout: sidecar is %.2fs but the video is %.2fs - stale sidecar? (re-render, or the video was"
                       " trimmed after rendering: times below may be shifted)" % (ldur, a.video_duration))

    vertical = abs(W / H - 9 / 16) < 0.02
    top, bottom = round(H * 0.1406), round(H * 0.651)   # 270 / 1250 at 1920
    side = round(W * 0.0602)                              # 65 at 1080
    if not vertical:
        out.append("WARN layout: %dx%d is not 9:16 - safe-zone rule not applied (only 9:16 has fixed platform zones)" % (W, H))

    # findings[(rule, id)] -> list of (frame, box, detail)
    findings = {}

    def hit(rule, eid, f, box, detail):
        findings.setdefault((rule, eid), []).append((f, box, detail))

    for fr in frames:
        f, els = fr["f"], fr["els"]
        texts = [e for e in els if e["k"] in ("text", "screen-text") and e["o"] >= 0.3 and not e.get("hidden")]
        for e in els:
            if e["k"] == "text" and e.get("hidden") and e["o"] >= 0.3:
                hit("hidden", e["id"], f, e["b"], "completely covered by an opaque element")
        screens = [e for e in els if e["k"] == "screen" and e["o"] >= 0.3]
        overlays = [e for e in els if e["k"] == "overlay" and e["o"] >= 0.15]
        masks = [e for e in els if e["k"] == "mask" and e["o"] >= 0.9]
        for t in texts:
            x, y, w, h = t["b"]
            if t["k"] == "text" and vertical:
                why = []
                if y < top - TOL:
                    why.append("top %d < %d" % (y, top))
                if y + h > bottom + TOL:
                    why.append("bottom %d > %d" % (y + h, bottom))
                if x < side - TOL:
                    why.append("left %d < %d" % (x, side))
                if x + w > W - side + TOL:
                    why.append("right edge %d > %d" % (x + w, W - side))
                if why:
                    hit("safe-zone", t["id"], f, t["b"], ", ".join(why))
            if t["k"] == "text":
                for s in screens:
                    i = overlaps(t["b"], s["b"])
                    if i and not any(covers(m["b"], i) for m in masks):
                        hit("text-on-screen", t["id"], f, t["b"], "intersects screen '%s' (%s) at %s" % (s["id"], fmt_box(s["b"]), fmt_box(i)))
            for o in overlays:
                i = circle_hits(o["b"], t["b"]) if o.get("round") else overlaps(t["b"], o["b"], 4)
                if i:
                    hit("overlay", t["id"], f, t["b"], "covered by overlay '%s' (%s)" % (o["id"], fmt_box(o["b"])))

    min_frames = {"safe-zone": max(2, round(a.min_sec * fps)), "text-on-screen": max(2, round(a.min_sec * fps)), "overlay": 2,
                  "hidden": 10 ** 9}  # hidden text is only ever a WARN
    label = {"safe-zone": "text outside the safe zone", "text-on-screen": "text on top of a device screen",
             "overlay": "tap ring / cursor covers text", "hidden": "text hidden behind an opaque element"}
    nfail = 0
    for (rule, eid), hits in sorted(findings.items(), key=lambda kv: kv[1][0][0]):
        # split into runs of consecutive frames
        runs, cur = [], [hits[0]]
        for h in hits[1:]:
            if h[0] - cur[-1][0] <= 1:
                cur.append(h)
            else:
                runs.append(cur)
                cur = [h]
        runs.append(cur)
        long_runs = [r for r in runs if len(r) >= min_frames[rule]]
        sev = "FAIL" if long_runs else "WARN"
        nfail += sev == "FAIL"
        shown = long_runs or runs
        worst = max(shown, key=len)
        mid = worst[len(worst) // 2]
        times = ", ".join("%.2f-%.2fs" % (r[0][0] / fps, (r[-1][0] + 1) / fps) for r in shown[:3])
        more = " (+%d more)" % (len(shown) - 3) if len(shown) > 3 else ""
        out.append("%s layout %s: '%s' at t=%s%s, %d frames - %s %s" % (
            sev, label[rule], eid, times, more, sum(len(r) for r in shown), fmt_box(mid[1]), mid[2]))
    if nfail == 0:
        out.append("PASS layout: %d frames measured - text inside the safe zone, off device screens, not under tap rings"
                   % n_meas if vertical else "PASS layout: %d frames measured - text off device screens, not under tap rings" % n_meas)
    print("\n".join(out))
    return 1 if nfail else 0


if __name__ == "__main__":
    sys.exit(main())
