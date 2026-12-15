/* space.js */
/* デジタルギャラリー：棚板のない空間に、コレクションの缶が浮かぶ（シェルフとは独立した鑑賞機能）
 *  - 缶はゆるい格子に沿って並び、奥行き（手前・中・奥の 3 層）を持つ。1 本ずつ違うリズムで上下に漂う
 *  - スワイプで視点移動（手前の缶ほど速く動く）、ピンチ／ホイールで拡大縮小
 *  - タップした缶が中央へ寄り、ほかの缶は暗く沈む。もう一度タップ（または「戻る」）で元の視点へ
 *  - 展示テーマ：SPACE / WHITE VOID / DARK MATTER（THEMES に足せば増やせる）
 * 缶の画像は登録済みのものをそのまま使う（正面だけの画像から側面・背面を作ることはしない）。 */
(function (NS) {
  'use strict';

  const THEMES = {
    space: { label: 'SPACE', sub: '星の漂う宇宙空間' },
    white: { label: 'WHITE VOID', sub: '白い無限の展示空間' },
    dark: { label: 'DARK MATTER', sub: '黒い空間と輪郭の光' },
  };
  const themeKey = () => (THEMES[NS.settings.space] ? NS.settings.space : 'space');
  const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
  const esc = (t) => String(t == null ? '' : t).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const ease = (k) => (k < 0.5 ? 4 * k * k * k : 1 - Math.pow(-2 * k + 2, 3) / 2);

  /* 背景の粒（星・塵）。視点の移動に、層ごとに違う速さでついてくる */
  function makeSky(cv) {
    const ctx = cv.getContext('2d');
    const dpr = Math.min(2, window.devicePixelRatio || 1);
    let W = 0, H = 0;
    const r = NS.data.rng(4242);
    const stars = Array.from({ length: 260 }, () => ({ x: r(), y: r(), l: Math.floor(r() * 3), s: 0.4 + r() * 1.3, ph: r() * 6.3, sp: 0.6 + r() * 1.6 }));
    const motes = Array.from({ length: 46 }, () => ({ x: r(), y: r(), s: 1 + r() * 2.6, vx: (r() - 0.5) * 0.004, vy: -0.002 - r() * 0.004, ph: r() * 6.3 }));
    const size = () => { W = cv.clientWidth; H = cv.clientHeight; cv.width = W * dpr; cv.height = H * dpr; ctx.setTransform(dpr, 0, 0, dpr, 0, 0); };
    size();
    const wrap = (v) => ((v % 1) + 1) % 1;
    function draw(t, cam, theme) {
      ctx.clearRect(0, 0, W, H);
      if (theme === 'space') {
        ctx.globalCompositeOperation = 'lighter';
        for (const s of stars) {
          const par = [0.04, 0.08, 0.14][s.l];
          const x = wrap(s.x - (cam.x * par) / W) * W, y = wrap(s.y - (cam.y * par) / H) * H;
          const a = (0.35 + 0.65 * (0.5 + 0.5 * Math.sin(s.ph + t * s.sp))) * [0.45, 0.7, 1][s.l];
          ctx.fillStyle = `rgba(220,230,255,${a.toFixed(3)})`;
          ctx.beginPath(); ctx.arc(x, y, s.s * [0.6, 0.85, 1.1][s.l], 0, 6.283); ctx.fill();
        }
      }
      // 漂う塵（WHITE VOID は淡い灰色、ほかは光の粒）
      ctx.globalCompositeOperation = theme === 'white' ? 'source-over' : 'lighter';
      for (const m of motes) {
        m.x = wrap(m.x + m.vx * 0.016); m.y = wrap(m.y + m.vy * 0.016);
        const x = wrap(m.x - (cam.x * 0.22) / W) * W, y = wrap(m.y - (cam.y * 0.22) / H) * H;
        const a = 0.5 + 0.5 * Math.sin(m.ph + t * 0.7);
        const R = m.s * (theme === 'white' ? 3.2 : 2.4);
        const g = ctx.createRadialGradient(x, y, 0, x, y, R);
        const c = theme === 'white' ? `rgba(120,116,110,${(0.07 * a).toFixed(3)})` : theme === 'dark' ? `rgba(190,170,255,${(0.16 * a).toFixed(3)})` : `rgba(170,200,255,${(0.14 * a).toFixed(3)})`;
        g.addColorStop(0, c); g.addColorStop(1, 'rgba(0,0,0,0)');
        ctx.fillStyle = g; ctx.beginPath(); ctx.arc(x, y, R, 0, 6.283); ctx.fill();
      }
    }
    return { draw, size };
  }

  /**
   * 開く。items: [{ id, no, name, brewery, aspect, url, hd: () => Promise<url> }]
   */
  function open(items, { onClose } = {}) {
    const root = document.createElement('div');
    root.className = 'spc';
    root.dataset.theme = themeKey();
    root.setAttribute('role', 'dialog'); root.setAttribute('aria-modal', 'true'); root.setAttribute('aria-label', 'デジタルギャラリー');
    root.innerHTML = `
      <div class="spc-bg" data-bg="space"></div><div class="spc-bg" data-bg="white"></div><div class="spc-bg" data-bg="dark"></div>
      <canvas class="spc-sky" aria-hidden="true"></canvas>
      <div class="spc-world"></div>
      <div class="spc-veil" aria-hidden="true"></div>
      <div class="spc-caption" aria-live="polite"><small class="spc-no"></small><span class="spc-name"></span><span class="spc-brewery"></span></div>
      <div class="spc-ui">
        <button class="spc-x" data-spc="close" aria-label="ギャラリーを閉じる">✕</button>
        <button class="spc-back" data-spc="back" hidden>‹ 戻る</button>
        <p class="spc-hint">スワイプで移動 ・ ピンチで拡大 ・ 缶をタップ</p>
        <div class="spc-themes" role="tablist">${Object.entries(THEMES).map(([k, p]) =>
          `<button class="spc-theme" data-theme="${k}" role="tab" aria-selected="${themeKey() === k}" title="${p.sub}"><i></i>${p.label}</button>`).join('')}</div>
      </div>`;
    document.body.appendChild(root);
    const world = root.querySelector('.spc-world');
    const sky = makeSky(root.querySelector('.spc-sky'));

    /* ---- 配置：ゆるい格子（行ごとに半分ずらす）＋ わずかな揺らぎ ＋ 3 層の奥行き ---- */
    const N = items.length;
    const rng = NS.data.rng(7);
    let W = root.clientWidth, H = root.clientHeight;
    const baseH = () => clamp(Math.min(W, H) * 0.3, 110, 200);     // 手前の層での缶の高さ（拡大率 1 のとき）
    const cols = Math.max(3, Math.round(Math.sqrt(N * 1.6)));
    const SX = 1.0, SY = 1.25;                                     // 格子の間隔（缶の高さを 1 とした単位）
    const nodes = items.map((it, i) => {
      const row = Math.floor(i / cols), col = i % cols;
      const depth = [0, 0.45, 0.85][(i * 7 + row * 2) % 3];       // 手前・中・奥を混ぜる
      const el = document.createElement('button');
      el.className = 'spc-can'; el.dataset.id = it.id;
      el.setAttribute('aria-label', `${it.name}${it.brewery ? '（' + it.brewery + '）' : ''}`);
      el.innerHTML = `<img src="${esc(it.url || '')}" alt="" draggable="false">`;
      if (!it.url && it.load) it.load().then((u) => { if (u) el.querySelector('img').src = u; });
      el.style.zIndex = String(Math.round((1 - depth) * 10));
      if (depth > 0.7) el.classList.add('far'); else if (depth > 0.3) el.classList.add('mid');
      world.appendChild(el);
      return {
        it, el, depth,
        x: (col - (cols - 1) / 2 + (row % 2 ? 0.5 : 0) + (rng() - 0.5) * 0.35) * SX,
        y: (row - (Math.ceil(N / cols) - 1) / 2 + (rng() - 0.5) * 0.3) * SY,
        ph: rng() * 6.283, sp: 0.5 + rng() * 0.45, amp: 0.035 + rng() * 0.03, rot: (rng() - 0.5) * 2.4,
      };
    });
    const rows = Math.ceil(N / cols);
    const bounds = { x: (cols / 2 + 0.5) * SX, y: (rows / 2 + 0.3) * SY };

    // 視点：cam.x / cam.y（缶の高さ単位）と拡大率 zoom
    const cam = { x: 0, y: 0, zoom: 1 };
    let vel = { x: 0, y: 0 }, anim = null, focus = null, saved = null;
    // 開いたとき：遠くから空間に入っていくように、視点を引いた状態から寄せる
    cam.zoom = 0.42; cam.y = 0.6;
    anim = { from: { ...cam }, to: { x: 0, y: 0, zoom: 1 }, t0: performance.now() + 150, ms: 1900 };
    const parOf = (d) => 1 - 0.55 * d;          // 視点移動への追従（奥ほど遅い）
    const sizeOf = (d) => 1 - 0.5 * d;           // 大きさ（奥ほど小さい）
    const spreadOf = (d) => 1 - 0.3 * d;         // 並びの広がり（奥ほど詰まる）

    function project(n, t) {
      const h = baseH() * cam.zoom * sizeOf(n.depth);
      const bob = Math.sin(t * n.sp + n.ph) * n.amp * (n === focus ? 0.35 : 1);
      const k = baseH() * cam.zoom * spreadOf(n.depth);
      const X = W / 2 + (n.x - cam.x * parOf(n.depth)) * k;
      const Y = H * 0.47 + (n.y + bob - cam.y * parOf(n.depth)) * k;
      return { X, Y, h, w: h * (n.it.aspect || 0.53) };
    }

    let raf = 0, t0 = performance.now(), last = t0;
    function frame(now) {
      const t = (now - t0) / 1000, dt = Math.min(0.05, (now - last) / 1000); last = now;
      if (anim) {
        const k = clamp((now - anim.t0) / anim.ms, 0, 1), e = ease(k);   // t0 が少し先なら、その間は始点のまま
        cam.x = anim.from.x + (anim.to.x - anim.from.x) * e;
        cam.y = anim.from.y + (anim.to.y - anim.from.y) * e;
        cam.zoom = anim.from.zoom + (anim.to.zoom - anim.from.zoom) * e;
        if (k >= 1) { const cb = anim.done; anim = null; cb && cb(); }
      } else if (!drag && !focus && (Math.abs(vel.x) + Math.abs(vel.y) > 1e-4)) {
        // 指を離したあとの慣性
        cam.x = clamp(cam.x + vel.x * dt * 60, -bounds.x, bounds.x);
        cam.y = clamp(cam.y + vel.y * dt * 60, -bounds.y, bounds.y);
        vel.x *= Math.pow(0.9, dt * 60); vel.y *= Math.pow(0.9, dt * 60);
      }
      for (const n of nodes) {
        const p = project(n, t);
        // 画面の外は描かない（動きを軽く保つ）
        const off = p.X < -p.w || p.X > W + p.w || p.Y < -p.h || p.Y > H + p.h;
        if (off) { if (!n.hidden) { n.el.style.visibility = 'hidden'; n.hidden = true; } continue; }
        if (n.hidden) { n.el.style.visibility = ''; n.hidden = false; }
        const tilt = n === focus ? 0 : n.rot * Math.sin(t * n.sp * 0.7 + n.ph);
        // 大きさは拡大率が変わったときだけ書き換える（ふだんの浮遊は位置だけ動かして軽く保つ）
        if (Math.abs((n.lw || 0) - p.w) > 0.4) { n.lw = p.w; n.el.style.width = p.w.toFixed(1) + 'px'; n.el.style.height = p.h.toFixed(1) + 'px'; }
        n.el.style.transform = `translate3d(${(p.X - p.w / 2).toFixed(1)}px,${(p.Y - p.h / 2).toFixed(1)}px,0) rotate(${tilt.toFixed(2)}deg)`;
      }
      sky.draw(t, { x: cam.x * baseH() * cam.zoom, y: cam.y * baseH() * cam.zoom }, root.dataset.theme);
      raf = requestAnimationFrame(frame);
    }
    raf = requestAnimationFrame(frame);

    /* ---- タップした缶を中央へ ---- */
    const caption = root.querySelector('.spc-caption');
    function focusOn(n) {
      if (focus === n) return unfocus();
      if (!focus) saved = { x: cam.x, y: cam.y, zoom: cam.zoom };
      nodes.forEach((m) => m.el.classList.toggle('focus', m === n));
      focus = n;
      root.classList.add('focusing');
      root.querySelector('.spc-back').hidden = false;
      // 缶の高さが画面の約 58% になる拡大率で、缶が中央に来る視点
      const zoom = clamp((H * 0.58) / (baseH() * sizeOf(n.depth)), 0.5, 4);
      const par = parOf(n.depth);
      const t = (performance.now() - t0) / 1000;
      const bob = Math.sin(t * n.sp + n.ph) * n.amp * 0.35;
      const to = { x: n.x / par, y: (n.y + bob - (H * 0.03) / (baseH() * zoom * spreadOf(n.depth))) / par, zoom };
      anim = { from: { ...cam }, to, t0: performance.now(), ms: 850 };
      caption.querySelector('.spc-no').textContent = n.it.no ? 'No. ' + n.it.no : '';
      caption.querySelector('.spc-name').textContent = n.it.name;
      caption.querySelector('.spc-brewery').textContent = n.it.brewery || '';
      // 大きく見るので高解像度に差し替える
      if (n.it.hd && !n.hdDone) n.it.hd().then((u) => { if (u) { const img = new Image(); img.src = u; img.decode().catch(() => {}).then(() => { n.el.querySelector('img').src = u; n.hdDone = true; }); } });
    }
    function unfocus() {
      if (!focus) return;
      focus.el.classList.remove('focus');
      focus = null;
      root.classList.remove('focusing');
      root.querySelector('.spc-back').hidden = true;
      anim = { from: { ...cam }, to: saved || { x: 0, y: 0, zoom: 1 }, t0: performance.now(), ms: 750 };
    }

    /* ---- 指・マウスの操作 ---- */
    const pts = new Map();
    let drag = null, moved = 0, pinch = null;
    root.addEventListener('pointerdown', (e) => {
      if (e.target.closest('.spc-ui button')) return;
      root.setPointerCapture && root.setPointerCapture(e.pointerId);
      pts.set(e.pointerId, { x: e.clientX, y: e.clientY });
      if (pts.size === 1) { drag = { x: e.clientX, y: e.clientY, cx: cam.x, cy: cam.y, t: performance.now(), target: e.target.closest('.spc-can') }; moved = 0; vel = { x: 0, y: 0 }; }
      if (pts.size === 2) {
        const [a, b] = [...pts.values()];
        pinch = { d: Math.hypot(a.x - b.x, a.y - b.y), zoom: cam.zoom };
        drag = null;
      }
    });
    root.addEventListener('pointermove', (e) => {
      if (!pts.has(e.pointerId)) return;
      const prev = pts.get(e.pointerId);
      pts.set(e.pointerId, { x: e.clientX, y: e.clientY });
      if (pinch && pts.size === 2) {
        const [a, b] = [...pts.values()];
        cam.zoom = clamp(pinch.zoom * Math.hypot(a.x - b.x, a.y - b.y) / Math.max(1, pinch.d), 0.45, 3.2);
        moved = 99; return;
      }
      if (!drag || focus || anim) return;
      const k = baseH() * cam.zoom;
      const dx = e.clientX - drag.x, dy = e.clientY - drag.y;
      moved = Math.max(moved, Math.hypot(dx, dy));
      cam.x = clamp(drag.cx - dx / k, -bounds.x, bounds.x);
      cam.y = clamp(drag.cy - dy / k, -bounds.y, bounds.y);
      vel = { x: -(e.clientX - prev.x) / k, y: -(e.clientY - prev.y) / k };
    });
    const up = (e) => {
      if (!pts.has(e.pointerId)) return;
      pts.delete(e.pointerId);
      if (pts.size < 2) pinch = null;
      if (pts.size === 0 && drag) {
        if (moved < 8) {
          const hit = drag.target && nodes.find((n) => n.el === drag.target);
          if (hit) focusOn(hit); else if (focus) unfocus();
        }
        drag = null;
      }
    };
    root.addEventListener('pointerup', up);
    root.addEventListener('pointercancel', up);
    root.addEventListener('wheel', (e) => {
      e.preventDefault();
      if (focus) return;
      cam.zoom = clamp(cam.zoom * Math.exp(-e.deltaY * 0.0015), 0.45, 3.2);
    }, { passive: false });
    root.addEventListener('click', (e) => {
      const b = e.target.closest('[data-spc]');
      if (b) { b.dataset.spc === 'close' ? close() : unfocus(); return; }
      const th = e.target.closest('.spc-theme');
      if (th) {
        NS.settings.space = th.dataset.theme; NS.data.saveSettings();
        root.dataset.theme = th.dataset.theme;
        root.querySelectorAll('.spc-theme').forEach((x) => x.setAttribute('aria-selected', x === th));
      }
    });
    const onKey = (e) => {
      if (e.key === 'Escape') { e.stopPropagation(); focus ? unfocus() : close(); }
    };
    window.addEventListener('keydown', onKey, true);
    const onResize = () => { W = root.clientWidth; H = root.clientHeight; sky.size(); };
    window.addEventListener('resize', onResize);
    setTimeout(() => root.classList.add('hint-off'), 4200);
    requestAnimationFrame(() => root.classList.add('open'));

    function close() {
      window.removeEventListener('keydown', onKey, true);
      window.removeEventListener('resize', onResize);
      root.classList.remove('open');
      setTimeout(() => { cancelAnimationFrame(raf); root.remove(); }, 420);
      onClose && onClose();
    }
    return { close };
  }

  NS.space = { open, THEMES, themeKey };
})(window.CanShelf = window.CanShelf || {});
