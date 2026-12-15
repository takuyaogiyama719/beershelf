# 2 回目の参考写真（Unsplash）から：
#  INDUSTRIAL = コンクリートの壁（conc）＋ 木の棚板（conc の縦板の木目）
#  ART CUBE   = 白い壁のニッチ ＋ オークの棚板（oak）
import cv2, numpy as np, json, sys
sys.path.insert(0, '/home/claude/tools/presets')
R = '/home/claude/ref/'; OUT = R + 'out/'
from build2 import xfade_concat, seamless_x, rh, b64   # 共通の関数（build2 を実行し直す）
A = json.load(open(OUT + 'assets2.json'))

# ---------- INDUSTRIAL ----------
im = cv2.imread(R + 'conc.jpg').astype(np.float32)
# 壁：上部の、日が当たっていない均一なコンクリート
wall = im[30:470, 0:2576]
# 横方向の明るさむらを取る（大きくぼかした明るさで割る）
lum = cv2.GaussianBlur(wall.mean(2), (0, 0), 120)[..., None]
wall = wall / lum * lum.mean() * 1.12
wall = seamless_x(wall, 160)
wall = cv2.resize(wall, (wall.shape[1] // 2, wall.shape[0] // 2), interpolation=cv2.INTER_AREA)
# 木の棚板：写真の棚板の前面（左右の、物の影がない部分）をつなぐ
src = cv2.imread(R + 'conc.jpg').astype(np.float32)
parts = [src[968:1006, 640:1100], src[968:1006, 1400:1830]]
def flat(p, target):
    # 日なた・日かげのむらを取り、明るさをそろえる（列ごとの明るさをならして割る）
    col = cv2.GaussianBlur(p.mean(axis=(0, 2))[None, :].astype(np.float32), (0, 0), 50)[0]
    return p / col[None, :, None] * target
parts = [flat(q, 150) for q in parts]
board = seamless_x(xfade_concat(parts, 60), 60)
board = cv2.resize(board, (round(board.shape[1] * 60 / 38), 60), interpolation=cv2.INTER_CUBIC)
board = cv2.resize(board, (board.shape[1] // 2, 30), interpolation=cv2.INTER_AREA)
A['industrial'] = {
    'board': b64(board, 82, 'ind_board'), 'mid': b64(wall, 74, 'ind_mid'),
    'meta': {'board': 25, 'tileW': round(board.shape[1] * 25 / 30), 'midH': wall.shape[0]},
}

# ---------- ART CUBE（白い壁＋オークの棚板） ----------
im = cv2.imread(R + 'oak.jpg').astype(np.float32)
xa, xb = 690, 1380
bd = im[1320:1369, xa:xb]                     # 棚板の前面（オーク）
bd = seamless_x(bd, 60)
# 棚板の下の壁（影のグラデーション）：物が置かれていない帯
band = im[1370:1495, xa:xb]
# 壁の縦の明るさ：棚と棚の間で、壁の色の画素だけを行ごとに集める
gap = im[1370:1628, xa:xb]
hsv = cv2.cvtColor(np.clip(gap, 0, 255).astype(np.uint8), cv2.COLOR_BGR2HSV)
ok = (hsv[..., 1] < 40) & (hsv[..., 2] > 120) & (hsv[..., 2] < 225)
prof = np.array([np.median(gap[y][ok[y]], axis=0) if ok[y].sum() > 40 else [np.nan] * 3 for y in range(gap.shape[0])])
for c in range(3):
    v = prof[:, c]; idx = np.arange(len(v)); m = ~np.isnan(v)
    prof[:, c] = np.interp(idx, idx[m], v[m])
prof = cv2.GaussianBlur(prof[:, None, :].astype(np.float32), (1, 0), sigmaX=0.1, sigmaY=14)[:, 0, :]
# 白い壁の質感：ニッチの間の壁（x 315〜477）の細かい凹凸
wtex = im[300:2400, 330:470]
grain = wtex - cv2.GaussianBlur(wtex, (0, 0), 3)
rows = gap.shape[0]
g = cv2.resize(np.tile(grain[:rows * 2:2], (1, 7, 1)), (xb - xa, rows))
midw = prof[:, None, :] * 1.1 + g * 0.8
band = band * 1.1
# 上部（棚板の下の影）は写真の帯、そこから下を合成した壁にする
k = 100
a = np.linspace(1, 0, 30)[:, None, None]
blend = band[k - 30:k] * a + midw[k - 30:k] * (1 - a)
band2 = np.concatenate([band[:k - 30], blend], axis=0)
mid2 = midw[k:]
band2, mid2 = seamless_x(band2, 60), seamless_x(mid2, 60)
S = 0.5
sz = lambda x: cv2.resize(x, (round(x.shape[1] * S), round(x.shape[0] * S)), interpolation=cv2.INTER_AREA)
bd, band2, mid2 = sz(bd), sz(band2), sz(mid2)
u = 25 / bd.shape[0]
A['cube'] = {
    'board': b64(bd, 82, 'c_board'), 'band': b64(band2, 80, 'c_band'), 'mid': b64(mid2, 80, 'c_mid'),
    'meta': {'board': 25, 'tileW': round(bd.shape[1] * u), 'band': round(band2.shape[0] * u)},
}
json.dump(A, open(OUT + 'assets3.json', 'w'))
print({k: v['meta'] for k, v in A.items()})
