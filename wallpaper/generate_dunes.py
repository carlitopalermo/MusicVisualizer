import sys, numpy as np
from PIL import Image

src, out = sys.argv[1], sys.argv[2]
W, H = 5144, 11130

g = np.asarray(Image.open(src).convert("L")).astype(np.float64)
h0, w0 = g.shape
levels = np.array([222, 210, 186, 170, 142, 117, 91, 76, 64, 54, 40], float)
nb = len(levels) - 1

# Sub-pixel boundary per column: each column steps down monotonically, so
# the area below each threshold gives an exact fractional edge position.
bnd = np.zeros((nb, w0))
rows = np.arange(h0)[:, None]
for k in range(nb):
    hi, lo = levels[k], levels[k + 1]
    mid = (hi + lo) / 2
    # coarse edge: first row (top-down) darker than the midpoint
    y0 = np.argmax(g < mid, axis=0)
    # sub-pixel refinement using only a small window around the edge
    win = (rows >= y0 - 5) & (rows < y0 + 5)
    frac = np.clip((hi - g) / (hi - lo), 0, 1) * win
    bnd[k] = (y0 + 5) - frac.sum(axis=0)
# ignore the 3 outermost source columns (JPEG edge artefacts); regression extrapolates
valid = np.zeros(w0, bool); valid[2:w0 - 3] = True

# Local-quadratic gaussian regression: removes JPEG wobble, keeps true curvature
sig = 9.0  # in source pixels
xs = (np.arange(w0) + 0.5)[valid]
xt = (np.arange(W) + 0.5) * (w0 / W)
curves = np.zeros((nb, W))
for c0 in range(0, W, 256):
    xx = xt[c0:c0 + 256][:, None]
    dx = (xs[None] - xx) / sig
    wgt = np.exp(-0.5 * dx ** 2)
    P = np.stack([np.ones_like(dx), dx, dx * dx], -1)          # (n, m, 3)
    M = np.einsum("nm,nmi,nmj->nij", wgt, P, P)
    for k in range(nb):
        rhs = np.einsum("nm,nmi,m->ni", wgt, P, bnd[k][valid])
        curves[k, c0:c0 + 256] = np.linalg.solve(M, rhs[..., None])[:, 0, 0]
curves *= H / h0

# Terracotta ramp, colour chosen per band to match the original's luminance
PALETTES = {
    "terracotta": ["F7E6D7", "EFCDB4", "E3AA88", "D2875F", "B9643F", "954630", "6C3122", "45201A"],
    "ocean": ["EAF6F9", "C9E8F0", "98D2E4", "5FB4D4", "3290BE", "1D6EA0", "124F7E", "0B355A", "061F38"],
}
anchors = PALETTES[sys.argv[3] if len(sys.argv) > 3 else "terracotta"]
A = np.array([[int(c[i:i + 2], 16) for i in (0, 2, 4)] for c in anchors], float)
t = np.linspace(0, len(A) - 1, 4000)
ramp = np.stack([np.interp(t, np.arange(len(A)), A[:, j]) for j in range(3)], 1)
lum = ramp @ np.array([0.299, 0.587, 0.114])
cols = []
for L in levels:
    i = np.argmin(np.abs(lum - L))
    cols.append(ramp[i])
cols = np.array(cols)
print("palette:", ["#%02X%02X%02X" % tuple(np.round(c).astype(int)) for c in cols])

lin = lambda c: np.where(c <= 0.04045, c / 12.92, ((c + 0.055) / 1.055) ** 2.4)
srgb = lambda c: np.where(c <= 0.0031308, c * 12.92, 1.055 * np.clip(c, 0, None) ** (1 / 2.4) - 0.055)
cl = lin(cols / 255)

slope = np.gradient(curves, axis=1)
norm = np.sqrt(1 + slope ** 2)
img = np.empty((H, W, 3), np.uint8)
for r0 in range(0, H, 400):
    r1 = min(H, r0 + 400)
    yy = (np.arange(r0, r1) + 0.5)[:, None]
    acc = np.broadcast_to(cl[0], (r1 - r0, W, 3)).copy()
    for k in range(nb):
        cov = np.clip((yy - curves[k][None]) / norm[k][None] + 0.5, 0, 1)[..., None]
        acc = acc * (1 - cov) + cl[k + 1] * cov
    img[r0:r1] = np.clip(srgb(acc) * 255 + 0.5, 0, 255).astype(np.uint8)

Image.fromarray(img).save(out, optimize=True)
print("saved", out, img.shape)
