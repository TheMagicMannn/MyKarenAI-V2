"""Build all app icons / splash / favicon / auth-screen logo from the user-provided JPEG.
The source JPEG has a checkerboard "transparent" background — we strip that to alpha=0.
"""
from PIL import Image, ImageFilter
import numpy as np
import os

SRC = "/tmp/new_logo.jpeg"
OUT = "/app/frontend/assets/images"
os.makedirs(OUT, exist_ok=True)

# 1. Load source and convert checkerboard bg -> transparent
im = Image.open(SRC).convert("RGB")
arr = np.array(im)
H, W, _ = arr.shape
r, g, b = arr[:, :, 0].astype(int), arr[:, :, 1].astype(int), arr[:, :, 2].astype(int)

# Checker squares: very light & near-grayscale (R≈G≈B, brightness > 195)
gray = (np.abs(r - g) < 8) & (np.abs(g - b) < 8) & (np.abs(r - b) < 8)
brightness = (r + g + b) / 3
checker_mask = gray & (brightness > 195)

alpha = np.where(checker_mask, 0, 255).astype(np.uint8)

# Smooth alpha edges
alpha_img = Image.fromarray(alpha, mode="L").filter(ImageFilter.GaussianBlur(0.6))
alpha = np.array(alpha_img)

rgba = np.dstack([arr, alpha])
full_rgba = Image.fromarray(rgba, mode="RGBA")

# 2. Build "icon-only" by cropping above the text. Detected: text starts ≈ y=600
ICON_TOP, ICON_BOTTOM = 80, 590  # leave ~10px margin
ICON_LEFT, ICON_RIGHT = 100, 720
icon_only = full_rgba.crop((ICON_LEFT, ICON_TOP, ICON_RIGHT, ICON_BOTTOM))

# Pad icon to a square canvas (transparent) for app icon
def pad_to_square(img, pad_ratio=0.08):
    w, h = img.size
    side = max(w, h)
    canvas_side = int(side * (1 + 2 * pad_ratio))
    canvas = Image.new("RGBA", (canvas_side, canvas_side), (0, 0, 0, 0))
    canvas.paste(img, ((canvas_side - w) // 2, (canvas_side - h) // 2), img)
    return canvas

icon_square = pad_to_square(icon_only, pad_ratio=0.05)

# Helper to flatten transparent onto a solid bg color (for iOS app icon — iOS doesn't allow alpha)
def flatten(img, bg=(255, 255, 255)):
    bg_im = Image.new("RGB", img.size, bg)
    bg_im.paste(img, mask=img.split()[-1])
    return bg_im

# 3. Save outputs
# App icon (iOS) — must be opaque. White bg looks cleanest with our purple logo.
icon_1024 = icon_square.resize((1024, 1024), Image.LANCZOS)
flatten(icon_1024, (255, 255, 255)).save(f"{OUT}/icon.png", "PNG")

# Adaptive icon (Android) — keeps transparency, more padding (safe zone)
adaptive_square = pad_to_square(icon_only, pad_ratio=0.25)
adaptive_1024 = adaptive_square.resize((1024, 1024), Image.LANCZOS)
adaptive_1024.save(f"{OUT}/adaptive-icon.png", "PNG")

# Splash icon — keep full image with text (transparent)
splash = full_rgba.copy()
# Trim bordering full-transparent rows/cols to tighten
def trim(img):
    a = np.array(img)[:, :, 3]
    ys, xs = np.where(a > 5)
    if len(xs) == 0:
        return img
    return img.crop((xs.min(), ys.min(), xs.max() + 1, ys.max() + 1))

splash_trimmed = trim(splash)
# Pad to square
splash_square = pad_to_square(splash_trimmed, pad_ratio=0.15)
splash_square.resize((1024, 1024), Image.LANCZOS).save(f"{OUT}/splash-icon.png", "PNG")
splash_square.resize((1242, 1242), Image.LANCZOS).save(f"{OUT}/splash-image.png", "PNG")

# Favicon (web)
icon_square.resize((96, 96), Image.LANCZOS).save(f"{OUT}/favicon.png", "PNG")

# Logo-full for in-app use (auth screens, etc.) — keep aspect ratio, transparent
logo_full = trim(full_rgba)
target_w = 800
ratio = target_w / logo_full.size[0]
target_h = int(logo_full.size[1] * ratio)
logo_full.resize((target_w, target_h), Image.LANCZOS).save(f"{OUT}/logo-full.png", "PNG")

# Icon-only PNG (transparent) for auth header
icon_only_padded = pad_to_square(icon_only, pad_ratio=0.05)
icon_only_padded.resize((512, 512), Image.LANCZOS).save(f"{OUT}/app-image.png", "PNG")

print("✅ Icons built successfully")
for f in ["icon.png", "adaptive-icon.png", "splash-icon.png", "splash-image.png",
          "favicon.png", "logo-full.png", "app-image.png"]:
    p = f"{OUT}/{f}"
    print(f, os.path.getsize(p), "bytes", Image.open(p).size)
