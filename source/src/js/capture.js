/* capture.js */
/* CanShelf — ガイド付き 360° 撮影（カメラの映像をその場で見ながら撮る）
 *
 * 何をするか
 *  - 画面の枠に缶を合わせてもらい、録画しながら「どれだけ回ったか」をその場で数える
 *  - 速すぎる・止まっている・スマホが動いた・暗い、をその場で知らせる
 *  - 1周と少し（約 420°）回ったら自動で止める
 *  - 録画したファイルを返す。360° の展開そのものは、これまでと同じ処理（fastSpin）で行う
 *
 * カメラ：getUserMedia（Web 標準。iPhone の Safari と Android の Chrome の両方で動く）。
 * HTTPS のページでのみ使える。claude.ai の公開ページではカメラが使えないので、その時は使えない旨を返す。
 */
(function (NS) {
  'use strict';

  const TARGET_DEG = 560;      // 最後の安全装置。ふつうは「最初の絵柄がもう一度見えたら」止める（spin-scan の方式）
  const LOOP_MIN_DEG = 280;    // これより前は、一周したかの照合をしない（似た柄の繰り返しで早く止まらないように）
  const LOOP_EXTRA_DEG = 45;   // 一周を確認してから、さらに回す量（つなぎ目の重なり）
  const DEG_GAIN = 1.0;        // iPhone 実機では多めに出ていた（向きを無視して足していたため）。向き付きで足すので補正なし
  const FAST_DPS = 80;         // これより速いと、ぶれて文字が読めなくなる（°/秒）
  const AW = 240;              // その場の解析に使う縮小画像の幅

  // 枠（映像の中での位置。割合）。cutout の params と同じ形
  const GUIDE = { cx: 0.5, w: 0.46, top: 0.2, bot: 0.8, angle: 0 };

  const available = () => {
    if (!(navigator.mediaDevices && navigator.mediaDevices.getUserMedia && window.MediaRecorder && window.isSecureContext)) return false;
    // 埋め込み表示（claude.ai の公開ページなど）では、カメラが許可されていないことがある
    try {
      const pol = document.permissionsPolicy || document.featurePolicy;
      if (pol && pol.allowsFeature && !pol.allowsFeature('camera')) return false;
    } catch (e) { /* 判定できない：使えるものとして進め、失敗したら案内する */ }
    return true;
  };

  function pickMime() {
    const list = ['video/mp4;codecs=avc1', 'video/mp4', 'video/webm;codecs=vp9', 'video/webm;codecs=vp8', 'video/webm'];
    for (const m of list) { try { if (MediaRecorder.isTypeSupported(m)) return m; } catch (e) { /* 次へ */ } }
    return '';
  }

  /* 縮小画像の中の、缶の胴の帯（左右の中央 56%、上下は胴の 35〜70%）を取り出す */
  function bandOf(d, W, H, g) {
    const x0 = Math.round((g.cx - g.w * 0.28) * W), x1 = Math.round((g.cx + g.w * 0.28) * W);
    const hh = g.bot - g.top, y0 = Math.round((g.top + hh * 0.35) * H), y1 = Math.round((g.top + hh * 0.7) * H);
    const w = x1 - x0, h = y1 - y0, b = new Float32Array(w * h);
    for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) { const o = ((y + y0) * W + x + x0) * 4; b[y * w + x] = d[o] * 0.3 + d[o + 1] * 0.59 + d[o + 2] * 0.11; }
    return { b, w, h };
  }
  /* 前の帯と今の帯の、横のずれ（画素）と、その確からしさ */
  function shiftOf(p, c, R) {
    const { w, h } = p; let best = Infinity, bx = 0; const cs = new Map();
    for (let dx = -R; dx <= R; dx++) {
      let s = 0, n = 0;
      for (let y = 1; y < h - 1; y += 2) {
        const ro = y * w;
        for (let x = Math.max(0, -dx); x < Math.min(w, w - dx); x++) { s += Math.abs(p.b[ro + x] - c.b[ro + x + dx]); n++; }
      }
      const v = n ? s / n : Infinity; cs.set(dx, v);
      if (v < best) { best = v; bx = dx; }
    }
    const vals = [...cs.values()].sort((a, b) => a - b), med = vals[vals.length >> 1];
    const l = cs.get(bx - 1), r = cs.get(bx + 1);
    let sub = 0; if (l != null && r != null) { const den = l - 2 * best + r; if (den > 0) sub = Math.max(-0.5, Math.min(0.5, 0.5 * (l - r) / den)); }
    return { dx: bx + sub, cost: best, ratio: med / Math.max(best, 0.5), edge: Math.abs(bx) === R };
  }
  /* 帯の真ん中半分（ひな形）を、今の帯の中で左右にずらして探し、いちばん似ている所の相関（-1〜1）を返す */
  function nccBest(ref, cur) {
    const { w, h } = ref; if (cur.w !== w || cur.h !== h) return -1;
    const tw = Math.floor(w / 2), t0 = Math.floor(w / 4);
    let tm = 0, n = 0; for (let y = 0; y < h; y += 2) for (let x = t0; x < t0 + tw; x++) { tm += ref.b[y * w + x]; n++; } tm /= n;
    let tv = 0; for (let y = 0; y < h; y += 2) for (let x = t0; x < t0 + tw; x++) { const d = ref.b[y * w + x] - tm; tv += d * d; }
    if (tv < n * 25) return -1;    // 無地すぎて比べられない
    let best = -1;
    for (let o = 0; o + tw <= w; o++) {
      let cm = 0; for (let y = 0; y < h; y += 2) for (let x = 0; x < tw; x++) cm += cur.b[y * w + o + x]; cm /= n;
      let cv = 0, cc = 0;
      for (let y = 0; y < h; y += 2) for (let x = 0; x < tw; x++) { const a = ref.b[y * w + t0 + x] - tm, b = cur.b[y * w + o + x] - cm; cv += b * b; cc += a * b; }
      const r = cc / Math.sqrt(tv * cv + 1e-6); if (r > best) best = r;
    }
    return best;
  }
  const sharpOf = (bd) => { let s = 0; for (let y = 0; y < bd.h; y += 2) for (let x = 1; x < bd.w; x++) s += Math.abs(bd.b[y * bd.w + x] - bd.b[y * bd.w + x - 1]); return s / (bd.h * bd.w / 2); };

  /* 枠の外（背景）の動き：スマホが動いたかどうか */
  function bgBlock(d, W, H, g) {
    const x1 = Math.max(4, Math.round((g.cx - g.w * 0.62) * W)), y0 = Math.round(H * 0.3), y1 = Math.round(H * 0.7);
    const w = x1, h = y1 - y0, b = new Float32Array(w * h);
    for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) { const o = ((y + y0) * W + x) * 4; b[y * w + x] = d[o] * 0.3 + d[o + 1] * 0.59 + d[o + 2] * 0.11; }
    return { b, w, h };
  }

  /**
   * ガイド付き撮影の画面を el に出す。
   * 戻り値：Promise<{ file: File, params, deg, secs } | null>（null はキャンセル）
   */
  function run(el) {
    return new Promise((resolve) => {
      el.innerHTML = `
        <div class="cap">
          <video class="cap-v" playsinline muted autoplay></video>
          <svg class="cap-guide" preserveAspectRatio="none"></svg>
          <div class="cap-top">
            <button class="icon-btn cap-x" data-a="cancel" aria-label="やめる"><svg viewBox="0 0 24 24" width="22" height="22" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><path d="M6 6l12 12M18 6L6 18"/></svg></button>
            <p class="cap-msg">カメラを起動しています…</p>
          </div>
          <div class="cap-warn" hidden></div>
          <div class="cap-bottom">
            <div class="cap-ring"><svg viewBox="0 0 100 100"><circle cx="50" cy="50" r="44" class="bg"/><circle cx="50" cy="50" r="44" class="fg" stroke-dasharray="276.5" stroke-dashoffset="276.5"/></svg><b class="cap-deg">0°</b></div>
            <button class="btn primary cap-go" data-a="go" disabled>撮影開始</button>
          </div>
        </div>`;
      const v = el.querySelector('.cap-v'), msg = el.querySelector('.cap-msg'), warn = el.querySelector('.cap-warn');
      const ring = el.querySelector('.cap-ring .fg'), degEl = el.querySelector('.cap-deg'), go = el.querySelector('.cap-go');
      const guideSvg = el.querySelector('.cap-guide');
      let stream = null, rec = null, chunks = [], state = 'aim', closed = false;
      let deg = 0, signed = 0, prevBand = null, prevBg = null, tStart = 0, tSpin = 0, lastMove = 0, lastT = 0, recMime = '';
      const speedHist = [];
      let G = { ...GUIDE }, found = false, lastDet = 0, bgDx = 0;
      let refs = [], loopAt = null, revRun = 0, loopHits = 0, maxNcc = -1; const sharpHist = [];
      const dc = document.createElement('canvas'), dctx = dc.getContext('2d', { willReadFrequently: true });
      const ac = document.createElement('canvas'), actx = ac.getContext('2d', { willReadFrequently: true });

      const finish = (out) => {
        if (closed) return; closed = true;
        try { stream && stream.getTracks().forEach((t) => t.stop()); } catch (e) { /* 無視 */ }
        resolve(out);
      };
      const setWarn = (t) => { if (t) { warn.textContent = t; warn.hidden = false; } else warn.hidden = true; };
      const setRing = () => {
        // 一周を確認するまでは 400° を目安に、確認後は「確認した所＋重なり」までを残りとして表示
        // 一周（360°）を目安に進め、照合で一周を確かめるまでは満タンにしない。確かめたら満タン（色が変わる）
        const p = loopAt != null ? 1 : Math.min(0.95, deg / 360);
        ring.parentNode.parentNode.classList.toggle('done', loopAt != null);
        if (loopAt == null && deg > 360 && state === 'spin') msg.textContent = '一周の確認中です。止まるまで、そのまま回してください';
        ring.style.strokeDashoffset = String(276.5 * (1 - p));
        degEl.textContent = Math.round(deg) + '°';
      };

      // 枠を、映像の表示位置（object-fit: contain）に合わせて描く
      const drawGuide = () => {
        const vw = v.videoWidth, vh = v.videoHeight; if (!vw) return;
        const bw = v.clientWidth, bh = v.clientHeight, s = Math.min(bw / vw, bh / vh), ox = (bw - vw * s) / 2, oy = (bh - vh * s) / 2;
        const L = ox + (G.cx - G.w / 2) * vw * s, R = ox + (G.cx + G.w / 2) * vw * s;
        const T = oy + G.top * vh * s, B = oy + G.bot * vh * s, e = (R - L) * 0.12;
        guideSvg.setAttribute('viewBox', `0 0 ${bw} ${bh}`);
        guideSvg.innerHTML = `<path d="M${L + e} ${T} Q${(L + R) / 2} ${T - e * 0.6} ${R - e} ${T} L${R} ${T + e * 1.6} L${R} ${B - e * 0.8} Q${(L + R) / 2} ${B + e * 0.5} ${L} ${B - e * 0.8} L${L} ${T + e * 1.6} Z" class="${state === 'spin' || state === 'hold' ? 'on' : found ? 'found' : ''}"/>`;
      };
      window.addEventListener('resize', drawGuide);

      // 缶の検出：缶の左右の縦の輪郭（360° 処理と同じ方法）→ だめなら写真用の検出
      const detectCan = () => {
        try {
          const vw = v.videoWidth, vh = v.videoHeight; if (!vw) return;
          const W = 540, H = Math.round(540 * vh / vw);
          if (dc.width !== W) { dc.width = W; dc.height = H; }
          dctx.drawImage(v, 0, 0, W, H);
          let p = null;
          try {
            const g = NS.fastSpin.measure(dctx.getImageData(0, 0, W, H).data, W, H);
            const ww = g.hw * 2, hh = g.bot - g.top;
            if (ww > W * 0.15 && hh > ww * 1.1 && hh < ww * 2.6) p = { cx: g.cx / W, w: ww / W, top: Math.max(0, (g.top - ww * 0.2) / H), bot: Math.min(1, (g.bot + ww * 0.1) / H) };
          } catch (e) { /* 次へ */ }
          if (!p && NS.cutout) {
            const q = NS.cutout.detectBest(dc);
            const hh = (q.bot - q.top) * H, ww = q.w * W;
            if (q && ww > W * 0.15 && hh > ww * 1.2 && hh < ww * 2.8) p = { cx: q.cx, w: q.w, top: q.top, bot: q.bot };
          }
          if (!p) { found = false; drawGuide(); return; }
          const a = found ? 0.5 : 1;   // 見つかり始めは一気に、その後はなめらかに
          G = { cx: G.cx + (p.cx - G.cx) * a, w: G.w + (p.w - G.w) * a, top: G.top + (p.top - G.top) * a, bot: G.bot + (p.bot - G.bot) * a, angle: 0 };
          found = true; drawGuide();
          msg.textContent = '缶を見つけました。枠が缶に合っていれば「撮影開始」';
        } catch (e) { /* 検出できない時は枠をそのまま */ }
      };

      const followCan = () => {
        try {
          const vw = v.videoWidth, vh = v.videoHeight; if (!vw) return;
          const W = 540, H = Math.round(540 * vh / vw);
          if (dc.width !== W) { dc.width = W; dc.height = H; }
          dctx.drawImage(v, 0, 0, W, H);
          const g = NS.fastSpin.measure(dctx.getImageData(0, 0, W, H).data, W, H, { L: (G.cx - G.w / 2) * W, R: (G.cx + G.w / 2) * W, w: G.w * W, top: G.top * H, bot: G.bot * H });
          const cx = g.cx / W, w = g.hw * 2 / W;
          if (Math.abs(w / G.w - 1) < 0.1 && Math.abs(cx - G.cx) < G.w * 0.2 && Math.abs(cx - G.cx) > G.w * 0.01) { G = { ...G, cx: G.cx + (cx - G.cx) * 0.5 }; prevBand = null; drawGuide(); }
        } catch (e) { /* そのまま */ }
      };

      const analyze = () => {
        if (closed) return;
        const vw = v.videoWidth, vh = v.videoHeight;
        if (vw && v.readyState >= 2) {
          const W = AW, H = Math.round(AW * vh / vw);
          if (ac.width !== W) { ac.width = W; ac.height = H; }
          actx.drawImage(v, 0, 0, W, H);
          const d = actx.getImageData(0, 0, W, H).data;
          const now = performance.now() / 1000;
          // 明るさ
          let sum = 0; for (let i = 0; i < d.length; i += 64) sum += d[i] * 0.3 + d[i + 1] * 0.59 + d[i + 2] * 0.11;
          const lum = sum / (d.length / 64);
          const band = bandOf(d, W, H, G), bg = bgBlock(d, W, H, G);
          let w = null;
          bgDx = 0;
          if (prevBg) {
            const s = shiftOf(prevBg, bg, 6);
            if (s.ratio > 1.4) bgDx = s.dx;           // 背景ごと動いた分（手ぶれ）。缶の回転から差し引く
            if (s.ratio > 1.5 && Math.abs(s.dx) >= 1.5) w = 'スマホが動いています。机などに立てかけて固定してください';
          }
          // 撮影前：缶の位置と大きさを探して、枠を合わせる（0.6 秒ごと）
          if (state === 'aim' && now - lastDet > 0.6) { lastDet = now; detectCan(); }
          // 撮影中も 1 秒ごとに缶の位置を確かめ、横に少しずれていたら枠を追従させる（大きさはそのまま）
          if (state === 'spin' && now - lastDet > 1) { lastDet = now; followCan(); }
          if (prevBand && (state === 'hold' || state === 'spin')) {
            const s0 = shiftOf(prevBand, band, 16);
            const s = { ...s0, dx: s0.dx - bgDx };     // 手ぶれで全体が動いた分は回転に数えない
            const dt = Math.max(1e-3, now - lastT);
            const rpx = G.w * W / 2;                 // 縮小画像での缶の半径
            // 向き付きで足す（止まっている間の揺れは打ち消し合う。向きを無視すると、揺れの分だけ多く数えてしまう）
            const sDeg = s.ratio > 1.25 && !s.edge ? s.dx / rpx * 180 / Math.PI * DEG_GAIN : 0;
            const dDeg = Math.abs(sDeg);
            speedHist.push(dDeg / dt); if (speedHist.length > 6) speedHist.shift();
            const sp = speedHist.slice().sort((a, b) => a - b)[speedHist.length >> 1];
            if (state === 'hold') {
              if (now - tStart > 0.8) { state = 'spin'; tSpin = now; lastMove = now; msg.textContent = 'ゆっくり回してください（10秒くらいで1周）'; drawGuide(); }
            } else {
              signed += sDeg; deg = Math.max(deg, Math.abs(signed));
              if (dDeg > 0.3) lastMove = now;
              // 最初の絵柄を覚えておく（回り始めてから 10°・25°・40° の所）
              for (const a of [10, 25, 40]) if (deg >= a && !refs.some((r) => r.a === a)) refs.push({ a, band });
              // 一周の確認：覚えた絵柄が、もう一度見えたか
              if (loopAt == null && deg >= LOOP_MIN_DEG && refs.length) {
                let bestR = -1; for (const r of refs) bestR = Math.max(bestR, nccBest(r.band, band));
                maxNcc = Math.max(maxNcc, bestR);
                if (bestR > 0.72) { loopHits++; if (loopHits >= 2) { loopAt = deg; msg.textContent = '一周しました。もう少しだけ回してください'; } }
                else loopHits = 0;
              }
              setRing();
              // ぶれ：直近の典型と比べて、帯のくっきり度が半分以下
              const shp = sharpOf(band); sharpHist.push(shp); if (sharpHist.length > 15) sharpHist.shift();
              const shMed = sharpHist.slice().sort((a, b) => a - b)[sharpHist.length >> 1];
              // 逆回転：回っている向きと反対に、続けて動いた
              if (Math.abs(signed) > 20 && dDeg > 1 && Math.sign(sDeg) !== Math.sign(signed)) revRun++; else if (dDeg > 1) revRun = 0;
              if (revRun >= 3) w = w || '同じ向きに回し続けてください';
              else if (s.edge) w = w || '回すのが速すぎます。もう少しゆっくり';
              else if (sharpHist.length >= 8 && shp < shMed * 0.5) w = w || 'ぶれています。ゆっくり回してください';
              else if (sp > FAST_DPS) w = w || '少し速いです。ゆっくり回してください';
              else if (now - lastMove > 2.5) w = w || (deg < 20 ? '缶のフタをつまんで、回し始めてください' : '止まっています。続けて回してください');
              if (loopAt != null && deg >= loopAt + LOOP_EXTRA_DEG) { stopRec(); return; }
              if (deg >= TARGET_DEG) { stopRec(); return; }
              if (now - tSpin > 60) { stopRec(); return; }
            }
          }
          if (lum < 45) w = w || '暗いです。明るい場所で撮ってください';
          setWarn(w);
          prevBand = band; prevBg = bg; lastT = now;
        }
        if ('requestVideoFrameCallback' in v) v.requestVideoFrameCallback(analyze); else setTimeout(analyze, 66);
      };

      const startRec = () => {
        recMime = pickMime();
        try { rec = new MediaRecorder(stream, recMime ? { mimeType: recMime, videoBitsPerSecond: 24e6 } : { videoBitsPerSecond: 24e6 }); }
        catch (e) { rec = new MediaRecorder(stream); }
        chunks = [];
        rec.ondataavailable = (e) => { if (e.data && e.data.size) chunks.push(e.data); };
        rec.onstop = () => {
          const type = (rec.mimeType || recMime || 'video/mp4').split(';')[0];
          const ext = type.includes('webm') ? 'webm' : 'mp4';
          const file = new File(chunks, `canshelf-360-${Date.now()}.${ext}`, { type });
          const secs = performance.now() / 1000 - tStart;
          finish({ file, params: { ...G, bot: Math.min(1, G.bot + G.w * 0.06 * (v.videoWidth / v.videoHeight)), live: true }, deg, loopAt, maxNcc: +maxNcc.toFixed(3), secs, mime: type, w: v.videoWidth, h: v.videoHeight });
        };
        rec.start(500);
        tStart = performance.now() / 1000; state = 'hold'; deg = 0; signed = 0; refs = []; loopAt = null; loopHits = 0; revRun = 0; setRing();
        msg.textContent = 'そのまま1秒…';
        go.textContent = '停止'; go.dataset.a = 'stop'; go.disabled = false;
        drawGuide();
      };
      const stopRec = () => {
        if (state === 'done') return;
        state = 'done'; msg.textContent = loopAt != null ? '1周しました。処理に進みます…' : '撮影を止めました…'; setWarn(null);
        go.disabled = true;
        setTimeout(() => { try { rec && rec.state !== 'inactive' ? rec.stop() : finish(null); } catch (e) { finish(null); } }, 400);
      };

      el.querySelector('.cap').addEventListener('click', (e) => {
        const a = e.target.closest('[data-a]'); if (!a) return;
        if (a.dataset.a === 'cancel') { try { rec && rec.state !== 'inactive' && rec.stop(); } catch (er) { /* 無視 */ } rec = null; finish(null); }
        if (a.dataset.a === 'go' && state === 'aim') startRec();
        else if (a.dataset.a === 'stop') stopRec();
      });

      (async () => {
        try {
          stream = await navigator.mediaDevices.getUserMedia({
            audio: false,
            video: { facingMode: { ideal: 'environment' }, width: { ideal: 3840 }, height: { ideal: 2160 }, frameRate: { ideal: 30, max: 30 } },
          });
        } catch (e) {
          msg.textContent = e && e.name === 'NotAllowedError'
            ? 'カメラの使用が許可されませんでした。ブラウザの設定で許可してください（埋め込み表示のページではカメラが使えないことがあります）。'
            : 'カメラを起動できませんでした。';
          return;
        }
        if (closed) { stream.getTracks().forEach((t) => t.stop()); return; }
        v.srcObject = stream;
        try { await v.play(); } catch (e) { /* 自動再生の制限：表示はされる */ }
        await new Promise((r) => (v.videoWidth ? r() : (v.onloadedmetadata = r)));
        drawGuide(); setTimeout(drawGuide, 300);
        msg.textContent = '缶を画面の中央に（上から下まで全体）。近すぎるとピントが合わないので 30cm ほど離してください';
        go.disabled = false;
        analyze();
      })();
    });
  }

  NS.capture = { available, run, GUIDE };
})(window.CanShelf = window.CanShelf || {});

