import cv2, numpy as np
im = cv2.imread('/home/claude/ref/niche.jpg')
ox, oy, ox2, oy2 = 655, 380, 1500, 1945
t = im[oy:oy2, ox:ox2].copy()
s = 0.5
t = cv2.resize(t, None, fx=s, fy=s, interpolation=cv2.INTER_AREA)
H, W = t.shape[:2]
def P(x, y): return [int((x - ox) * s), int((y - oy) * s)]
mask = np.zeros((H, W), np.uint8)
poly = np.array([P(1040, 1165), P(1330, 1165), P(1405, 1450), P(1400, 1700), P(1330, 1945), P(880, 1945), P(880, 1870), P(985, 1850), P(990, 1500)], np.int32)
cv2.fillPoly(mask, [poly], 255)
mask = cv2.dilate(mask, np.ones((9, 9), np.uint8))
tf = t.astype(np.float32)
out = tf.copy()
for y in range(H):
    xs = np.where(mask[y] > 0)[0]
    if not len(xs): continue
    a, b = xs.min() - 1, xs.max() + 1
    L = tf[y, max(0, a - 6):a + 1].mean(0); R = tf[y, b:min(W, b + 7)].mean(0)
    w = np.linspace(0, 1, b - a + 1)[:, None]
    out[y, a:b + 1] = L * (1 - w) + R * w
# 縦方向にもならす
m = cv2.GaussianBlur(mask, (0, 0), 5).astype(np.float32)[..., None] / 255
sm = cv2.GaussianBlur(out, (0, 0), 7)
grain = tf - cv2.GaussianBlur(tf, (0, 0), 2)
gs = float(grain[:int(H * .4), int(W * .3):int(W * .8)].std())
noise = np.random.default_rng(2).normal(0, gs, (H, W, 1)).astype(np.float32)
res = tf * (1 - m) + (sm + noise) * m
cv2.imwrite('/home/claude/ref/out/niche_tile.jpg', np.clip(res, 0, 255).astype(np.uint8), [cv2.IMWRITE_JPEG_QUALITY, 92])
print(W, H, gs)
