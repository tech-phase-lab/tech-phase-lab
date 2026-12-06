"""Normalize stock logos into same-size rounded-square tiles with uniform padding (owner, Nov 25).
Usage: node --experimental-strip-types scripts/logos/fetch_logos.mts <src dir>, then python3 -I scripts/logos/normalize_logos.py <src dir> public/logos
Sources per ticker, in order: the ticker-keyed logo (financialmodelingprep image-stock), then Twelve Data's logo for the company's domain.
The mark is cut from its own background and put in a 72px tile (24 CSS px at 3x) with the same padding for every logo: a transparent mark on white,
or on the site's dark square when the mark is light; an opaque logo keeps its own background colour. A candidate is rejected when its mark is a wide
wordmark (unreadable at 24px), too faint against its tile, or empty; LETTERS lists logos that pass those checks but are still text too small to read
(checked by eye, Nov 25). A ticker with no tile shows its letters in the same square (app/research/watchlist/stock-logo.tsx).

Owner, Dec 6: every stock the site shows gets its logo, and only one no source can make keeps its letters. So the LETTERS list is gone (TSMC,
Cisco, Supermicro and First Solar showed 「TS」「CS」…), a wide wordmark (IBM, Cisco, Dell) is kept up to WORDMARK:1 and may use the tile's
width (WIDE_PAD), and a mark too faint on its usual tile is tried on the other one (a black mark goes on white, as Micron's does).
A tile already in STOCK_LOGOS is kept as it is (pass --redo to make it again), and a run for some tickers only (the daily batch,
daily_logos.mts) keeps every tile it did not make: STOCK_LOGOS is the earlier set plus this run's. NOT_LOGOS: source images that are a photo,
not the company's logo, or a picture that is not its known mark (checked by eye, Dec 6)."""
import json, os, re, sys
from PIL import Image, ImageChops, ImageStat

SRC, OUT = sys.argv[1], sys.argv[2]
REDO = "--redo" in sys.argv[3:]
# --intl: Capital Map holdings listed outside the U.S., keyed by their exchange-qualified symbol ("2330.TW"; lib/research/intl-logo-symbols.ts),
# written to public/logos/intl and listed in INTL_LOGOS (lib/research/intl-logos.ts) so they can never be taken for a U.S. ticker's tile.
INTL = "--intl" in sys.argv[3:]
NOT_LOGOS = {"fmp": {"BVN", "TSEM", "IREN", "XYZ", "MSTR"}, "td": {"COO", "HEI", "LCID", "MSTR"}}
# Dec 6 audit of the U.S. tiles: IREN's ticker image is still "Iris" (renamed IREN, Nov 2024; its domain logo is the current one), Block's (XYZ) is a
# 3D picture, not its mark (its domain logo is), and both sources still give MicroStrategy's red "M" for Strategy (renamed Feb 2025): letters.
# Capital Map listings outside the U.S. (--intl, checked by eye against each holding's name, Dec 6): a photo of a building, ship, product or
# person; the source's placeholder (a black "F" hexagon: SHEL.L, TFII.TO, CCL-B.TO, 2099.HK); another company's mark (688396.SS shows China
# Merchants'); a former name's mark (AVOL.SW Dufry, POWERINDIA.NS ABB); a mascot (9626.HK, 8136.T); or a picture that is not readable as the mark.
NOT_INTL = set("""
0002.HK 0939.HK 1258.HK 1339.HK 1988.HK 2099.HK 2207.TW 2503.T 2603.TW 2615.TW 2618.TW 2801.T 298040.KS 3328.HK 3407.T 3808.HK
3968.HK 3988.HK 4100.SR 5019.T 600000.SS 600016.SS 600019.SS 600036.SS 600887.SS 601169.SS 601328.SS 601668.SS 601818.SS 601857.SS 601939.SS 6326.T
6367.T 6669.TW 688396.SS 7013.T 8136.T 8267.T 8473.T 9104.T 9626.HK 9735.T 000333.SZ 003550.KS 010950.KS 011200.KS 018260.KS 042660.KS
ADANIENT.NS AVOL.SW AXIA7.SA CCL-B.TO DOL.TO DSY.JO EREGL.IS FEDERALBNK.NS FUNO11.MX GCARSOA1.MX GFI.JO HNR1.DE IDR.MC INVE-B.ST KEY.TO KOFUBL.MX
PAGEIND.NS PGHN.SW POWERINDIA.NS RNI.JO SDLF.L SHEL.L TFII.TO TLX.DE TSEM.TA WOW.AX
""".split())
NOT_LOGOS["fmp"] |= NOT_INTL
# Their second candidate (the domain's logo, INTL_DOMAINS in intl_logos.mts) when that is also a photo, a subsidiary's or an anniversary mark, or
# not certainly the company's mark.
NOT_LOGOS["td"] |= {"DOL.TO", "6669.TW", "KEY.TO", "2618.TW", "018260.KS", "COMI.CA", "601818.SS", "RHBBANK.KL"}
SIZE, PAD = 72, 11            # 72px tile (24 CSS px at 3x), the mark fits in the inner 50px
DARK, LIGHT = (27, 37, 49), (255, 255, 255)
WORDMARK, WIDE_PAD = 5.0, 5    # widest mark kept; a mark wider than 2.3:1 (rejected before Dec 6) may span the tile but WIDE_PAD
# The foreign listings' famous wordmarks (Samsung 6.5:1, Sony, Keyence, Advantest) are recognised by their shape and colour even when thin; up to
# 7:1 there (each checked by eye).
if INTL: WORDMARK = 7.0
# Dec 6 (production: Garmin showed 「GR」 on the Capital Map): U.S. companies whose only logo in both sources is a wordmark between 5:1 and 7:1
# (Garmin 6.6:1). Each tile was checked by eye against the company's name, as for the foreign listings above; up to 7:1 for these only.
WIDE_US = set("AGMB BAX BLK COO EVRG FERG GLW GRMN HEI HON JBL KHC OMC TDG TER TXT UMC WSO XEL".split())
NOT_LOGOS["td"] |= {"ITX.MC", "ASM.AS", "2345.TW", "035420.KS"}
os.makedirs(OUT, exist_ok=True)

def lum(c): return 0.2126 * c[0] + 0.7152 * c[1] + 0.0722 * c[2]
def contrast(a, b):
    la, lb = (lum(a) / 255) ** 2.2, (lum(b) / 255) ** 2.2
    return (max(la, lb) + 0.05) / (min(la, lb) + 0.05)

def load(path):
    try:
        im = Image.open(path); im.load()
        return im.convert("RGBA")
    except Exception:
        return None

def analyse(im, widest=None):
    """Returns (mark RGBA cropped, tile background RGB, reason or None)."""
    w, h = im.size
    alpha = im.getchannel("A")
    transparent = alpha.getextrema()[0] < 200 and sum(1 for p in alpha.getdata() if p < 40) > 0.05 * w * h
    if transparent:
        box = alpha.point(lambda a: 255 if a > 40 else 0).getbbox()
        if not box: return None, None, "empty"
        mark = im.crop(box)
        px = [p for p in mark.getdata() if p[3] > 128]
        if not px: return None, None, "empty"
        mean = tuple(sum(p[i] for p in px) / len(px) for i in range(3))
        bg = DARK if lum(mean) > 150 else LIGHT
        ink = mean
    else:
        rgb = im.convert("RGB")
        edge = [rgb.getpixel((x, y)) for x in range(w) for y in (0, h - 1)] + [rgb.getpixel((x, y)) for y in range(h) for x in (0, w - 1)]
        bg = max(set(edge), key=edge.count)
        diff = ImageChops.difference(rgb, Image.new("RGB", rgb.size, bg)).convert("L").point(lambda d: 255 if d > 48 else 0)
        box = diff.getbbox()
        if not box: return None, None, "empty"
        mark = im.crop(box)
        mask = diff.crop(box)
        px = [p for p, m in zip(mark.convert("RGB").getdata(), mask.getdata()) if m]
        ink = tuple(sum(p[i] for p in px) / len(px) for i in range(3))
    mw, mh = mark.size
    aspect = max(mw / mh, mh / mw)
    if aspect > (widest or WORDMARK): return None, None, f"wordmark {aspect:.1f}:1"
    if contrast(ink, bg) < 1.6 and transparent:
        bg = LIGHT if bg == DARK else DARK
    if contrast(ink, bg) < 1.6: return None, None, f"faint {contrast(ink, bg):.2f}"
    if min(mw, mh) < 12: return None, None, "tiny"
    return mark, bg, None

def tile(mark, bg):
    inner = SIZE - 2 * PAD
    wide = mark.width > 2.3 * mark.height
    m = mark.copy(); m.thumbnail((SIZE - 2 * WIDE_PAD if wide else inner, inner), Image.LANCZOS)
    t = Image.new("RGBA", (SIZE, SIZE), bg + (255,))
    t.alpha_composite(m, ((SIZE - m.width) // 2, (SIZE - m.height) // 2))
    return t.convert("RGB")

tickers = json.load(open(os.path.join(SRC, "tickers.json")))
report = {}
ROOT = os.path.join(OUT, "..", "..", "..") if INTL else os.path.join(OUT, "..", "..")
LOGOS_TS = os.path.join(ROOT, "lib", "research", "intl-logos.ts" if INTL else "stock-logos.ts")
earlier = set()
if os.path.exists(LOGOS_TS):
    found = re.search(r'new Set\("([^"]*)"', open(LOGOS_TS).read())
    earlier = set(found.group(1).split()) if found else set()
for t in tickers:
    if t in earlier and not REDO and os.path.exists(os.path.join(OUT, f"{t}.png")):
        report[t] = "kept"
        continue
    reasons = []
    for source in ("fmp", "td"):
        im = None if t in NOT_LOGOS.get(source, ()) else load(os.path.join(SRC, source, t))
        if im is None: continue
        mark, bg, why = analyse(im, 7.0 if t in WIDE_US and not INTL else None)
        if why: reasons.append(f"{source}: {why}"); continue
        out = tile(mark, bg).quantize(colors=48, method=Image.Quantize.MEDIANCUT)
        out.save(os.path.join(OUT, f"{t}.png"), optimize=True)
        report[t] = source
        break
    else:
        report[t] = "initials (" + "; ".join(reasons or ["no image"]) + ")"
json.dump(report, open(os.path.join(SRC, "report.json"), "w"), indent=1, ensure_ascii=False)
with open(LOGOS_TS, "w") as f:
    have = sorted({k for k in earlier if k not in report and os.path.exists(os.path.join(OUT, f"{k}.png"))} | {k for k, v in report.items() if not v.startswith("initials")})
    if INTL:
        f.write("/** Capital Map holdings listed outside the U.S. with a normalized logo tile in public/logos/intl/<SYMBOL>.png, by exchange-qualified symbol\n"
                " * (lib/research/intl-logo-symbols.ts; scripts/logos/intl_logos.mts → normalize_logos.py --intl, Dec 6). Each was checked by eye against\n"
                " * the holding's name; every other foreign listing shows its letters. */\nexport const INTL_LOGOS: ReadonlySet<string> = new Set(" + json.dumps(" ".join(have)) + ".split(\" \"));\n")
    else:
        f.write("/** Tickers with a normalized logo tile in public/logos/<TICKER>.png (scripts/logos/normalize_logos.py, Nov 25; every stock the site shows,\n"
                " * Dec 6). Every other ticker shows its letters in the same square. */\nexport const STOCK_LOGOS: ReadonlySet<string> = new Set(" + json.dumps(" ".join(have)) + ".split(\" \"));\n")
print(sum(1 for v in report.values() if not v.startswith("initials")), "tiles;", ", ".join(f"{k} [{v}]" for k, v in report.items() if v.startswith("initials")))
