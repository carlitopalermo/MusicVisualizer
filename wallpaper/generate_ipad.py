"""iPad Air 11" versions (3x the native 1640x2360), portrait and landscape.

All edges in the original wallpaper are one periodic curve, shifted per layer.
The constants below are that curve fitted to the original (1191x2576 units),
so the waves can be continued sideways without stretching or cropping.
"""
import sys
import numpy as np
from PIL import Image

SRC_W, SRC_H, PERIOD = 1191, 2576, 1300
SHIFT = [639.2, 1122.1, 246.2, 423.4, 604.7, 380.5, 722.6, 423.3, 594.4, 245.8]
BASE = [132.17, 347.1, 604.89, 797.05, 1072.95, 1304.74, 1541.08, 1761.07, 2026.59, 2248.97]
HARM = [(96.34, -4.9), (2.03, 1.01), (-2.0, 1.37), (-0.53, -0.21)]
PALETTES = {
    "terracotta-dunes": "F3D8C4 EECAB0 E4AD8C DC9B76 C97B54 B4603D 954630 7D3A28 6A3022 59291E 45201A",
    "ocean-waves": "C6E7EF B2DEEA 8ACBE0 71BED9 4BA4CA 2F8BBA 1D6D9F 165B8B 114C7A 0E406A 0A2F51",
}
# name: (width, height, horizontal stretch of the wave)
SIZES = {"portrait": (4920, 7080, 1.0), "landscape": (7080, 4920, 1.4)}


def to_linear(c):
    return np.where(c <= 0.04045, c / 12.92, ((c + 0.055) / 1.055) ** 2.4)


def to_srgb(c):
    return np.where(c <= 0.0031308, c * 12.92, 1.055 * np.clip(c, 0, None) ** (1 / 2.4) - 0.055)


def edges(w, h, stretch):
    scale = h / SRC_H
    x = SRC_W / 2 + (np.arange(w) + 0.5 - w / 2) / (scale * stretch)
    out = []
    for s, b in zip(SHIFT, BASE):
        t = 2 * np.pi * (x - s) / PERIOD
        out.append(scale * (b + sum(c * np.cos((j + 1) * t) + d * np.sin((j + 1) * t)
                                    for j, (c, d) in enumerate(HARM))))
    return np.array(out)


def render(palette, w, h, stretch):
    cols = to_linear(np.array([list(bytes.fromhex(c)) for c in palette.split()]) / 255)
    e = edges(w, h, stretch)
    assert (np.diff(e, axis=0) > 0).all(), "waves overlap"
    norm = np.sqrt(1 + np.gradient(e, axis=1) ** 2)
    img = np.empty((h, w, 3), np.uint8)
    for r0 in range(0, h, 256):
        r1 = min(h, r0 + 256)
        yy = (np.arange(r0, r1) + 0.5)[:, None]
        acc = np.broadcast_to(cols[0], (r1 - r0, w, 3)).copy()
        for k in range(len(e)):
            if e[k].min() > r1 + 2:
                continue
            cov = np.clip((yy - e[k]) / norm[k] + 0.5, 0, 1)[..., None]
            acc = acc * (1 - cov) + cols[k + 1] * cov
        img[r0:r1] = np.clip(to_srgb(acc) * 255 + 0.5, 0, 255).astype(np.uint8)
    return Image.fromarray(img)


if __name__ == "__main__":
    outdir = sys.argv[1] if len(sys.argv) > 1 else "."
    for name, pal in PALETTES.items():
        for orient, (w, h, st) in SIZES.items():
            path = f"{outdir}/{name}-ipad-air-11-{orient}-{w}x{h}.png"
            render(pal, w, h, st).save(path, optimize=True)
            print(path)
