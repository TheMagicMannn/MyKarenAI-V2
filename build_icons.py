"""Build app icons / splash / favicon / auth-screen logo using the rembg-produced
clean RGBA cutout. The text "My Karen AI" is rendered separately as React Native
text on auth/splash screens for crisp rendering at any size.
"""
from PIL import Image
import numpy as np
import os

SRC = "/tmp/logo_rembg.png"   # clean RGBA cutout from rembg
OUT = "/app/frontend/assets/images"
os.makedirs(OUT, exist_ok=True)

DARK_BG = (26, 26, 46)        # #1A1A2E
WHITE_BG = (255, 255, 255)

logo = Image.open(SRC).convert("RGBA")

# Find bounding box of visible pixels
arr = np.array(logo)
alpha = arr[:, :, 3]
ys, xs = np.where(alpha > 5)
bbox = (xs.min(), ys.min(), xs.max() + 1, ys.max() + 1)
logo_cropped = logo.crop(bbox)

print("Cropped to:", logo_cropped.size)


def pad_square(img_rgba, pad_ratio=0.10):
    w, h = img_rgba.size
    side = max(w, h)
    canvas_side = int(side * (1 + 2 * pad_ratio))
    canvas = Image.new("RGBA", (canvas_side, canvas_side), (0, 0, 0, 0))
    canvas.paste(img_rgba, ((canvas_side - w) // 2, (canvas_side - h) // 2), img_rgba)
    return canvas


def flatten_to_rgb(img_rgba, bg_rgb):
    bg = Image.new("RGB", img_rgba.size, bg_rgb)
    bg.paste(img_rgba, mask=img_rgba.split()[-1])
    return bg


# 1. App icon (iOS) - opaque white background, square 1024
icon_square = pad_square(logo_cropped, pad_ratio=0.08)
icon_white = flatten_to_rgb(icon_square, WHITE_BG)
icon_white.resize((1024, 1024), Image.LANCZOS).save(f"{OUT}/icon.png", "PNG")

# 2. Adaptive icon (Android) - transparent with safe-zone padding
adaptive = pad_square(logo_cropped, pad_ratio=0.30)
adaptive.resize((1024, 1024), Image.LANCZOS).save(f"{OUT}/adaptive-icon.png", "PNG")

# 3. Splash icon - transparent (Expo will composite on its background color)
splash = pad_square(logo_cropped, pad_ratio=0.18)
splash.resize((1024, 1024), Image.LANCZOS).save(f"{OUT}/splash-icon.png", "PNG")
splash.resize((1242, 1242), Image.LANCZOS).save(f"{OUT}/splash-image.png", "PNG")

# 4. Favicon (web)
icon_white.resize((96, 96), Image.LANCZOS).save(f"{OUT}/favicon.png", "PNG")

# 5. Logo full (auth screens) - transparent so app dark bg shows through
icon_square.resize((720, 720), Image.LANCZOS).save(f"{OUT}/logo-full.png", "PNG")

# 6. Icon-only PNG (transparent) — same as logo-full
icon_square.resize((512, 512), Image.LANCZOS).save(f"{OUT}/app-image.png", "PNG")

print("Icons built using rembg cutout.")
for f in ["icon.png", "adaptive-icon.png", "splash-icon.png", "splash-image.png",
          "favicon.png", "logo-full.png", "app-image.png"]:
    p = f"{OUT}/{f}"
    print(f, os.path.getsize(p), "bytes", Image.open(p).size, Image.open(p).mode)
