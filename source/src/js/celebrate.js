/* celebrate.js */
/* 新しい缶を登録したときの演出（約 4.5 秒・タップでスキップ）
 * 暗転 → スポットライト → 缶が浮かび上がる → 光の粒 → 缶がゆっくり揺れる → No. と名前 → 棚へ
 * 缶の画像そのものは加工しない（光の筋は、缶の形に切り抜いた別の層を一瞬重ねるだけ）。 */
(function (NS) {
  'use strict';

  const esc = (t) => String(t == null ? '' : t).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const reduce = () => window.matchMedia && matchMedia('(prefers-reduced-motion: reduce)').matches;

  /* 光の粒：缶のまわりから、ゆっくり立ちのぼる金色の粒と、一度だけ広がる淡い輪 */
  function particles(cv, box) {
    const ctx = cv.getContext('2d');
    const dpr = Math.min(2, window.devicePixelRatio || 1);
    let W = 0, H = 0;
    const size = () => { W = cv.clientWidth; H = cv.clientHeight; cv.width = W * dpr; cv.height = H * dpr; ctx.setTransform(dpr, 0, 0, dpr, 0, 0); };
    size();
    const rnd = (a, b) => a + Math.random() * (b - a);
    const P = [];
    const t0 = performance.now();
    let burstDone = false, stop = false, last = t0;
    const center = () => { const r = box(); return { x: r.left + r.width / 2, y: r.top + r.height / 2, w: r.width, h: r.height }; };
    const spawn = (c, burst) => {
      if (burst) {
        const a = rnd(0, Math.PI * 2), sp = rnd(18, 70);
        return { x: c.x + Math.cos(a) * c.w * 0.3, y: c.y + Math.sin(a) * c.h * 0.25, vx: Math.cos(a) * sp, vy: Math.sin(a) * sp * 0.7 - 8, r: rnd(0.6, 1.8), life: rnd(1.4, 2.6), age: 0, tw: rnd(0, 6) };
      }
      return { x: c.x + rnd(-0.75, 0.75) * c.w, y: c.y + rnd(0.1, 0.55) * c.h, vx: rnd(-6, 6), vy: rnd(-34, -12), r: rnd(0.5, 1.6), life: rnd(2, 3.6), age: 0, tw: rnd(0, 6) };
    };
    const frame = (now) => {
      if (stop) return;
      const dt = Math.min(0.05, (now - last) / 1000); last = now;
      const t = (now - t0) / 1000, c = center();
      if (t > 1.0 && P.length < 140) for (let i = 0; i < 3; i++) P.push(spawn(c, false));
      if (t > 1.25 && !burstDone) { burstDone = true; for (let i = 0; i < 70; i++) P.push(spawn(c, true)); }
      ctx.clearRect(0, 0, W, H);
      ctx.globalCompositeOperation = 'lighter';
      for (let i = P.length - 1; i >= 0; i--) {
        const p = P[i];
        p.age += dt; if (p.age > p.life) { P.splice(i, 1); continue; }
        p.x += p.vx * dt; p.y += p.vy * dt; p.vx *= 0.985; p.vy *= 0.985;
        const k = p.age / p.life, a = Math.sin(Math.PI * k) * (0.55 + 0.45 * Math.sin(p.tw + t * 5));
        const g = ctx.createRadialGradient(p.x, p.y, 0, p.x, p.y, p.r * 5);
        g.addColorStop(0, `rgba(255,236,196,${(0.85 * a).toFixed(3)})`);
        g.addColorStop(0.35, `rgba(255,206,130,${(0.35 * a).toFixed(3)})`);
        g.addColorStop(1, 'rgba(255,190,110,0)');
        ctx.fillStyle = g; ctx.beginPath(); ctx.arc(p.x, p.y, p.r * 5, 0, Math.PI * 2); ctx.fill();
      }
      requestAnimationFrame(frame);
    };
    requestAnimationFrame(frame);
    window.addEventListener('resize', size);
    return () => { stop = true; window.removeEventListener('resize', size); };
  }

  /**
   * 演出を再生する。{ url, aspect, no, name, brewery } → 終わる（またはスキップされる）と解決する Promise
   */
  function play({ url, aspect = 0.53, no, name, brewery }) {
    return new Promise((resolve) => {
      const root = document.createElement('div');
      root.className = 'cel' + (reduce() ? ' reduced' : '');
      root.setAttribute('role', 'dialog'); root.setAttribute('aria-label', '新しいコレクション');
      root.style.setProperty('--asp', aspect);
      root.innerHTML = `
        <div class="cel-spot" aria-hidden="true"></div>
        <canvas class="cel-fx" aria-hidden="true"></canvas>
        <div class="cel-stage">
          <div class="cel-floor" aria-hidden="true"></div>
          <div class="cel-float"><div class="cel-can">
            <img class="cel-img" src="${esc(url)}" alt="${esc(name)}" draggable="false">
            <div class="cel-sheen" aria-hidden="true" style="-webkit-mask-image:url('${esc(url)}');mask-image:url('${esc(url)}')"></div>
          </div></div>
          <img class="cel-refl" src="${esc(url)}" alt="" aria-hidden="true" draggable="false">
        </div>
        <div class="cel-text">
          <p class="cel-kicker">NEW COLLECTION</p>
          <p class="cel-no"><small>No.</small><span>${esc(no)}</span></p>
          <p class="cel-brewery">${esc(brewery || '')}</p>
          <p class="cel-name">${esc(name || '')}</p>
          <p class="cel-welcome">WELCOME TO YOUR SHELF.</p>
        </div>
        <p class="cel-skip">タップでスキップ</p>`;
      document.body.appendChild(root);
      const stopFx = reduce() ? () => {} : particles(root.querySelector('.cel-fx'), () => root.querySelector('.cel-can').getBoundingClientRect());
      let done = false;
      const finish = (fast) => {
        if (done) return; done = true;
        root.classList.add('out');
        setTimeout(() => { stopFx(); root.remove(); resolve(); }, fast ? 360 : 650);
      };
      const timer = setTimeout(() => finish(false), reduce() ? 2600 : 4700);
      root.addEventListener('click', () => { clearTimeout(timer); finish(true); });
      requestAnimationFrame(() => requestAnimationFrame(() => root.classList.add('on')));
    });
  }

  NS.celebrate = { play };
})(window.CanShelf = window.CanShelf || {});
