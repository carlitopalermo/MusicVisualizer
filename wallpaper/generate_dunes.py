import sys, numpy as np
from PIL import Image

W, H = 5144, 11130
scale = float(sys.argv[1]) if len(sys.argv) > 1 else 1.0
out = sys.argv[2]
w, h = int(round(W * scale)), int(round(H * scale))

# 12 bands, top (far, sunlit sand) -> bottom (near, deep burnt terracotta)
hexes = ["F4E0CE", "EFCFB5", "E8BC9C", "E0A783", "D7926B", "CC7F57",
         "BF6D47", "AF5D3B", "9C4F32", "86422A", "703623", "5A2B1C"]
cols = np.array([[int(c[i:i+2], 16) for i in (0, 2, 4)] for c in hexes], np.float64) / 255.0
lin = lambda c: np.where(c <= 0.04045, c / 12.92, ((c + 0.055) / 1.055) ** 2.4)
srgb = lambda c: np.where(c <= 0.0031308, c * 12.92, 1.055 * np.clip(c, 0, None) ** (1 / 2.4) - 0.055)
cols = lin(cols)

nb = len(hexes) - 1
x = (np.arange(w) + 0.5) / w  # normalized 0..1
rng = np.random.default_rng(7)
bases = np.linspace(0.075, 0.885, nb)
phases = [0.10, 0.62, 0.18, 0.70, 0.14, 0.66, 0.22, 0.60, 0.12, 0.68, 0.20]
bounds = []
for i in range(nb):
    th = 2 * np.pi * (0.72 * x + phases[i]) + rng.uniform(-0.15, 0.15)
    amp = 0.074 * (1 + rng.uniform(-0.08, 0.08))
    # asymmetric dune profile: long windward slope, steeper lee side
    prof = np.sin(th) + 0.16 * np.sin(2 * th + 0.9) + 0.05 * np.sin(3 * th + 0.3)
    y = bases[i] * H + amp * W * prof
    bounds.append(y * scale)
bounds = np.array(bounds)  # (nb, w) in output px

img = np.empty((h, w, 3), np.uint8)
chunk = 512
grain_rng = np.random.default_rng(1)
for r0 in range(0, h, chunk):
    r1 = min(h, r0 + chunk)
    yy = (np.arange(r0, r1) + 0.5)[:, None]
    acc = np.broadcast_to(cols[0], (r1 - r0, w, 3)).copy()
    # band 0 gets a gentle vertical sky-like lightening near top
    t0 = np.clip(yy / (bounds[0].max() + 1), 0, 1)[..., None]
    acc *= (1.04 - 0.04 * t0)
    for i in range(nb):
        b = bounds[i][None, :]
        cov = np.clip(yy - b + 0.5, 0, 1)[..., None]  # analytic AA
        if not cov.any():
            continue
        d = (yy - b) / (0.09 * H * scale)  # depth into band, normalized
        # sunlit crest -> softly shaded toward the next dune
        light = 1.025 - 0.055 * np.clip(d, 0, 1.6) ** 0.9
        # thin warm rim right at the crest
        rim = 0.018 * np.exp(-np.clip(d, 0, None) * 40)
        c = cols[i + 1][None, None, :] * light[..., None] + rim[..., None] * np.array([1.0, 0.75, 0.55])
        # soft shadow cast onto the band behind, just above this crest
        sh = np.exp(-np.clip(-(yy - b), 0, None) / (0.006 * H * scale)) * (yy < b)
        acc *= (1 - 0.035 * sh[..., None])
        acc = acc * (1 - cov) + c * cov
    out_c = srgb(np.clip(acc, 0, 1))
    # fine sand grain (also kills banding)
    g = grain_rng.normal(0, 1, (r1 - r0, w, 1)) * (2.2 / 255)
    out_c = out_c + g
    img[r0:r1] = np.clip(out_c * 255 + 0.5, 0, 255).astype(np.uint8)
    print(f"{r1}/{h}", end="\r", flush=True)

im = Image.fromarray(img)
if out.endswith(".jpg"):
    im.save(out, quality=95, subsampling=0, optimize=True)
else:
    im.save(out, optimize=False, compress_level=6)
print("\nsaved", out, im.size)
