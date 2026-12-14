/* cutout.js */
/* 缶の切り抜き（背景除去）
 * 1) 背景色モデル（画像の縁の色を k-means）から前景を推定
 * 2) 中央の連結成分から 缶の中心・幅・上端・下端 を推定
 * 3) 缶は円柱なので「缶シルエット」（ネック＋楕円の上下）でマスクを作る
 * パラメータは画像に対する比率（0〜1）で保持し、手動調整 UI と共有する。 */
(function (NS) {
  'use strict';

  const SHAPE = { ryTop: 0.07, ryBot: 0.055, neckW: 0.86, neckH: 0.17, baseW: 0.86, inset: 0.012, round: 0.11, lift: 0.012 };

  function toCanvas(src, maxSide) {
    const sw = src.naturalWidth || src.width, sh = src.naturalHeight || src.height;
    const k = Math.min(1, maxSide / Math.max(sw, sh));
    const cv = document.createElement('canvas');
    cv.width = Math.round(sw * k); cv.height = Math.round(sh * k);
    cv.getContext('2d').drawImage(src, 0, 0, cv.width, cv.height);
    return cv;
  }

  function kmeans(samples, k, iters) {
    const n = samples.length / 3;
    const c = [];
    for (let j = 0; j < k; j++) { const i = Math.floor((j + 0.5) / k * n) * 3; c.push([samples[i], samples[i + 1], samples[i + 2]]); }
    const assign = new Uint8Array(n);
    for (let it = 0; it < iters; it++) {
      for (let i = 0; i < n; i++) {
        let best = 0, bd = 1e9;
        for (let j = 0; j < k; j++) {
          const dr = samples[i * 3] - c[j][0], dg = samples[i * 3 + 1] - c[j][1], db = samples[i * 3 + 2] - c[j][2];
          const d = dr * dr + dg * dg + db * db;
          if (d < bd) { bd = d; best = j; }
        }
        assign[i] = best;
      }
      const sum = Array.from({ length: k }, () => [0, 0, 0, 0]);
      for (let i = 0; i < n; i++) { const s = sum[assign[i]]; s[0] += samples[i * 3]; s[1] += samples[i * 3 + 1]; s[2] += samples[i * 3 + 2]; s[3]++; }
      sum.forEach((s, j) => { if (s[3]) c[j] = [s[0] / s[3], s[1] / s[3], s[2] / s[3]]; });
    }
    return c;
  }

  /** 自動検出。返り値は比率: { cx, w, top, bot }（cx,w は画像幅基準、top,bot は高さ基準） */
  function detect(src) {
    const cv = toCanvas(src, 560);
    const W = cv.width, H = cv.height;
    const px = cv.getContext('2d').getImageData(0, 0, W, H).data;

    // 背景サンプル：上端・左右の帯・下端
    const smp = [];
    const push = (x, y) => { const i = (y * W + x) * 4; smp.push(px[i], px[i + 1], px[i + 2]); };
    for (let y = 0; y < H; y += 3) for (let x = 0; x < W; x += 3) {
      if (y < H * 0.1 || y > H * 0.95 || x < W * 0.12 || x > W * 0.88) push(x, y);
    }
    const cents = kmeans(smp, 6, 8);
    const dist = new Float32Array(W * H);
    for (let i = 0, p = 0; i < W * H; i++, p += 4) {
      let bd = 1e9;
      for (const c of cents) {
        const dr = px[p] - c[0], dg = px[p + 1] - c[1], db = px[p + 2] - c[2];
        const d = dr * dr + dg * dg + db * db;
        if (d < bd) bd = d;
      }
      dist[i] = Math.sqrt(bd);
    }
    // しきい値：背景サンプルの距離分布の上位から
    const bdists = [];
    for (let y = 0; y < H; y += 2) for (let x = 0; x < W; x += 2) {
      if (y < H * 0.1 || x < W * 0.1 || x > W * 0.9) bdists.push(dist[y * W + x]);
    }
    bdists.sort((a, b) => a - b);
    const T = Math.max(24, bdists[Math.floor(bdists.length * 0.985)] * 1.15);

    let fg = new Uint8Array(W * H);
    for (let i = 0; i < W * H; i++) fg[i] = dist[i] > T ? 1 : 0;
    fg = morph(morph(fg, W, H, 2, true), W, H, 2, false);  // close
    fg = morph(morph(fg, W, H, 1, false), W, H, 1, true);  // open

    // 中央寄りで大きい連結成分を選ぶ
    const label = new Int32Array(W * H).fill(-1);
    let best = null;
    const stack = [];
    for (let s = 0; s < W * H; s++) {
      if (!fg[s] || label[s] >= 0) continue;
      const id = s; let area = 0, sx = 0, minX = W, maxX = 0, minY = H, maxY = 0;
      stack.push(s); label[s] = id;
      while (stack.length) {
        const q = stack.pop(); const x = q % W, y = (q / W) | 0;
        area++; sx += x;
        if (x < minX) minX = x; if (x > maxX) maxX = x; if (y < minY) minY = y; if (y > maxY) maxY = y;
        const nb = [q - 1, q + 1, q - W, q + W];
        for (let k = 0; k < 4; k++) {
          const r = nb[k];
          if (r < 0 || r >= W * H || label[r] >= 0 || !fg[r]) continue;
          if ((k === 0 && x === 0) || (k === 1 && x === W - 1)) continue;
          label[r] = id; stack.push(r);
        }
      }
      const cxN = sx / area / W;
      const score = area * Math.max(0.05, 1 - Math.abs(cxN - 0.5) * 2.2);
      if (!best || score > best.score) best = { id, score, minX, maxX, minY, maxY };
    }
    if (!best) return fallback();

    // 行ごとの左右端
    const rows = [];
    for (let y = best.minY; y <= best.maxY; y++) {
      let l = -1, r = -1;
      for (let x = best.minX; x <= best.maxX; x++) if (label[y * W + x] === best.id) { if (l < 0) l = x; r = x; }
      rows.push({ y, l, r, w: l < 0 ? 0 : r - l + 1 });
    }
    const h = best.maxY - best.minY + 1;
    const mid = rows.filter((r) => r.y > best.minY + h * 0.35 && r.y < best.minY + h * 0.75 && r.w > 0);
    if (!mid.length) return fallback();
    const med = (a) => { const s = a.slice().sort((p, q) => p - q); return s[Math.floor(s.length / 2)]; };
    let bw = med(mid.map((r) => r.w));
    let cx = med(mid.map((r) => (r.l + r.r) / 2));

    // 缶の左右の輪郭（縦に長く続くエッジ）で幅を補正。ラベルが背景色に近い場合の欠けを防ぐ
    const y0 = mid[0].y, y1 = mid[mid.length - 1].y;
    const colScore = (x) => {
      let s = 0;
      for (let y = y0; y <= y1; y += 2) {
        const i = (y * W + x) * 4, j = i + 8; // 2px 横の差
        s += Math.abs(px[i] - px[j]) + Math.abs(px[i + 1] - px[j + 1]) + Math.abs(px[i + 2] - px[j + 2]);
      }
      return s;
    };
    const argmax = (a, b) => { let bx = -1, bs = -1; for (let x = Math.max(1, a | 0); x <= Math.min(W - 3, b | 0); x++) { const v = colScore(x); if (v > bs) { bs = v; bx = x; } } return bx; };
    const L = argmax(cx - bw * 0.72, cx - bw * 0.4) + 1;
    const R = argmax(cx + bw * 0.4 - 2, cx + bw * 0.72 - 2) + 1;
    if (L > 0 && R > L && (R - L) > bw * 0.92 && (R - L) < bw * 1.3) { bw = R - L; cx = (L + R) / 2; }

    // 上端：プルタブを除き、幅が十分ある最初の行
    let top = best.minY;
    for (const r of rows) { if (r.w >= bw * 0.55) { top = r.y; break; } }

    // 下端：棚に落ちた影を除くため、中央帯が無彩色（アルミの底）の最下行
    let bot = best.maxY;
    const limit = top + (best.maxY - top) * 0.75;
    for (let y = best.maxY; y > limit; y--) {
      let n = 0, ok = 0;
      for (let x = Math.round(cx - bw * 0.3); x <= cx + bw * 0.3; x++) {
        const i = (y * W + x) * 4;
        const mx = Math.max(px[i], px[i + 1], px[i + 2]), mn = Math.min(px[i], px[i + 1], px[i + 2]);
        const sat = mx ? (mx - mn) / mx : 0;
        n++; if (sat < 0.22 || mx < 55) ok++;
      }
      if (ok / n > 0.5) { bot = y + 1; break; }
    }
    return { cx: cx / W, w: bw / W, top: top / H, bot: bot / H, auto: true };
  }

  function fallback() { return { cx: 0.5, w: 0.2, top: 0.3, bot: 0.8, auto: false }; }

  function morph(src, W, H, r, dilate) {
    const out = new Uint8Array(W * H);
    const tmp = new Uint8Array(W * H);
    for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
      let v = dilate ? 0 : 1;
      for (let k = -r; k <= r; k++) {
        const xx = Math.min(W - 1, Math.max(0, x + k)); const s = src[y * W + xx];
        if (dilate ? s : !s) { v = dilate ? 1 : 0; break; }
      }
      tmp[y * W + x] = v;
    }
    for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
      let v = dilate ? 0 : 1;
      for (let k = -r; k <= r; k++) {
        const yy = Math.min(H - 1, Math.max(0, y + k)); const s = tmp[yy * W + x];
        if (dilate ? s : !s) { v = dilate ? 1 : 0; break; }
      }
      out[y * W + x] = v;
    }
    return out;
  }

  /** 画像ピクセル座標での缶シルエット */
  function geom(p, iw, ih) {
    const w = p.w * iw, cx = p.cx * iw, top = p.top * ih, bot = p.bot * ih;
    return { cx, w, top, bot, L: cx - w / 2, R: cx + w / 2 };
  }
  function silhouette(ctx, g, inset = 0) {
    const w = g.w - inset * 2, cx = g.cx, top = g.top + inset, bot = g.bot - inset;
    const L = cx - w / 2, R = cx + w / 2;
    const ryT = SHAPE.ryTop * g.w, ryB = SHAPE.ryBot * g.w;
    const nw = SHAPE.neckW * w / 2, neckY = top + ryT + SHAPE.neckH * g.w;
    const yb = bot - ryB - SHAPE.lift * g.w, bw = SHAPE.baseW * w / 2, round = SHAPE.round * g.w;
    ctx.beginPath();
    ctx.moveTo(cx - nw, top + ryT);
    ctx.ellipse(cx, top + ryT, nw, ryT, 0, Math.PI, Math.PI * 2);
    ctx.bezierCurveTo(cx + nw, top + ryT + (neckY - top - ryT) * 0.45, R, neckY - (neckY - top - ryT) * 0.4, R, neckY);
    ctx.lineTo(R, yb - round);
    ctx.quadraticCurveTo(R, yb, cx + bw, yb);
    ctx.ellipse(cx, yb, bw, ryB, 0, 0, Math.PI);
    ctx.quadraticCurveTo(L, yb, L, yb - round);
    ctx.lineTo(L, neckY);
    ctx.bezierCurveTo(L, neckY - (neckY - top - ryT) * 0.4, cx - nw, top + ryT + (neckY - top - ryT) * 0.45, cx - nw, top + ryT);
    ctx.closePath();
  }

  /* ---------- 中央の被写体（缶）の検出：背景が複雑な写真向け ----------
   * 画面中央の色の分布を「缶」、画面の縁の色の分布を「背景」として覚え、缶らしい色の領域のうち
   * 中央につながる部分を取り出す。缶の形（縦長の円柱）に当てはめ、数回くり返して精度を上げる。 */
  const HB = 16, SB = 6, VB = 5, NB = HB * SB * VB;
  function binOf(r, g, b) {
    const mx = Math.max(r, g, b), mn = Math.min(r, g, b), d = mx - mn;
    let hh = 0;
    if (d > 0) { hh = mx === r ? ((g - b) / d) % 6 : mx === g ? (b - r) / d + 2 : (r - g) / d + 4; hh *= 60; if (hh < 0) hh += 360; }
    const sv = mx ? d / mx : 0;
    return ((Math.min(HB - 1, (hh / 360 * HB) | 0) * SB + Math.min(SB - 1, (sv * SB) | 0)) * VB) + Math.min(VB - 1, (mx / 256 * VB) | 0);
  }
  function detectCenter(src) {
    const cv = toCanvas(src, 520), W = cv.width, H = cv.height;
    const d = cv.getContext('2d', { willReadFrequently: true }).getImageData(0, 0, W, H).data;
    const idx = new Uint16Array(W * H);
    for (let i = 0, p = 0; i < W * H; i++, p += 4) idx[i] = binOf(d[p], d[p + 1], d[p + 2]);
    let box = null;   // { cx, w, top, bot }（ピクセル）
    let comp = null;
    for (let it = 0; it < 3; it++) {
      const fh = new Float32Array(NB).fill(0.5), bh = new Float32Array(NB).fill(0.5);
      for (let y = 0; y < H; y += 2) for (let x = 0; x < W; x += 2) {
        const b = idx[y * W + x], border = x < W * 0.07 || x > W * 0.93 || y < H * 0.05 || y > H * 0.97;
        if (!box) {
          if (Math.abs(x - W / 2) < W * 0.07 && y > H * 0.38 && y < H * 0.68) fh[b] += 1;
          else if (border) bh[b] += 1;
        } else {
          const ax = Math.abs(x - box.cx), ch = box.bot - box.top;
          if (ax < box.w * 0.36 && y > box.top + ch * 0.12 && y < box.top + ch * 0.92) fh[b] += 1;
          else if (border || (ax > box.w * 0.66 && ax < box.w * 1.8 && y > box.top - ch * 0.1 && y < box.bot + ch * 0.15)) bh[b] += 1;
        }
      }
      let tf = 0, tb = 0; for (let i = 0; i < NB; i++) { tf += fh[i]; tb += bh[i]; }
      const pr = new Float32Array(NB); for (let i = 0; i < NB; i++) { const a = fh[i] / tf, b = bh[i] / tb; pr[i] = a / (a + b); }
      // 確率マップをならす（横→縦の箱ぼかし）
      const P = new Float32Array(W * H), Q = new Float32Array(W * H), R = 3;
      for (let i = 0; i < W * H; i++) P[i] = pr[idx[i]];
      for (let y = 0; y < H; y++) { let acc = 0; for (let x = -R; x < W + R; x++) { if (x + R < W) acc += P[y * W + Math.min(W - 1, x + R)]; if (x - R - 1 >= 0) acc -= P[y * W + x - R - 1]; if (x >= 0 && x < W) Q[y * W + x] = acc / (2 * R + 1); } }
      for (let x = 0; x < W; x++) { let acc = 0; for (let y = -R; y < H + R; y++) { if (y + R < H) acc += Q[Math.min(H - 1, y + R) * W + x]; if (y - R - 1 >= 0) acc -= Q[(y - R - 1) * W + x]; if (y >= 0 && y < H) P[y * W + x] = acc / (2 * R + 1); } }
      // 中央につながる「缶らしい」領域
      const m = new Uint8Array(W * H); for (let i = 0; i < W * H; i++) m[i] = P[i] > 0.5 ? 1 : 0;
      let seed = -1, bd = 1e9;
      const scx = box ? box.cx : W / 2, scy = box ? (box.top + box.bot) / 2 : H * 0.55;
      for (let y = Math.round(scy - H * 0.12); y < scy + H * 0.12; y += 2) for (let x = Math.round(scx - W * 0.1); x < scx + W * 0.1; x += 2) {
        if (x < 0 || y < 0 || x >= W || y >= H || !m[y * W + x]) continue;
        const dd = (x - scx) ** 2 + (y - scy) ** 2; if (dd < bd) { bd = dd; seed = y * W + x; }
      }
      if (seed < 0) break;
      comp = new Uint8Array(W * H); const st = [seed]; comp[seed] = 1;
      while (st.length) {
        const q = st.pop(), x = q % W, y = (q / W) | 0;
        if (x > 0 && m[q - 1] && !comp[q - 1]) { comp[q - 1] = 1; st.push(q - 1); }
        if (x < W - 1 && m[q + 1] && !comp[q + 1]) { comp[q + 1] = 1; st.push(q + 1); }
        if (y > 0 && m[q - W] && !comp[q - W]) { comp[q - W] = 1; st.push(q - W); }
        if (y < H - 1 && m[q + W] && !comp[q + W]) { comp[q + W] = 1; st.push(q + W); }
      }
      // 行ごとの幅 → 胴の幅と中心 → 上下端
      const rows = [];
      for (let y = 0; y < H; y++) { let l = -1, r = -1; for (let x = 0; x < W; x++) if (comp[y * W + x]) { if (l < 0) l = x; r = x; } if (l >= 0) rows.push([y, l, r]); }
      if (rows.length < 20) break;
      const y0 = rows[0][0], y1 = rows[rows.length - 1][0], hgt = y1 - y0;
      const mid = rows.filter((r) => r[0] > y0 + hgt * 0.3 && r[0] < y0 + hgt * 0.75);
      if (!mid.length) break;
      const med = (a) => { const s2 = a.slice().sort((p, q) => p - q); return s2[s2.length >> 1]; };
      const w = med(mid.map((r) => r[2] - r[1] + 1)), cx = med(mid.map((r) => (r[1] + r[2]) / 2));
      const ok = rows.filter((r) => r[2] - r[1] + 1 >= w * 0.6 && Math.abs((r[1] + r[2]) / 2 - cx) < w * 0.25);
      if (!ok.length) break;
      box = { cx, w, top: ok[0][0], bot: ok[ok.length - 1][0] + 1 };
    }
    if (!box) return null;
    return { cx: box.cx / W, w: box.w / W, top: box.top / H, bot: box.bot / H, auto: true, by: 'center' };
  }

  /** 結果が缶として自然か（縦横比・大きさ・位置） */
  function plausible(p, iw, ih) {
    if (!p) return false;
    const asp = p.w * iw / ((p.bot - p.top) * ih);
    return asp > 0.33 && asp < 0.72 && p.w > 0.06 && p.w < 0.92 && (p.bot - p.top) > 0.12 && Math.abs(p.cx - 0.5) < 0.32;
  }
  /** 縁の強さ（缶の左右の縦の輪郭が、胴の上・中・下で続いているか）で候補を比べる */
  function edgeScore(src, p) {
    const cv = toCanvas(src, 520), W = cv.width, H = cv.height;
    const d = cv.getContext('2d', { willReadFrequently: true }).getImageData(0, 0, W, H).data;
    const L = (x, y) => { const i = (y * W + x) * 4; return d[i] * 0.3 + d[i + 1] * 0.59 + d[i + 2] * 0.11; };
    const g = geom(p, W, H); let sc = 0;
    for (const [a, b] of [[0.25, 0.45], [0.45, 0.65], [0.65, 0.85]]) {
      let best = 0;
      for (const ex of [g.L, g.R]) {
        let m = 0;
        for (let dx = -3; dx <= 3; dx++) {
          const x = Math.round(ex + dx); if (x < 2 || x > W - 3) continue;
          let t = 0, n = 0; for (let y = Math.round(g.top + (g.bot - g.top) * a); y < g.top + (g.bot - g.top) * b; y += 2) { t += Math.abs(L(x + 2, y) - L(x - 2, y)); n++; }
          m = Math.max(m, n ? t / n : 0);
        }
        best += m;
      }
      sc += Math.min(best, 400);
    }
    return sc;
  }
  /** 総合：無地の壁向けの検出と、中央の被写体の検出を両方試し、缶らしい方を採る。どちらもだめなら中央に枠 */
  function detectBest(src) {
    const iw = src.naturalWidth || src.width, ih = src.naturalHeight || src.height;
    const cands = [];
    try { const a = detect(src); if (a.auto && plausible(a, iw, ih)) cands.push(a); } catch (e) { /* ignore */ }
    try { const b = detectCenter(src); if (plausible(b, iw, ih)) cands.push(b); } catch (e) { /* ignore */ }
    if (!cands.length) return { ...centerGuess(iw, ih), auto: false };
    if (cands.length === 1) return cands[0];
    // 白い缶×白い壁などでは、中央の検出がラベルの絵柄だけを拾って小さくなりがち。
    // 両方が缶らしいときは、縁がはっきりしている限り大きい方（缶全体）を採る
    const sc = cands.map((c) => ({ c, s: edgeScore(src, c), a: c.w * (c.bot - c.top) })).sort((x, y) => y.a - x.a);
    const big = sc[0].c, small = sc[1].c;
    const inside = Math.abs(small.cx - big.cx) < big.w / 2 && small.top >= big.top - 0.02 && small.bot <= big.bot + 0.02;
    if (inside) return big;                         // 小さい方が大きい方の中に収まる＝ラベルの一部だけを拾った
    return sc[0].s >= sc[1].s * 0.6 ? big : small;
  }
  /** どうしても見つからないとき：中央に 350ml 缶の比率の枠 */
  function centerGuess(iw, ih) {
    const hh = 0.5, w = hh * ih * 0.54 / iw;
    return { cx: 0.5, w: Math.min(0.6, w), top: 0.3, bot: 0.3 + hh, angle: 0 };
  }

  /* ---------- 傾き（STEP1-3-4） ----------
   * 缶の左右の輪郭（縦に長いエッジ）を行ごとに探し、直線を当てはめて中心軸の傾きを推定する。
   * 左右の傾きが一致しない（＝斜め撮影やパース）場合は自動補正しない（手動スライダーで調整）。
   * 返り値：度（時計回りが正。画像を -angle 回転すると軸が垂直になる） */
  function estimateTilt(src, p) {
    const sw = src.naturalWidth || src.width, sh = src.naturalHeight || src.height;
    const g0 = geom(p, sw, sh);
    const k = Math.min(1, 700 / (g0.bot - g0.top));
    const W = Math.round(sw * k), H = Math.round(sh * k);
    const cv = document.createElement('canvas'); cv.width = W; cv.height = H;
    const ctx = cv.getContext('2d', { willReadFrequently: true });
    ctx.drawImage(src, 0, 0, W, H);
    const d = ctx.getImageData(0, 0, W, H).data;
    const g = geom(p, W, H);
    const lum = (x, y) => { const i = (y * W + x) * 4; return d[i] * 0.3 + d[i + 1] * 0.59 + d[i + 2] * 0.11; };
    const win = Math.max(3, Math.round(g.w * 0.07));
    const fit = (side) => {
      const xs = [], ys = [];
      const x0 = side < 0 ? g.L : g.R;
      for (let y = Math.round(g.top + (g.bot - g.top) * 0.25); y < g.bot - (g.bot - g.top) * 0.12; y += 2) {
        let best = -1, bx = 0;
        for (let x = Math.max(2, Math.round(x0 - win)); x <= Math.min(W - 3, Math.round(x0 + win)); x++) {
          const v = Math.abs(lum(x + 1, y) + lum(x + 2, y) - lum(x - 1, y) - lum(x - 2, y));
          if (v > best) { best = v; bx = x; }
        }
        if (best > 40) { xs.push(bx); ys.push(y); }
      }
      if (xs.length < 12) return null;
      // 最小二乗 → 残差の大きい点を除いて再計算
      const ls = (X, Y) => {
        const n = X.length, my = Y.reduce((a, b) => a + b) / n, mx = X.reduce((a, b) => a + b) / n;
        let num = 0, den = 0;
        for (let i = 0; i < n; i++) { num += (Y[i] - my) * (X[i] - mx); den += (Y[i] - my) ** 2; }
        const a = den ? num / den : 0; return { a, b: mx - a * my };
      };
      let f = ls(xs, ys);
      const res = xs.map((x, i) => Math.abs(x - (f.a * ys[i] + f.b)));
      const thr = res.slice().sort((a, b) => a - b)[Math.floor(res.length * 0.7)] + 0.5;
      const X2 = [], Y2 = [];
      xs.forEach((x, i) => { if (res[i] <= thr) { X2.push(x); Y2.push(ys[i]); } });
      if (X2.length < 10) return null;
      f = ls(X2, Y2);
      return f.a;
    };
    const aL = fit(-1), aR = fit(1);
    if (aL == null || aR == null) return 0;
    const dL = Math.atan(aL) * 180 / Math.PI, dR = Math.atan(aR) * 180 / Math.PI;
    if (Math.abs(dL - dR) > 1.0) return 0;            // 左右が一致しない＝傾きではなく角度・パース
    const deg = (dL + dR) / 2;
    if (Math.abs(deg) < 0.35) return 0;               // 誤差の範囲
    if (Math.abs(deg) > 3) return 0;                   // 大きな値はラベル柄の誤検出が多い → 手動調整に任せる
    return -deg;
  }
  /** 推定 → 補正後に再推定して残差が小さくなる場合だけ採用（誤補正を防ぐ） */
  function autoTilt(src, p) {
    const a = estimateTilt(src, p);
    if (!a) return 0;
    const after = estimateTilt(rotated(src, p, a), p);
    return Math.abs(after) <= Math.abs(a) * 0.5 ? +a.toFixed(2) : 0;
  }

  /** 元画像を缶の中心で回転（angle 度）。傾きがなければ元画像をそのまま返す */
  function rotated(src, p, angle) {
    if (!angle) return src;
    const sw = src.naturalWidth || src.width, sh = src.naturalHeight || src.height;
    const g = geom(p, sw, sh);
    const cv = document.createElement('canvas'); cv.width = sw; cv.height = sh;
    const ctx = cv.getContext('2d');
    ctx.imageSmoothingQuality = 'high';
    ctx.translate(g.cx, (g.top + g.bot) / 2);
    ctx.rotate(-angle * Math.PI / 180);
    ctx.translate(-g.cx, -(g.top + g.bot) / 2);
    ctx.drawImage(src, 0, 0);
    return cv;
  }

  /* ---------- 透明余白の除去（STEP1-3-2） ----------
   * アルファから缶本体の外接矩形を求める。孤立ピクセルや薄いノイズは、行・列ごとの
   * 不透明画素数のしきい値で無視する。輪郭が欠けないよう 1px だけ余白を残す。 */
  function trimCanvas(cv, pad = 1) {
    const W = cv.width, H = cv.height;
    const d = cv.getContext('2d', { willReadFrequently: true }).getImageData(0, 0, W, H).data;
    const rows = new Uint32Array(H), cols = new Uint32Array(W);
    for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
      if (d[(y * W + x) * 4 + 3] > 40) { rows[y]++; cols[x]++; }
    }
    const rMin = Math.max(2, W * 0.03), cMin = Math.max(2, H * 0.03);
    let t = 0, b = H - 1, l = 0, r = W - 1;
    while (t < H && rows[t] < rMin) t++;
    while (b > t && rows[b] < rMin) b--;
    while (l < W && cols[l] < cMin) l++;
    while (r > l && cols[r] < cMin) r--;
    t = Math.max(0, t - pad); l = Math.max(0, l - pad); b = Math.min(H - 1, b + pad); r = Math.min(W - 1, r + pad);
    const nw = r - l + 1, nh = b - t + 1;
    if (nw < W * 0.3 || nh < H * 0.3) return { canvas: cv, box: [0, 0, W, H] };   // 異常時は何もしない
    if (nw === W && nh === H) return { canvas: cv, box: [0, 0, W, H] };
    const out = document.createElement('canvas'); out.width = nw; out.height = nh;
    out.getContext('2d').drawImage(cv, l, t, nw, nh, 0, 0, nw, nh);
    return { canvas: out, box: [l, t, nw, nh] };
  }

  /** 缶の規格（350ml 前後／500ml 前後）を縦横比から推定。表示の高さはこの規格で決める */
  const TALL_ASPECT = 0.455;
  function sizeClassOf(aspect) { return aspect < TALL_ASPECT ? 'tall' : 'regular'; }

  /** 切り抜き画像を生成。p.angle があれば傾きを補正してから切り抜く。返り値 { blob, aspect, sizeClass } */
  function renderCanvas(src, p, outH = 640) {
    const base = rotated(src, p, p.angle || 0);
    const iw = base.naturalWidth || base.width, ih = base.naturalHeight || base.height;
    const g = geom(p, iw, ih);
    const srcH = g.bot - g.top, srcW = g.w;
    const k = Math.min(outH / srcH, 1.5);
    const cv = document.createElement('canvas');
    cv.width = Math.round(srcW * k); cv.height = Math.round(srcH * k);
    const ctx = cv.getContext('2d');
    ctx.imageSmoothingQuality = 'high';
    ctx.drawImage(base, g.L, g.top, srcW, srcH, 0, 0, cv.width, cv.height);
    ctx.globalCompositeOperation = 'destination-in';
    ctx.save(); ctx.scale(k, k); ctx.translate(-g.L, -g.top);
    silhouette(ctx, g, SHAPE.inset * g.w);
    ctx.fill();
    ctx.restore();
    return trimCanvas(cv).canvas;
  }
  function render(src, p, outH = 640) {
    const cv = renderCanvas(src, p, outH);
    return new Promise((resolve) => {
      const type = supportsWebp() ? 'image/webp' : 'image/png';
      const aspect = cv.width / cv.height;
      cv.toBlob((b) => resolve({ blob: b, aspect, sizeClass: sizeClassOf(aspect), width: cv.width, height: cv.height }), type, 0.9);
    });
  }

  let _webp;
  function supportsWebp() {
    if (_webp === undefined) {
      try { const c = document.createElement('canvas'); c.width = c.height = 1; _webp = c.toDataURL('image/webp').startsWith('data:image/webp'); }
      catch (e) { _webp = false; }
    }
    return _webp;
  }

  /** 元画像の縮小保存用 */
  function downscale(src, maxSide = 1600, quality = 0.86) {
    const cv = toCanvas(src, maxSide);
    return new Promise((resolve) => cv.toBlob((b) => resolve(b), 'image/jpeg', quality));
  }

  NS.cutout = { detect, detectCenter, detectBest, plausible, render, renderCanvas, silhouette, geom, downscale, estimateTilt, autoTilt, rotated, trimCanvas, sizeClassOf, SHAPE };
})(window.CanShelf = window.CanShelf || {});

