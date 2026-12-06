"""Regenerates every raster icon from one drawing: PWA icons, maskable icon, Android launcher icons.
Run: python3 mobile/make-icons.py   (needs Pillow). Outputs are committed.
Mark: five rounded voice bars in the app's blue on a dark slate tile."""
from pathlib import Path
from PIL import Image, ImageDraw

ROOT = Path(__file__).resolve().parent.parent
BG, TILE, LINE, ACCENT = (11, 15, 23), (18, 24, 38), (36, 48, 73), (79, 140, 255)
BARS = [(148, 226, 286), (202, 188, 324), (256, 140, 372), (310, 176, 336), (364, 216, 296)]   # x, top, bottom on a 512 grid
SS = 4   # supersample

def tile(size, rounded=True, plate=True, mark_scale=1.0):
    n = size * SS
    img = Image.new("RGBA", (n, n), (0, 0, 0, 0))
    d = ImageDraw.Draw(img)
    k = n / 512
    if plate:
        d.rounded_rectangle((0, 0, n - 1, n - 1), radius=int(112 * k) if rounded else 0, fill=BG + (255,))
        d.rounded_rectangle((24 * k, 24 * k, n - 24 * k, n - 24 * k), radius=int(92 * k) if rounded else 0, fill=TILE + (255,), outline=LINE + (255,), width=max(1, int(4 * k)))
    c = 256
    for x, top, bot in BARS:
        x = c + (x - c) * mark_scale; top = c + (top - c) * mark_scale; bot = c + (bot - c) * mark_scale
        d.line((x * k, top * k, x * k, bot * k), fill=ACCENT + (255,), width=int(30 * mark_scale * k))
        r = 15 * mark_scale * k
        for y in (top, bot):
            d.ellipse((x * k - r, y * k - r, x * k + r, y * k + r), fill=ACCENT + (255,))
    return img.resize((size, size), Image.LANCZOS)

def save(img, path):
    path.parent.mkdir(parents=True, exist_ok=True); img.save(path)

docs = ROOT / "docs"
save(tile(512), docs / "icon-512.png")
save(tile(192), docs / "icon-192.png")
save(tile(512, rounded=False, plate=True, mark_scale=0.72), docs / "icon-maskable-512.png")   # full-bleed, mark inside the safe circle

def circle(img):
    mask = Image.new("L", img.size, 0)
    ImageDraw.Draw(mask).ellipse((0, 0, img.width - 1, img.height - 1), fill=255)
    out = Image.new("RGBA", img.size, (0, 0, 0, 0)); out.paste(img, (0, 0), mask); return out

for name, k in {"mdpi": 1, "hdpi": 1.5, "xhdpi": 2, "xxhdpi": 3, "xxxhdpi": 4}.items():
    d = ROOT / "mobile" / "res" / f"mipmap-{name}"
    s = round(48 * k)
    save(tile(s), d / "ic_launcher.png")
    save(circle(tile(s, rounded=False, mark_scale=0.8)), d / "ic_launcher_round.png")
    save(tile(round(108 * k), plate=False, mark_scale=0.62), d / "ic_launcher_foreground.png")   # adaptive: transparent, inside the safe zone
print("ok")
