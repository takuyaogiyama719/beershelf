# 参考写真（Unsplash）から、3 つのプリセットの実写素材を切り出す
import cv2, numpy as np, json, base64
R = '/home/claude/ref/'; OUT = R + 'out/'

def xfade_concat(parts, ov):
    out = parts[0].astype(np.float32)
    for p in parts[1:]:
        p = p.astype(np.float32); a = np.linspace(0, 1, ov)[None, :, None]
        out = np.concatenate([out[:, :-ov], out[:, -ov:] * (1 - a) + p[:, :ov] * a, p[:, ov:]], axis=1)
    return out
def seamless_x(img, ov):
    img = img.astype(np.float32); a = np.linspace(0, 1, ov)[None, :, None]
    return np.concatenate([img[:, :ov] * a + img[:, -ov:] * (1 - a), img[:, ov:-ov]], axis=1)
def rh(p, h): return cv2.resize(p, (max(1, round(p.shape[1] * h / p.shape[0])), h), interpolation=cv2.INTER_AREA)
def b64(img, q=80, name=None):
    img = np.clip(img, 0, 255).astype(np.uint8)
    if name: cv2.imwrite(OUT + name + '.jpg', img, [cv2.IMWRITE_JPEG_QUALITY, 92])
    ok, b = cv2.imencode('.jpg', img, [cv2.IMWRITE_JPEG_QUALITY, q, cv2.IMWRITE_JPEG_PROGRESSIVE, 1])
    return 'data:image/jpeg;base64,' + base64.b64encode(b.tobytes()).decode()
A = {}

# ---------- INDUSTRIAL（ind1：コンクリートの壁と鉄の棚板） ----------
im = cv2.imread(R + 'ind1.jpg')
sh = [(328, 422), (928, 1020), (1518, 1610), (2118, 2212)]
x0, x1 = 520, 1185
S = 0.5    # 素材の解像度（棚板の厚み 92px → 46px）
boards = [rh(im[a:b, x0:x1], 46) for a, b in sh]
board = seamless_x(xfade_concat(boards, 40), 40)
bands = [rh(im[b:b + 110, x0:x1], 55) for a, b in sh[:3]]
band = seamless_x(xfade_concat(bands, 40), 40)
# 壁：棚の下の影の帯より下〜次の棚板の上まで。棚の外側（左右）も含めて広く
mids = [rh(im[b + 110:sh[i + 1][0] - 30, 380:1330], 240) for i, (a, b) in enumerate(sh[:3])]
mid = seamless_x(xfade_concat(mids, 70), 70)
# 上端（いちばん上の棚板より上）と最下部の壁：天板・台座に使う
top = rh(im[120:320, 380:1330], 100)
foot = rh(im[2300:2560, 380:1330], 130)
A['industrial'] = {
    'board': b64(board, 80, 'ind_board'), 'band': b64(band, 78, 'ind_band'), 'mid': b64(mid, 74, 'ind_mid'),
    'top': b64(seamless_x(top, 60), 74, 'ind_top'), 'foot': b64(seamless_x(foot, 60), 74, 'ind_foot'),
    # 寸法（缶の間隔 92 に対する比）：棚板の厚み 25 として換算
    'meta': {'board': 25, 'tileW': round(board.shape[1] * 25 / 46), 'band': round(55 * 25 / 46), 'midW': round(mid.shape[1] * 25 / 46)},
}

# ---------- WHITE GALLERY（museum：LED で照らした白い展示棚） ----------
im = cv2.imread(R + 'museum.jpg').astype(np.float32)
y0, y1 = 1150, 1340                  # 棚板（1158〜1176）から次の棚板の下（〜1336）まで
xa, xb = 260, 2280
blk = im[y0:y1, xa:xb]
med = np.median(blk, axis=1, keepdims=True)
dev = np.abs(blk - med).max(axis=2)            # 行の中央値からのずれ＝展示物
colbad = (dev[80:160] > 40).mean(axis=0) > 0.05
colbad = cv2.dilate(colbad.astype(np.uint8)[None], np.ones((1, 15), np.uint8))[0] > 0
good = blk[:, ~colbad]
print('white good cols', good.shape[1], 'of', blk.shape[1])
# 展示物のない列だけをつなぐ（列が飛ぶところは平均化でならす）
good = cv2.GaussianBlur(good, (5, 1), 0)
seg = good
# 明るさ：壁がほぼ白（〜238）、LED の帯は飛ぶくらい
def tone(x):
    y = np.clip((x - 14) / (214 - 14), 0, 1)
    y = 255 * np.power(y, 0.75)
    g = y.mean(axis=2, keepdims=True)
    return g + (y - g) * 0.35                     # 青みを抜いてほぼ無彩色に
seg = tone(seg)
seg = seamless_x(seg, 60)
SC = 0.5
seg = cv2.resize(seg, (round(seg.shape[1] * SC), round(seg.shape[0] * SC)), interpolation=cv2.INTER_AREA)
# 行の割り当て（元の y）：棚板 1158〜1180 ／ LED 帯 1180〜1230 ／ 壁 1230〜1312 ／ 次の棚板 1312〜
def rows(a, b): return seg[round((a - y0) * SC):round((b - y0) * SC)]
bd = rows(1310, 1338)
bn = rows(1178, 1232)
md = rows(1232, 1298)
A['white'] = {
    'board': b64(bd, 82, 'w_board'), 'band': b64(bn, 80, 'w_band'), 'mid': b64(md, 80, 'w_mid'),
    'meta': {'board': 25, 'tileW': round(seg.shape[1] * 25 / bd.shape[0]), 'band': round(bn.shape[0] * 25 / bd.shape[0])},
}

# ---------- ART CUBE（niche：美術館の照明付きニッチ） ----------
tile = cv2.imread(OUT + 'niche_tile.jpg')
fr = cv2.imread(R + 'niche.jpg')[1975:2150, 655:1500]
fr = cv2.resize(fr, (446, 88), interpolation=cv2.INTER_AREA)
A['cube'] = {
    'niche': b64(tile, 80), 'frame': b64(fr, 78, 'c_frame'),
    'meta': {'nicheAspect': round(tile.shape[0] / tile.shape[1], 4)},
}
json.dump(A, open(OUT + 'assets2.json', 'w'))
print(json.dumps({k: v['meta'] for k, v in A.items()}), {k: sum(len(x) for x in v.values() if isinstance(x, str)) for k, v in A.items()})
