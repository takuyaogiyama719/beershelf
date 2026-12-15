# 参考写真（Unsplash）から、棚のプリセット用の実写素材を切り出す
#  industrial：コンクリートの壁と金属の棚（ind1）
#  white     ：美術館の白い展示棚（museum）
#  cube      ：照明付きのニッチ（niche）→ 9 スライス用の 1 区画
import cv2, numpy as np, json, base64, sys
R = '/home/claude/ref/'
OUT = '/home/claude/ref/out/'
import os; os.makedirs(OUT, exist_ok=True)

def xfade_concat(parts, ov):
    """横に並べ、つなぎ目を ov 画素で滑らかに重ねる"""
    out = parts[0].astype(np.float32)
    for p in parts[1:]:
        p = p.astype(np.float32)
        a = np.linspace(0, 1, ov)[None, :, None]
        mid = out[:, -ov:] * (1 - a) + p[:, :ov] * a
        out = np.concatenate([out[:, :-ov], mid, p[:, ov:]], axis=1)
    return out

def seamless_x(img, ov):
    """左右の端がつながるように：右端を左端へ溶け込ませる"""
    img = img.astype(np.float32)
    a = np.linspace(0, 1, ov)[None, :, None]
    head = img[:, :ov] * a + img[:, -ov:] * (1 - a)
    return np.concatenate([head, img[:, ov:-ov]], axis=1)

def same_h(parts, h):
    return [cv2.resize(p, (int(p.shape[1] * h / p.shape[0]), h), interpolation=cv2.INTER_AREA) for p in parts]

def jpg(img, q=80, name=None):
    img = np.clip(img, 0, 255).astype(np.uint8)
    if name: cv2.imwrite(OUT + name + '.jpg', img, [cv2.IMWRITE_JPEG_QUALITY, 92])
    ok, b = cv2.imencode('.jpg', img, [cv2.IMWRITE_JPEG_QUALITY, q, cv2.IMWRITE_JPEG_PROGRESSIVE, 1])
    return 'data:image/jpeg;base64,' + base64.b64encode(b.tobytes()).decode()

assets = {}

# ---------------- INDUSTRIAL ----------------
im = cv2.imread(R + 'ind1.jpg')
# 4 本の金属の棚板（左右の丸い端は除く）。y は棚板の前面
shelves = [(300, 395), (843, 935), (1378, 1470), (1925, 2015)]
x0, x1 = 500, 1110
boards = [im[a:b, x0:x1] for a, b in shelves]
boards = same_h(boards, 92)
board = seamless_x(xfade_concat(boards, 60), 60)
# 棚板のすぐ下の壁（影が落ちている帯）
bands = same_h([im[b:b + 95, x0:x1] for a, b in shelves[:3]], 95)
band = seamless_x(xfade_concat(bands, 60), 60)
# 棚と棚の間の壁（影の帯の下〜次の棚板の上）
mids = [im[b + 95:shelves[i + 1][0] - 10, 440:1250] for i, (a, b) in enumerate(shelves[:3])]
mids = same_h(mids, 420)
mid = seamless_x(xfade_concat(mids, 90), 90)
# 柱の代わり：左端のコンクリート（縦につながるように上下を溶かす）
pil = im[0:2576, 30:190].astype(np.float32)
ov = 120; a = np.linspace(0, 1, ov)[:, None, None]
pil = np.concatenate([pil[:ov] * a + pil[-ov:] * (1 - a), pil[ov:-ov]], axis=0)
# 帯と壁の明るさのつながり：帯の下端と壁の上端の平均をそろえる
gain = mid[:20].mean() / max(1, band[-20:].mean())
ref_bw = 25 / 92   # 棚板の厚み 25（缶の間隔 92 に対して）＝ 写真 92px
k = 25 / board.shape[0]
assets['industrial'] = {
    'board': jpg(cv2.resize(board, (int(board.shape[1] * 0.75), 69)), name='ind_board'),
    'band': jpg(cv2.resize(band, (int(band.shape[1] * 0.75), 71)), name='ind_band'),
    'mid': jpg(cv2.resize(mid, (int(mid.shape[1] * 0.75), 315)), 76, name='ind_mid'),
    'pillar': jpg(cv2.resize(pil, (80, int(pil.shape[0] * 80 / pil.shape[1]))), name='ind_pillar'),
    'meta': {'pitch': 92, 'board': 25, 'band': round(95 * k), 'width': round(board.shape[1] * k), 'midW': round(mid.shape[1] * (420 / 420) * k * (92 / 95)), 'pillarW': 20},
}

# ---------------- WHITE GALLERY ----------------
im = cv2.imread(R + 'museum.jpg').astype(np.float32)
xa, xb = 300, 2240
def clean_rows(img, thr=18):
    """行ごとの中央値から外れた画素（展示物）を、中央値＋周囲の粒子感で置き換える"""
    med = np.median(img, axis=1, keepdims=True)
    diff = np.abs(img - med).max(axis=2, keepdims=True)
    mask = (diff > thr).astype(np.float32)
    mask = cv2.dilate(mask, np.ones((9, 9), np.uint8))[..., None] if mask.ndim == 3 else mask
    mask = cv2.GaussianBlur(mask[..., 0] if mask.ndim == 3 else mask, (0, 0), 3)[..., None]
    noise = (img - cv2.GaussianBlur(img, (0, 0), 2)) * (1 - mask)   # 写真の粒子
    grain = cv2.GaussianBlur(np.abs(noise), (0, 0), 6).mean()
    rnd = np.random.default_rng(1).normal(0, grain * 0.8, img.shape[:2])[..., None]
    return img * (1 - mask) + (med + rnd) * mask
# 段の構成（1 段分：y 996 の棚板〜次の棚板）
board_w = clean_rows(im[1154:1182, xa:xb], 25)
band_w = clean_rows(im[1016:1052, xa:xb], 18)
mid_w = clean_rows(im[1052:1154, xa:xb], 14)
# 明るく：壁の白が 235 前後になるように（色味は少しだけ温かく戻す）
def brighten(x, lo, hi):
    y = (x - lo) / (hi - lo) * 255
    y = 255 * np.power(np.clip(y / 255, 0, 1), 0.8)
    return y * np.array([0.985, 0.995, 1.0])[None, None, ::-1]
lo, hi = 20, 205
board_w, band_w, mid_w = [brighten(x, lo, hi) for x in (board_w, band_w, mid_w)]
board_w = seamless_x(board_w, 80); band_w = seamless_x(band_w, 80); mid_w = seamless_x(mid_w, 80)
kw = 25 / board_w.shape[0]
assets['white'] = {
    'board': jpg(cv2.resize(board_w, (board_w.shape[1] // 2, 28)), name='w_board'),
    'band': jpg(cv2.resize(band_w, (band_w.shape[1] // 2, 36)), name='w_band'),
    'mid': jpg(cv2.resize(mid_w, (mid_w.shape[1] // 2, 102)), 78, name='w_mid'),
    'meta': {'pitch': 92, 'board': 25, 'band': round(36 * kw * 1.4), 'width': round(board_w.shape[1] * kw * 0.5), 'pillarW': 0},
}
print(json.dumps({k: v['meta'] for k, v in assets.items()}))
json.dump(assets, open(OUT + 'assets.json', 'w'))
