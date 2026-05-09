"""Build app icons / splash / favicon / auth-screen logo from the user-provided JPEG.

Better approach: flood-fill from corners to detect ONLY the checkerboard background
(connected to the image edges). This preserves foreground pixels even when they share
colors with the checker (e.g. the white "MyKaren" text).
"""
from PIL import Image, ImageFilter
import numpy as np
from collections import deque
import os

SRC = "/tmp/new_logo.jpeg"
OUT = "/app/frontend/assets/images"
os.makedirs(OUT, exist_ok=True)

DARK_BG = (26, 26, 46)
WHITE_BG = (255, 255, 255)

im = Image.open(SRC).convert("RGB")
arr = np.array(im).astype(np.uint8)
H, W, _ = arr.shape

r = arr[:, :, 0].astype(int)
g = arr[:, :, 1].astype(int)
b = arr[:, :, 2].astype(int)

# Pixel is "checker-colored": near grayscale and high brightness
gray = (np.abs(r - g) < 12) & (np.abs(g - b) < 12) & (np.abs(r - b) < 12)
brightness = (r + g + b) / 3
checker_color = (gray & (brightness > 190)).astype(np.uint8)

# BFS flood fill from all 4 borders. Only flood through checker_color pixels.
visited = np.zeros((H, W), dtype=np.uint8)
q = deque()

for x in range(W):
    if checker_color[0, x]:
        q.append((0, x)); visited[0, x] = 1
    if checker_color[H-1, x]:
        q.append((H-1, x)); visited[H-1, x] = 1
for y in range(H):
    if checker_color[y, 0]:
        q.append((y, 0)); visited[y, 0] = 1
    if checker_color[y, W-1]:
        q.append((y, W-1)); visited[y, W-1] = 1

# 4-connected flood fill
while q:
    y, x = q.popleft()
    for dy, dx in ((-1, 0), (1, 0), (0, -1), (0, 1)):
        ny, nx = y + dy, x + dx
        if 0 <= ny < H and 0 <= nx < W and not visited[ny, nx] and checker_color[ny, nx]:
            visited[ny, nx] = 1
            q.append((ny, nx))

bg_mask = visited.astype(bool)  # True = checker bg, False = foreground

# Slight erosion of bg_mask to avoid eating into anti-aliased foreground edges
bg_mask_img = Image.fromarray((bg_mask * 255).astype(np.uint8), "L")
eroded = bg_mask_img.filter(ImageFilter.MinFilter(3))  # erode 1px
bg_mask_eroded = np.array(eroded) > 128


def composite_on_bg(bg_rgb):
    out = arr.copy()
    out[bg_mask_eroded] = bg_rgb
    return Image.fromarray(out, "RGB")


def to_rgba_transparent():
    alpha = np.where(bg_mask_eroded, 0, 255).astype(np.uint8)
    rgba = np.dstack([arr, alpha]).astype(np.uint8)
    return Image.fromarray(rgba, "RGBA")


# Cropping
ICON_BOX = (100, 80, 720, 590)


def pad_square_rgb(img, bg_rgb, pad_ratio=0.06):
    w, h = img.size
    side = max(w, h)
    canvas_side = int(side * (1 + 2 * pad_ratio))
    canvas = Image.new("RGB", (canvas_side, canvas_side), bg_rgb)
    canvas.paste(img, ((canvas_side - w) // 2, (canvas_side - h) // 2))
    return canvas


def pad_square_rgba(img, pad_ratio=0.08):
    w, h = img.size
    side = max(w, h)
    canvas_side = int(side * (1 + 2 * pad_ratio))
    canvas = Image.new("RGBA", (canvas_side, canvas_side), (0, 0, 0, 0))
    canvas.paste(img, ((canvas_side - w) // 2, (canvas_side - h) // 2), img)
    return canvas


# 1. App icon (iOS) - opaque white
icon_white = composite_on_bg(WHITE_BG).crop(ICON_BOX)
icon_white_padded = pad_square_rgb(icon_white, WHITE_BG, pad_ratio=0.06)
icon_white_padded.resize((1024, 1024), Image.LANCZOS).save(f"{OUT}/icon.png", "PNG")

# 2. Adaptive icon (Android) - transparent
rgba_full = to_rgba_transparent()
icon_only_rgba = rgba_full.crop(ICON_BOX)
adaptive = pad_square_rgba(icon_only_rgba, pad_ratio=0.25)
adaptive.resize((1024, 1024), Image.LANCZOS).save(f"{OUT}/adaptive-icon.png", "PNG")

# 3. Splash icon - full logo on dark
splash_dark = composite_on_bg(DARK_BG)
splash_square = pad_square_rgb(splash_dark, DARK_BG, pad_ratio=0.18)
splash_square.resize((1024, 1024), Image.LANCZOS).save(f"{OUT}/splash-icon.png", "PNG")
splash_square.resize((1242, 1242), Image.LANCZOS).save(f"{OUT}/splash-image.png", "PNG")

# 4. Favicon
icon_white_padded.resize((96, 96), Image.LANCZOS).save(f"{OUT}/favicon.png", "PNG")

# 5. Logo full for auth screens (on dark)
logo_full_dark = composite_on_bg(DARK_BG)
target_w = 800
ratio = target_w / logo_full_dark.size[0]
target_h = int(logo_full_dark.size[1] * ratio)
logo_full_dark.resize((target_w, target_h), Image.LANCZOS).save(f"{OUT}/logo-full.png", "PNG")

# 6. Icon-only for in-app
icon_white_padded.resize((512, 512), Image.LANCZOS).save(f"{OUT}/app-image.png", "PNG")

print("Icons built (flood-fill).")
for f in ["icon.png", "adaptive-icon.png", "splash-icon.png", "splash-image.png",
          "favicon.png", "logo-full.png", "app-image.png"]:
    p = f"{OUT}/{f}"
    print(f, os.path.getsize(p), "bytes", Image.open(p).size, Image.open(p).mode)
