/* spin360.js */
/* 360° 生成（ブラウザ内で完結。外部サービスには送らない）
 * 動画 → フレーム抽出 → 缶の追跡 → 正面付近を平らに展開 → 隣のコマとの回転角 → 1周で閉じる → ラベル1周分を合成
 * 各工程の所要時間を stats に記録する（デバッグ表示用）。 */
(function (NS) {
  'use strict';

  const STEP = 0.25;                 // 展開の角度分解能（度）
  const HALF = 30;                   // 各コマで展開する範囲 ±30°
  const NT = Math.round(2 * HALF / STEP) + 1;
  const K = 5.2;                     // 撮影距離（缶の半径の何倍か）の目安：遠近の補正に使う
  const V0 = 0.17, V1 = 0.96;        // 缶の高さのうち、ラベルとして使う範囲（上の肩・下の裾を除く）
  const now = () => performance.now();
  const sleep0 = () => new Promise((r) => setTimeout(r, 0));
  const clamp = (v, a, b) => Math.max(a, Math.min(b, v));

  /* ---------- 動画 ---------- */
  async function openVideo(file) {
    const v = document.createElement('video');
    v.muted = true; v.playsInline = true; v.setAttribute('playsinline', ''); v.preload = 'auto';
    v.src = URL.createObjectURL(file);
    await new Promise((res, rej) => {
      v.onloadedmetadata = res; v.onerror = () => rej(new Error('この動画は読み込めませんでした（形式に未対応の可能性）'));
      setTimeout(() => rej(new Error('動画の読み込みがタイムアウトしました')), 20000);
    });
    try { await v.play(); v.pause(); } catch (e) { /* iOS: 再生できなくてもシークは可能 */ }
    // ブラウザで録画した動画（webm など）は長さが「不明」になることがある。末尾まで飛ばすと長さが分かる
    if (!isFinite(v.duration)) {
      await new Promise((res) => {
        const done = () => { v.removeEventListener('durationchange', chk); res(); };
        const chk = () => { if (isFinite(v.duration)) done(); };
        v.addEventListener('durationchange', chk);
        v.currentTime = 1e7;
        setTimeout(done, 5000);
      });
      v.currentTime = 0;
    }
    return v;
  }
  function seek(v, t) {
    return new Promise((res) => {
      let done = false;
      const fin = () => { if (!done) { done = true; v.removeEventListener('seeked', fin); res(); } };
      v.addEventListener('seeked', fin);
      v.currentTime = Math.min(Math.max(0, t), Math.max(0, v.duration - 0.05));
      setTimeout(fin, 4000);
    });
  }
  function grab(v, maxH) {
    const k = Math.min(1, maxH / v.videoHeight);
    const cv = document.createElement('canvas');
    cv.width = Math.round(v.videoWidth * k); cv.height = Math.round(v.videoHeight * k);
    cv.getContext('2d', { willReadFrequently: true }).drawImage(v, 0, 0, cv.width, cv.height);
    return cv;
  }

  /** 最初のコマ（輪郭合わせ用）を取り出す */
  async function firstFrame(file) {
    const v = await openVideo(file);
    await seek(v, 0.05);
    const cv = grab(v, 1600);
    return { video: v, frame: cv, duration: v.duration, w: v.videoWidth, h: v.videoHeight };
  }

  /* ---------- 缶の追跡（前のコマの近くで、左右の縦の輪郭と上端を探す） ---------- */
  function grayHalf(d, W, H) {
    const w = W >> 1, h = H >> 1, g = new Float32Array(w * h);
    for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
      const i = ((y * 2) * W + x * 2) * 4;
      g[y * w + x] = d[i] * 0.3 + d[i + 1] * 0.59 + d[i + 2] * 0.11;
    }
    return { g, w, h };
  }
  /* 左右の縁の細い帯（缶の縁＋そのすぐ外の背景）を、前のコマから今のコマへ照合して追う。
   * 縁の付近は缶が回っても見た目がほとんど変わらないので、ラベルの絵柄に引っ張られにくい。 */
  function edgeMatch(Gp, Gc, ex, y0, y1, half, rx, ry) {
    const { w } = Gc; let best = { c: -2, dx: 0, dy: 0 };
    const xs = Math.round(ex) - half, xe = Math.round(ex) + half;
    for (let dy = -ry; dy <= ry; dy++) for (let dx = -rx; dx <= rx; dx++) {
      let sa = 0, sb = 0, saa = 0, sbb = 0, sab = 0, n = 0;
      for (let y = y0; y < y1; y += 2) {
        const yb = y + dy; if (yb < 0 || yb >= Gc.h) continue;
        for (let x = xs; x <= xe; x++) {
          const xb = x + dx; if (x < 0 || xb < 0 || x >= w || xb >= w) continue;
          const a = Gp.g[y * w + x], b = Gc.g[yb * w + xb];
          sa += a; sb += b; saa += a * a; sbb += b * b; sab += a * b; n++;
        }
      }
      if (n < 30) continue;
      const c = (sab - sa * sb / n) / Math.sqrt((saa - sa * sa / n) * (sbb - sb * sb / n) + 1e-6);
      if (c > best.c) best = { c, dx, dy };
    }
    return best;
  }
  function edgeProfile(G, top, ch) {
    const { g, w, h } = G;
    const bands = [[0.22, 0.42], [0.45, 0.65], [0.68, 0.88]].map(([a, b]) => {
      const y0 = clamp(Math.round(top + ch * a), 1, h - 2), y1 = clamp(Math.round(top + ch * b), y0 + 2, h - 2);
      const pr = new Float32Array(w); let n = 0;
      for (let y = y0; y < y1; y += 2) { const r = y * w; n++; for (let x = 1; x < w - 1; x++) pr[x] += Math.abs(g[r + x + 1] - g[r + x - 1]); }
      let m = 0; for (let x = 0; x < w; x++) { pr[x] /= n; m += pr[x]; }
      m /= w; for (let x = 0; x < w; x++) pr[x] /= (m + 1e-3);
      return pr;
    });
    const out = new Float32Array(w);
    for (let x = 0; x < w; x++) out[x] = Math.min(bands[0][x], bands[1][x], bands[2][x]);
    return out;
  }
  /* 缶の追跡：最初のコマで「枠の内側（缶）」と「外側（背景）」の色の分布を覚え、
   * 各コマで缶らしい色が続く左右の境目を探す。色の分布は缶が回るのに合わせて少しずつ更新する。
   * （縁のエッジで追う方法はラベルの絵柄に、背景の動きで追う方法は視差に引っ張られたため、この方式にした） */
  const HB = 16, SB = 6, VB = 4, NB = HB * SB * VB;
  function binOf(r, g, b) {
    const mx = Math.max(r, g, b), mn = Math.min(r, g, b), d = mx - mn;
    let hh = 0;
    if (d > 0) { hh = mx === r ? ((g - b) / d) % 6 : mx === g ? (b - r) / d + 2 : (r - g) / d + 4; hh *= 60; if (hh < 0) hh += 360; }
    const sv = mx ? d / mx : 0;
    return ((Math.min(HB - 1, (hh / 360 * HB) | 0) * SB + Math.min(SB - 1, (sv * SB) | 0)) * VB) + Math.min(VB - 1, (mx / 256 * VB) | 0);
  }
  function makeTracker(p0) {
    let fg = null, bg = null, labelTop0 = null;
    return function track(d, W, H, prev) {
      const s = 0.5, w = W >> 1, h = H >> 1;
      const cx = prev.cx * s, cw = prev.w * s, top = prev.top * s, ch = prev.h * s;
      const x0 = clamp(Math.round(cx - cw * 1.45), 0, w - 1), x1 = clamp(Math.round(cx + cw * 1.45), x0 + 1, w);
      const y0 = clamp(Math.round(top - ch * 0.05), 0, h - 1), y1 = clamp(Math.round(top + ch * 1.08), y0 + 1, h);
      const RW = x1 - x0, RH = y1 - y0, idx = new Uint16Array(RW * RH);
      const fh = new Float32Array(NB), bh = new Float32Array(NB);
      for (let y = y0; y < y1; y++) for (let x = x0; x < x1; x++) {
        const i = ((y * 2) * W + x * 2) * 4, b = binOf(d[i], d[i + 1], d[i + 2]);
        idx[(y - y0) * RW + (x - x0)] = b;
        const ax = Math.abs(x - cx);
        if (y > top + ch * 0.15 && y < top + ch * 0.92) {
          if (ax < cw * 0.38) fh[b]++; else if (ax > cw * 0.62 && ax < cw * 1.4) bh[b]++;
        }
      }
      const norm = (a) => { let t = 0; for (const v of a) t += v; return t || 1; };
      if (!fg) { fg = fh; bg = bh; }
      else {
        const kf = norm(fg) / norm(fh), kb = norm(bg) / norm(bh);
        for (let i = 0; i < NB; i++) { fg[i] = 0.85 * fg[i] + 0.15 * fh[i] * kf; bg[i] = 0.85 * bg[i] + 0.15 * bh[i] * kb; }
      }
      const tf = norm(fg), tb = norm(bg), pr = new Float32Array(NB);
      for (let i = 0; i < NB; i++) { const a = fg[i] / tf, b = bg[i] / tb; pr[i] = a / (a + b + 1e-6); }
      // 列ごとの「缶らしさ」（胴の行）
      const col = new Float32Array(RW), yA = Math.round(top + ch * 0.2) - y0, yB = Math.round(top + ch * 0.9) - y0;
      for (let y = Math.max(0, yA); y < Math.min(RH, yB); y++) for (let x = 0; x < RW; x++) col[x] += pr[idx[y * RW + x]];
      const nr = Math.max(1, Math.min(RH, yB) - Math.max(0, yA)); for (let x = 0; x < RW; x++) col[x] /= nr;
      const cs = new Float32Array(RW + 1); for (let x = 0; x < RW; x++) cs[x + 1] = cs[x] + col[x];
      const mean = (a, b) => { a = clamp(Math.round(a), 0, RW); b = clamp(Math.round(b), 0, RW); return b > a ? (cs[b] - cs[a]) / (b - a) : 0; };
      let best = -9, bc = cx, bw = cw;
      for (let c = cx - 12; c <= cx + 12; c += 1) for (let k = -5; k <= 5; k++) {
        const ww = cw * (1 + k * 0.01), L = c - ww / 2 - x0, R = c + ww / 2 - x0;
        if (L < 5 || R > RW - 5) continue;
        const sc = mean(L, R) - 0.5 * (mean(L - 5, L) + mean(R, R + 5)) - Math.abs(c - cx) / 12 * 0.02;
        if (sc > best) { best = sc; bc = c; bw = ww; }
      }
      // 境目を「缶らしさが半分になる位置」で決め直す
      const lo = 0.5 * (mean(bc - bw / 2 - x0 - 5, bc - bw / 2 - x0) + mean(bc + bw / 2 - x0, bc + bw / 2 - x0 + 5));
      const hi = mean(bc - bw * 0.3 - x0, bc + bw * 0.3 - x0), th = (lo + hi) / 2;
      const sm = (x) => mean(x - 2, x + 3);
      let L = bc - bw * 0.3 - x0; while (L > bc - bw * 0.62 - x0 && sm(L) > th) L--;
      let R = bc + bw * 0.3 - x0; while (R < bc + bw * 0.62 - x0 && sm(R) > th) R++;
      const nw = clamp(R - L, cw * 0.97, cw * 1.03), ncx = ((L + R) / 2 + x0) * 0.5 + bc * 0.5;
      // 上下：ラベルが始まる行（缶らしさが高くなる行）の動きを追う
      const cxL = Math.round(ncx - nw * 0.3) - x0, cxR = Math.round(ncx + nw * 0.3) - x0;
      const rowv = (y) => { let t = 0; for (let x = cxL; x < cxR; x++) t += pr[idx[y * RW + x]]; return t / Math.max(1, cxR - cxL); };
      let lt = Math.round(top + ch * 0.3) - y0; while (lt > 1 && rowv(lt) > th) lt--;
      if (labelTop0 === null) labelTop0 = lt + y0 - top;
      const measTop = lt + y0 - labelTop0;
      const ntop = top + clamp(measTop - top, -3, 3) * 0.5;
      return { cx: ncx / s, w: nw / s, top: ntop / s, h: ch * nw / cw / s };
    };
  }

  /* ---------- 展開：缶の正面付近 ±30° を平らな帯にする ---------- */
  const PM = 1 / Math.sqrt(K * K - 1);
  const PX = new Float32Array(NT), CS = new Float32Array(NT);
  for (let j = 0; j < NT; j++) { const t = (-HALF + j * STEP) * Math.PI / 180; PX[j] = Math.sin(t) / (K - Math.cos(t)) / PM; CS[j] = Math.cos(t); }
  function unwrap(d, W, H, p, HT) {
    const out = new Uint8ClampedArray(HT * NT * 3), r = p.w / 2;
    for (let i = 0; i < HT; i++) {
      const v = V0 + (V1 - V0) * i / (HT - 1);
      const yb = p.top + p.h * v, eb = r * (0.10 + 0.07 * v);      // 手前ほど下に膨らむ楕円
      for (let j = 0; j < NT; j++) {
        const x = p.cx + r * PX[j], y = yb + eb * (CS[j] - 1);
        const xi = Math.floor(x), yi = Math.floor(y), fx = x - xi, fy = y - yi;
        const o = (i * NT + j) * 3;
        if (xi < 0 || yi < 0 || xi >= W - 1 || yi >= H - 1) continue;
        const a = (yi * W + xi) * 4, b = a + 4, c = a + W * 4, e = c + 4;
        for (let k = 0; k < 3; k++) {
          out[o + k] = (d[a + k] * (1 - fx) + d[b + k] * fx) * (1 - fy) + (d[c + k] * (1 - fx) + d[e + k] * fx) * fy;
        }
      }
    }
    return out;
  }

  /* ---------- 回転角：隣のコマの帯どうしを照合 ---------- */
  function featOf(st, HT) {
    // 半分の解像度の輝度 → 縦横の勾配
    const w = NT >> 1, h = HT >> 1, g = new Float32Array(w * h);
    for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
      const o = ((y * 2) * NT + x * 2) * 3; g[y * w + x] = st[o] * 0.3 + st[o + 1] * 0.59 + st[o + 2] * 0.11;
    }
    const b = new Float32Array(w * h);
    for (let y = 1; y < h - 1; y++) for (let x = 1; x < w - 1; x++) {
      const i = y * w + x; b[i] = (g[i] * 4 + g[i - 1] + g[i + 1] + g[i - w] + g[i + w]) / 8;
    }
    const fx = new Float32Array(w * h), fy = new Float32Array(w * h);
    for (let y = 2; y < h - 2; y++) for (let x = 2; x < w - 2; x++) {
      const i = y * w + x; fx[i] = b[i + 1] - b[i - 1]; fy[i] = b[i + w] - b[i - w];
    }
    return { fx, fy, w, h };
  }
  function ncc(A, B, dd, dy, win, rowStep) {
    // A の中央 ±win 列と、B の (中央+dd) 列・dy 行ずれを比較
    const { w, h } = A, c = w >> 1, yA = Math.round(h * 0.14), yB = Math.round(h * 0.96);
    let sa = 0, sb = 0, saa = 0, sbb = 0, sab = 0, n = 0;
    for (let y = yA; y < yB; y += rowStep) {
      const yb = y + dy; if (yb < 1 || yb >= h - 1) continue;
      for (let x = c - win; x <= c + win; x++) {
        const xb = x + dd; if (xb < 1 || xb >= w - 1) continue;
        const ia = y * w + x, ib = yb * w + xb;
        for (let ch = 0; ch < 2; ch++) {
          const a = ch ? A.fy[ia] : A.fx[ia], b = ch ? B.fy[ib] : B.fx[ib];
          sa += a; sb += b; saa += a * a; sbb += b * b; sab += a * b; n++;
        }
      }
    }
    if (n < 50) return -1;
    const cov = sab - sa * sb / n, va = saa - sa * sa / n, vb = sbb - sb * sb / n;
    return cov / Math.sqrt(va * vb + 1e-6);
  }
  function matchPair(A, B, maxDeg, dyR, pred) {
    const unit = STEP * 2;                         // 半分解像度の1列 = 0.5°
    const win = Math.round(16 / unit), maxd = Math.round(maxDeg / unit);
    let best = { c: -2, dd: 0, dy: 0 };
    for (let dd = -maxd; dd <= maxd; dd++) {
      let c = ncc(A, B, dd, 0, win, 3);
      // 直前の回転速度から大きく外れる候補は少し不利にする（模様のくり返しによる誤一致を防ぐ）
      if (pred !== undefined) c -= Math.min(0.15, Math.abs(dd * unit - pred) / 60);
      if (c > best.c) best = { c, dd, dy: 0 };
    }
    const c0 = best.dd;
    for (let dd = c0 - 1; dd <= c0 + 1; dd++) for (let dy = -dyR; dy <= dyR; dy++) {
      const c = ncc(A, B, dd, dy, win, 2); if (c > best.c) best = { c, dd, dy };
    }
    return { ncc: best.c, deg: best.dd * unit, dy: best.dy * 2 };
  }

  /* ---------- 全体 ---------- */
  async function generate(src, p0, opts = {}) {
    const onProgress = opts.onProgress || (() => {});
    const stats = { t: {}, frames: 0 };
    const T0 = now();
    const { video: v, duration } = src;

    // 1) 抽出＋追跡＋展開（コマごとに処理して、元のコマは捨てる＝メモリ節約）
    let p = null, HT = 0, tracker = null;
    const strips = [], tracks = [];
    let tExtract = 0, tTrack = 0, tUnwrap = 0, N = 0;
    const handle = (cv) => {
      let t = now();
      const W = cv.width, H = cv.height;
      const d = cv.getContext('2d', { willReadFrequently: true }).getImageData(0, 0, W, H).data;
      tExtract += now() - t; t = now();
      if (!p) {
        const g = NS.cutout.geom(p0, W, H);
        p = { cx: g.cx, w: g.w, top: g.top, h: g.bot - g.top };
        HT = clamp(Math.round(p.h * (V1 - V0)), 240, 900);
        tracker = makeTracker(p); tracker(d, W, H, p);   // 色の分布を覚える
      } else p = tracker(d, W, H, p);
      tracks.push({ ...p });
      tTrack += now() - t; t = now();
      strips.push(unwrap(d, W, H, p, HT));
      tUnwrap += now() - t; N++;
    };
    const maxH = 1280, want = clamp(Math.round(duration * 6), 40, 90), dt = duration / want;
    let method = 'seek';
    if ('requestVideoFrameCallback' in HTMLVideoElement.prototype) {
      // 再生しながら取り込む（シークより速い）。処理が追いつかないコマは飛ばす
      try {
        await seek(v, 0); v.playbackRate = 2;
        await new Promise((resolve, reject) => {
          let next = 0, done = false;
          const finish = () => { if (!done) { done = true; v.pause(); resolve(); } };
          const cb = (_, meta) => {
            if (done) return;
            if (v.ended || meta.mediaTime >= duration - 0.05) { finish(); return; }
            if (meta.mediaTime >= next) {
              // 処理中は再生を止める（コマの間隔をそろえ、取りこぼしを防ぐ）
              v.pause();
              const t = now(); const cv = grab(v, maxH); tExtract += now() - t;
              handle(cv); next = meta.mediaTime + dt;
              onProgress('frames', Math.min(1, meta.mediaTime / duration));
              v.requestVideoFrameCallback(cb);
              v.play().catch(finish);
              return;
            }
            v.requestVideoFrameCallback(cb);
          };
          v.onended = finish;
          v.requestVideoFrameCallback(cb);
          v.play().catch(reject);
          setTimeout(finish, (duration / v.playbackRate) * 1000 * 4 + 8000);
        });
        method = 'play';
        if (N < 24) throw new Error('few frames');
      } catch (e) { strips.length = 0; tracks.length = 0; p = null; tracker = null; N = 0; method = 'seek'; }
    }
    if (method === 'seek') {
      for (let k = 0; k < want; k++) {
        const t = now(); await seek(v, 0.05 + (duration - 0.15) * k / (want - 1)); const cv = grab(v, maxH); tExtract += now() - t;
        handle(cv); onProgress('frames', (k + 1) / want);
        if (k % 4 === 3) await sleep0();
      }
    }
    stats.method = method;
    stats.frames = N; stats.t.extract = tExtract; stats.t.track = tTrack; stats.t.unwrap = tUnwrap;

    // 2) 回転角
    let t = now();
    const F = strips.map((s) => featOf(s, HT));
    const steps = [];
    for (let k = 0; k < N - 1; k++) {
      const recent = steps.slice(-3).filter((s) => s.ncc > 0.4).map((s) => s.deg);
      const pred = recent.length ? median(recent) : undefined;
      const m = matchPair(F[k], F[k + 1], 24, 4, pred);
      m.ncc = ncc(F[k], F[k + 1], Math.round(m.deg / (STEP * 2)), m.dy / 2, Math.round(16 / (STEP * 2)), 2);  // 罰則なしの一致度を記録
      steps.push(m);
      if (k % 6 === 5) { onProgress('align', (k + 1) / (N - 1)); await sleep0(); }
    }
    // 一致度の低い区間（つかみ直し・ブレ）は、前後の回転速度で補う
    const good = (q) => q.ncc >= 0.35;
    steps.forEach((q, k) => {
      if (good(q)) return;
      const nb = steps.slice(Math.max(0, k - 3), k + 4).filter((x, i) => good(x) && x !== q).map((x) => x.deg);
      if (nb.length) { q.deg = median(nb); q.dy = 0; q.filled = true; }
    });
    const cum = [0]; const dys = [0];
    steps.forEach((s, k) => { cum.push(cum[k] + s.deg); dys.push(dys[k] + s.dy); });
    // 回し始め（4° 以上動いた最初のコマ）
    let k0 = 0;
    for (let k = 0; k < N - 4; k++) {
      const s3 = steps.slice(k, k + 3);
      if (s3.every((q) => q.ncc > 0.5 && Math.abs(q.deg) >= 1.5) && Math.sign(s3[0].deg) === Math.sign(s3[1].deg) && Math.sign(s3[1].deg) === Math.sign(s3[2].deg)) { k0 = k; break; }
    }
    const dir = Math.sign(cum[N - 1] - cum[k0]) || -1;
    // 3) 1周で閉じる：回し始めのコマと、後半のコマを照合
    let loop = { c: -2, k: N - 1, deg: 0, dy: 0 };
    for (let k = Math.floor(k0 + (N - k0) * 0.6); k < N; k++) {
      if (Math.abs(cum[k] - cum[k0]) < 200) continue;
      const m = matchPair(F[k0], F[k], 30, 22);
      if (m.ncc > loop.c) loop = { c: m.ncc, k, deg: m.deg, dy: m.dy };
    }
    let kEnd = N - 1, scale = 1;
    if (loop.c > 0.3) {
      kEnd = loop.k;
      const trueTurn = dir * 360 - loop.deg;          // k0 → kEnd の本当の回転角
      const est = cum[kEnd] - cum[k0];
      scale = est ? trueTurn / est : 1;
      // 誤差は、自信のない区間ほど多く負担させて配る（一律に伸縮しない）
      const err = trueTurn - est, wts = [];
      for (let k = k0; k < kEnd; k++) { const q = steps[k]; wts.push(q.filled ? 25 : 1 / Math.max(0.2, q.ncc) ** 2); }
      const tw = wts.reduce((a, b) => a + b, 0) || 1;
      let acc2 = 0;
      for (let k = k0 + 1; k <= kEnd; k++) { acc2 += err * wts[k - 1 - k0] / tw; cum[k] += acc2; }
      for (let k = kEnd + 1; k < N; k++) cum[k] += acc2;
      scale = 1;
      // 上下のずれもループで閉じる
      const dyErr = (dys[kEnd] - dys[k0]) + loop.dy;
      for (let k = k0; k <= kEnd; k++) dys[k] -= dyErr * (k - k0) / Math.max(1, kEnd - k0);
    }
    const ang = cum.map((c) => (c - cum[k0]) * scale);
    stats.t.align = now() - t;
    stats.loopNcc = loop.c; stats.turn = Math.abs(ang[kEnd]); stats.scale = scale;
    stats.minStepNcc = Math.min(...steps.slice(k0, kEnd).map((s) => s.ncc));
    stats.used = kEnd - k0 + 1;
    NS.spin360.debug = { steps, tracks, k0, kEnd, loop, HT, strips, NT };

    // 4) 合成：各コマの正面付近だけを、その回転角の位置に置く
    t = now();
    const NP = Math.round(360 / STEP), acc = new Float32Array(HT * NP * 3), wsum = new Float32Array(NP);
    const stepMed = Math.abs(median(steps.slice(k0, kEnd).map((s) => s.deg))) || 2;
    const sig = Math.max(1.2, stepMed * 0.6), lim = Math.max(3, stepMed * 1.6);
    for (let k = k0; k <= kEnd; k++) {
      const st = strips[k], dy = Math.round(dys[k] - dys[k0]);
      for (let j = 0; j < NT; j++) {
        const th = -HALF + j * STEP; if (Math.abs(th) > lim) continue;
        const wt = Math.exp(-0.5 * (th / sig) ** 2);
        let u = (th - ang[k]) % 360; if (u < 0) u += 360;
        const col = Math.round(u / STEP) % NP;
        wsum[col] += wt;
        for (let i = 0; i < HT; i++) {
          const si = clamp(i + dy, 0, HT - 1), o = (si * NT + j) * 3, a = (i * NP + col) * 3;
          acc[a] += st[o] * wt; acc[a + 1] += st[o + 1] * wt; acc[a + 2] += st[o + 2] * wt;
        }
      }
    }
    // 空いた列は左右から補間
    let empty = 0;
    const filled = []; for (let c = 0; c < NP; c++) if (wsum[c] > 0) filled.push(c); else empty++;
    const cv = document.createElement('canvas'); cv.width = NP; cv.height = HT;
    const ctx = cv.getContext('2d'), img = ctx.createImageData(NP, HT);
    if (filled.length) {
      let fi = 0;
      for (let c = 0; c < NP; c++) {
        let l, r, a = 0;
        if (wsum[c] > 0) { l = r = c; } else {
          while (fi < filled.length && filled[fi] < c) fi++;
          r = filled[fi % filled.length]; l = filled[(fi - 1 + filled.length) % filled.length];
          const span = ((r - l) % NP + NP) % NP || NP; a = (((c - l) % NP + NP) % NP) / span;
        }
        for (let i = 0; i < HT; i++) {
          const o = (i * NP + c) * 4;
          for (let ch = 0; ch < 3; ch++) {
            const vl = acc[(i * NP + l) * 3 + ch] / wsum[l], vr = acc[(i * NP + r) * 3 + ch] / wsum[r];
            img.data[o + ch] = vl * (1 - a) + vr * a;
          }
          img.data[o + 3] = 255;
        }
      }
    }
    ctx.putImageData(img, 0, 0);
    // 実寸比：円周 ÷ ラベル高さ
    const aspect = (Math.PI * tracks[k0].w) / (tracks[k0].h * (V1 - V0));
    const out = document.createElement('canvas');
    out.height = Math.min(1100, HT); out.width = Math.round(out.height * aspect);
    const octx = out.getContext('2d'); octx.imageSmoothingQuality = 'high'; octx.drawImage(cv, 0, 0, out.width, out.height);
    const blob = await new Promise((r) => out.toBlob(r, 'image/jpeg', 0.88));
    stats.t.compose = now() - t;
    stats.emptyCols = empty / NP;
    stats.total = now() - T0;
    stats.size = [out.width, out.height];
    stats.quality = stats.loopNcc > 0.5 && stats.emptyCols < 0.02 ? 'good' : stats.loopNcc > 0.3 ? 'fair' : 'poor';
    return { blob, aspect, stats };
  }
  function median(a) { if (!a.length) return 0; const s = a.slice().sort((x, y) => x - y); return s[s.length >> 1]; }

  /* ---------- ビューア（円柱にラベルを巻いて、ドラッグで回す） ---------- */
  class Viewer {
    constructor(canvas, url, aspect) {
      this.cv = canvas; this.ctx = canvas.getContext('2d'); this.aspect = aspect;
      this.rot = 0; this.vel = 0; this.drag = false; this.auto = true; this.idle = 0; this.alive = true;
      this.tex = new Image(); this.tex.onload = () => this.start(); this.tex.src = url;
      const host = canvas.parentElement;
      host.style.touchAction = 'none';
      host.addEventListener('pointerdown', (e) => { this.drag = true; this.lx = e.clientX; this.lt = now(); this.vel = 0; host.setPointerCapture(e.pointerId); });
      host.addEventListener('pointermove', (e) => {
        if (!this.drag) return;
        const d = -(e.clientX - this.lx) / this.R(); this.rot += d; this.vel = d / Math.max(8, now() - this.lt) * 16;
        this.lx = e.clientX; this.lt = now(); this.idle = now();
      });
      const end = () => { this.drag = false; this.idle = now(); };
      host.addEventListener('pointerup', end); host.addEventListener('pointercancel', end);
    }
    R() { return Math.min(this.W * 0.3, this.H * 0.17); }
    start() {
      const loop = (t) => {
        if (!this.alive || !this.cv.isConnected) return;
        const dpr = Math.min(3, devicePixelRatio || 1), W = this.cv.clientWidth, H = this.cv.clientHeight;
        if (this.cv.width !== Math.round(W * dpr)) { this.cv.width = Math.round(W * dpr); this.cv.height = Math.round(H * dpr); }
        this.W = W; this.H = H; this.dpr = dpr;
        if (!this.drag) { if (Math.abs(this.vel) > 0.0004) { this.rot += this.vel; this.vel *= 0.94; } else if (this.auto && t - this.idle > 1800) this.rot += 0.005; }
        this.draw(); requestAnimationFrame(loop);
      };
      requestAnimationFrame(loop);
    }
    destroy() { this.alive = false; }
    draw() {
      const { ctx, dpr, W, H, tex } = this, R = this.R();
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0); ctx.clearRect(0, 0, W, H);
      const bodyH = 2 * Math.PI * R / this.aspect, cx = W / 2, top = H * 0.5 - bodyH * 0.5 + R * 0.1;
      const bt = R * 0.15, bb = R * 0.2, bottom = top + bodyH, tw = tex.naturalWidth, th = tex.naturalHeight;
      // 接地影
      const g0 = ctx.createRadialGradient(cx, bottom + bb + R * 0.14, 1, cx, bottom + bb + R * 0.14, R * 1.5);
      g0.addColorStop(0, 'rgba(0,0,0,.55)'); g0.addColorStop(1, 'rgba(0,0,0,0)');
      ctx.save(); ctx.translate(cx, bottom + bb + R * 0.14); ctx.scale(1, 0.2); ctx.fillStyle = g0; ctx.fillRect(-R * 1.6, -R * 2, R * 3.2, R * 4); ctx.restore();
      this.alu(cx, bottom, R, bb, R * 0.14, true);
      const step = 1 / dpr;
      for (let x = -R; x < R; x += step) {
        const u = x / R, c = Math.sqrt(Math.max(0, 1 - u * u));
        let a = (this.rot + Math.asin(clamp(u, -1, 1))) / (2 * Math.PI); a -= Math.floor(a);
        const y0 = top + bt * c, y1 = bottom + bb * c;
        ctx.drawImage(tex, Math.min(tw - 1, a * tw), 0, 1, th, cx + x, y0, step + 0.6, y1 - y0);
      }
      ctx.save();
      ctx.beginPath(); ctx.ellipse(cx, top, R, bt, 0, Math.PI, 0, false); ctx.lineTo(cx + R, bottom);
      ctx.ellipse(cx, bottom, R, bb, 0, 0, Math.PI, false); ctx.closePath(); ctx.clip();
      let g = ctx.createLinearGradient(cx - R, 0, cx + R, 0);
      g.addColorStop(0, 'rgba(20,8,0,.6)'); g.addColorStop(0.16, 'rgba(20,8,0,.2)'); g.addColorStop(0.42, 'rgba(0,0,0,0)');
      g.addColorStop(0.88, 'rgba(20,8,0,.26)'); g.addColorStop(1, 'rgba(20,8,0,.64)');
      ctx.fillStyle = g; ctx.fillRect(cx - R, top - R, 2 * R, bodyH + 2 * R);
      g = ctx.createLinearGradient(0, top, 0, bottom);
      g.addColorStop(0, 'rgba(255,200,130,.14)'); g.addColorStop(0.5, 'rgba(0,0,0,0)'); g.addColorStop(1, 'rgba(30,10,0,.2)');
      ctx.fillStyle = g; ctx.fillRect(cx - R, top - R, 2 * R, bodyH + 2 * R);
      ctx.restore();
      this.alu(cx, top, R, bt, -R * 0.34, false);
    }
    alu(cx, y, R, b, h, foot) {
      const ctx = this.ctx, inner = foot ? 0.84 : 0.82, r2 = R * inner, y2 = y + h, b2 = b * inner * (foot ? 1.05 : 0.92);
      const g = ctx.createLinearGradient(cx - R, 0, cx + R, 0);
      g.addColorStop(0, '#4b4844'); g.addColorStop(0.3, '#e6e0d7'); g.addColorStop(0.5, '#a9a39a'); g.addColorStop(0.8, '#8b857d'); g.addColorStop(1, '#3f3b37');
      ctx.beginPath(); ctx.moveTo(cx - R, y);
      if (!foot) {
        ctx.ellipse(cx, y, R, b, 0, Math.PI, 0, true);
        ctx.bezierCurveTo(cx + R, y + h * 0.45, cx + r2, y2 + b2 * 0.2, cx + r2, y2);
        ctx.ellipse(cx, y2, r2, b2, 0, 0, Math.PI, false);
        ctx.bezierCurveTo(cx - r2, y2 + b2 * 0.2, cx - R, y + h * 0.45, cx - R, y);
      } else {
        ctx.ellipse(cx, y, R, b, 0, Math.PI, 0, true);
        ctx.bezierCurveTo(cx + R, y + h * 0.6, cx + r2, y2, cx + r2, y2);
        ctx.ellipse(cx, y2, r2, b2, 0, 0, Math.PI, false);
        ctx.bezierCurveTo(cx - r2, y2, cx - R, y + h * 0.6, cx - R, y);
      }
      ctx.closePath(); ctx.fillStyle = g; ctx.fill();
      if (!foot) {
        const lg = ctx.createLinearGradient(0, y2 - b2, 0, y2 + b2); lg.addColorStop(0, '#e9e4dc'); lg.addColorStop(1, '#9a948b');
        ctx.beginPath(); ctx.ellipse(cx, y2, r2, b2, 0, 0, Math.PI * 2); ctx.fillStyle = lg; ctx.fill();
        const ig = ctx.createLinearGradient(0, y2 - b2, 0, y2 + b2); ig.addColorStop(0, '#77726b'); ig.addColorStop(1, '#cbc5bc');
        ctx.beginPath(); ctx.ellipse(cx, y2 + b2 * 0.06, r2 * 0.86, b2 * 0.78, 0, 0, Math.PI * 2); ctx.fillStyle = ig; ctx.fill();
        const tx = cx + Math.sin(this.rot) * r2 * 0.22, ty = y2 + Math.cos(this.rot) * b2 * 0.22;
        ctx.beginPath(); ctx.ellipse(tx, ty, r2 * 0.36 * (0.55 + 0.45 * Math.abs(Math.cos(this.rot))), b2 * 0.28, 0, 0, Math.PI * 2);
        ctx.fillStyle = '#d8d2c9'; ctx.fill();
      }
    }
  }

  function fmtStats(s) {
    const ms = (x) => (x / 1000).toFixed(1) + '秒';
    if (s.fast) return `生成時間 <b>${ms(s.total)}</b>（読み取り ${ms(s.t.decode)}・展開と位置合わせ ${ms(s.t.process)}・1周の確定 ${ms(s.t.loop)}・合成 ${ms(s.t.fuse)}）<br>`
      + `${s.scale ? s.scale + '倍取り込み・' : ''}${s.rate}倍速・コマ数 ${s.frames}（使用 ${s.used}）・回転 ${s.turn.toFixed(0)}°・1周の一致 ${s.loop ? 'あり' : 'なし'}・${s.size[0]}×${s.size[1]}px・動画 ${s.duration.toFixed(1)}秒`;
    return `生成時間 <b>${ms(s.total)}</b>（抽出 ${ms(s.t.extract)}・追跡 ${ms(s.t.track)}・展開 ${ms(s.t.unwrap)}・位置合わせ ${ms(s.t.align)}・合成 ${ms(s.t.compose)}）<br>`
      + `取込 ${s.method === 'play' ? '再生' : 'シーク'}・コマ数 ${s.frames}（使用 ${s.used}）・回転 ${s.turn.toFixed(0)}°・1周の一致度 ${s.loopNcc.toFixed(2)}・最小一致度 ${s.minStepNcc.toFixed(2)}・欠け ${(s.emptyCols * 100).toFixed(1)}%・${s.size[0]}×${s.size[1]}px`;
  }

  NS.spin360 = { firstFrame, generate, Viewer, fmtStats };
})(window.CanShelf = window.CanShelf || {});

