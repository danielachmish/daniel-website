#!/usr/bin/env python3
"""qa_image.py - technical QA for static creatives (social posts, stories, carousels, banners, ad images).

Usage: python3 -I qa_image.py <dir|img.png ...> [--out <qa_dir>] [--allow-unmeasured]
Checks every PNG/JPG and exits 1 if anything FAILs:
  1. Dimensions match a known platform format (and the format the image was rendered for).
  2. Text contrast >= 4.5:1, measured on real pixels: the text colour against the background render with the text
     hidden (<name>.bg.png). 90% of the background pixels under every text line must pass.
  3. Every text line and the logo sit inside the platform safe zone (story: top 14%, bottom 35%, sides 6%).
  4. Minimum text size relative to the canvas, and a headline big enough to read at phone size.
  5. No overflowing/clipped text, no overlapping text blocks, fonts actually loaded, real product photos not
     upscaled past 1.5x (blurry).
  WARN only: text area over 25% of the canvas, too many words, file over 5 MB.
Checks 2-5 use the <name>.layout.json sidecar written by templates/social-graphics/render.mjs (in <dir>/.qa/).
Without it (images made elsewhere) checks 2-4 are measured from the pixels: tesseract OCR (heb+eng, whatever is
installed; CLI, pytesseract not needed) finds text lines, and a pixel scan finds thin strokes on plain backgrounds
that OCR cannot read (faint/tiny text). Each line/mark gets: contrast of its text pixels vs the background around it
(4.5:1), the platform safe zone, and a minimum text height (estimated from the box height, so approximate).
If that cannot run (no tesseract / no heb or eng data) the image FAILs, unless --allow-unmeasured (then WARN).
Always writes: <name>_phone.png (360 px wide), <name>_overlay.png (safe zone + text boxes), contact_sheet.png,
blur_sheet.png (hierarchy squint test) and qa_report.md. LOOK at them; this script does not judge design.
Needs: numpy, pillow; tesseract for images without a sidecar; scipy optional (faster).
"""
import sys, os, json, re, glob, shutil, subprocess, tempfile
import numpy as np
from PIL import Image, ImageDraw, ImageFont, ImageFilter

FORMATS = {  # keep in sync with templates/social-graphics/formats.json
    'feed-4x5': (1080, 1350, (0.06, 0.05, 0.06, 0.05), 32, 60),
    'square-1x1': (1080, 1080, (0.06, 0.06, 0.06, 0.06), 32, 60),
    'story-9x16': (1080, 1920, (0.06, 0.14, 0.06, 0.35), 40, 80),
    'banner-web': (1920, 800, (0.08, 0.10, 0.08, 0.10), 30, 72),
    'landscape-191': (1200, 628, (0.06, 0.07, 0.06, 0.07), 26, 48),
    'google-square': (1200, 1200, (0.06, 0.06, 0.06, 0.06), 34, 64),
    'google-portrait': (960, 1200, (0.06, 0.05, 0.06, 0.05), 30, 56),
    'profile': (400, 400, (0.15, 0.15, 0.15, 0.15), 0, 0),
}

def font(sz):
    for p in ['/usr/share/fonts/truetype/dejavu/DejaVuSans-Bold.ttf', '/System/Library/Fonts/Supplemental/Arial Bold.ttf', 'C:/Windows/Fonts/arialbd.ttf']:
        if os.path.exists(p): return ImageFont.truetype(p, sz)
    return ImageFont.load_default()

def lin(c):
    c = c / 255.0
    return np.where(c <= 0.04045, c / 12.92, ((c + 0.055) / 1.055) ** 2.4)

def lum(rgb):
    rgb = np.asarray(rgb, float)
    l = lin(rgb)
    return 0.2126 * l[..., 0] + 0.7152 * l[..., 1] + 0.0722 * l[..., 2]

def parse_color(s):
    n = [float(x) for x in re.findall(r'[\d.]+', s)]
    return (n[0], n[1], n[2], n[3] if len(n) > 3 else 1.0)

def overlap(a, b):
    x0, y0 = max(a[0], b[0]), max(a[1], b[1]); x1, y1 = min(a[0] + a[2], b[0] + b[2]), min(a[1] + a[3], b[1] + b[3])
    return max(0, x1 - x0) * max(0, y1 - y0)

# ---- measurement from pixels: images without a layout.json sidecar (made outside templates/social-graphics) ----
ALLOW_UNMEASURED = False  # --allow-unmeasured: "could not measure" is a WARN instead of a FAIL
OCR_CONF = 60             # tesseract word confidence below this is treated as noise (photos, textures)
EM_PER_BOX = 0.6          # OCR/ink box height ~ 0.6 of the font size (Heebo Hebrew; Latin caps ~0.7): estimates px size

def wcag(c1, c2):
    l1, l2 = float(lum(c1)), float(lum(c2))
    return (max(l1, l2) + 0.05) / (min(l1, l2) + 0.05)

def ocr_lines(im):
    """tesseract TSV (CLI; pytesseract not needed) -> (lines [(x, y, w, h, text)], langs, None) or (None, [], reason)."""
    if not shutil.which('tesseract'): return None, [], 'tesseract is not installed (apt install tesseract-ocr tesseract-ocr-heb)'
    try:
        r = subprocess.run(['tesseract', '--list-langs'], capture_output=True, text=True, timeout=30)
        have = {l.strip() for l in (r.stdout + '\n' + r.stderr).splitlines()}
    except Exception as e: return None, [], f'tesseract does not run: {e}'
    langs = [l for l in ('heb', 'eng') if l in have]
    if not langs: return None, [], 'tesseract has neither heb nor eng (apt install tesseract-ocr-heb tesseract-ocr-eng)'
    with tempfile.TemporaryDirectory() as td:
        src = os.path.join(td, 'in.png'); im.save(src, compress_level=1)
        for _ in range(2):  # one retry: a busy machine sometimes kills it
            try: r = subprocess.run(['tesseract', src, 'stdout', '-l', '+'.join(langs), '--psm', '11', 'tsv'], capture_output=True, text=True, timeout=300,
                                    env={**os.environ, 'OMP_THREAD_LIMIT': os.environ.get('OMP_THREAD_LIMIT', '1')})  # threads only slow it down here
            except Exception as e: return None, langs, f'tesseract failed: {e}'
            if r.returncode == 0: break
    if r.returncode != 0: return None, langs, f'tesseract failed (exit {r.returncode}): {r.stderr.strip()[-200:]}'
    words = []
    for row in r.stdout.splitlines()[1:]:
        f = row.split('\t')
        if len(f) < 12 or f[0] != '5': continue
        txt = f[11].strip()
        try: conf = float(f[10]); x, y, w, h = (int(v) for v in f[6:10])
        except ValueError: continue
        letters = len(re.findall(r'[^\W\d_]', txt)); digits = len(re.findall(r'\d', txt))
        if conf < OCR_CONF or (letters < 2 and digits < 2) or h < 3: continue
        words.append([x, y, w, h, txt])
    lines = []  # words on the same row and close together = one line
    for x, y, w, h, txt in sorted(words, key=lambda t: (t[1], t[0])):
        for L in lines:
            vo = min(L[1] + L[3], y + h) - max(L[1], y); gap = max(x - (L[0] + L[2]), L[0] - (x + w))
            if vo > 0.5 * min(L[3], h) and gap < 1.5 * max(L[3], h):
                x0, y0 = min(L[0], x), min(L[1], y); x1, y1 = max(L[0] + L[2], x + w), max(L[1] + L[3], y + h)
                L[:4] = [x0, y0, x1 - x0, y1 - y0]; L[4] += ' ' + txt; break
        else: lines.append([x, y, w, h, txt])
    return [tuple(L) for L in lines], langs, None

def flat_background(a, bs=32):
    """Per pixel: the dominant colour of the surrounding 3x3 blocks, and whether that area is mostly that colour."""
    H, W, _ = a.shape; nby, nbx = -(-H // bs), -(-W // bs)
    ai = a.astype(np.int32); q = (ai[..., 0] // 8) * 1024 + (ai[..., 1] // 8) * 32 + ai[..., 2] // 8
    bgc = np.zeros((nby, nbx, 3)); flat = np.zeros((nby, nbx), bool)
    for by in range(nby):
        for bx in range(nbx):
            y0, y1, x0, x1 = max(0, (by - 1) * bs), min(H, (by + 2) * bs), max(0, (bx - 1) * bs), min(W, (bx + 2) * bs)
            qq = q[y0:y1, x0:x1].ravel(); vals, cnt = np.unique(qq, return_counts=True)
            px = a[y0:y1, x0:x1].reshape(-1, 3); c = np.median(px[qq == vals[cnt.argmax()]], 0)
            bgc[by, bx] = c; flat[by, bx] = (np.abs(px - c).max(1) <= 10).mean() >= 0.5
    up = lambda m: np.repeat(np.repeat(m, bs, 0), bs, 1)[:H, :W]
    return up(bgc), up(flat)

def label(mask):
    """8-connected components -> (labels, n). scipy if present, else a plain flood fill."""
    try:
        from scipy import ndimage
        return ndimage.label(mask, structure=np.ones((3, 3)))
    except ImportError: pass
    lab = np.zeros(mask.shape, np.int32); n = 0; H, W = mask.shape
    for sy, sx in zip(*np.nonzero(mask)):
        if lab[sy, sx]: continue
        n += 1; lab[sy, sx] = n; st = [(sy, sx)]
        while st:
            y, x = st.pop()
            for yy in (y - 1, y, y + 1):
                for xx in (x - 1, x, x + 1):
                    if 0 <= yy < H and 0 <= xx < W and mask[yy, xx] and not lab[yy, xx]: lab[yy, xx] = n; st.append((yy, xx))
    return lab, n

def ink_marks(a):
    """Small stroke shapes standing on a plain background (what faint/tiny text looks like) -> [(x, y, w, h, contrast)].
    Big shapes, photos, gradients and shadows are skipped: the area around a mark must be one flat colour."""
    H, W, _ = a.shape
    bgc, _ = flat_background(a)
    ink = np.abs(a - bgc).max(2) > 12  # 235-on-white text antialiases to ~16-18 levels: keep this low
    if ink.sum() < 8: return []
    grown = np.asarray(Image.fromarray(ink.astype(np.uint8) * 255).filter(ImageFilter.MaxFilter(7))) > 0  # join letters into words
    lab, n = label(grown); out = []
    for i, sl in enumerate(_objects(lab, n), 1):
        if sl is None: continue
        ys, xs = sl; sub = ink[ys, xs] & (lab[ys, xs] == i); npx = int(sub.sum())
        if npx < 8: continue
        yy, xx = np.nonzero(sub)  # trim the dilation margin back to the real ink
        y0, y1, x0, x1 = ys.start + yy.min(), ys.start + yy.max() + 1, xs.start + xx.min(), xs.start + xx.max() + 1
        w, h = x1 - x0, y1 - y0
        if h < 4 or h > 0.2 * H or w > 0.9 * W or npx / (w * h) >= 0.6: continue  # dots, rules, solid shapes, photos
        mk = ink[y0:y1, x0:x1] & (lab[y0:y1, x0:x1] == i)
        if mk.any(1).mean() < 0.5 or mk.any(0).mean() < 0.5: continue  # broken bits of a thin rule/outline, not glyphs
        m = max(4, h // 2); X0, Y0, X1, Y1 = max(0, x0 - m), max(0, y0 - m), min(W, x1 + m), min(H, y1 + m)
        ring = ~grown[Y0:Y1, X0:X1]; ring[y0 - Y0:y1 - Y0, x0 - X0:x1 - X0] = False
        rp = a[Y0:Y1, X0:X1][ring]
        if len(rp) < 20: continue
        bg = np.median(rp, 0)
        if (np.abs(rp - bg).max(1) <= 10).mean() < 0.9: continue  # not on a plain background (gradient, shadow, photo edge)
        px = a[y0:y1, x0:x1].reshape(-1, 3); dd = np.abs(px - bg).max(1)
        core = np.median(px[dd >= np.percentile(dd, 90)], 0); step = np.abs(core - bg).max()
        if step < 12: continue  # nothing visibly different from the background
        if (np.abs(rp - bg).max(1) >= max(6, 0.5 * step)).mean() > 0.03: continue  # the shape goes on past the mark (rule, outline, gradient band)
        # glyph edges are sharp (bg -> ink within ~2px); glows, shadows and soft gradients are not
        r = a[Y0:Y1, X0:X1]; edge = max(np.abs(r[2:] - r[:-2]).max(2).max(initial=0), np.abs(r[:, 2:] - r[:, :-2]).max(2).max(initial=0))
        if edge < 0.5 * step: continue
        out.append((int(x0), int(y0), int(w), int(h), wcag(core, bg)))
    return out

def _objects(lab, n):
    try:
        from scipy import ndimage
        return ndimage.find_objects(lab, n)
    except ImportError: pass
    objs = [None] * n
    for i in range(1, n + 1):
        ys, xs = np.nonzero(lab == i)
        if len(ys): objs[i - 1] = (slice(ys.min(), ys.max() + 1), slice(xs.min(), xs.max() + 1))
    return objs

def line_contrast(a, x, y, w, h):
    """Text pixels (the most different from the ring around the box) vs the ring's median colour."""
    H, W, _ = a.shape; m = max(4, h // 4)
    X0, Y0, X1, Y1 = max(0, x - m), max(0, y - m), min(W, x + w + m), min(H, y + h + m)
    x0, y0, x1, y1 = max(0, x), max(0, y), min(W, x + w), min(H, y + h)
    if x1 <= x0 or y1 <= y0: return None
    ring = np.ones((Y1 - Y0, X1 - X0), bool); ring[y0 - Y0:y1 - Y0, x0 - X0:x1 - X0] = False
    bg = np.median(a[Y0:Y1, X0:X1][ring], 0) if ring.any() else np.median(a[y0:y1, x0:x1].reshape(-1, 3), 0)
    px = a[y0:y1, x0:x1].reshape(-1, 3); dd = np.abs(px - bg).max(1)
    core = px[dd >= max(1.0, np.percentile(dd, 92))]
    return wcag(np.median(core, 0), bg)

def measure_pixels(im, safe, min_t, head_min, add):
    """Checks 2-4 without a sidecar. Returns overlay boxes [((x, y, w, h), ok)]."""
    a = np.asarray(im).astype(float); H, W, _ = a.shape; sx0, sy0, sx1, sy1 = safe; boxes = []
    nfail = [0]; add0 = add
    def add(level, msg): nfail[0] += level == 'FAIL'; add0(level, msg)
    outside = lambda x, y, w, h: x < sx0 - 2 or y < sy0 - 2 or x + w > sx1 + 2 or y + h > sy1 + 2
    lines, langs, why = ocr_lines(im)
    if lines is None:
        add('WARN' if ALLOW_UNMEASURED else 'FAIL', f'text NOT measured (no layout.json sidecar and OCR unavailable: {why}). '
            'Install tesseract, or render with templates/social-graphics, or rerun with --allow-unmeasured and check contrast/safe zone/text size by hand')
        lines = []
    sizes = []
    for x, y, w, h, txt in lines:
        label_ = txt[:28]; ok = True; est = h / EM_PER_BOX; sizes.append(est)
        if est < 0.9 * min_t: add('FAIL', f'text ~{est:.0f}px (OCR box {h}px high) < {min_t:.0f}px min: "{label_}"'); ok = False
        if outside(x, y, w, h): add('FAIL', f'text outside safe zone at ({x},{y},{w}x{h}): "{label_}"'); ok = False
        cr = line_contrast(a, x, y, w, h)
        if cr is not None and cr < 4.5: add('FAIL', f'contrast {cr:.2f}:1 < 4.5: "{label_}"'); ok = False
        elif cr is not None: add('INFO', f'contrast {cr:.1f}:1 "{label_}"')
        boxes.append(((x, y, w, h), ok))
    # strokes OCR did not read (faint/tiny text): anything not already inside an OCR line
    def covered(x, y, w, h):
        for (bx, by, bw, bh), _ in boxes:
            m = 0.3 * bh
            if overlap((x, y, w, h), (bx - m, by - m, bw + 2 * m, bh + 2 * m)) > 0.3 * w * h: return True
        return False
    marks = [mk for mk in ink_marks(a) if not covered(*mk[:4])]
    unread_ok = []
    for x, y, w, h, cr in marks:
        where = f'({x},{y},{w}x{h})'; ok = True
        if cr < 4.5: add('FAIL', f'text-like marks OCR could not read at {where}: contrast {cr:.2f}:1 < 4.5 (faint text? see _overlay.png)'); ok = False
        ix0, iy0, ix1, iy1 = max(x, sx0), max(y, sy0), min(x + w, sx1), min(y + h, sy1)
        out_frac = 1 - max(0, ix1 - ix0) * max(0, iy1 - iy0) / (w * h)
        if out_frac > 0.5: add('FAIL', f'text-like marks outside safe zone at {where}'); ok = False
        elif outside(x, y, w, h): add('WARN', f'text-like marks partly outside safe zone at {where} (glyph overshoot or a shape/shadow? check _overlay.png)')
        if ok: unread_ok.append(where)
        if h / EM_PER_BOX < 0.9 * min_t: add('WARN', f'text-like marks at {where} only {h}px high (< {min_t:.0f}px min if this is text)')
        boxes.append(((x, y, w, h), ok))
    if unread_ok: add('WARN', f'{len(unread_ok)} text-like mark(s) OCR could not read, contrast/safe zone OK: {", ".join(unread_ok[:3])}{" ..." if len(unread_ok) > 3 else ""} - check them by hand')
    if sizes and max(sizes) < head_min: add('WARN', f'largest text ~{max(sizes):.0f}px < {head_min}px headline min (estimated from OCR box: check it reads at phone size)')
    if not lines and not marks:
        if np.ptp(a.reshape(-1, 3), 0).max() == 0: add('WARN', 'image is one flat colour: no text, nothing to measure')
        elif why is None: add('WARN', 'no text found by OCR or by the pixel scan: if the image has text (stylised, on a photo), check contrast/safe zone/size by hand')
    if lines:
        mask = np.zeros((H, W), bool)
        for x, y, w, h, _ in lines: mask[max(0, y):y + h, max(0, x):x + w] = True
        ratio = mask.mean()
        add('WARN' if ratio > 0.25 else 'PASS', f'text covers {ratio * 100:.0f}% of the canvas (Meta: less text tends to deliver better)')
    if (lines or marks) and why is None and not nfail[0]:
        add('PASS', f'no layout.json sidecar: text measured from pixels (OCR {"+".join(langs)}: {len(lines)} line(s), pixel scan: {len(marks)} unread mark(s)); text size is estimated')
    return boxes

def check(path, qa_dir):
    name = os.path.splitext(os.path.basename(path))[0]
    im = Image.open(path).convert('RGB'); W, H = im.size; res = []
    def add(level, msg): res.append((level, msg))
    side = os.path.join(os.path.dirname(path), '.qa', name + '.layout.json')
    meta = json.load(open(side)) if os.path.exists(side) else None
    # 1. dimensions
    if meta:
        fmt = meta['format']; safe = meta['safe']; min_t, head_min = meta['minText'], meta['headlineMin']
        if (W, H) != (meta['w'], meta['h']): add('FAIL', f'size {W}x{H} but format {fmt} is {meta["w"]}x{meta["h"]}')
        else: add('PASS', f'size {W}x{H} = {fmt}')
    else:
        hit = [k for k, v in FORMATS.items() if (v[0], v[1]) == (W, H)]
        if not hit: add('FAIL', f'size {W}x{H} matches no platform format ({", ".join(f"{v[0]}x{v[1]}" for v in FORMATS.values())})'); fmt = None
        else: fmt = hit[0]; add('PASS', f'size {W}x{H} = {fmt}')
        if fmt:
            l, t, r, b = FORMATS[fmt][2]; safe = [round(l * W), round(t * H), round(W * (1 - r)), round(H * (1 - b))]
        else: safe = [0, 0, W, H]
    if os.path.getsize(path) > 5 * 1024 * 1024: add('WARN', f'file {os.path.getsize(path) / 1e6:.1f} MB (Google image assets max 5 MB)')

    boxes = []  # for overlay: (rect, ok)
    if meta:
        bgp = os.path.join(os.path.dirname(path), '.qa', name + '.bg.png')
        bg = np.asarray(Image.open(bgp).convert('RGB')).astype(float) if os.path.exists(bgp) else None
        if bg is None: add('WARN', 'no background render: contrast not measured')
        if not meta.get('fontsOk', True): add('FAIL', 'brand font did not load (fallback font in render)')
        for o in meta.get('overflow', []): add('FAIL', f'text overflows its box: "{o}"')
        sx0, sy0, sx1, sy1 = safe
        # ink check: every pixel that changes when text is hidden (glyphs, text-coloured marks, CTA arrows) must be
        # inside the safe zone. Catches glyph overshoot that line boxes miss (italic/skewed marks, tight tracking).
        if bg is not None:
            fgimg = np.asarray(im).astype(float)
            ink = np.abs(fgimg - bg).max(2) > 48
            out_ink = ink.copy(); out_ink[sy0:sy1, sx0:sx1] = False
            if out_ink.sum() > 40:
                ys, xs = np.nonzero(out_ink)
                add('FAIL', f'text ink outside safe zone: {int(out_ink.sum())} px around x={xs.min()}-{xs.max()}, y={ys.min()}-{ys.max()}')
        words = 0; heads = []
        for t in meta['texts']:
            role, size, txt = t['role'], t['size'], t['text']
            if role != 'legal': words += len(txt.split())
            if role == 'headline': heads.append(size)
            label = txt[:28]
            ok = True
            # 4. size
            lim = min_t  # no exemption for legal/fine print: if it must be read, it must be readable on a phone
            if size < lim: add('FAIL', f'text {size:.0f}px < {lim:.0f}px min ({role}): "{label}"'); ok = False
            # 3. safe zone
            for (x, y, w, h) in t['lines']:
                if x < sx0 - 2 or y < sy0 - 2 or x + w > sx1 + 2 or y + h > sy1 + 2:
                    add('FAIL', f'text outside safe zone at ({x},{y},{w}x{h}): "{label}"'); ok = False; break
            # 2. contrast on real pixels
            if bg is not None:
                r, g, b_, a = parse_color(t['color'])
                worst = 99.0
                for (x, y, w, h) in t['lines']:
                    x0, y0, x1, y1 = max(0, x), max(0, y), min(W, x + w), min(H, y + h)
                    if x1 <= x0 or y1 <= y0: continue
                    px = bg[y0:y1, x0:x1].reshape(-1, 3)
                    fg = np.array([r, g, b_]) * a + np.median(px, 0) * (1 - a)
                    lf, lb = lum(fg), lum(px)
                    cr = (np.maximum(lf, lb) + 0.05) / (np.minimum(lf, lb) + 0.05)
                    worst = min(worst, float(np.percentile(cr, 10)))
                if worst < 4.5: add('FAIL', f'contrast {worst:.2f}:1 < 4.5 ({role}): "{label}"'); ok = False
                elif worst < 99: res.append(('INFO', f'contrast {worst:.1f}:1 "{label}"'))
            boxes += [((x, y, w, h), ok) for (x, y, w, h) in t['lines']]
        if heads and max(heads) < head_min: add('FAIL', f'largest headline {max(heads):.0f}px < {head_min}px (unreadable at phone size)')
        if not heads: add('WARN', 'no element marked data-role="headline": hierarchy not checked')
        # overlapping text blocks
        T = meta['texts']
        for i in range(len(T)):
            for j in range(i + 1, len(T)):
                if T[i].get('block') is not None and T[i].get('block') == T[j].get('block'): continue
                for a_ in T[i]['lines']:
                    for b2 in T[j]['lines']:
                        ov = overlap(a_, b2)
                        if ov > 0.02 * min(a_[2] * a_[3], b2[2] * b2[3]):
                            add('FAIL', f'text blocks overlap: "{T[i]["text"][:20]}" / "{T[j]["text"][:20]}"'); break
                        same_row = min(a_[1] + a_[3], b2[1] + b2[3]) - max(a_[1], b2[1]) > 0.5 * min(a_[3], b2[3])
                        gap = max(b2[0] - (a_[0] + a_[2]), a_[0] - (b2[0] + b2[2]))
                        if same_row and 0 <= gap < 16 and ov == 0:
                            add('FAIL', f'text blocks touch ({gap}px apart, need 16+): "{T[i]["text"][:20]}" / "{T[j]["text"][:20]}"'); break
                    else: continue
                    break
        # images
        for imr in meta.get('images', []):
            if not imr['ok']: add('FAIL', f'image failed to load: {imr["src"]}')
            if imr['role'] == 'logo':
                x, y, w, h = imr['rect']
                if x < sx0 - 2 or y < sy0 - 2 or x + w > sx1 + 2 or y + h > sy1 + 2: add('FAIL', 'logo outside safe zone')
                if h < 0.03 * min(W, H): add('WARN', f'logo only {h}px high, may be unreadable on a phone')
            if imr['role'] == 'product':
                if imr['scale'] > 1.5: add('FAIL', f'product photo upscaled {imr["scale"]}x (blurry): {imr["src"]} - use a larger source or show it smaller')
                elif imr['scale'] > 1.2: add('WARN', f'product photo upscaled {imr["scale"]}x: {imr["src"]}')
        # text area ratio and word count
        mask = np.zeros((H, W), bool)
        for t in meta['texts']:
            for (x, y, w, h) in t['lines']: mask[max(0, y):y + h, max(0, x):x + w] = True
        ratio = mask.mean()
        add('WARN' if ratio > 0.25 else 'PASS', f'text covers {ratio * 100:.0f}% of the canvas (Meta: less text tends to deliver better)')
        if words > 18: add('WARN', f'{words} words on the image (aim for <= 7-10 in the main message; move detail to the caption)')
        if all(l != 'FAIL' for l, _ in res): add('PASS', 'text size, safe zone and contrast measured')

    if not meta:  # no sidecar: measure text from the pixels (OCR + stroke scan)
        min_t, head_min = (FORMATS[fmt][3], FORMATS[fmt][4]) if fmt else (round(32 * min(W, H) / 1080), round(60 * min(W, H) / 1080))
        boxes = measure_pixels(im, safe, min_t, head_min, add)

    # previews
    ph = im.resize((360, round(H * 360 / W)), Image.LANCZOS); ph.save(os.path.join(qa_dir, name + '_phone.png'))
    ov = im.copy().convert('RGBA'); lay = Image.new('RGBA', ov.size, (0, 0, 0, 0)); d = ImageDraw.Draw(lay)
    sx0, sy0, sx1, sy1 = safe
    for rect in [(0, 0, W, sy0), (0, sy1, W, H), (0, sy0, sx0, sy1), (sx1, sy0, W, sy1)]:
        if rect[2] > rect[0] and rect[3] > rect[1]: d.rectangle(rect, fill=(255, 0, 0, 70))
    for (x, y, w, h), ok in boxes: d.rectangle((x, y, x + w, y + h), outline=(0, 255, 0, 255) if ok else (255, 0, 0, 255), width=3)
    Image.alpha_composite(ov, lay).convert('RGB').save(os.path.join(qa_dir, name + '_overlay.png'))
    return name, fmt, res, ph

def sheet(items, path, blur=False):
    cols = min(4, len(items)); rows = (len(items) + cols - 1) // cols
    th = max(p.height for _, _, _, p in items); cw, ch = 380, th + 60
    out = Image.new('RGB', (cols * cw + 20, rows * ch + 20), (235, 235, 235)); d = ImageDraw.Draw(out)
    for i, (name, fmt, res, p) in enumerate(items):
        x, y = 20 + (i % cols) * cw, 20 + (i // cols) * ch
        q = p.filter(ImageFilter.GaussianBlur(6)) if blur else p
        out.paste(q, (x, y)); fail = any(l == 'FAIL' for l, _ in res)
        d.text((x, y + p.height + 6), name[:40], fill=(20, 20, 20), font=font(14))
        d.text((x, y + p.height + 26), 'FAIL' if fail else 'PASS', fill=(200, 0, 0) if fail else (0, 130, 0), font=font(16))
    out.save(path)

def main():
    a = sys.argv[1:]
    if not a or a[0] in ('-h', '--help'): print(__doc__); sys.exit(0)
    out = a[a.index('--out') + 1] if '--out' in a else None
    if '--out' in a: i = a.index('--out'); a = a[:i] + a[i + 2:]
    global ALLOW_UNMEASURED
    if '--allow-unmeasured' in a: ALLOW_UNMEASURED = True; a.remove('--allow-unmeasured')
    files = []
    for x in a:
        if os.path.isdir(x): files += sorted(glob.glob(os.path.join(x, '*.png')) + glob.glob(os.path.join(x, '*.jpg')))
        else: files.append(x)
    if not files: print('FAIL: no images found'); sys.exit(1)
    qa_dir = out or os.path.join(os.path.dirname(os.path.abspath(files[0])), 'qa')
    os.makedirs(qa_dir, exist_ok=True)
    items = [check(f, qa_dir) for f in files]
    sheet(items, os.path.join(qa_dir, 'contact_sheet.png')); sheet(items, os.path.join(qa_dir, 'blur_sheet.png'), blur=True)
    nfail = 0; md = ['# QA report (qa_image.py)', '', '| image | format | result | details |', '|---|---|---|---|']
    for name, fmt, res, _ in items:
        fails = [m for l, m in res if l == 'FAIL']; warns = [m for l, m in res if l == 'WARN']
        nfail += len(fails); status = 'FAIL' if fails else ('WARN' if warns else 'PASS')
        print(f'\n== {name} ({fmt}) : {status}')
        for l, m in res:
            if l != 'INFO': print(f'  {l:4}  {m}')
        md.append(f'| {name} | {fmt} | {status} | {"<br>".join(fails + warns) or "all checks passed"} |')
    md += ['', 'Previews: *_phone.png (360px), *_overlay.png (red = outside safe zone, boxes = measured text), contact_sheet.png, blur_sheet.png.',
           'Technical checks only. Design, message and facts are judged by an independent critic against the rubric in references/visuals.md.']
    open(os.path.join(qa_dir, 'qa_report.md'), 'w').write('\n'.join(md) + '\n')
    print(f'\n{len(items)} image(s), {nfail} FAIL. Report + previews: {qa_dir}')
    sys.exit(1 if nfail else 0)

if __name__ == '__main__':
    main()
