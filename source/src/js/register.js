/* register.js */
/* 登録フロー：写真 → 切り抜き調整 → 情報入力。編集時の再調整にも使う */
(function (NS) {
  'use strict';

  const $ = (s, r = document) => r.querySelector(s);
  const esc = (s) => String(s || '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const clamp = (v, a, b) => Math.max(a, Math.min(b, v));

  /* ---------- 画像の読み込み（EXIF の向きも反映） ---------- */
  async function loadFile(file) {
    let bmp;
    try { bmp = await createImageBitmap(file, { imageOrientation: 'from-image' }); }
    catch (e) {
      const url = URL.createObjectURL(file);
      const img = new Image(); img.src = url; await img.decode();
      bmp = img;
    }
    // 作業用に長辺 2800px まで縮小（詳細画面で缶を大きく見せるため、切り抜きは縦 1400px で保存）
    const sw = bmp.width || bmp.naturalWidth, sh = bmp.height || bmp.naturalHeight;
    const k = Math.min(1, 2800 / Math.max(sw, sh));
    const cv = document.createElement('canvas');
    cv.width = Math.round(sw * k); cv.height = Math.round(sh * k);
    cv.getContext('2d').drawImage(bmp, 0, 0, cv.width, cv.height);
    if (bmp.close) bmp.close();
    return cv;
  }
  async function loadBlob(blob) { return loadFile(blob); }

  /* ---------- 切り抜きエディタ ---------- */
  class CutEditor {
    constructor(host, src, params, onChange) {
      this.host = host; this.src = src; this.p = { ...params }; this.onChange = onChange;
      host.innerHTML = '<canvas class="ed-canvas"></canvas>';
      this.cv = host.querySelector('canvas');
      this.ctx = this.cv.getContext('2d');
      this.setView();
      this._bind();
      this.ro = new ResizeObserver(() => this.draw());
      this.ro.observe(host);
    }
    setView() {
      // 缶の周りを拡大表示（缶が編集しやすい大きさになるように）
      const iw = this.src.width, ih = this.src.height;
      const g = NS.cutout.geom(this.p, iw, ih);
      const h = (g.bot - g.top) * 1.45, cy = (g.top + g.bot) / 2;
      const w = Math.max(g.w * 2.4, h * 0.75);
      this.view = { x: clamp(g.cx - w / 2, 0, Math.max(0, iw - w)), y: clamp(cy - h / 2, 0, Math.max(0, ih - h)), w: Math.min(w, iw), h: Math.min(h, ih) };
    }
    setParams(p, refit) { this.p = { ...p }; if (refit) this.setView(); this.draw(); }
    destroy() { this.ro.disconnect(); }

    _fit() {
      const bw = this.host.clientWidth, bh = this.host.clientHeight;
      const k = Math.min(bw / this.view.w, bh / this.view.h);
      const dpr = Math.min(2, window.devicePixelRatio || 1);
      const cw = Math.round(this.view.w * k), ch = Math.round(this.view.h * k);
      if (this.cv.width !== cw * dpr || this.cv.height !== ch * dpr) {
        this.cv.width = cw * dpr; this.cv.height = ch * dpr;
        this.cv.style.width = cw + 'px'; this.cv.style.height = ch + 'px';
      }
      this.k = k; this.dpr = dpr;
    }
    // 画像座標 ↔ 画面座標
    toScreen(x, y) { return [(x - this.view.x) * this.k, (y - this.view.y) * this.k]; }
    toImage(sx, sy) { return [sx / this.k + this.view.x, sy / this.k + this.view.y]; }

    handles() {
      const g = NS.cutout.geom(this.p, this.src.width, this.src.height);
      const my = (g.top + g.bot) / 2;
      return { top: [g.cx, g.top], bot: [g.cx, g.bot], left: [g.L, my], right: [g.R, my], g };
    }

    draw() {
      this._fit();
      const { ctx, k, dpr, view } = this;
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      ctx.drawImage(this.src, view.x, view.y, view.w, view.h, 0, 0, view.w * k, view.h * k);
      const hs = this.handles();
      const g = hs.g;
      // 外側を暗く
      ctx.save();
      ctx.setTransform(dpr * k, 0, 0, dpr * k, -view.x * k * dpr, -view.y * k * dpr);
      ctx.beginPath(); ctx.rect(view.x, view.y, view.w, view.h);
      NS.cutout.silhouette({
        beginPath() {}, moveTo: (...a) => ctx.moveTo(...a), lineTo: (...a) => ctx.lineTo(...a),
        ellipse: (...a) => ctx.ellipse(...a), bezierCurveTo: (...a) => ctx.bezierCurveTo(...a),
        quadraticCurveTo: (...a) => ctx.quadraticCurveTo(...a), closePath: () => ctx.closePath(),
      }, g);
      ctx.fillStyle = 'rgba(12,6,2,0.62)'; ctx.fill('evenodd');
      NS.cutout.silhouette(ctx, g);
      ctx.lineWidth = 2 / k; ctx.strokeStyle = '#f0c27a'; ctx.stroke();
      ctx.restore();
      // ハンドル
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      for (const name of ['top', 'bot', 'left', 'right']) {
        const [sx, sy] = this.toScreen(...hs[name]);
        ctx.beginPath(); ctx.arc(sx, sy, 9, 0, Math.PI * 2);
        ctx.fillStyle = '#f0c27a'; ctx.fill();
        ctx.lineWidth = 2; ctx.strokeStyle = '#2a170b'; ctx.stroke();
      }
    }

    _bind() {
      const cv = this.cv;
      let drag = null;
      const pos = (e) => { const r = cv.getBoundingClientRect(); return [e.clientX - r.left, e.clientY - r.top]; };
      cv.addEventListener('pointerdown', (e) => {
        const [sx, sy] = pos(e);
        const hs = this.handles();
        let best = null, bd = 30;
        for (const name of ['top', 'bot', 'left', 'right']) {
          const [hx, hy] = this.toScreen(...hs[name]);
          const d = Math.hypot(hx - sx, hy - sy);
          if (d < bd) { bd = d; best = name; }
        }
        const [ix, iy] = this.toImage(sx, sy);
        const g = hs.g;
        if (!best && ix > g.L && ix < g.R && iy > g.top && iy < g.bot) best = 'move';
        if (!best) return;
        drag = { name: best, ix, iy, p0: { ...this.p } };
        cv.setPointerCapture(e.pointerId);
        e.preventDefault();
      });
      cv.addEventListener('pointermove', (e) => {
        if (!drag) return;
        const [ix, iy] = this.toImage(...pos(e));
        const iw = this.src.width, ih = this.src.height;
        const p = { ...drag.p0 };
        const L = (p.cx - p.w / 2) * iw, R = (p.cx + p.w / 2) * iw;
        if (drag.name === 'top') p.top = clamp(iy / ih, 0, p.bot - 0.05);
        if (drag.name === 'bot') p.bot = clamp(iy / ih, p.top + 0.05, 1);
        if (drag.name === 'left') { const nl = Math.min(ix, R - 10); p.cx = (nl + R) / 2 / iw; p.w = (R - nl) / iw; }
        if (drag.name === 'right') { const nr = Math.max(ix, L + 10); p.cx = (L + nr) / 2 / iw; p.w = (nr - L) / iw; }
        if (drag.name === 'move') {
          const dx = (ix - drag.ix) / iw, dy = (iy - drag.iy) / ih;
          p.cx += dx; p.top += dy; p.bot += dy;
        }
        p.auto = false;
        this.p = p;
        this.draw();
        this.onChange(p);
      });
      const end = () => { drag = null; };
      cv.addEventListener('pointerup', end);
      cv.addEventListener('pointercancel', end);
    }
  }

  /* 切り抜きのライブプレビュー（棚板の上に置いた見た目） */
  function drawPreview(cv, src, p) {
    const ctx = cv.getContext('2d');
    const W = cv.width, H = cv.height;
    ctx.clearRect(0, 0, W, H);
    const g = NS.cutout.geom(p, src.width, src.height);
    const ch = H * 0.82, k = ch / (g.bot - g.top), cw = g.w * k;
    const x = (W - cw) / 2, y = H * 0.9 - ch;
    // 接地影
    const sh = ctx.createRadialGradient(W / 2, H * 0.9, 1, W / 2, H * 0.9, cw * 0.62);
    sh.addColorStop(0, 'rgba(0,0,0,0.7)'); sh.addColorStop(1, 'rgba(0,0,0,0)');
    ctx.save(); ctx.translate(W / 2, H * 0.9); ctx.scale(1, 0.16); ctx.translate(-W / 2, -H * 0.9);
    ctx.fillStyle = sh; ctx.fillRect(0, H * 0.9 - cw, W, cw * 2); ctx.restore();
    ctx.save();
    ctx.translate(x, y); ctx.scale(k, k); ctx.translate(-g.L, -g.top);
    NS.cutout.silhouette(ctx, g, NS.cutout.SHAPE.inset * g.w);
    ctx.clip();
    ctx.drawImage(src, 0, 0);
    ctx.restore();
  }

  /* ---------- 共通：フルスクリーンのフロー ---------- */
  function openFlow(html) {
    const root = $('#flow-root');
    root.innerHTML = `<div class="flow" role="dialog" aria-modal="true">${html}</div>`;
    root.classList.add('open');
    requestAnimationFrame(() => root.classList.add('visible'));
    return root.firstElementChild;
  }
  function closeFlow() {
    const root = $('#flow-root');
    root.classList.remove('visible');
    setTimeout(() => { root.classList.remove('open'); root.innerHTML = ''; }, 280);
  }

  const backIcon = '<svg viewBox="0 0 24 24" width="22" height="22" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M15 5l-7 7 7 7"/></svg>';
  const closeIcon = '<svg viewBox="0 0 24 24" width="22" height="22" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><path d="M6 6l12 12M18 6L6 18"/></svg>';

  /* ---------- 切り抜き調整ステップ（登録・再調整で共用） ---------- */
  /** 自動検出：輪郭 ＋ 傾き（確信が持てない傾きは 0 のまま＝手動で調整） */
  function detectFull(src) {
    const p = NS.cutout.detectBest(src);
    try { p.angle = NS.cutout.autoTilt(src, p); } catch (e) { p.angle = 0; }
    return p;
  }

  function cutStep(flow, src, params, { title, next, onBack, onNext }) {
    flow.innerHTML = `
      <header class="flow-head">
        <button class="icon-btn" data-a="back" aria-label="戻る">${onBack ? backIcon : closeIcon}</button>
        <div><h2>${title}</h2><p class="flow-step">${title === '缶を登録' ? '2 / 3　切り抜き' : '缶の輪郭に合わせて調整'}</p></div>
        <span class="icon-btn placeholder"></span>
      </header>
      <div class="cut-body">
        <div class="ed-host"></div>
        <aside class="cut-side">
          <canvas class="pv" width="240" height="380"></canvas>
          <p class="pv-label">棚での見え方</p>
        </aside>
      </div>
      <label class="tilt-row"><span>傾き</span>
        <input type="range" min="-10" max="10" step="0.1" class="tilt" aria-label="傾き補正">
        <output class="tilt-val"></output>
      </label>
      <p class="cut-tip">● をドラッグして上下左右の端を合わせます。缶の内側をドラッグすると全体を移動できます。</p>
      <footer class="flow-foot">
        <button class="btn ghost" data-a="auto">自動で合わせ直す</button>
        <button class="btn primary" data-a="next">${next}</button>
      </footer>`;
    const pv = flow.querySelector('.pv');
    const tilt = flow.querySelector('.tilt'), tiltVal = flow.querySelector('.tilt-val');
    let p = { angle: 0, ...params };
    let view = NS.cutout.rotated(src, p, p.angle);   // 傾き補正後の画像で輪郭を合わせる
    let raf = 0;
    const refresh = () => { cancelAnimationFrame(raf); raf = requestAnimationFrame(() => drawPreview(pv, view, p)); };
    const showTilt = () => { tilt.value = p.angle; tiltVal.textContent = (p.angle > 0 ? '+' : '') + (+p.angle).toFixed(1) + '°'; };
    const ed = new CutEditor(flow.querySelector('.ed-host'), view, p, (np) => { p = { ...np, angle: p.angle }; refresh(); });
    showTilt(); refresh();
    let tiltT = 0;
    tilt.addEventListener('input', () => {
      p.angle = +tilt.value; showTilt();
      clearTimeout(tiltT);
      tiltT = setTimeout(() => { view = NS.cutout.rotated(src, p, p.angle); ed.src = view; ed.setParams(p, false); refresh(); }, 60);
    });
    flow.onclick = async (e) => {
      const a = e.target.closest('[data-a]');
      if (!a) return;
      if (a.dataset.a === 'back') { ed.destroy(); onBack ? onBack() : closeFlow(); }
      if (a.dataset.a === 'auto') {
        p = detectFull(src); view = NS.cutout.rotated(src, p, p.angle); ed.src = view;
        ed.setParams(p, true); showTilt(); refresh();
      }
      if (a.dataset.a === 'next') { ed.destroy(); onNext(p); }
    };
  }

  /* ---------- 保存前の確認：切り抜き＋自動補正の結果 ---------- */
  async function processed(src, params) {
    const cut = await NS.cutout.render(src, params, 1400);
    const rawURL = URL.createObjectURL(cut.blob);
    let tone = null;
    try { tone = await NS.tone.analyzeURL(rawURL); } catch (e) { tone = null; }
    const shownURL = tone ? await NS.tone.displayURL(rawURL, 'preview:' + rawURL, tone) : rawURL;
    return { cut, rawURL, tone, shownURL };
  }
  function previewBlock(res, toneOn) {
    const glare = res.tone && res.tone.glare > 0.03;
    return `
      <div class="info-can"><img class="pv-img" src="${toneOn ? res.shownURL : res.rawURL}" alt="">
        <label class="tone-toggle"><input type="checkbox" class="tone-on" ${toneOn ? 'checked' : ''}> 明るさ・色を自動補正</label>
      </div>
      ${glare ? '<p class="warn">強い光の反射が写っています。白く飛んだ部分は補正できないため、気になる場合は照明の映り込みを避けて撮り直してください。</p>' : ''}`;
  }
  function bindPreview(flow, res, state) {
    const cb = flow.querySelector('.tone-on');
    if (cb) cb.addEventListener('change', () => { state.toneOn = cb.checked; flow.querySelector('.pv-img').src = cb.checked ? res.shownURL : res.rawURL; });
  }

  /* ---------- 新規登録 ---------- */
  /* 思い出の写真（任意・1枚）：棚には並べない */
  function memoryHTML(url) {
    return `
      <div class="field memo-field"><span>思い出の写真 <em class="opt">任意・1枚</em></span>
        <div class="memo-box">
          <img class="memo-img" alt="" ${url ? `src="${url}"` : 'hidden'}>
          <label class="memo-pick">${url ? '写真を変更' : '＋ 一緒に食べた料理や、その日の写真を追加'}
            <input type="file" accept="image/*" class="memo-input" hidden></label>
          <button type="button" class="memo-clear" ${url ? '' : 'hidden'}>削除</button>
        </div>
      </div>`;
  }
  function bindMemory(root, state) {
    const inp = root.querySelector('.memo-input'), img = root.querySelector('.memo-img');
    const pick = root.querySelector('.memo-pick'), clr = root.querySelector('.memo-clear');
    inp.addEventListener('change', async () => {
      const f = inp.files && inp.files[0]; if (!f) return;
      const cv = await loadFile(f);
      state.memoBlob = await new Promise((r) => cv.toBlob(r, 'image/jpeg', 0.86)); state.memoCleared = false;
      img.src = URL.createObjectURL(state.memoBlob); img.hidden = false; clr.hidden = false;
      pick.firstChild.textContent = '写真を変更';
    });
    clr.addEventListener('click', () => {
      state.memoBlob = null; state.memoCleared = true; img.hidden = true; clr.hidden = true;
      pick.firstChild.textContent = '＋ 一緒に食べた料理や、その日の写真を追加';
    });
  }

  function startRegister(onSaved) {
    const flow = openFlow('');
    let src = null, params = null, mode = 'photo';
    let video = null, spin = null;            // 360° のとき：{ blob, aspect, stats, url }
    const ui = { toneOn: true }, memo = {};

    const stepPhoto = () => {
      flow.innerHTML = `
        <header class="flow-head">
          <button class="icon-btn" data-a="close" aria-label="閉じる">${closeIcon}</button>
          <div><h2>缶を登録</h2><p class="flow-step">1 / 3　撮影</p></div>
          <span class="icon-btn placeholder"></span>
        </header>
        <div class="photo-pick">
          <div class="seg" role="tablist">
            <button role="tab" data-mode="photo" aria-selected="${mode === 'photo'}">写真</button>
            <button role="tab" data-mode="video" aria-selected="${mode === 'video'}">360° 動画</button>
          </div>
          <div class="guide">
            <svg viewBox="0 0 120 200" class="guide-can" aria-hidden="true"><path d="M30 18 Q60 6 90 18 L102 40 L102 178 Q60 194 18 178 L18 40 Z" fill="none" stroke="currentColor" stroke-width="2.5" stroke-dasharray="6 6"/></svg>
            ${mode === 'photo' ? `<ul class="guide-list">
              <li><b>正面</b>から、缶の高さの真ん中あたりで撮る</li>
              <li>缶の<b>上から下まで全体</b>が写るように</li>
              <li><b>フラッシュは使わない</b>（反射で白く飛びます）</li>
              <li><b>無地の壁</b>の前に置くと、きれいに切り抜けます</li>
            </ul>` : `<ul class="guide-list">
              <li>缶を画面の<b>中央</b>に。上から下まで全体が入る距離で</li>
              <li>スマホは<b>机などに立てかけて固定</b>し、缶の<b>フタをつまんで</b>その場で回す</li>
              <li><b>1周と少し</b>（最初の正面を過ぎるまで）を<b>10秒くらい</b>でゆっくり</li>
              <li>缶が<b>左右に動かない</b>ように。撮り始めは1秒ほど止めてから回す</li>
              <li>缶の<b>側面は手で隠さない</b>でください</li>
            </ul>`}
          </div>
          ${mode === 'video' ? (NS.capture && NS.capture.available()
            ? `<button class="pick-btn primary" data-a="live"><svg viewBox="0 0 24 24" width="22" height="22" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="8.5"/><path d="M12 7v5l3 2"/></svg>ガイド付きで撮影（おすすめ）</button>`
            : `<p class="live-na">ガイド付き撮影は、カメラが使えるページ（https）でのみ使えます</p>`) : ''}
          <label class="pick-btn ${mode === 'video' && NS.capture && NS.capture.available() ? '' : 'primary'}">
            <input type="file" accept="${mode === 'photo' ? 'image/*' : 'video/*'}" capture="environment" hidden>
            <svg viewBox="0 0 24 24" width="22" height="22" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M4 8h3l2-3h6l2 3h3v11H4z"/><circle cx="12" cy="13" r="3.5"/></svg>
            ${mode === 'photo' ? 'カメラで撮影' : 'カメラで動画を撮る'}
          </label>
          <label class="pick-btn">
            <input type="file" accept="${mode === 'photo' ? 'image/*' : 'video/*'}" hidden>
            <svg viewBox="0 0 24 24" width="22" height="22" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><rect x="3" y="4" width="18" height="16" rx="2"/><path d="M3 16l5-5 4 4 3-3 6 6"/><circle cx="15.5" cy="8.5" r="1.5"/></svg>
            ${mode === 'photo' ? '写真を選ぶ' : '動画を選ぶ'}
          </label>
          <p class="busy" hidden>${mode === 'photo' ? '写真を読み込み、缶を探しています…' : '動画を読み込んでいます…'}</p>
        </div>`;
      flow.onclick = (e) => {
        if (e.target.closest('[data-a="close"]')) closeFlow();
        const m = e.target.closest('[data-mode]'); if (m && m.dataset.mode !== mode) { mode = m.dataset.mode; stepPhoto(); }
        if (e.target.closest('[data-a="live"]')) stepLive();
      };
      flow.querySelectorAll('input[type=file]').forEach((inp) => inp.addEventListener('change', async () => {
        const f = inp.files && inp.files[0];
        if (!f) return;
        const busy = flow.querySelector('.busy'); busy.hidden = false;
        try {
          if (mode === 'photo') {
            src = await loadFile(f); spin = null;
          } else {
            const ff = await NS.spin360.firstFrame(f);
            video = ff; ff.name = f.name; ff.type = f.type; ff.size = f.size; src = ff.frame; spin = null;
          }
          await new Promise((r) => setTimeout(r, 30));
          if (mode === 'video') {
            busy.textContent = '缶の位置を探しています…';
            params = videoParams(src) || detectFull(src);   // 動きからの検出は、まだ安定しないので使わない
          } else params = detectFull(src);
          if (NS.__testParams) params = { ...NS.__testParams };   // 自動テスト用
          stepCut();
        } catch (err) {
          busy.textContent = (err && err.message) || '読み込めませんでした。別のファイルを選んでください。';
        }
      }));
    };

    /* ガイド付き撮影：録画しながら回った角度を数え、1周したら自動で止める。枠の位置はそのまま切り抜きに使う */
    const stepLive = async () => {
      flow.onclick = null;
      const r = await NS.capture.run(flow);
      if (!r) { stepPhoto(); return; }
      flow.innerHTML = `<div class="photo-pick"><p class="busy">撮影した動画を読み込んでいます…</p></div>`;
      try {
        const ff = await NS.spin360.firstFrame(r.file);
        video = ff; ff.name = r.file.name; ff.type = r.file.type; ff.size = r.file.size; ff.live = { deg: Math.round(r.deg), loopAt: r.loopAt != null ? Math.round(r.loopAt) : null, maxNcc: r.maxNcc, secs: +r.secs.toFixed(1), mime: r.mime, w: r.w, h: r.h };
        src = ff.frame; spin = null; params = { ...r.params };
        stepCut();
      } catch (err) {
        flow.innerHTML = `<div class="photo-pick"><p class="busy">${(err && err.message) || '撮影した動画を読み込めませんでした'}</p><button class="pick-btn" data-a="back">戻る</button></div>`;
        flow.onclick = (e) => { if (e.target.closest('[data-a="back"]')) stepPhoto(); };
      }
    };

    /* 360° 動画：缶の上を手でつまむので、写真用の検出は手を缶と間違えやすい。
     * 缶の左右の縦の輪郭と胴の上下（360° の処理と同じ方法）から枠を決める */
    // 回っている所から缶を探す（色や背景に左右されにくい）
    async function motionParams(v, cv) {
      try {
        const g = await NS.fastSpin.detectByMotion(v);
        if (!g) return null;
        const w = g.hw * 2;
        if (!(w > g.W * 0.12) || !(g.bot - g.top > w * 0.6)) return null;
        const top = g.top - w * 0.2, bot = g.bot + w * 0.1;   // 胴の上下に、肩とフタ・底のすぼまりの分を足す
        return { cx: g.cx / g.W, w: w / g.W, top: Math.max(0, top / g.H), bot: Math.min(1, bot / g.H), angle: 0 };
      } catch (e) { return null; }
    }
    function videoParams(cv) {
      try {
        const W = cv.width, H = cv.height;
        const d = cv.getContext('2d', { willReadFrequently: true }).getImageData(0, 0, W, H).data;
        const g = NS.fastSpin.measure(d, W, H);
        const w = g.hw * 2;
        const hh = g.bot - g.top;
        // 缶の胴は幅の約 1.2〜2.4 倍の高さ。外れていれば検出失敗として、写真用の検出に回す
        if (!(w > W * 0.15) || !(hh > w * 1.1) || !(hh < w * 2.6)) return null;
        const top = g.top - w * 0.2, bot = g.bot + w * 0.1;   // 肩とフタ、底のすぼまりの分を足す
        return { cx: g.cx / W, w: w / W, top: Math.max(0, top / H), bot: Math.min(1, bot / H), angle: 0 };
      } catch (e) { return null; }
    }

    const stepCut = () => cutStep(flow, src, params, {
      title: '缶を登録', next: mode === 'video' ? '360° を生成' : '次へ',
      onBack: stepPhoto,
      onNext: (p) => { const live = params && params.live; params = live ? { ...p, live } : p; if (mode === 'video') stepGenerate(); else stepInfo(info); },
    });
    let info = {};

    /* 360°：生成（デバッグ用に工程ごとの時間を表示） */
    const stepGenerate = async () => {
      flow.innerHTML = `
        <header class="flow-head">
          <button class="icon-btn" data-a="back" aria-label="戻る">${backIcon}</button>
          <div><h2>缶を登録</h2><p class="flow-step">2 / 3　360° を生成</p></div>
          <span class="icon-btn placeholder"></span>
        </header>
        <div class="gen">
          <p class="gen-msg">動画から 360° のラベルを作っています…</p>
          <div class="gen-bar"><i style="width:0%"></i></div>
          <p class="gen-time">0.0 秒</p>
        </div>`;
      let cancelled = false;
      flow.onclick = (e) => { if (e.target.closest('[data-a="back"]')) { cancelled = true; stepCut(); } };
      const bar = flow.querySelector('.gen-bar i'), msg = flow.querySelector('.gen-msg'), tm = flow.querySelector('.gen-time');
      const t0 = performance.now();
      const tick = setInterval(() => { tm.textContent = ((performance.now() - t0) / 1000).toFixed(1) + ' 秒'; }, 100);
      try {
        // 軽量版（端末内で約10秒）：動画を4倍速で再生しながら、約15コマ/秒を展開・位置合わせ
        msg.textContent = '動画を読み取りながら、ラベルを展開しています…';
        const res = await NS.fastSpin.generate(video.video, {
          params, playbackRate: 4, debug: (d) => { NS.__fastDbg = d; NS.__lastParams = params; },   // __fastDbg：実機テスト用の診断情報
          onProgress: (f) => { if (!cancelled) bar.style.width = (f * 92) + '%'; },
        });
        clearInterval(tick);
        if (cancelled) return;
        spin = { ...res, url: URL.createObjectURL(res.blob) };
        stepResult();
      } catch (err) {
        clearInterval(tick);
        if (cancelled) return;
        msg.textContent = '生成に失敗しました：' + ((err && err.message) || err);
      }
    };

    const stepResult = () => {
      const s = spin.stats;
      const short = s.quality === 'poor' && s.turn && s.turn < 380;
      const verdict = short
        ? `回した量が1周に足りませんでした（約 ${Math.round(s.turn)}°）。最初の正面をはっきり過ぎるまで、もう少し長く回して撮り直してください`
        : { good: 'きれいに1周つながりました', fair: '1周つながりましたが、回転が1周に少し足りない可能性があります', poor: '1周を確認できませんでした（回し方が足りない／缶を見失った可能性）' }[s.quality];
      flow.innerHTML = `
        <header class="flow-head">
          <button class="icon-btn" data-a="back" aria-label="戻る">${backIcon}</button>
          <div><h2>缶を登録</h2><p class="flow-step">2 / 3　360° の確認</p></div>
          <span class="icon-btn placeholder"></span>
        </header>
        <div class="spin-stage"><canvas class="spin-cv"></canvas></div>
        <p class="gen-verdict ${s.quality}">${verdict}</p>
        <p class="gen-debug">${NS.spin360.fmtStats(s)}</p>
        <details class="gen-flat"><summary>展開図を見る</summary><img src="${spin.url}" alt="ラベルの展開図"></details>
        <button class="link-btn gen-diag" data-a="diag">診断データを保存（うまくいかない時に送ってください）</button>
        <footer class="flow-foot">
          <button class="btn ghost" data-a="retake">撮り直す</button>
          <button class="btn primary" data-a="next">次へ</button>
        </footer>`;
      const viewer = new NS.spin360.Viewer(flow.querySelector('.spin-cv'), spin.url, spin.aspect);
      flow.onclick = (e) => {
        const a = e.target.closest('[data-a]'); if (!a) return;
        if (a.dataset.a === 'back') { viewer.destroy(); stepCut(); }
        if (a.dataset.a === 'retake') { viewer.destroy(); spin = null; stepPhoto(); }
        if (a.dataset.a === 'next') { viewer.destroy(); stepInfo(info); }
        if (a.dataset.a === 'diag') saveDiag(s);
      };
    };

    // 診断データ：どの時点で缶を見失ったか等を、こちらで再現するための情報（画像は含めない）
    const saveDiag = async (s) => {
      const d = NS.__fastDbg || {};
      const v = video && video.video;
      const out = {
        app: 'CanShelf', at: new Date().toISOString(), ua: navigator.userAgent,
        video: v ? { w: v.videoWidth, h: v.videoHeight, dur: v.duration, name: video.name || null, type: video.type || null, live: video.live || null } : null,
        params: NS.__lastParams || null, stats: s,
        dbg: { geo: d.geo, eye: d.eye, Cest: d.Cest, period: d.period, loopS: d.loopS, scS: d.scS, steps: d.steps, loopCands: d.loopCands },
      };
      const blob = new Blob([JSON.stringify(out)], { type: 'application/json' });
      const name = `canshelf-diag-${Date.now()}.json`;
      // 公開ページの中では、ファイルの保存は表示側の「保存」機能を通す（確認が出る）
      try {
        const dl = window.claude && window.claude.use ? await window.claude.use('downloads') : null;
        if (dl) { await dl.save({ filename: name, data: blob }); return; }
      } catch (e) { if (e && e.code === 'declined') return; }
      try {
        const file = new File([blob], name, { type: 'application/json' });
        if (navigator.canShare && navigator.canShare({ files: [file] })) { await navigator.share({ files: [file], title: 'CanShelf 診断データ' }); return; }
      } catch (e) { if (e && e.name === 'AbortError') return; }
      const a = document.createElement('a'); a.href = URL.createObjectURL(blob); a.download = name; document.body.appendChild(a); a.click();
      setTimeout(() => { URL.revokeObjectURL(a.href); a.remove(); }, 2000);
    };

    const stepInfo = async (values = {}) => {
      flow.innerHTML = `
        <header class="flow-head">
          <button class="icon-btn" data-a="back" aria-label="戻る">${backIcon}</button>
          <div><h2>缶を登録</h2><p class="flow-step">3 / 3　確認と情報</p></div>
          <span class="icon-btn placeholder"></span>
        </header>
        <form class="info-form" novalidate>
          <div class="pv-host"><p class="busy">切り抜きと補正の結果を作っています…</p></div>
          ${spin ? '<p class="spin-badge">360° ビュー付き（詳細画面で回せます）</p>' : ''}
          ${fieldsHTML(values)}
          ${memoryHTML(memo.memoBlob ? URL.createObjectURL(memo.memoBlob) : '')}
          <footer class="flow-foot single"><button class="btn primary" type="submit" disabled>バックヤードに登録</button></footer>
        </form>`;
      const form = flow.querySelector('form');
      hideErrOnInput(form); bindMemory(form, memo);
      flow.onclick = (e) => {
        if (e.target.closest('[data-a="back"]')) { info = readFields(form, true) || info; if (spin) stepResult(); else stepCut(); }
      };
      const res = await processed(src, params);   // 棚に並べる正面の切り抜き（360° のときは最初のコマから）
      flow.querySelector('.pv-host').innerHTML = previewBlock(res, ui.toneOn);
      bindPreview(flow, res, ui);
      form.querySelector('[type=submit]').disabled = false;
      form.addEventListener('submit', async (e) => {
        e.preventDefault();
        const v = readFields(form);
        if (!v) return;
        const btn = form.querySelector('[type=submit]');
        btn.disabled = true; btn.textContent = '保存しています…';
        const id = 'r' + Date.now().toString(36) + Math.random().toString(36).slice(2, 5);
        const orig = await NS.cutout.downscale(src, 1600);
        // 元画像・切り抜き画像（未補正）・補正パラメータ・360°・思い出の写真を別々に保存する
        await NS.images.put('orig:' + id, orig);
        await NS.images.put('cut:' + id, res.cut.blob);
        if (spin) await NS.images.put('pano:' + id, spin.blob);
        if (memo.memoBlob) await NS.images.put('memo:' + id, memo.memoBlob);
        const entry = {
          id, userId: 'local', beerName: v.name, drankOn: v.date, review: v.review, sizeOverride: v.size || undefined,
          style: v.style, country: v.country, volumeMl: v.volume,
          captureMode: spin ? 'video360' : 'photo',
          originalImagePath: 'idb:orig:' + id, cutoutImagePath: 'idb:cut:' + id,
          cutoutAspect: res.cut.aspect, sizeClass: res.cut.sizeClass, cutoutParams: params,
          tone: ui.toneOn ? res.tone : null, toneOff: !ui.toneOn,
          panoImagePath: spin ? 'idb:pano:' + id : undefined, panoAspect: spin ? spin.aspect : undefined,
          panoStats: spin ? spin.stats : undefined,
          memoryImagePath: memo.memoBlob ? 'idb:memo:' + id : undefined,
          createdAt: new Date().toISOString(),
        };
        closeFlow();
        onSaved(entry);
      });
    };

    stepPhoto();
  }

  /* ---------- 編集（情報＋切り抜き・傾き・補正の再調整） ---------- */
  function startEdit(entry, onSaved) {
    const flow = openFlow('');
    let src = null, params = entry.cutoutParams || null, res = null;
    const ui = { toneOn: !entry.toneOff }, memo = {};
    let values = { name: entry.beerName, date: entry.drankOn, review: entry.review, size: entry.sizeOverride || '',
      style: entry.style || '', country: entry.country || '', volume: entry.volumeMl || '' };
    const canRecut = !!(entry.originalImagePath && entry.originalImagePath.startsWith('idb:'));

    const stepInfo = async () => {
      flow.innerHTML = `
        <header class="flow-head">
          <button class="icon-btn" data-a="close" aria-label="閉じる">${closeIcon}</button>
          <div><h2>登録情報の編集</h2><p class="flow-step">${esc(entry.beerName)}</p></div>
          <span class="icon-btn placeholder"></span>
        </header>
        <form class="info-form" novalidate>
          <div class="pv-host"><div class="info-can"><img class="pv-img" alt=""></div></div>
          ${canRecut ? '<button type="button" class="btn ghost small recut-btn" data-a="recut">切り抜き・傾きを調整</button>' : ''}
          ${fieldsHTML(values, true)}
          <div class="memo-host"></div>
          <footer class="flow-foot single"><button class="btn primary" type="submit">保存</button></footer>
        </form>`;
      if (res) { flow.querySelector('.pv-host').innerHTML = previewBlock(res, ui.toneOn); bindPreview(flow, res, ui); }
      else flow.querySelector('.pv-img').src = await NS.images.canURL(entry);
      flow.onclick = async (e) => {
        const a = e.target.closest('[data-a]');
        if (!a) return;
        if (a.dataset.a === 'close') closeFlow();
        if (a.dataset.a === 'recut') {
          values = readFields(flow.querySelector('form'), true) || values;
          if (!src) {
            const blob = await NS.images.get(entry.originalImagePath.slice(4));
            if (!blob) { NS.app.toast('元の写真が見つかりませんでした'); return; }
            src = await loadBlob(blob);
          }
          if (!params) params = detectFull(src);
          cutStep(flow, src, params, {
            title: '切り抜きを調整', next: '決定',
            onBack: stepInfo,
            onNext: async (p) => { params = p; res = await processed(src, params); stepInfo(); },
          });
        }
      };
      hideErrOnInput(flow.querySelector('form'));
      const memoURL = memo.memoBlob ? URL.createObjectURL(memo.memoBlob) : (memo.memoCleared ? '' : await NS.images.urlFor(entry.memoryImagePath));
      flow.querySelector('.memo-host').innerHTML = memoryHTML(memoURL || '');
      bindMemory(flow.querySelector('.memo-host'), memo);
      flow.querySelector('form').addEventListener('submit', async (e) => {
        e.preventDefault();
        const v = readFields(e.target);
        if (!v) return;
        const patch = { beerName: v.name, drankOn: v.date, review: v.review, sizeOverride: v.size || undefined,
          style: v.style, country: v.country, volumeMl: v.volume };
        if (memo.memoBlob) { await NS.images.put('memo:' + entry.id, memo.memoBlob); patch.memoryImagePath = 'idb:memo:' + entry.id; }
        else if (memo.memoCleared && entry.memoryImagePath) { await NS.images.del('memo:' + entry.id); patch.memoryImagePath = undefined; }
        if (res) {
          await NS.images.put('cut:' + entry.id, res.cut.blob);
          Object.assign(patch, { cutoutAspect: res.cut.aspect, sizeClass: res.cut.sizeClass, cutoutParams: params,
            tone: ui.toneOn ? res.tone : null, toneOff: !ui.toneOn });
        }
        closeFlow();
        onSaved(patch, !!res);
      });
    };
    stepInfo();
  }

  /* ---------- 再処理（STEP 6）：保存してある元画像から作り直す。失敗したら従来の画像を残す ---------- */
  async function reprocess(entry) {
    if (!entry.originalImagePath || !entry.originalImagePath.startsWith('idb:')) return null;
    const blob = await NS.images.get(entry.originalImagePath.slice(4));
    if (!blob) return null;
    const src = await loadBlob(blob);
    const params = entry.cutoutParams ? { ...entry.cutoutParams } : detectFull(src);
    if (params.angle === undefined) { try { params.angle = NS.cutout.autoTilt(src, params); } catch (e) { params.angle = 0; } }
    const res = await processed(src, params);
    if (!res.cut.blob) return null;
    await NS.images.put('cut:' + entry.id, res.cut.blob);
    return { cutoutAspect: res.cut.aspect, sizeClass: res.cut.sizeClass, cutoutParams: params,
      tone: entry.toneOff ? null : res.tone };
  }

  const STYLE_HINTS = ['IPA', 'Hazy IPA', 'West Coast IPA', 'DIPA', 'Session IPA', 'Pale Ale', 'Pilsner', 'Lager', 'Weizen', 'Witbier', 'Saison', 'Sour', 'Gose', 'Stout', 'Porter', 'Brown Ale', 'Fruit Beer'];
  const COUNTRY_HINTS = ['日本', 'アメリカ', 'カナダ', 'イギリス', 'アイルランド', 'ベルギー', 'ドイツ', 'チェコ', 'オランダ', 'デンマーク', 'ノルウェー', 'スウェーデン', 'スペイン', 'イタリア', 'オーストラリア', 'ニュージーランド'];
  function fieldsHTML(v, withSize) {
    const today = NS.data.localToday();
    const opt = (val, label) => `<option value="${val}" ${(v.size || '') === val ? 'selected' : ''}>${label}</option>`;
    return `
      <label class="field"><span>ビールの名称 <em>必須</em></span>
        <input name="name" type="text" maxlength="80" placeholder="例：ねこぱんち" value="${esc(v.name)}" autocomplete="off" enterkeyhint="next">
        <small class="err" hidden>名称を入力してください</small></label>
      <label class="field"><span>飲んだ日</span>
        <input name="date" type="date" value="${esc(v.date || today)}" max="${today}"></label>
      <label class="field"><span>一言レビュー <em class="opt">任意</em></span>
        <textarea name="review" rows="2" maxlength="140" placeholder="香り・味・思い出など">${esc(v.review)}</textarea></label>
      <div class="field-row">
        <label class="field"><span>種別 <em class="opt">任意</em></span>
          <input name="style" type="text" maxlength="40" list="dl-style" placeholder="例：Hazy IPA" value="${esc(v.style)}" autocomplete="off"></label>
        <label class="field"><span>国名 <em class="opt">任意</em></span>
          <input name="country" type="text" maxlength="24" list="dl-country" placeholder="例：日本" value="${esc(v.country)}" autocomplete="off"></label>
      </div>
      <label class="field"><span>容量 <em class="opt">任意</em></span>
        <select name="volume">${[['', '未登録'], ['250', '250ml'], ['330', '330ml'], ['350', '350ml'], ['355', '355ml（12oz）'], ['440', '440ml'], ['473', '473ml（16oz）'], ['500', '500ml'], ['568', '568ml（1パイント）']]
          .map(([val, label]) => `<option value="${val}" ${String(v.volume || '') === val ? 'selected' : ''}>${label}</option>`).join('')}</select></label>
      <datalist id="dl-style">${STYLE_HINTS.map((x) => `<option value="${x}">`).join('')}</datalist>
      <datalist id="dl-country">${COUNTRY_HINTS.map((x) => `<option value="${x}">`).join('')}</datalist>
      ${withSize !== false ? `<label class="field"><span>缶のサイズ（棚での高さ）</span>
        <select name="size">${opt('', '自動判定')}${opt('regular', '350ml 前後')}${opt('tall', '500ml 前後')}</select></label>` : ''}`;
  }
  function hideErrOnInput(form) {
    form.querySelector('[name="name"]').addEventListener('input', () => { form.querySelector('.err').hidden = true; });
  }
  function readFields(form, silent) {
    const f = (n) => form.querySelector(`[name="${n}"]`);
    const name = f('name').value.trim();
    const err = form.querySelector('.err');
    if (!name) {
      if (!silent) { err.hidden = false; f('name').focus(); }
      return null;
    }
    err.hidden = true;
    return { name, date: f('date').value || NS.data.localToday(), review: f('review').value.trim(), size: f('size') ? f('size').value : '',
      style: f('style').value.trim(), country: f('country').value.trim(), volume: f('volume').value ? +f('volume').value : null };
  }

  NS.register = { startRegister, startEdit, reprocess, closeFlow };
})(window.CanShelf = window.CanShelf || {});

