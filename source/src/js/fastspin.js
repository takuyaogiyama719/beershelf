/* fastspin.js */
/* 360° 軽量版：缶を固定したスマホの前で回した動画から、ラベル1周分の展開図を作る（端末内で処理）
 *
 *  1. 缶の位置・幅は最初のコマで測る（基準解像度：縦長動画の横幅 1080px 相当）。以降は輪郭の近くだけを見て追従
 *  2. コマの取り込みは「缶のまわりだけ」を動画の元の解像度（4K なら2倍）で行い、ラベルの細かい文字を残す
 *  3. 焦点距離は推定しない（iPhone の動画の画角を既定値に使う）。1周の長さは同じ絵柄に戻ってきた位置から測る
 *  4. 位置合わせは中央の帯だけ、基準解像度の半分で、基準コマとの横（＋わずかな縦）のずれを探す
 *  5. 合成は、各列で正面に近く、くっきりしたコマほど重く（実質 2〜3 コマ）。缶をつまむ指（肌色）は使わない
 *  6. 展開図は胴のまっすぐな部分だけ（肩・フタ・底は表示側で描く）
 */
(function (NS) {
  'use strict';

  const WORK_W = 1080;            // 基準解像度（縦長動画の横幅）
  const TH_STRIP = 24;            // 展開する範囲（缶の正面から ±24°。位置合わせの探索範囲を広く取るため）
  const TH_KEEP = 9;              // 合成用に保存する範囲（±9°）
  const TH_REG = 8;               // 位置合わせのテンプレート（基準コマの正面 ±8°）
  const SAMPLE_DT = 1 / 15;       // 約15コマ/秒。端末が追いつかないときは再生を遅くして間隔を保つ
  const KEEP_STEP = 9;            // 合成に使うのは、前に保存したコマから 9px（基準解像度）以上回ったコマだけ

  let HW_A = 0.08, USE_LS = false, HW_FIX = true, SC_G = 0, SC_SEARCH = true, EDGE_WIDE = true, BOT_M = 0.0, BG_STD = 0.3, BG_D = 14, EDGE_K = 4, EDGE_MIN = 9, TEX_T = 30, DIS_K = 2.2, SHARP = 0.7, SC_LIST = [0.84, 0.86, 0.88, 0.9, 0.92, 0.94, 0.96, 0.98, 1.02, 1.04, 1.06, 1.08, 1.1, 1.12, 1.14, 1.16];
  const clamp = (v, a, b) => (v < a ? a : v > b ? b : v);
  const now = () => performance.now();

  function grayOf(rgba, n) {
    const g = new Float32Array(n);
    for (let i = 0, j = 0; i < n; i++, j += 4) g[i] = 0.299 * rgba[j] + 0.587 * rgba[j + 1] + 0.114 * rgba[j + 2];
    return g;
  }

  /* ---------- 1. 最初のコマで缶の形を測る ---------- */
  function measure(rgba, W, H, hint) {
    const g = grayOf(rgba, W * H);
    const gx = (x, y) => Math.abs(g[y * W + x + 1] - g[y * W + x - 1]);
    // 缶の胴があるはずの帯（画面の中ほど）で、列ごとの横方向の勾配の合計
    const y0 = Math.round(hint ? hint.top + (hint.bot - hint.top) * 0.3 : H * 0.42), y1 = Math.round(hint ? hint.top + (hint.bot - hint.top) * 0.8 : H * 0.8);
    const prof = new Float32Array(W);
    for (let y = y0; y < y1; y += 2) for (let x = 2; x < W - 2; x++) prof[x] += gx(x, y);
    // 左右の輪郭：画面中央付近に缶の中心があり、幅は画面の 30〜85%
    let best = -1, L = 0, R = 0;
    if (hint) {
      // 切り抜き画面で合わせた枠の左右の縁の近く（缶の幅の ±6%）で、いちばん強い縦の線
      const r = Math.max(4, Math.round(hint.w * 0.06));
      const peak = (x0) => { let bx = Math.round(x0), bv = -1; for (let x = Math.round(x0) - r; x <= x0 + r; x++) if (x > 2 && x < W - 3 && prof[x] > bv) { bv = prof[x]; bx = x; } return bx; };
      L = peak(hint.L); R = peak(hint.R); best = 1;
    }
    for (let l = Math.round(W * 0.05); !hint && l < W * 0.45; l++) {
      for (let w = Math.round(W * 0.3); w < W * 0.85; w += 1) {
        const r = l + w; if (r >= W - 3) break;
        const c = (l + r) / 2; if (Math.abs(c - W / 2) > W * 0.15) continue;
        const s = Math.min(prof[l], prof[r]);
        if (s > best) { best = s; L = l; R = r; }
      }
    }
    // 胴の上下：左右の輪郭の両方に縦の線がある行が続く範囲
    const strong = (x, y) => { let m = 0; for (let d = -3; d <= 3; d++) m = Math.max(m, gx(x + d, y)); return m; };
    const rowsOk = [];
    // 背景によって片側の輪郭が消えることがあるので、左右どちらかに縦の線があればよい
    let th = 0; { const v = []; for (let y = y0; y < y1; y += 4) v.push(Math.max(strong(L, y), strong(R, y))); v.sort((a, b) => a - b); th = v[v.length >> 1] * 0.1; }
    let runS = -1, bestS = 0, bestE = 0, gap = 0;
    for (let y = 2; y < H - 2; y++) {
      const ok = Math.max(strong(L, y), strong(R, y)) > th;
      if (ok) { if (runS < 0) runS = y; gap = 0; if (y - runS > bestE - bestS) { bestS = runS; bestE = y; } }
      else if (runS >= 0 && ++gap > 40) { runS = -1; gap = 0; }
    }
    let top = bestS, bot = bestE;
    if (hint) {
      // 枠の中に収める。見つからなければ、枠から胴の範囲を見積もる（肩と底のすぼまりを除く）
      const t0 = hint.top + hint.w * 0.12, b0 = hint.bot - hint.w * 0.08;
      if (!(bot - top > (b0 - t0) * 0.5)) { top = t0; bot = b0; }
      top = Math.max(top, hint.top + hint.w * 0.05); bot = Math.min(bot, hint.bot - hint.w * 0.03);
      top = Math.round(top); bot = Math.round(bot);
    }
    // 輪郭をサブピクセルで（胴の行の中央値）
    const sub = (x0, y) => {
      let bx = x0, bv = -1;
      for (let x = x0 - 4; x <= x0 + 4; x++) { const v = gx(x, y); if (v > bv) { bv = v; bx = x; } }
      const a = gx(bx - 1, y), b = gx(bx, y), c = gx(bx + 1, y);
      return bx + clamp(0.5 * (a - c) / (a - 2 * b + c - 1e-6), -0.5, 0.5);
    };
    const ls = [], rs = [];
    for (let y = top + (bot - top) * 0.15; y < bot - (bot - top) * 0.15; y += 6) { ls.push(sub(L, Math.round(y))); rs.push(sub(R, Math.round(y))); }
    const med = (a) => a.sort((p, q) => p - q)[a.length >> 1];
    const Lm = med(ls), Rm = med(rs);
    // 底の円の見え方（楕円の短半径）：胴の下端付近の横の境目のカーブから
    const cx = (Lm + Rm) / 2, hw = (Rm - Lm) / 2;
    const gy = (x, y) => Math.abs(g[(y + 1) * W + x] - g[(y - 1) * W + x]);
    const pts = [];
    for (let x = Math.round(cx - hw * 0.8); x <= cx + hw * 0.8; x += 6) {
      let by = bot, bv = -1;
      for (let y = Math.round(bot - hw * 0.35); y < Math.min(H - 2, bot + hw * 0.35); y++) { const v = gy(x, y); if (v > bv) { bv = v; by = y; } }
      pts.push([x, by]);
    }
    // y = yb + e·(1 − cosθ) を最小二乗で
    let s1 = 0, s2 = 0, sy = 0, sty = 0, n = 0;
    for (const [x, y] of pts) { const t = 1 - Math.cos(Math.asin(clamp((x - cx) / hw, -1, 1))); s1 += t; s2 += t * t; sy += y; sty += t * y; n++; }
    const e = (n * sty - s1 * sy) / (n * s2 - s1 * s1 || 1);
    const yb = (sy - e * s1) / n;
    return { cx, hw, top, bot, eBot: clamp(e, 0, hw * 0.6), yb };
  }

  /* ---------- 円柱の展開表（透視投影）。f：取り込みの倍率（4K なら 2） ---------- */
  function makeCyl(geo, W, H, f, eye) {
    const F = 1.103 * Math.max(W, H);                 // iPhone の動画（手ぶれ補正あり）の画角に相当
    const t = geo.hw / F, rho = t / Math.sqrt(1 + t * t);
    const Rpx = F * rho / (1 - rho);
    // 楕円の短半径 e(y) は目線の高さ（e=0）からの距離に比例：e = k(y − yEye)
    const k = eye ? eye.k : rho, yEye = eye ? eye.yEye : geo.yb - geo.eBot / k;
    // 輪郭（θ=±90°）の行 y と、正面（θ=0）の行 h の関係は y = h − e(h)。
    // 展開図は胴のまっすぐな部分だけ：上は肩の少し下から（缶をつまむ指が入らないように）、下は底のすぼまりの手前まで
    const front = (y) => (y - k * yEye) / (1 - k);
    // 位置合わせ用は下を広めに切る（机が入ると「動いていない」方に引っぱられる）。合成用は底の近くまで残し、机は合成時に動きで見分けて外す
    const h0 = Math.round(front(geo.top) + geo.hw * 0.08), h1 = Math.round(front(geo.bot) - geo.hw * BOT_M);
    const h1r = Math.round(front(geo.bot) - geo.hw * 0.15);
    const nH = h1 - h0;
    // 2種類の展開：位置合わせ用（基準解像度・±TH_STRIP°）と、合成用（f 倍・±TH_KEEP°）
    const grid = (thDeg, g, hh = nH) => {
      const NS = Math.round(2 * Rpx * thDeg * Math.PI / 180) * g, NH = hh * g;
      const sx = new Float32Array(NS), cosT = new Float32Array(NS);
      for (let i = 0; i < NS; i++) {
        const th = (i - NS / 2) / g / Rpx;
        sx[i] = F * rho * Math.sin(th) / (1 - rho * Math.cos(th));
        cosT[i] = 1 - Math.cos(th);
      }
      return { NS, NH, f: g, sx, cosT };
    };
    return { F, rho, Rpx, k, yEye, h0, h1, nH, f, reg: grid(TH_STRIP, 1, h1r - h0), keep: grid(TH_KEEP, f) };
  }

  /* 1コマを展開。img は缶のまわりを f 倍で取り込んだ画像（基準座標 (x, y) → 画素 ((x−ox)·f, (y−oy)·f)）。
   * cx・scale は追跡した値（缶が動いても・遠ざかっても同じ尺度になる） */
  function unwrap(img, cyl, gr, cx, scale, out, ch = 4) {
    const { NS, NH, sx, cosT, f: g } = gr;
    const { h0, k, yEye } = cyl;
    const { data, W, H, ox, oy, f } = img;
    const yc = cyl.yEye;   // 缶が奥・手前に動いたときは、目線の高さ（地平線）を中心に縮む・広がる
    for (let r = 0; r < NH; r++) {
      const hy = yc + (h0 + r / g - yc) * scale;
      const e = k * (hy - yEye);
      for (let i = 0; i < NS; i++) {
        const x = (cx + sx[i] * scale - ox) * f, y = (hy - e * cosT[i] - oy) * f;
        const xi = x | 0, yi = y | 0, fx = x - xi, fy = y - yi;
        const o = (r * NS + i) * ch;
        if (xi < 0 || yi < 0 || xi >= W - 1 || yi >= H - 1) { if (ch === 4) out[o + 3] = 0; continue; }
        const p = (yi * W + xi) * 4, q = p + W * 4;
        for (let c = 0; c < 3; c++) {
          const a = data[p + c] + (data[p + 4 + c] - data[p + c]) * fx;
          const b = data[q + c] + (data[q + 4 + c] - data[q + c]) * fx;
          out[o + c] = a + (b - a) * fy;
        }
        if (ch === 4) out[o + 3] = 255;
      }
    }
    return out;
  }

  /* 位置合わせ用：展開した帯全体を半分の解像度の勾配画像にする。
   * テンプレートは基準コマの正面 ±TH_REG°、探す相手は新しいコマの帯全体（±TH_STRIP°）。 */
  function regImage(strip, cyl) {
    // 高解像度の帯（f 倍）を、元の基準解像度の半分（2f 画素ごと）に縮めて使う
    const { NS, NH } = cyl.reg, Rpx = cyl.Rpx, f = 1, st = 2;
    const W2 = Math.floor(NS / st), H2 = Math.floor(NH / st);
    const g = new Float32Array(W2 * H2);
    for (let y = 0; y < H2; y++) for (let x = 0; x < W2; x++) {
      let v = 0;
      for (let yy = 0; yy < f; yy++) for (let xx = 0; xx < f; xx++) {
        const o = ((y * st + yy) * NS + x * st + xx) * 4;
        v += strip[o] * 0.3 + strip[o + 1] * 0.59 + strip[o + 2] * 0.11;
      }
      g[y * W2 + x] = v / (f * f);
    }
    const d = new Float32Array(W2 * H2);
    for (let y = 1; y < H2 - 1; y++) for (let x = 1; x < W2 - 1; x++) {
      const i = y * W2 + x;
      d[i] = Math.abs(g[i + 1] - g[i - 1]) + Math.abs(g[i + W2] - g[i - W2]);
    }
    const half = Math.round(Rpx * TH_REG * Math.PI / 180 / 2);
    let sh = 0; for (let i = 0; i < d.length; i++) sh += d[i];
    return { d, W2, H2, t0: (W2 >> 1) - half, t1: (W2 >> 1) + half, sharp: sh / d.length };
  }
  /* 基準コマ a の正面の窓が、b のどこにあるか（半分の解像度で探して放物線で細かく）。
   * 戻り値 dx は元の解像度：b の中身は a に対して dx だけ横にずれている */
  function match(a, b, pred, range, dyR = 3, dyC = 0) {
    const { W2, H2 } = a;
    const x0 = a.t0, x1 = a.t1, y0 = 8, y1 = H2 - 8;
    const lim = Math.min(x0, W2 - x1) - 1;
    let best = Infinity, bx = 0, by = 0;
    const sc = new Map();
    const cost = (dx, dy) => {
      if (Math.abs(dx) > lim) return Infinity;
      const key = dx * 1000 + dy; if (sc.has(key)) return sc.get(key);
      let s = 0, n = 0;
      for (let y = y0; y < y1; y += 2) {
        const yb = y + dy; if (yb < 0 || yb >= H2) continue;
        const ra = y * W2, rb = yb * W2 + dx;
        for (let x = x0; x < x1; x++) { s += Math.abs(a.d[ra + x] - b.d[rb + x]); n++; }
      }
      const v = s / n; sc.set(key, v); return v;
    };
    const pc = clamp(Math.round(pred / 2), -lim, lim);
    for (let dx = pc - range; dx <= pc + range; dx++) for (let dy = dyC - dyR; dy <= dyC + dyR; dy++) {
      const v = cost(dx, dy); if (v < best) { best = v; bx = dx; by = dy; }
    }
    // 一致の確かさ：探した範囲の中央値と最良値の比（模様がはっきり一致しているほど大きい）
    const all = [...sc.values()].filter(isFinite).sort((p, q) => p - q);
    const ratio = all.length ? all[all.length >> 1] / Math.max(best, 1e-6) : 1;
    const para = (l, c, r) => (isFinite(l) && isFinite(r) ? clamp(0.5 * (l - r) / (l - 2 * c + r || 1e-6), -0.5, 0.5) : 0);
    const fx = bx + para(cost(bx - 1, by), best, cost(bx + 1, by));
    const fy = by + para(cost(bx, by - 1), best, cost(bx, by + 1));
    return { dx: fx * 2, dy: fy * 2, cost: best, ratio, edge: Math.abs(bx - pc) === range };
  }

  /* 帯の上側・下側それぞれの縦ずれ（半分の解像度、小数）。上下で違えば、大きさの見積もりがずれている */
  function bandDy(a, b, dxH, y0, y1, dyC) {
    const { W2 } = a, x0 = a.t0, x1 = a.t1;
    const c = (dy) => {
      let s = 0, n = 0;
      for (let y = y0; y < y1; y++) { const yb = y + dy; if (yb < 0 || yb >= a.H2) continue; const ra = y * W2, rb = yb * W2 + dxH; for (let x = x0; x < x1; x++) { s += Math.abs(a.d[ra + x] - b.d[rb + x]); n++; } }
      return n ? s / n : Infinity;
    };
    let best = Infinity, by = 0; const cs = {};
    for (let dy = dyC - 5; dy <= dyC + 5; dy++) { cs[dy] = c(dy); if (cs[dy] < best) { best = cs[dy]; by = dy; } }
    if (by === dyC - 5 || by === dyC + 5) return null;
    const l = cs[by - 1], r = cs[by + 1], den = l - 2 * best + r;
    const sorted = Object.values(cs).sort((p, q) => p - q);
    if (sorted[sorted.length >> 1] / Math.max(best, 1e-6) < 1.25) return null;
    return by + (den > 0 ? clamp(0.5 * (l - r) / den, -0.5, 0.5) : 0);
  }

  /* ---------- 追従：「回り方」から缶の位置と大きさを求める ----------
   * 回る円柱の表面は、中心ほど速く横に流れ、輪郭に近づくほど遅くなる（v = t + ω·√(R² − (x − cx)²)）。
   * 背景は止まっているか、スマホの揺れの分だけ一様にずれる（v = b）。
   * 前のコマとの横の動きを細かく測り、この形を当てはめると、色に関係なく缶の中心 cx と半径 R が求まる。
   * （缶が滑る・奥へ動く・背景と缶の色が近い、に対応するため） */
  /* 1周の照合用：粗く広く探してから細かく（上下に大きくずれていても見つけられるように） */
  /* b を縦に s 倍した像（中心の行のまわりで）。1周の間に大きさの見積もりが少しずれた時の照合用 */
  function scaleV(b, s) {
    const { W2, H2 } = b, c = H2 / 2, d = new Float32Array(W2 * H2);
    for (let y = 0; y < H2; y++) {
      const yf = c + (y - c) * s, y0 = Math.floor(yf), fy = yf - y0;
      if (y0 < 0 || y0 >= H2 - 1) continue;
      const r0 = y0 * W2, r1 = r0 + W2, ro = y * W2;
      for (let x = 0; x < W2; x++) d[ro + x] = b.d[r0 + x] * (1 - fy) + b.d[r1 + x] * fy;
    }
    return { ...b, d };
  }
  function matchWide(a, b, dyR) {
    const { W2, H2 } = a, x0 = a.t0, x1 = a.t1, lim = Math.min(x0, W2 - x1) - 1;
    let best = Infinity, bx = 0, by = 0;
    for (let dx = -lim; dx <= lim; dx += 2) for (let dy = -dyR; dy <= dyR; dy += 2) {
      let s = 0, n = 0;
      for (let y = 8; y < H2 - 8; y += 4) {
        const yb = y + dy; if (yb < 0 || yb >= H2) continue;
        const ra = y * W2, rb = yb * W2 + dx;
        for (let x = x0; x < x1; x += 2) { s += Math.abs(a.d[ra + x] - b.d[rb + x]); n++; }
      }
      const v = n > 50 ? s / n : Infinity;
      if (v < best) { best = v; bx = dx; by = dy; }
    }
    return match(a, b, bx * 2, 3, 3, by);
  }

  /* 目線の高さの推定。円柱が角速度 ω で回ると、高さ h の円の点は縦に vy = −e(h)·ω·u（u = (x − cx)/R）動く。
   * e(h) = k(h − yEye) なので、いくつかの高さ・左右で縦の動きを測って k と yEye を求める */
  const dur0 = (v) => v.duration;
  async function estimateEye(video, grab, geo, dur) {
    const X = [], Y = [], V = [], nofit = [];
    let fits = 0;
    for (let i = 0; i < 7 && fits < 4; i++) {
      const T0 = dur * (0.12 + i * 0.12);
      await seekTo(video, T0); const A = grab();
      await seekTo(video, T0 + 0.12); const B = grab();
      const GA = halfGray(A), GB = halfGray(B), ox = A.ox, oy = A.oy;
      const yA = (geo.top + (geo.bot - geo.top) * 0.1 - oy) / 2, yB = (geo.bot - (geo.bot - geo.top) * 0.05 - oy) / 2;
      const fl = bandFlow(GA, GB, Math.round(yA), Math.round(yB), 32);
      const fit = fitCylinder(fl, (geo.cx - ox) / 2, geo.hw / 2, true);
      if (!fit || Math.abs(fit.om) < 0.02) { nofit.push([fl.length, fit ? +fit.om.toFixed(3) : null]); continue; }
      fits++;
      const w = GA.w, BS = 7;
      for (let h = yA; h < yB; h += 12) for (const u of [-0.75, -0.6, 0.6, 0.75]) {
        const xc = Math.round(fit.cx + u * fit.R), yc = Math.round(h);
        if (xc - BS - 30 < 0 || xc + BS + 30 >= w || yc - BS - 14 < 0 || yc + BS + 14 >= GA.h) continue;
        const px = fit.t + fit.om * Math.sqrt(1 - u * u) * fit.R;
        let best = Infinity, bx = 0, by = 0;
        const cost = (dx, dy) => { let c = 0; for (let yy = -BS; yy <= BS; yy++) { const ra = (yc + yy) * w + xc, rb = (yc + yy + dy) * w + xc + dx; for (let xx = -BS; xx <= BS; xx++) c += Math.abs(GA.g[ra + xx] - GB.g[rb + xx]); } return c; };
        let vr = 0, mean = 0; for (let yy = -BS; yy <= BS; yy++) for (let xx = -BS; xx <= BS; xx++) mean += GA.g[(yc + yy) * w + xc + xx];
        mean /= (2 * BS + 1) ** 2;
        for (let yy = -BS; yy <= BS; yy++) for (let xx = -BS; xx <= BS; xx++) vr += (GA.g[(yc + yy) * w + xc + xx] - mean) ** 2;
        if (vr / (2 * BS + 1) ** 2 < 60) continue;      // 模様がない所は測れない
        const p0 = Math.round(px);
        for (let dy = -12; dy <= 12; dy++) for (let dx = p0 - 4; dx <= p0 + 4; dx++) { const c = cost(dx, dy); if (c < best) { best = c; bx = dx; by = dy; } }
        if (Math.abs(by) >= 12) continue;
        const l = cost(bx, by - 1), r = cost(bx, by + 1);
        const vy = by + clamp(0.5 * (l - r) / (l - 2 * best + r || 1e-6), -0.5, 0.5);
        // 基準座標で：h_w = 2h + oy、vy_w = 2vy、om は角速度（1コマあたり）
        const hw_ = 2 * h + oy, a = fit.om * u;
        X.push(hw_ * a); Y.push(a); V.push(2 * vy);
      }
    }
    if (X.length < 20) return { fail: 'samples', n: X.length, fits, nofit };
    // V = −k·hw·a + k·yEye·a を最小二乗で（外れ値は2回目で除く）
    const solve = (idx) => {
      let sxx = 0, sxy = 0, syy = 0, sxv = 0, syv = 0;
      for (const i of idx) { sxx += X[i] * X[i]; sxy += X[i] * Y[i]; syy += Y[i] * Y[i]; sxv += X[i] * V[i]; syv += Y[i] * V[i]; }
      const det = sxx * syy - sxy * sxy; if (Math.abs(det) < 1e-9) return null;
      const A = (syy * sxv - sxy * syv) / det, Bc = (sxx * syv - sxy * sxv) / det;
      return { A, B: Bc };
    };
    let idx = X.map((_, i) => i), r = solve(idx);
    if (!r) return null;
    const res = idx.map((i) => Math.abs(V[i] - (r.A * X[i] + r.B * Y[i])));
    const med = res.slice().sort((a, b) => a - b)[res.length >> 1];
    idx = idx.filter((i, j) => res[j] < Math.max(1.5, med * 2.5));
    r = solve(idx); if (!r) return null;
    const k = -r.A, yEye = r.B / k;
    if (!(k > 0.01 && k < 0.5) || !isFinite(yEye)) return { fail: 'range', k, yEye, n: idx.length, fits };
    return { k, yEye, n: idx.length, fits };
  }

  /* 切り抜き画面の初期の枠：「回っている所」を探す（背景と缶の色が近くても、手が写っていても見つけられる）。
   * 撮り始めの数秒のコマの組で横の動きを測り、画面全体で円柱の流れ方を当てはめる */
  async function detectByMotion(video) {
    const vw = video.videoWidth, vh = video.videoHeight, kk = WORK_W / Math.min(vw, vh);
    const W = Math.round(vw * kk), H = Math.round(vh * kk);
    const cv = document.createElement('canvas'); cv.width = W; cv.height = H;
    const ctx = cv.getContext('2d', { willReadFrequently: true });
    const grab = () => { ctx.drawImage(video, 0, 0, W, H); return { data: ctx.getImageData(0, 0, W, H).data, W, H, ox: 0, oy: 0, f: 1 }; };
    const dur = video.duration, res = [];
    // 撮り始めは止めていることが多いので、1.5 秒あたりから。回っている組が3つ集まるまで
    for (const T0 of [1.5, 2.3, 3.1, 3.9, 4.8, 6, 7.5, 9].filter((t) => t < dur - 0.3)) {
      if (res.length >= 3) break;
      await seekTo(video, T0); const imA = grab(); const A = halfGray(imA);
      await seekTo(video, T0 + 0.12); const B = halfGray(grab());
      // 指（肌色）の所は使わない
      let fl = bandFlow(A, B, Math.round(A.h * 0.05), Math.round(A.h * 0.97), 32);
      fl = fl.filter(([x, , , y]) => { const o = ((Math.round(y) * 2) * W + x * 2) * 4; return !isSkin(imA.data[o], imA.data[o + 1], imA.data[o + 2]); });
      if (fl.length < 30) continue;
      // 1) 缶のある行：横の動きが大きく、指（肌色）がほとんどない行。背景の動き（スマホの揺れ）を引いて比べる
      const bgV = fl.map((r) => r[1]).sort((p, q) => p - q)[fl.length >> 1];
      const byRow = new Map();
      for (const r of fl) { const k = r[3]; if (!byRow.has(k)) byRow.set(k, []); byRow.get(k).push(r); }
      const rowsY = [...byRow.keys()].sort((p, q) => p - q);
      const skinFrac = (y) => {           // その行（基準解像度）の肌色の割合
        const Y = Math.round(y * 2); let n = 0, k = 0;
        for (let x = 0; x < W; x += 4) { const o = (Y * W + x) * 4; k++; if (isSkin(imA.data[o], imA.data[o + 1], imA.data[o + 2])) n++; }
        return n / k;
      };
      const en = rowsY.map((y) => {
        const v = byRow.get(y).map((r) => Math.abs(r[1] - bgV)).sort((p, q) => p - q);
        return v[Math.floor(v.length * 0.8)] || 0;
      });
      const e90 = en.slice().sort((p, q) => p - q)[Math.floor(en.length * 0.9)];
      if (e90 < 2) continue;                       // ほとんど回っていない
      let bs = 0, be = 0, bsum = 0, s0 = -1, gap = 0, sum = 0;
      for (let i = 0; i <= rowsY.length; i++) {
        const ok = i < rowsY.length && en[i] > e90 * 0.35;
        if (ok) { if (s0 < 0) { s0 = i; sum = 0; } sum += en[i]; gap = 0; if (sum > bsum) { bsum = sum; bs = s0; be = i + 1; } }
        else if (s0 >= 0 && (i >= rowsY.length || ++gap > 1)) { s0 = -1; gap = 0; }
      }
      if (be - bs < 3) continue;
      const yLo = rowsY[bs], yHi = rowsY[be - 1];
      // 2) その行の横の動きを、列ごとの中央値の「山」にして、半楕円 A·√(1 − ((x − c)/R)²) を当てはめる
      const cols = new Map();
      for (let i = bs; i < be; i++) for (const r of byRow.get(rowsY[i]) || []) { if (!cols.has(r[0])) cols.set(r[0], []); cols.get(r[0]).push(r[1] - bgV); }
      const P = [...cols.entries()].map(([x, vs]) => [x, vs.sort((p, q) => p - q)[vs.length >> 1]]).sort((p, q) => p[0] - q[0]);
      let best = null;
      for (let c = A.w * 0.15; c <= A.w * 0.85; c += 2) for (let R = A.w * 0.06; R <= A.w * 0.45; R *= 1.02) {
        let sq = 0, sv = 0, err = 0;
        for (const [x, v] of P) { const u = (x - c) / R; if (Math.abs(u) < 1) { const q = Math.sqrt(1 - u * u); sq += q * q; sv += q * v; } }
        if (sq < 3) continue;
        const Am = sv / sq;
        for (const [x, v] of P) { const u = (x - c) / R; const pred = Math.abs(u) < 1 ? Am * Math.sqrt(1 - u * u) : 0; err += Math.min((v - pred) ** 2, 25); }
        if (!best || err < best.err) best = { cx: c, R, Am, err };
      }
      if (!best || Math.abs(best.Am) < 1.5) continue;
      // 3) 缶の行を絞る：その行の動きが半楕円の形に合っている行（缶をつまむ手の行は合わない）
      const good = rowsY.map((y) => {
        const rs = byRow.get(y) || []; let sab = 0, saa = 0, sbb = 0, n = 0;
        for (const r of rs) {
          const u = (r[0] - best.cx) / best.R; if (Math.abs(u) > 1.3) continue;
          const pa = Math.abs(u) < 1 ? best.Am * Math.sqrt(1 - u * u) : 0, pb = r[1] - bgV;
          sab += pa * pb; saa += pa * pa; sbb += pb * pb; n++;
        }
        return n >= 5 && sab / Math.sqrt(saa * sbb + 1e-6) > 0.6;
      });
      let gs = 0, ge = 0; s0 = -1; gap = 0;
      for (let i = 0; i <= rowsY.length; i++) {
        if (i < rowsY.length && good[i]) { if (s0 < 0) s0 = i; gap = 0; if (i + 1 - s0 > ge - gs) { gs = s0; ge = i + 1; } }
        else if (s0 >= 0 && (i >= rowsY.length || ++gap > 1)) { s0 = -1; gap = 0; }
      }
      if (ge - gs < 3) continue;
      const rows = [[rowsY[gs], 1], [rowsY[ge - 1], 1]];
      res.push({ cx: best.cx * 2, hw: best.R * 2, rows });
    }
    if (!res.length) return null;
    const med = (a) => a.slice().sort((p, q) => p - q)[a.length >> 1];
    const cx = med(res.map((r) => r.cx)), hw = med(res.map((r) => r.hw));
    const top = med(res.map((r) => r.rows[0][0])) * 2, bot = med(res.map((r) => r.rows[1][0])) * 2 + 10;
    return { cx, hw, top, bot, W, H };
  }

  function halfGray(img) {
    const { data, W, H, f } = img, st = 2 * f;
    const w = Math.floor(W / st), h = Math.floor(H / st), g = new Float32Array(w * h);
    for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
      const o = ((y * st) * W + x * st) * 4; g[y * w + x] = data[o] * 0.3 + data[o + 1] * 0.59 + data[o + 2] * 0.11;
    }
    return { g, w, h };
  }
  /* 横の動き：行を BH 行ずつ平均した横方向の明るさの並びを、幅 WW の窓ごとに前のコマと照合 */
  function bandFlow(A, B, y0, y1, SR) {
    const { w } = A, BH = 10, WW = 9, out = [];
    for (let yb = Math.max(0, y0); yb + BH <= Math.min(A.h, y1); yb += BH * 2) {
      const pa = new Float32Array(w), pb = new Float32Array(w);
      for (let y = yb; y < yb + BH; y++) { const o = y * w; for (let x = 0; x < w; x++) { pa[x] += A.g[o + x]; pb[x] += B.g[o + x]; } }
      for (let xc = WW + SR + 1; xc < w - WW - SR - 1; xc += 7) {
        let mean = 0, vr = 0;
        for (let k = -WW; k <= WW; k++) mean += pa[xc + k];
        mean /= 2 * WW + 1;
        for (let k = -WW; k <= WW; k++) vr += (pa[xc + k] - mean) ** 2;
        if (vr / (2 * WW + 1) < 30 * BH * BH) continue;      // 模様のない所（無地の壁など）は測れない
        let best = Infinity, bd = 0, second = Infinity;
        const costs = new Float32Array(2 * SR + 1);
        for (let d = -SR; d <= SR; d++) {
          let c = 0; for (let k = -WW; k <= WW; k++) c += Math.abs(pa[xc + k] - pb[xc + k + d]);
          costs[d + SR] = c;
          if (c < best) { second = best; best = c; bd = d; } else if (c < second) second = c;
        }
        // 確かさ：最良と、最良の近く以外の最小との差
        let other = Infinity; for (let d = -SR; d <= SR; d++) if (Math.abs(d - bd) > 2) other = Math.min(other, costs[d + SR]);
        const conf = (other - best) / (best + 50 * BH);
        if (conf < 0.15) continue;
        const i = bd + SR, l = i > 0 ? costs[i - 1] : best, r = i < 2 * SR ? costs[i + 1] : best;
        const sub = bd + clamp(0.5 * (l - r) / (l - 2 * best + r || 1e-6), -0.5, 0.5);
        out.push([xc, sub, Math.min(conf, 1.5), yb + BH / 2]);
      }
    }
    return out;
  }
  /* 円柱の流れ方を当てはめる（cx・R は半分の解像度）。戻り値 null は「回っていない／測れない」 */
  function fitCylinder(flows, cx0, R0, wide, cxRange) {
    if (flows.length < 12) return null;
    const cxR = cxRange || (wide ? 40 : 12), rR = cxRange ? 0.02 : wide ? 0.2 : 0.05;
    let best = null;
    const solve = (cx, R) => {
      // v = t·[内側] + ω·q(x)·[内側] + b·[外側] を重み付き最小二乗で
      let Sii = 0, Siq = 0, Sqq = 0, Siv = 0, Sqv = 0, So = 0, Sov = 0, n = 0;
      for (const [x, v, c] of flows) {
        const u = Math.abs(x - cx) / R;
        if (u < 0.9) { const q = Math.sqrt(1 - u * u) * R; Sii += c; Siq += c * q; Sqq += c * q * q; Siv += c * v; Sqv += c * q * v; n++; }
        else if (u > 1.12) { So += c; Sov += c * v; }
      }
      if (n < 8) return null;
      const det = Sii * Sqq - Siq * Siq; if (Math.abs(det) < 1e-9) return null;
      const t = (Sqq * Siv - Siq * Sqv) / det, om = (Sii * Sqv - Siq * Siv) / det;
      const bb = So > 0 ? Sov / So : 0;
      let err = 0, wsum = 0;
      for (const [x, v, c] of flows) {
        const u = Math.abs(x - cx) / R;
        const pred = u < 1 ? t + om * Math.sqrt(1 - u * u) * R : bb;
        const r = v - pred; err += c * Math.min(r * r, 9); wsum += c;     // 外れ値に強く（3px で打ち切り）
      }
      return { cx, R, t, om, b: bb, err: err / wsum };
    };
    for (let cx = cx0 - cxR; cx <= cx0 + cxR; cx += cxRange ? 3 : 1) for (let k = cxRange ? -1 : -10; k <= (cxRange ? 1 : 10); k++) {
      const R = R0 * (1 + k * rR / 10);
      const r = solve(cx, R); if (r && (!best || r.err < best.err)) best = r;
    }
    if (!best) return null;
    // 細かく
    for (let cx = best.cx - 1; cx <= best.cx + 1; cx += 0.25) for (let k = -4; k <= 4; k++) {
      const R = best.R * (1 + k * 0.0025);
      const r = solve(cx, R); if (r && r.err < best.err) best = r;
    }
    // 回っていない（中心の流れが小さい）ときは位置が決まらない
    if (Math.abs(best.om * best.R) < 1.2) return null;
    return best;
  }
  function refineEdges(img, geo, cyl, cx0, hw0, sc, KR = 5, CR = 6) {
    const { data, W, H, ox, oy, f } = img;
    const rows = [];
    const yA = cyl.yEye + (geo.top + (geo.bot - geo.top) * 0.15 - cyl.yEye) * sc, yB = cyl.yEye + (geo.bot - (geo.bot - geo.top) * 0.1 - cyl.yEye) * sc;
    for (let y = yA; y < yB; y += 6) rows.push(Math.round((y - oy) * f));
    const x0 = Math.floor(cx0 - hw0 * (1.02 + KR * 0.006) - CR - 4), x1 = Math.ceil(cx0 + hw0 * (1.02 + KR * 0.006) + CR + 4);
    const col = new Float32Array(x1 - x0 + 1);
    const lum = (X, Y) => { const o = (Y * W + X) * 4; return data[o] * 0.3 + data[o + 1] * 0.59 + data[o + 2] * 0.11; };
    for (let x = x0; x <= x1; x++) {
      const X = Math.round((x - ox) * f); if (X < 4 * f || X >= W - 4 * f) continue;
      // 輪郭はどの行にも同じ位置に出る（ラベルの文字・模様は一部の行だけ）。そこで「下から30%の行の強さ」を使う
      const g = []; for (const Y of rows) if (Y >= 0 && Y < H) g.push(Math.abs(lum(Math.min(W - 1, X + 4 * f), Y) - lum(Math.max(0, X - 4 * f), Y)));   // 輪郭はぼけているので、少し離れた画素どうしで比べる
      g.sort((a, b) => a - b); col[x - x0] = g.length ? g[Math.floor(g.length * 0.3)] : 0;
    }
    const at = (x) => { const i = Math.round(x) - x0; return i >= 1 && i < col.length - 1 ? Math.max(col[i], col[i - 1], col[i + 1]) : 0; };
    let bv = -1, bc = cx0, bh = hw0;
    for (let k = -KR; k <= KR; k++) {
      const hw = hw0 * (1 + k * 0.006);
      for (let c = cx0 - CR; c <= cx0 + CR; c++) { const v = Math.min(at(c - hw), at(c + hw)); if (v > bv) { bv = v; bc = c; bh = hw; } }
    }
    const sorted = Array.from(col).sort((a, b) => a - b), med = sorted[sorted.length >> 1] || 1;
    // 左右とも、まわりの典型的な縦線の強さの3倍以上あるときだけ採用
    return bv > med * EDGE_K && bv > EDGE_MIN ? { cx: bc, hw: bh } : null;
  }

  function track(img, geo, prev, base, cyl) {
    // 缶の位置・大きさはゆっくりしか変わらないので、測るのは1コマおき
    const n = (prev.n || 0) + 1;
    if (n % 2 === 0 && prev.G) return { ...prev, n, fit: null };
    const G = halfGray(img);
    const res = { cx: prev.cx, hw: prev.hw, G, fit: null, n };
    if (prev.G) {
      // 胴の行だけ（指・フタ・机を避ける）。今の大きさで目線の高さを中心に伸び縮み
      const sc = prev.hw / base.hw;
      const yA = cyl.yEye + (geo.top + (geo.bot - geo.top) * 0.1 - cyl.yEye) * sc, yB = cyl.yEye + (geo.bot - (geo.bot - geo.top) * 0.05 - cyl.yEye) * sc;
      const flows = bandFlow(prev.G, G, Math.round((yA - img.oy) / 2), Math.round((yB - img.oy) / 2), 22);
      const fit = fitCylinder(flows, (prev.cx - img.ox) / 2, prev.hw / 2, (prev.nfit || 0) < 3);
      if (fit) {
        let cx = fit.cx * 2 + img.ox, hw = fit.R * 2;
        // 輪郭がはっきり見えている缶（背景との明るさの差が大きい）なら、輪郭で細かく合わせる
        // 輪郭は流れの推定とは別に、今の追跡値のまわり（大きさ ±7%）で直接探す：流れの半径は偏りやすい
        const ref = EDGE_WIDE ? refineEdges(img, geo, cyl, prev.cx, prev.hw, prev.hw / base.hw, 12, 14) : refineEdges(img, geo, cyl, cx, hw, prev.hw / base.hw);
        if (ref) { cx = ref.cx; hw = ref.hw; res.edge = 1; }
        // 流れからの大きさは偏りやすい（1周で25%縮むような誤りが出た）。輪郭で最後に確かめた大きさの ±4% までしか動かさない
        // 輪郭も時々ラベルの縦線を拾うので、直近9回の輪郭の中央値を基準にする
        const eh = ref ? (prev.edgeHist || [base.hw]).concat([ref.hw]).slice(-9) : (prev.edgeHist || [base.hw]);
        res.edgeHist = eh;
        const anchor = eh.slice().sort((p, q) => p - q)[eh.length >> 1];
        hw = clamp(hw, anchor * 0.97, anchor * 1.03);
        const a = (prev.nfit || 0) < 3 ? 0.7 : 0.35;     // 最初の数回は大きく、その後はなめらかに
        res.cx = prev.cx + (cx - prev.cx) * a;
        // 半径の推定は1回ごとのばらつきが大きいので、直近15回の中央値に、ゆっくり寄せる
        const hist = (prev.hwHist || []).concat([clamp(hw, base.hw * 0.7, base.hw * 1.4)]).slice(-15);
        const med = hist.slice().sort((p, q) => p - q)[hist.length >> 1];
        res.hwHist = hist;
        res.hw = (HW_FIX || hist.length < 5) ? prev.hw : prev.hw + (med - prev.hw) * 0.15;
        res.fit = fit; res.nfit = (prev.nfit || 0) + 1;
      } else { res.nfit = prev.nfit || 0; res.hwHist = prev.hwHist; res.edgeHist = prev.edgeHist; }
    }
    return res;
  }

  /* シークして、そのコマが実際に描ける状態になるまで待つ（seeked だけでは前のコマが残っていることがある） */
  function seekTo(v, t) {
    return new Promise((res) => {
      let done = false;
      const fin = () => { if (!done) { done = true; res(); } };
      const onSeeked = () => {
        v.removeEventListener('seeked', onSeeked);
        if ('requestVideoFrameCallback' in v) { v.requestVideoFrameCallback(() => fin()); setTimeout(fin, 250); } else fin();
      };
      v.addEventListener('seeked', onSeeked); v.currentTime = t; setTimeout(fin, 3000);
    });
  }

  /* 缶をつまむ指（肌色）か：色相 0〜28°、適度な彩度。金色の缶（色相 40° 前後）とは分けられる */
  function isSkin(r, g, b) {
    const mx = Math.max(r, g, b), mn = Math.min(r, g, b), d = mx - mn;
    if (mx < 70 || d < 22 || mx !== r) return false;
    const s = d / mx; if (s < 0.12 || s > 0.68) return false;
    const h = 60 * ((g - b) / d);
    return h > -8 && h < 28;
  }

  /* ---------- 動画からコマを取り出しながら処理 ---------- */
  async function generate(src, opts = {}) {
    const T = { start: now() };
    const rate = opts.playbackRate || 2;
    const onProgress = opts.onProgress || (() => {});
    let video = src;
    if (typeof src === 'string') {
      video = document.createElement('video');
      video.muted = true; video.playsInline = true; video.preload = 'auto'; video.src = src;
      await new Promise((res, rej) => { video.onloadeddata = res; video.onerror = () => rej(new Error('動画を読み込めませんでした')); });
    }
    const vw = video.videoWidth, vh = video.videoHeight, minSide = Math.min(vw, vh);
    const kk = WORK_W / minSide;                                  // 元の画素 → 基準座標
    const W = Math.round(vw * kk), H = Math.round(vh * kk);
    const f = clamp(Math.round(minSide / WORK_W), 1, 2);          // 4K の動画なら 2 倍で取り込む
    const cv = document.createElement('canvas'); cv.width = W; cv.height = H;
    const ctx = cv.getContext('2d', { willReadFrequently: true });

    // 最初のコマ（全体を基準解像度で）
    await seekTo(video, 0.02);
    ctx.drawImage(video, 0, 0, W, H);
    const first = ctx.getImageData(0, 0, W, H).data;
    let hint = null;
    if (opts.params && NS.cutout) {
      const g = NS.cutout.geom(opts.params, W, H);
      // 枠は缶全体（フタ・肩・底を含む）なので、胴のまっすぐな部分に縮める
      hint = { L: g.L, R: g.R, w: g.w, top: g.top + g.w * 0.18, bot: g.bot - g.w * 0.03 };   // 下は底のすぐ上まで（文字を切らない）
    }
    const geo = measure(first, W, H, hint);
    let cyl = makeCyl(geo, W, H, f);
    // 枠（自動・手動）はおおよそでよい：最初のコマで、缶の左右の輪郭を広く（幅 ±35%）探して合わせ直す。
    // 影や背景の縦線より、缶の輪郭のほうが上から下まで同じ位置に強く出る
    {
      // 枠が撮影時の自動検出から来ている（live）ときは信頼できるので、探す幅を ±12% に絞る（広く探すとラベル内の縦線に吸い付くことがある）
      const live = opts.params && opts.params.live;
      const ref = refineEdges({ data: first, W, H, ox: 0, oy: 0, f: 1 }, geo, cyl, geo.cx, geo.hw, 1, live ? 20 : 58, Math.round(geo.hw * (live ? 0.08 : 0.25)));
      T.snap = ref ? { from: [Math.round(geo.cx), Math.round(geo.hw)], to: [Math.round(ref.cx), Math.round(ref.hw)] } : null;
      if (ref && Math.abs(ref.hw / geo.hw - 1) > 0.02 || ref && Math.abs(ref.cx - geo.cx) > geo.hw * 0.03) {
        geo.cx = ref.cx; geo.hw = ref.hw; cyl = makeCyl(geo, W, H, f);
      }
    }

    // 取り込む範囲（缶のまわり。缶が滑っても・奥へ動いても、目線の高さの見積もりが変わっても収まる余白）
    const mx = geo.hw * 0.9, my = geo.hw * 0.75;
    const ox = Math.max(0, Math.floor(geo.cx - geo.hw - mx)), oy = Math.max(0, Math.floor(cyl.h0 - my));
    const rw = Math.min(W, Math.ceil(geo.cx + geo.hw + mx)) - ox, rh = Math.min(H, Math.ceil(cyl.h1 + my)) - oy;
    const roi = document.createElement('canvas'); roi.width = rw * f; roi.height = rh * f;
    const rctx = roi.getContext('2d', { willReadFrequently: true });
    rctx.imageSmoothingQuality = 'high';
    // 同じ絵が続けて返ってきたか（ブラウザによっては、再生中に古いコマを返すことがある）を見分ける目印
    let lastSig = -1; T.dups = 0;
    const grab = () => {
      rctx.drawImage(video, ox / kk, oy / kk, rw / kk, rh / kk, 0, 0, roi.width, roi.height);
      const data = rctx.getImageData(0, 0, roi.width, roi.height).data;
      let sig = 0; for (let i = 0; i < data.length; i += 4093) sig = (sig * 31 + data[i]) | 0;
      const dup = sig === lastSig; lastSig = sig;
      return { data, W: roi.width, H: roi.height, ox, oy, f, dup };
    };
    // 目線の高さ（缶の上下の円がどれだけ楕円に見えるか）を、回っている所の上下の動きから測る
    const eye = await estimateEye(video, grab, geo, dur0(video));
    if (eye && eye.k) cyl = makeCyl(geo, W, H, f, eye);
    T.eye = eye;
    T.geometry = now() - T.start;

    // 合成用に保存するのは正面 ±TH_KEEP° の列だけ（メモリ節約）
    const KW = cyl.keep.NS, KH = cyl.keep.NH;
    const frames = [];          // { pos, dy, t, keep(RGB), reg, sharp }
    const steps = [], scLog = [];
    let badRun = 0;
    const track0 = { cx: geo.cx, hw: geo.hw };
    let cur = { ...track0 };
    let key = null, keyPos = 0, keyDy = 0, vel = 0, last = { pos: 0, dy: 0 };
    let lastKept = -1e9, nProc = 0, tProc = 0;
    const strip = new Uint8ClampedArray(cyl.reg.NS * cyl.reg.NH * 4);

    const process = (img, t) => {
      if (img.dup) { T.dups++; return; }   // 前と同じ絵：時刻だけ進んだ古いコマなので使わない（使うと「止まっていた」と誤解する）
      const t0 = now();
      cur = track(img, geo, cur, track0, cyl);
      const scale = cur.hw / track0.hw;
      unwrap(img, cyl, cyl.reg, cur.cx, scale, strip);
      const reg = regImage(strip, cyl);
      let pos, dy, bad = false, m = null;
      if (!key) { key = reg; pos = 0; dy = 0; }
      else {
        // 予測：前のコマと同じ速さで回ったとすると、基準コマに対するずれは −(pos + v − keyPos)
        const pred = -(last.pos + vel - keyPos);
        m = match(key, reg, pred, 10);
        if (m.edge || m.ratio < 1.6) {
          // はっきり一致しない：手で缶が傾いた・持ち上がった・大きく回った。範囲を広げて探し直す
          const m2 = match(key, reg, -(last.pos - keyPos), 99, 12);
          if (m2.ratio > m.ratio) m = m2;
        }
        if (m.ratio < 1.3) {
          bad = true; pos = last.pos; dy = last.dy;     // 信用できないコマは使わない（位置は据え置き）
          if (++badRun > 6) { key = reg; keyPos = pos; keyDy = dy; badRun = 0; }   // 長く続いたら、このコマから追い直す
        } else {
          badRun = 0;
          pos = keyPos - m.dx; dy = keyDy + m.dy;      // 中身が左に動く＝回った量（弧長）は −dx
          // 大きさの補正：基準コマと比べて、帯の上側と下側の縦ずれが違えば、その分だけ大きさの見積もりがずれている
          if (SC_G > 0) {
            const H2 = reg.H2, dxH = Math.round(m.dx / 2), dyC = Math.round(m.dy / 2), q = Math.round(H2 * 0.4);
            const ya = bandDy(key, reg, dxH, 8, 8 + q, dyC), yb = bandDy(key, reg, dxH, H2 - 8 - q, H2 - 8, dyC);
            if (ya != null && yb != null) {
              const sErr = -clamp((yb - ya) / (H2 - 16 - q), -0.04, 0.04);
              cur.hw *= 1 + sErr * SC_G; cur.hwHist = (cur.hwHist || []).map((h) => h * (1 + sErr * SC_G));
              scLog.push(+sErr.toFixed(4));
            }
          }
          if (Math.abs(m.dx) > cyl.Rpx * (4 * Math.PI / 180)) { key = reg; keyPos = pos; keyDy = dy; }   // 4°以上回ったら基準コマを更新
        }
        steps.push([+t.toFixed(3), Math.round(pos - last.pos), +m.cost.toFixed(1), +m.ratio.toFixed(2), bad ? 1 : 0, Math.round(cur.cx), Math.round(cur.hw), cur.fit ? 1 : 0, cur.edge ? 1 : 0]);
      }
      if (!bad) { vel = pos - last.pos; last = { pos, dy }; }
      if (!bad && (Math.abs(pos - lastKept) >= KEEP_STEP || !frames.length)) {
        const keep = unwrap(img, cyl, cyl.keep, cur.cx, scale, new Uint8ClampedArray(KW * KH * 3), 3);   // 合成用は高解像度で正面付近だけ
        frames.push({ pos, dy, t, keep, reg, sharp: reg.sharp });
        lastKept = pos;
      }
      nProc++; tProc += now() - t0;
    };
    process(grab(), 0);

    // 再生しながら、約 SAMPLE_DT 秒ごとのコマを処理
    const dur = video.duration;
    if ('requestVideoFrameCallback' in HTMLVideoElement.prototype) {
      await new Promise((resolve) => {
        let nextT = SAMPLE_DT, done = false, lastT = 0, r = f >= 2 ? Math.min(rate, 2) : rate;   // 4K は 2倍速から（4K・60fps を 4倍速で再生すると、コマが大量に飛ばされる）
        const fin = () => { if (!done) { done = true; video.pause(); resolve(); } };
        let gapFills = 0, gapDupStop = 0;
        const onFrame = async (_, meta) => {
          if (done) return;
          // 再生は止めずに、届いたコマを処理する（止めて再開する方式は、再開の待ち時間でコマの間隔が空きやすい）
          if (meta.mediaTime >= nextT) {
            const gap = meta.mediaTime - lastT;
            if (gap > SAMPLE_DT * 4) {
              // 端末やブラウザによっては（4K・HEVC など）、再生中のコマがまとめて飛ばされる。
              // 間が空いたら一時停止して、抜けた時刻のコマを1枚ずつ取りに行ってから再開する
              const tNow = meta.mediaTime;
              video.pause();
              for (let tt = lastT + SAMPLE_DT; tt < tNow - SAMPLE_DT * 0.5; tt += SAMPLE_DT) {
                await seekTo(video, tt); if (done) return;
                const im = grab();
                // 飛ばした先で同じ絵が返る（キーフレームにしか止まれない動画）なら、取りに行くのはやめる
                if (im.dup) { gapDupStop++; break; }
                process(im, tt); gapFills++;
              }
              await seekTo(video, tNow); if (done) return;
              process(grab(), tNow);
              lastT = tNow; nextT = tNow + SAMPLE_DT * 0.9;
              r = Math.max(1, r * 0.7); video.playbackRate = r; T.gapDupStop = gapDupStop;
              onProgress(Math.min(1, tNow / dur)); T.gapFills = gapFills;
              if (tNow >= dur - 0.05) return fin();
              video.requestVideoFrameCallback(onFrame);
              video.play().catch(fin);
              return;
            }
            process(grab(), meta.mediaTime);
            lastT = meta.mediaTime;
            if (gap > SAMPLE_DT * 2) r = Math.max(1, r * 0.8); else if (gap < SAMPLE_DT * 1.3) r = Math.min(rate, r * 1.05);
            if (video.playbackRate !== r) video.playbackRate = r;
            nextT = meta.mediaTime + SAMPLE_DT * 0.9;
            onProgress(Math.min(1, meta.mediaTime / dur));
          }
          if (meta.mediaTime >= dur - 0.05) return fin();
          video.requestVideoFrameCallback(onFrame);
        };
        video.onended = fin;
        video.playbackRate = r;
        video.requestVideoFrameCallback(onFrame);
        seekTo(video, 0).then(() => video.play().catch(fin));
      });
    } else {
      for (let t = SAMPLE_DT; t < dur; t += SAMPLE_DT) { await seekTo(video, t); process(grab(), t); onProgress(t / dur); }
    }
    T.decode = now() - T.start - T.geometry - tProc;
    T.process = tProc;

    // ---------- 位置の調整と1周の確定 ----------
    // 位置は「基準コマとのずれ」をつないで決めているので、どこかで1回まちがえると、その後が全部ずれる。
    // ① 近くのコマどうし（4つ先まで）のずれをまとめて、すべてのコマの位置を最小二乗で決め直す
    // ② 1周先で同じ絵柄に戻ったコマの組を、撮り始め付近の複数の基準コマから探し、多数決で1周の長さを決める
    // ③ ①＋②をまとめて、もう一度すべての位置と1周の長さを決め直す（ほかと食い違う照合は外す）
    const t1 = now();
    const Cest = 2 * Math.PI * cyl.Rpx;
    const n = frames.length;
    const solveLS = (list, withP) => {
      const N = withP ? n : n - 1, A = Array.from({ length: N }, () => new Float64Array(N)), bvec = new Float64Array(N);
      const idx = (i) => (i === 0 ? -1 : i - 1);
      for (const c of list) {
        const terms = []; if (idx(c.b) >= 0) terms.push([idx(c.b), 1]); if (idx(c.a) >= 0) terms.push([idx(c.a), -1]); if (c.k && withP) terms.push([N - 1, -1]);
        for (const [i, vi] of terms) { bvec[i] += c.w * vi * c.d; for (const [j, vj] of terms) A[i][j] += c.w * vi * vj; }
      }
      for (let i = 0; i < N; i++) A[i][i] += 1e-4;
      for (let i = 0; i < N; i++) {
        let p = i; for (let r = i + 1; r < N; r++) if (Math.abs(A[r][i]) > Math.abs(A[p][i])) p = r;
        [A[i], A[p]] = [A[p], A[i]]; [bvec[i], bvec[p]] = [bvec[p], bvec[i]];
        const piv = A[i][i]; if (Math.abs(piv) < 1e-12) return null;
        for (let r = i + 1; r < N; r++) { const f = A[r][i] / piv; if (!f) continue; for (let c2 = i; c2 < N; c2++) A[r][c2] -= f * A[i][c2]; bvec[r] -= f * bvec[i]; }
      }
      const x = new Float64Array(N);
      for (let i = N - 1; i >= 0; i--) { let s2 = bvec[i]; for (let c2 = i + 1; c2 < N; c2++) s2 -= A[i][c2] * x[c2]; x[i] = s2 / A[i][i]; }
      return { pos: (i) => (i === 0 ? 0 : x[i - 1]), P: withP ? x[N - 1] : null };
    };
    const robust = (cons, withP) => {
      let list = cons, sol = null;
      for (let it = 0; it < 4; it++) {
        sol = solveLS(list, withP); if (!sol) return null;
        const res = list.map((c) => Math.abs(sol.pos(c.b) - sol.pos(c.a) - (c.k && withP ? sol.P : 0) - c.d));
        const keep = list.filter((c, i) => c.soft || res[i] < (it < 2 ? 10 : 5));
        if (keep.length === list.length) break;
        list = keep;
      }
      return { sol, used: list.length };
    };
    // ①
    const nbCons = [];
    for (let a2 = 0; a2 < n; a2++) for (let b2 = a2 + 1; b2 <= Math.min(n - 1, a2 + 4); b2++) {
      const d = frames[b2].pos - frames[a2].pos;
      const R0 = frames[a2].reg, lim2 = 2 * (Math.min(R0.t0, R0.W2 - R0.t1) - 1);
      if (Math.abs(d) > lim2 * 0.75) continue;          // テンプレートが相手の帯からはみ出す組は照合しない
      const m = match(frames[a2].reg, frames[b2].reg, -d, 8);
      if (!isFinite(m.cost) || m.edge || m.ratio < 1.4 || Math.abs(m.dx) > lim2 * 0.85) continue;
      nbCons.push({ a: a2, b: b2, k: 0, d: -m.dx, w: Math.min(m.ratio - 1, 2) });
    }
    // つながりが途切れた所でも位置が飛ばないよう、元の位置の差（隣どうし）を弱い条件として足す
    for (let a2 = 0; a2 + 1 < n; a2++) nbCons.push({ a: a2, b: a2 + 1, k: 0, d: frames[a2 + 1].pos - frames[a2].pos, w: 0.03, soft: true });
    const r1 = USE_LS ? robust(nbCons, false) : null;
    if (r1) { const p0 = frames.map((_, i) => r1.sol.pos(i)); frames.forEach((fr, i) => { fr.pos = p0[i]; }); }
    // ②
    const tStart = Math.min(1.5, dur * 0.08);
    const loopCands = [];
    let refs = 0;
    for (let q = 0; q < n && refs < 10; q++) {
      if (frames[q].t < tStart) continue;
      refs++;
      const fr = frames[q];
      for (let j = n - 1; j > q; j--) {
        const fj = frames[j], d = fj.pos - fr.pos;
        if (d < Cest * 0.8) break;
        if (d > Cest * 1.25) continue;
        const m = matchWide(fr.reg, fj.reg, 36);
        if (!isFinite(m.cost) || m.edge || m.ratio < 1.3) continue;
        loopCands.push({ q, j, period: d + m.dx, ratio: m.ratio, dx: m.dx, dy: m.dy, ddy: fj.dy - fr.dy - m.dy });
      }
    }
    // 1周の長さの多数決（±1.2% の幅で、重み＝一致の確かさの合計がいちばん大きい所）
    let bestCl = null;
    for (const c of loopCands) {
      const mem = loopCands.filter((o) => Math.abs(o.period - c.period) < c.period * 0.012);
      const w = mem.reduce((s2, o) => s2 + (o.ratio - 1), 0), refsIn = new Set(mem.map((o) => o.q)).size;
      if (!bestCl || w > bestCl.w) bestCl = { w, mem, refsIn, top: mem.reduce((p, o) => (o.ratio > p.ratio ? o : p)) };
    }
    const pickCl = (cands) => {
      let bc = null;
      for (const c of cands) {
        const mem = cands.filter((o) => Math.abs(o.period - c.period) < c.period * 0.012);
        const w = mem.reduce((s2, o) => s2 + (o.ratio - 1), 0), refsIn = new Set(mem.map((o) => o.q)).size;
        if (!bc || w > bc.w) bc = { w, mem, refsIn, top: mem.reduce((p, o) => (o.ratio > p.ratio ? o : p)) };
      }
      return bc && (bc.top.ratio >= 1.6 || bc.refsIn >= 3) ? bc : null;
    };
    let loopS = 1;
    if (!pickCl(loopCands) && SC_SEARCH) {
      // 見つからない：1周の間に大きさの見積もりが数％ずれた可能性。縦の倍率を変えて探し直す（少数の基準コマだけ）
      const t5 = now(), sc2 = [];
      let rf = 0;
      for (let q = 0; q < n && rf < 5; q++) {
        if (frames[q].t < tStart) continue;
        rf++;
        for (let j = n - 1; j > q; j--) {
          const d = frames[j].pos - frames[q].pos;
          if (d < Cest * 0.85) break;
          if (d > Cest * 1.2) continue;
          if ((n - 1 - j) % 2) continue;
          for (const sv of SC_LIST) {
            const m = matchWide(frames[q].reg, scaleV(frames[j].reg, sv), 36);
            if (!isFinite(m.cost) || m.edge || m.ratio < 1.3) continue;
            sc2.push({ q, j, s: sv, period: d + m.dx, ratio: m.ratio, dx: m.dx, dy: m.dy, ddy: frames[j].dy - frames[q].dy - m.dy });
          }
        }
      }
      const bs = pickCl(sc2);
      if (bs) { bestCl = bs; loopS = bs.top.s; loopCands.push(...sc2); }
      T.scSearch = { ms: Math.round(now() - t5), n: sc2.length, s: loopS };
    }
    let bestLoop = null, r0 = 0;
    if (bestCl && (bestCl.top.ratio >= 1.6 || bestCl.refsIn >= 3)) { bestLoop = bestCl.top; r0 = bestLoop.q; }
    let period = bestLoop ? bestLoop.period : Cest;
    // ③
    if (bestLoop && USE_LS) {
      const cons = nbCons.concat(bestCl.mem.map((o) => ({ a: o.q, b: o.j, k: 1, d: -o.dx, w: Math.min(o.ratio - 1, 2) * 2 })));
      const r2 = robust(cons, true);
      if (r2 && r2.sol.P > Cest * 0.75 && r2.sol.P < Cest * 1.3) {
        const p0 = frames.map((_, i) => r2.sol.pos(i)); frames.forEach((fr, i) => { fr.pos = p0[i]; });
        period = r2.sol.P;
      }
      T.ba = { nb: nbCons.length, loops: bestCl.mem.length, refs: bestCl.refsIn, P: period };
    }
    const tR = frames[r0].t, tL = bestLoop ? frames[bestLoop.j].t : frames[frames.length - 1].t;
    const ey = bestLoop ? bestLoop.ddy : 0;
    for (const fr of frames) { const a = clamp((fr.t - tR) / Math.max(1e-3, tL - tR), 0, 1); fr.dy -= ey * a; fr.sv = 1 + (loopS - 1) * a; }
    T.loop = now() - t1;
    if (opts.debug) opts.debug({ ba: T.ba, scS: T.scSearch, loopS, period, eye: T.eye, geo, f, roi: [ox, oy, rw, rh], cyl: { Rpx: cyl.Rpx, KW, KH, yEye: cyl.yEye }, pos: frames.map((x) => [x.t, x.pos, x.dy]), steps, scLog, loopCands: loopCands.map((o) => [o.q, o.j, Math.round(o.period), +o.ratio.toFixed(2)]), Cest, bestLoop: bestLoop && { j: bestLoop.j, r0, period: bestLoop.period, ratio: bestLoop.ratio } });

    // ---------- 合成 ----------
    // 各列で、正面に近いコマほど重く（±3° 程度が主）、くっきりしたコマほど重く（手ぶれ・回転ぶれのコマを抑える）。
    // 上部の肌色（缶をつまむ指）は使わない
    const t2 = now();
    const C = Math.round(period * f), NH = KH;
    const alpha = period / Cest;
    const acc = new Float32Array(C * NH * 3), wsum = new Float32Array(C * NH), acc2 = new Float32Array(C * NH);
    // 行ごとの診断：模様のある画素のうち「止まっている」割合（缶の地・背景・反射）と、全体の重み
    const rowAll = new Float32Array(NH), rowTex = new Float32Array(NH), rowSt = new Float32Array(NH);
    const sig = cyl.Rpx * (3 * Math.PI / 180);
    const useFrames = frames.filter((x) => x.t >= tR - 1e-6 && x.t <= tL + 1e-6);
    const sharps = useFrames.map((x) => x.sharp).sort((a, b) => a - b);
    const sMed = sharps[sharps.length >> 1] || 1;
    const skinRows = Math.round(NH * 0.3);
    const bgRow = Math.round(NH * 0.7), topRow = Math.round(NH * 0.3);
    for (let ui = 0; ui < useFrames.length; ui++) {
      const fr = useFrames[ui], nb = useFrames[ui > 0 ? ui - 1 : ui + 1];
      const KN = nb && nb !== fr ? nb.keep : null;
      const ws = clamp(fr.sharp / sMed, 0.3, 1.6) ** 3;
      const sv = fr.sv || 1, cR = (cyl.reg.NH / 2) * f;
      for (let i = 0; i < KW; i++) {
        const s = (i - KW / 2) / f * alpha;                       // 基準座標での弧長
        const w0 = Math.exp(-(s / sig) * (s / sig)) * ws;
        if (w0 < 0.01) continue;
        const xf = (fr.pos + s) * f, x0 = Math.floor(xf), fx = xf - x0;
        const c0 = ((x0 % C) + C) % C, c1 = (c0 + 1) % C;
        for (let r = 0; r < NH; r++) {
          const yf = cR + (r - cR) * sv + fr.dy * f, rr = Math.floor(yf), fy = yf - rr; if (rr < 0 || rr >= NH - 1) continue;
          const o1 = (rr * KW + i) * 3, o2 = o1 + KW * 3, K = fr.keep;
          const R = K[o1] + (K[o2] - K[o1]) * fy, G = K[o1 + 1] + (K[o2 + 1] - K[o1 + 1]) * fy, B = K[o1 + 2] + (K[o2 + 2] - K[o1 + 2]) * fy;
          let w = r < skinRows && isSkin(R, G, B) ? w0 * 0.002 : w0;
          // 反射で白く飛んだ画素は使わない（隣のコマの、反射していない絵で埋まる）— spin-scan の方式
          if (R > 245 && G > 245 && B > 245) w *= 0.03;
          // 下の方で、となりのコマと同じ場所の色がほとんど変わらない画素は、回っていない＝机・背景。ほぼ使わない
          // 上の方（肩・ラベルの上の地）も同じ：止まっている模様は、缶に描かれたものではない
          if (KN && (rr >= bgRow || rr < topRow)) {
            const dd = Math.abs(K[o1] - KN[o1]) + Math.abs(K[o1 + 1] - KN[o1 + 1]) + Math.abs(K[o1 + 2] - KN[o1 + 2]);
            const tex = i + 1 < KW ? Math.abs(K[o1] - K[o1 + 3]) + Math.abs(K[o1 + 1] - K[o1 + 4]) + Math.abs(K[o1 + 2] - K[o1 + 5]) + Math.abs(K[o1] - K[o2]) + Math.abs(K[o1 + 1] - K[o2 + 1]) + Math.abs(K[o1 + 2] - K[o2 + 2]) : 0;
            rowAll[r] += w0;
            if (tex > TEX_T) { rowTex[r] += w0; if (dd < BG_D) rowSt[r] += w0; }
            if (dd < BG_D) w *= 0.02;
          }
          let q = r * C + c0, wc = w * (1 - fx);
          const L2 = (R * 0.3 + G * 0.59 + B * 0.11) ** 2;
          acc[q * 3] += wc * R; acc[q * 3 + 1] += wc * G; acc[q * 3 + 2] += wc * B; wsum[q] += wc; acc2[q] += wc * L2;
          q = r * C + c1; wc = w * fx;
          acc[q * 3] += wc * R; acc[q * 3 + 1] += wc * G; acc[q * 3 + 2] += wc * B; wsum[q] += wc; acc2[q] += wc * L2;
        }
      }
    }
    // どのコマにも写らなかった画素（回転が速すぎた所など）は、同じ行のいちばん近い画素で埋める
    for (let r = 0; r < NH; r++) {
      const base = r * C;
      for (let c = 0; c < C; c++) {
        if (wsum[base + c] > 0) continue;
        for (let d = 1; d < 80; d++) {
          const a = base + (c - d + C) % C, b = base + (c + d) % C;
          const src = wsum[a] > 0 ? a : wsum[b] > 0 ? b : -1;
          if (src < 0) continue;
          const w = wsum[src];
          acc[(base + c) * 3] = acc[src * 3] / w; acc[(base + c) * 3 + 1] = acc[src * 3 + 1] / w; acc[(base + c) * 3 + 2] = acc[src * 3 + 2] / w;
          wsum[base + c] = -1; break;      // −1：埋めた印（重みは 1 として扱う）
        }
      }
    }
    // 上下の端で、どのコマにも写らなかった行（缶の上下の動きで帯がはみ出した所）：はみ出しの多い行は切り、残りは縦に埋める
    const empty = new Float32Array(NH);
    for (let r = 0; r < NH; r++) { let e = 0; for (let c = 0; c < C; c++) if (wsum[r * C + c] === 0) e++; empty[r] = e / C; }
    let eTop = 0, eBot = 0;
    while (eTop < NH * 0.1 && empty[eTop] > 0.03) eTop++;
    while (eBot < NH * 0.1 && empty[NH - 1 - eBot] > 0.03) eBot++;
    for (let r = Math.floor(NH / 2); r < NH; r++) for (let c = 0; c < C; c++) { const q = r * C + c; if (wsum[q] === 0 && r > 0) { const u = q - C, wu = wsum[u] > 0 ? wsum[u] : 1; acc[q * 3] = acc[u * 3] / wu; acc[q * 3 + 1] = acc[u * 3 + 1] / wu; acc[q * 3 + 2] = acc[u * 3 + 2] / wu; wsum[q] = -1; } }
    for (let r = Math.floor(NH / 2); r >= 0; r--) for (let c = 0; c < C; c++) { const q = r * C + c; if (wsum[q] === 0 && r < NH - 1) { const u = q + C, wu = wsum[u] > 0 ? wsum[u] : 1; acc[q * 3] = acc[u * 3] / wu; acc[q * 3 + 1] = acc[u * 3 + 1] / wu; acc[q * 3 + 2] = acc[u * 3 + 2] / wu; wsum[q] = -1; } }
    let out = document.createElement('canvas'); out.width = C; out.height = NH;
    const oc = out.getContext('2d'); const id = oc.createImageData(C, NH);
    for (let q = 0; q < C * NH; q++) {
      const w = wsum[q] > 0 ? wsum[q] : 1;
      id.data[q * 4] = acc[q * 3] / w; id.data[q * 4 + 1] = acc[q * 3 + 1] / w; id.data[q * 4 + 2] = acc[q * 3 + 2] / w; id.data[q * 4 + 3] = 255;
    }
    // 仕上げの軽いシャープ（何枚も重ねた平均は少し甘くなるので、細かい文字の輪郭を戻す）
    if (SHARP > 0) {
      const D = id.data, src = new Uint8ClampedArray(D);
      for (let r = 1; r < NH - 1; r++) for (let c = 1; c < C - 1; c++) {
        const o = (r * C + c) * 4;
        for (let ch = 0; ch < 3; ch++) {
          const v = src[o + ch];
          const b = (src[o + ch - 4] + src[o + ch + 4] + src[o + ch - C * 4] + src[o + ch + C * 4]) * 0.25;
          D[o + ch] = v + SHARP * (v - b);
        }
      }
    }
    oc.putImageData(id, 0, 0);
    // 下端に机・背景が入った行を落とす。正面に写る背景は回転しても同じ場所なので、合成すると横に一様な帯になる。
    // ラベルの行は列ごとに絵柄が違う。下から見て、横方向のばらつきが本体の典型よりはっきり小さい行だけ切る（最大で高さの12%）
    let cut = 0;
    {
      const rowStd = new Float32Array(NH), D = id.data;
      for (let r = 0; r < NH; r++) {
        let s1 = 0, s2 = 0, nn = 0;
        for (let c = 0; c < C; c += 2) { const o = (r * C + c) * 4, v = D[o] * 0.3 + D[o + 1] * 0.59 + D[o + 2] * 0.11; s1 += v; s2 += v * v; nn++; }
        const m = s1 / nn; rowStd[r] = Math.sqrt(Math.max(0, s2 / nn - m * m));
      }
      const body = Array.from(rowStd.slice(Math.round(NH * 0.2), Math.round(NH * 0.8))).sort((a, b) => a - b);
      const ref = body[body.length >> 1] || 1, maxCut = Math.round(NH * 0.12);
      // 2行続けて小さい行が続く間だけ切る（1行だけの無地の帯で止まらないように、少しだけ先まで見る）
      let r = NH - 1;
      while (NH - 1 - r < maxCut && (rowStd[r] < ref * BG_STD || (r > 2 && rowStd[r - 1] < ref * BG_STD && rowStd[r - 2] < ref * BG_STD))) r--;
      cut = NH - 1 - r;
      if (cut > 0) cut = Math.min(maxCut, cut + Math.round(NH * 0.005));
    }
    // ラベルでない行の判定：①コマどうしで色が食い違う（指・揺れる反射）②模様が止まっている（缶の地の反射・背景）
    const rowDis = new Float32Array(NH);
    for (let r = 0; r < NH; r++) {
      const v = [];
      for (let c = 0; c < C; c += 3) { const q = r * C + c, w = wsum[q]; if (!(w > 0)) continue; const m = (acc[q * 3] * 0.3 + acc[q * 3 + 1] * 0.59 + acc[q * 3 + 2] * 0.11) / w; v.push(Math.sqrt(Math.max(0, acc2[q] / w - m * m))); }
      v.sort((a, b) => a - b); rowDis[r] = v.length ? v[v.length >> 1] : 0;
    }
    const mid = Array.from(rowDis.slice(Math.round(NH * 0.3), Math.round(NH * 0.7))).sort((a, b) => a - b);
    const dRef = mid[mid.length >> 1] || 1, dTh = Math.max(dRef * DIS_K, dRef + 8);
    const badRow = (r) => rowDis[r] > dTh || (rowAll[r] > 0 && rowTex[r] > rowAll[r] * 0.12 && rowSt[r] > rowTex[r] * 0.8);
    // 端から、ダメな行が続く所を切る。1〜2行だけ良い行が挟まっても続けて見る
    const scan = (from, dir, maxN) => {
      let last = -1;
      for (let k = 0; k < maxN; k++) { const r = from + dir * k; if (badRow(r)) last = k; else if (k - last > 3) break; }
      return last + 1;
    };
    const dTop = eTop + scan(eTop, 1, Math.round(NH * 0.2)), dBot = eBot + scan(NH - 1 - eBot, -1, Math.round(NH * 0.12));
    T.rows = { dRef: +dRef.toFixed(1), dTop, dBot, top: Array.from(rowDis.slice(0, 40), (x) => Math.round(x)), st: Array.from(rowSt.slice(0, 40), (x, i) => rowTex[i] ? +(x / rowTex[i]).toFixed(2) : -1) };
    cut = Math.max(cut, eBot, dBot);
    const cutT = Math.max(eTop, dTop);
    if (cut > 0 || cutT > 0) {
      const o2 = document.createElement('canvas'); o2.width = C; o2.height = NH - cut - cutT;
      o2.getContext('2d').drawImage(out, 0, -cutT);
      out = o2;
    }
    cut += cutT;
    T.cut = cut;
    T.fuse = now() - t2;
    const blob = await new Promise((r) => out.toBlob(r, 'image/jpeg', 0.93));
    T.total = now() - T.start;
    const turns = frames.length ? (Math.max(...frames.map((x) => x.pos)) - Math.min(...frames.map((x) => x.pos))) / period : 0;
    const stats = {
      fast: true, total: T.total, t: { geometry: T.geometry, decode: T.decode, process: T.process, loop: T.loop, fuse: T.fuse },
      frames: nProc, used: useFrames.length, turn: turns * 360, loop: !!bestLoop, scale: f,
      size: [C, NH - cut], cut, snap: T.snap, dups: T.dups || 0, rows: T.rows && { ...T.rows, bot: Array.from(rowDis.slice(-40), (x) => Math.round(x)), bst: Array.from(rowSt.slice(-40), (x, i) => { const j = NH - 40 + i; return rowTex[j] ? +(x / rowTex[j]).toFixed(2) : -1; }), btex: Array.from(rowTex.slice(-40), (x, i) => { const j = NH - 40 + i; return rowAll[j] ? +(x / rowAll[j]).toFixed(2) : -1; }) }, gapFills: T.gapFills || 0, gapDupStop: T.gapDupStop || 0, rate, duration: dur,
      quality: !bestLoop ? 'poor' : turns < 1.0 ? 'fair' : 'good',
    };
    return { canvas: out, blob, aspect: C / (NH - cut), stats };
  }

  NS.fastSpin = { generate, measure, detectByMotion, _cfg: (o) => { if ('hwA' in o) HW_A = o.hwA; if ('ls' in o) USE_LS = o.ls; if ('hwFix' in o) HW_FIX = o.hwFix; if ('scG' in o) SC_G = o.scG; if ('scS' in o) SC_SEARCH = o.scS; if ('edgeW' in o) EDGE_WIDE = o.edgeW; if ('botM' in o) BOT_M = o.botM; if ('bgStd' in o) BG_STD = o.bgStd; if ('bgD' in o) BG_D = o.bgD; if ('edgeK' in o) EDGE_K = o.edgeK; if ('edgeMin' in o) EDGE_MIN = o.edgeMin; if ('texT' in o) TEX_T = o.texT; if ('disK' in o) DIS_K = o.disK; if ('sharp' in o) SHARP = o.sharp; if ('scList' in o) SC_LIST = o.scList; } };
})(window.CanShelf = window.CanShelf || {});

