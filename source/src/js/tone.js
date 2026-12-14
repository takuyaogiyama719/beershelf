/* tone.js */
/* 画像ごとの表示用正規化（レイヤー1）
 * 撮影条件のばらつき（明るさ・色温度・コントラスト）を缶ごとに補正する。
 * - 色温度：缶の上部（アルミのネック・フタ）の無彩色部分を基準にホワイトバランス
 *           金色の缶など有彩色のネックは基準にしない（＝デザインの色は動かさない）
 * - 露出／コントラスト：輝度のパーセンタイルでレベル補正。ただし上限付きで部分的に寄せる
 *           （黒い缶は黒いまま、白い缶は白いまま）
 * - 色相・彩度は維持：輝度カーブを RGB に比率で掛ける
 * 元画像は変更せず、表示用の派生画像を作ってキャッシュする。
 * 棚の照明演出（レイヤー2）は shelf / CSS 側で、ここでは扱わない。 */
(function (NS) {
  'use strict';

  const TARGET = { neutral: 182, white: 240, black: 12, mid: 118 };
  const cache = new Map();

  const lumOf = (r, g, b) => 0.2126 * r + 0.7152 * g + 0.0722 * b;
  const clamp = (v, a, b) => Math.max(a, Math.min(b, v));

  function analyze(data, w, h) {
    const neckRows = Math.round(h * 0.12);
    const px = [];             // [r,g,b,isNeck]
    const lums = [];
    for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
      const i = (y * w + x) * 4;
      if (data[i + 3] < 220) continue;
      px.push(data[i], data[i + 1], data[i + 2], y < neckRows ? 1 : 0);
      lums.push(lumOf(data[i], data[i + 1], data[i + 2]));
    }
    if (lums.length < 50) return null;

    // ホワイトバランス：缶上部（ネック・フタ）のアルミの平均色を基準にする。
    // 自然なアルミは「わずかに色かぶりしたグレー」（実測で彩度 0.08〜0.16）。
    // 金色アルミやネックまで印刷された缶は彩度 0.2 を超えるため、0.18〜0.26 で補正を弱め、
    // それ以上は補正しない＝デザインの色を守る。
    let gain = [1, 1, 1];
    const meanOf = (neckOnly, satMax) => {
      let n = 0, sr = 0, sg = 0, sb = 0;
      for (let j = 0; j < px.length; j += 4) {
        if (neckOnly && !px[j + 3]) continue;
        const r = px[j], g = px[j + 1], b = px[j + 2];
        const mx = Math.max(r, g, b), mn = Math.min(r, g, b), L = lumOf(r, g, b);
        if (L < 40 || L > 250 || (mx - mn) / mx > satMax) continue;
        sr += r; sg += g; sb += b; n++;
      }
      return n >= Math.max(20, w * h * 0.012) ? [sr / n, sg / n, sb / n] : null;
    };
    let m = meanOf(true, 0.45), weight = 0.9;
    if (!m) { m = meanOf(false, 0.12); weight = 0.6; }
    if (m) {
      const avg = (m[0] + m[1] + m[2]) / 3;
      const sat = (Math.max(...m) - Math.min(...m)) / Math.max(...m);
      const w2 = sat <= 0.18 ? 1 : sat >= 0.26 ? 0 : (0.26 - sat) / 0.08;
      gain = m.map((c) => clamp(1 + (avg / c - 1) * weight * w2, 0.85, 1.18));
    }

    // 露出・コントラスト：パーセンタイルのレベル補正（上限付き）
    lums.sort((a, b) => a - b);
    const pct = (q) => lums[Math.floor((lums.length - 1) * q)];
    const wbL = (gain[0] * 0.2126 + gain[1] * 0.7152 + gain[2] * 0.0722);
    const lo = pct(0.02) * wbL, hi = pct(0.985) * wbL;
    const white = hi < TARGET.white ? Math.max(hi, TARGET.white / 1.35) : Math.min(hi, 255);
    const black = lo > TARGET.black && lo < 80 ? lo * 0.55 + TARGET.black * 0.45 : Math.min(lo, TARGET.black);
    // 中間調：目標へ 30% だけ寄せる（黒い缶は黒く、白い缶は白く）
    const med = clamp((pct(0.5) * wbL - black) / Math.max(1, white - black), 0.02, 0.98) * 255;
    const want = med + (TARGET.mid - med) * 0.3;
    const gamma = clamp(Math.log(want / 255) / Math.log(med / 255), 0.86, 1.14);
    return { v: 2, ref: 'aluminum', gain: gain.map((x) => +x.toFixed(4)), black: +black.toFixed(1), white: +white.toFixed(1), gamma: +gamma.toFixed(3), knee: 228, glare: glareOf(data, w, h) };
  }

  /** 強い反射（白飛び）の割合。上部のアルミ（もともと明るい）は除き、ラベル部分だけで数える */
  function glareOf(data, w, h) {
    let n = 0, hit = 0;
    for (let y = Math.round(h * 0.18); y < h * 0.95; y++) for (let x = 0; x < w; x++) {
      const i = (y * w + x) * 4;
      if (data[i + 3] < 220) continue;
      n++;
      if (Math.min(data[i], data[i + 1], data[i + 2]) >= 250) hit++;
    }
    return n ? +(hit / n).toFixed(4) : 0;
  }

  function apply(data, p) {
    const lut = new Float32Array(256);
    for (let v = 0; v < 256; v++) {
      const t = clamp((v - p.black) / (p.white - p.black), 0, 1);
      let o = Math.pow(t, p.gamma) * 255;
      // 全体の明るさ：中間調を持ち上げる（黒は黒のまま、明部は knee で抑える）
      const lift = NS.settings && NS.settings.brightness ? NS.settings.brightness : 1;
      if (lift !== 1) o = 255 * Math.pow(o / 255, 1 / lift);
      // 反射対策：明部だけをなだらかに圧縮（白飛び部分を描き直したりはしない）
      const knee = p.knee || 255;
      if (o > knee) o = knee + (o - knee) * 0.55;
      lut[v] = o;
    }
    for (let i = 0; i < data.length; i += 4) {
      if (!data[i + 3]) continue;
      const r = data[i] * p.gain[0], g = data[i + 1] * p.gain[1], b = data[i + 2] * p.gain[2];
      const L = lumOf(r, g, b);
      const nL = lut[Math.min(255, Math.round(L))];
      const k = L > 0.5 ? nL / L : 1;
      // 明部はクリップで色が飛ばないよう、比率を抑えて白に寄せる
      let R = r * k, G = g * k, B = b * k;
      const mx = Math.max(R, G, B);
      if (mx > 255) { const s = (mx - 255) / mx; R += (255 - R) * s; G += (255 - G) * s; B += (255 - B) * s; }
      data[i] = clamp(R, 0, 255); data[i + 1] = clamp(G, 0, 255); data[i + 2] = clamp(B, 0, 255);
    }
  }

  async function loadImage(url) {
    const img = new Image();
    img.src = url;
    await img.decode();
    return img;
  }

  async function smallData(img) {
    const W = img.naturalWidth, H = img.naturalHeight, k = Math.min(1, 140 / H);
    const a = document.createElement('canvas');
    a.width = Math.max(1, Math.round(W * k)); a.height = Math.max(1, Math.round(H * k));
    const ctx = a.getContext('2d', { willReadFrequently: true });
    ctx.drawImage(img, 0, 0, a.width, a.height);
    return { data: ctx.getImageData(0, 0, a.width, a.height).data, w: a.width, h: a.height };
  }

  /** 切り抜き画像から補正パラメータを求める（登録時・再処理時に保存する） */
  async function analyzeURL(url) {
    const img = await loadImage(url);
    const d = await smallData(img);
    return analyze(d.data, d.w, d.h);
  }

  /** 表示用画像を生成。params（保存済みの補正値）があればそれを使う。失敗時は元の切り抜き画像を返す */
  async function displayURL(url, key, params) {
    if (cache.has(key)) return cache.get(key);
    const job = (async () => {
      try {
        const img = await loadImage(url);
        const p = params || analyze(...Object.values(await smallData(img)));
        if (!p) return url;
        const W = img.naturalWidth, H = img.naturalHeight;
        const cv = document.createElement('canvas');
        cv.width = W; cv.height = H;
        const ctx = cv.getContext('2d', { willReadFrequently: true });
        ctx.drawImage(img, 0, 0);
        const d = ctx.getImageData(0, 0, W, H);
        apply(d.data, p);
        ctx.putImageData(d, 0, 0);
        const blob = await new Promise((r) => cv.toBlob(r, 'image/png'));
        NS.tone.last = p;
        return blob ? URL.createObjectURL(blob) : url;
      } catch (e) {
        return url;   // 再処理に失敗しても、従来の画像を表示する
      }
    })();
    cache.set(key, job);
    return job;
  }

  function clear() { cache.clear(); }
  /* 表示用に作った画像を解放する（詳細用の大きな画像をため込まないため） */
  async function release(url) {
    for (const [k, job] of cache) {
      if ((await job) === url) { cache.delete(k); if (url.startsWith('blob:')) URL.revokeObjectURL(url); return; }
    }
  }

  NS.tone = { analyze, analyzeURL, apply, displayURL, glareOf, clear, release };
})(window.CanShelf = window.CanShelf || {});

