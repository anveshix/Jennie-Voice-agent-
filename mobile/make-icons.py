"""Regenerates the Android launcher icons and the PWA maskable icon from docs/icon-512.png.
Run: python3 mobile/make-icons.py   (needs Pillow). Outputs are committed."""
from pathlib import Path
from PIL import Image

ROOT = Path(__file__).resolve().parent.parent
SRC = Image.open(ROOT / "docs" / "icon-512.png").convert("RGBA")
BG = (5, 7, 12, 255)
DENS = {"mdpi": 1, "hdpi": 1.5, "xhdpi": 2, "xxhdpi": 3, "xxxhdpi": 4}

def on_canvas(size, scale, fill=None):
    canvas = Image.new("RGBA", (size, size), fill or (0, 0, 0, 0))
    inner = SRC.resize((round(size * scale),) * 2, Image.LANCZOS)
    off = (size - inner.width) // 2
    canvas.alpha_composite(inner, (off, off))
    return canvas

def circle(img):
    from PIL import ImageDraw
    mask = Image.new("L", img.size, 0)
    ImageDraw.Draw(mask).ellipse((0, 0, img.width - 1, img.height - 1), fill=255)
    out = Image.new("RGBA", img.size, (0, 0, 0, 0))
    out.paste(img, (0, 0), mask)
    return out

for name, k in DENS.items():
    d = ROOT / "mobile" / "res" / f"mipmap-{name}"
    d.mkdir(parents=True, exist_ok=True)
    legacy = round(48 * k)
    full = SRC.resize((legacy, legacy), Image.LANCZOS)
    full.save(d / "ic_launcher.png")
    circle(on_canvas(legacy, 1.0, BG)).save(d / "ic_launcher_round.png")
    on_canvas(round(108 * k), 0.66).save(d / "ic_launcher_foreground.png")   # adaptive: inside the 66% safe zone

# PWA maskable icon: full-bleed background, artwork inside the 80% safe circle
on_canvas(512, 0.74, BG).save(ROOT / "docs" / "icon-maskable-512.png")
print("ok")
