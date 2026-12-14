/* shelf.js */
/* マイシェルフ：レイアウト計算・描画・ドラッグ＆ドロップ
 * 缶は「左詰め・等間隔」なので、位置は (段, 並び順) から計算でき、
 * すべての缶を1つのレイヤー上で transform だけで動かす。
 * 1段あたりの本数（perTier）は設定で変えられ、缶の大きさは「その本数が画面幅に収まる」ように決まる。
 * 段数は缶の数に応じて増減し、棚は縦にスクロールする（いちばん下に、置き場所用の空き段を1つ用意）。 */
(function (NS) {
  'use strict';

  const TALL_RATIO = 1.27;   // 500ml 缶 ÷ 350ml 缶の高さ（168mm / 122mm に近い値を、棚の高さに収まる範囲で）
  const clamp = (v, a, b) => Math.max(a, Math.min(b, v));

  class Shelf {
    constructor(root, state, hooks) {
      this.root = root;
      this.state = state;
      this.hooks = hooks; // { onTap(id), onChange(), onToBackyard(id), dropZone: Element }
      this.viewport = root.querySelector('.shelf-viewport');
      this.scroller = root.querySelector('.shelf-scroller');
      this.content = root.querySelector('.shelf-content');
      this.cabinet = root.querySelector('.cabinet');
      this.layer = root.querySelector('.can-layer');
      this.labels = root.querySelector('.tier-labels');
      this.vine = root.querySelector('.vine');
      this.els = new Map();
      this.urls = new Map();
      this.press = null;
      this.drag = null;
      this.preview = null;
      this.perTier = hooks.perTier || 6;
      this._bind();
      this.layout();
    }

    /* ---------- レイアウト ---------- */
    /* 表示する段数（缶のある段＋空き段1つ） */
    tierCount(tiers = this.state.tiers) { return Math.max(1, tiers.length) + 1; }

    metrics() {
      const vpH = this.viewport.clientHeight, vpW = this.viewport.clientWidth;
      const N = this.perTier;
      const pillarW = Math.round(clamp(vpW * 0.032, 10, 22));
      // 横幅に N 本がちょうど収まる缶の幅（左右の柱と余白を除く）。間隔は缶幅の 9%
      const inner = vpW - pillarW * 2;
      const pitch = Math.floor(inner / (N + 0.6));
      // 缶どうしの間隔は缶幅の約13%。ART CUBE は区画ごとに見せるので、間を広く取る
      const spread = NS.presets && NS.presets.shelfKey() === 'cube' ? 1.45 : 1.13;
      const canW = Math.round(pitch / spread);
      const gap = pitch - canW;
      const canH = Math.round(canW / NS.canArt.ASPECT);           // 350ml 缶の比率（缶の縦横比は本数に関係なく一定）
      // 棚は実写素材（参考写真から切り出し）を、缶の間隔に合わせた倍率 k で拡大縮小して貼る
      const ref = (NS.assets.photo && NS.assets.photo.meta) || { pitch: 92, band: 26, board: 25, width: 1300, pillarW: 20 };
      const k = pitch / ref.pitch;
      const boardFront = Math.round(ref.board * k);               // 棚板（上面＋前面）の厚み
      const boardTop = 0;
      const bandH = Math.round(ref.band * k);                     // 上の棚板の真下（LED が当たる帯）
      const rowH = Math.round(canH * TALL_RATIO + boardFront + Math.max(bandH * 0.35, 4));   // 500ml 缶が収まる高さ
      const topFrame = boardFront;
      const plinth = Math.round(boardFront * 1.6);
      const padL = pillarW + Math.round((inner - N * pitch + gap) / 2);
      const padR = pillarW;
      const T = this.tierCount();
      // 目線はいつも「その段のやや上」：棚板の上面が少し見え、上の棚板の裏はわずかに見える
      const tiers = Array.from({ length: T }, () => ({ topVis: 0, under: 0 }));
      return { vpW, vpH, topFrame, plinth, rowH, boardFront, boardTop, canH, canW, gap, pitch, pillarW, padL, padR, tiers, T, N,
        tileW: Math.round(ref.width * k), bandH };
    }

    setPerTier(n) {
      if (n === this.perTier) return;
      this.perTier = n;
      this.layout();
    }

    layout() {
      const m = this.m = this.metrics();
      const s = this.root.style;
      Object.entries({ topFrame: m.topFrame, rowH: m.rowH, boardFront: m.boardFront, boardTop: m.boardTop,
        canW: m.canW, canH: m.canH, pillarW: m.pillarW, plinth: m.plinth, tileW: m.tileW, bandH: m.bandH,
        pitch: m.pitch, padL: m.padL, gap: m.gap })
        .forEach(([k, v]) => s.setProperty('--' + k.replace(/[A-Z]/g, (c) => '-' + c.toLowerCase()), v + 'px'));
      s.setProperty('--n', m.N);
      this._buildCabinet();
      this.layer.classList.add('no-anim');
      this.render();
      void this.layer.offsetWidth;
      this.layer.classList.remove('no-anim');
    }

    _buildCabinet() {
      const m = this.m;
      let html = '<div class="top-frame"></div>';
      for (let t = 0; t < m.T; t++) {
        const g = m.tiers[t];
        // 段ごとに素材の横位置をずらして、同じ木目が縦に並ばないようにする
        html += `<div class="tier" style="top:${m.topFrame + t * m.rowH}px;--top-vis:${g.topVis}px;--under:${g.under}px;--tx:${-Math.round((t * 0.381 % 1) * m.tileW)}px">
          <div class="wall"></div><div class="glow"></div><div class="spots"></div>
          <div class="board-under"></div>
          <div class="board-top"></div><div class="board-front"></div></div>`;
      }
      html += '<div class="plinth"></div><div class="pillar left"></div><div class="pillar right"></div>';
      this.cabinet.innerHTML = html;
      this.content.style.height = (m.topFrame + m.T * m.rowH + m.plinth) + 'px';
      this.labels.innerHTML = Array.from({ length: m.T }, (_, t) =>
        `<div class="tier-count" style="top:${m.topFrame + (t + 1) * m.rowH - m.boardFront + Math.max(0, Math.round((m.boardFront - 14) / 2))}px"><b></b> / ${m.N}</div>`).join('');
      this.vine.innerHTML = ''; // 写実的な質感に合わせ、イラストの装飾は外した
      this._spotsW = 0; this._w = 0;
    }

    /* 缶ごとの高さ：直径（幅）をそろえ、500ml 缶は実物どおり背が高く見えるようにする */
    /* 表示サイズの正規化（STEP1-3-3）
     * 高さは「規格」で決める（同じ規格なら同じ高さ）。幅は画像の縦横比から求め、引き伸ばさない。
     * 余白は切り抜き時に除去済みなので、画像の高さ＝缶本体の高さ。 */
    sizeOf(id) {
      // 規格ごとに縦横を統一：350ml 級はすべて同じ幅・同じ高さ、500ml 級は同じ幅（＝同じ直径）で高さだけ高い。
      // 幅がそろうので、隣との間隔もすべて同じになる（写真ごとの縦横比の違いは、わずかに伸縮して吸収する）
      const m = this.m, c = this._byId ? this._byId.get(id) : null;
      const asp = (c && c.cutoutAspect) || NS.canArt.ASPECT;
      const cls = (c && (c.sizeOverride || c.sizeClass)) || NS.cutout.sizeClassOf(asp);
      const h = Math.round(Math.min(m.canH * (cls === 'tall' ? TALL_RATIO : 1), m.rowH - m.boardFront - 2));
      return { h, w: m.canW };
    }
    hOf(id) { return this.sizeOf(id).h; }
    pos(t, i, id) {
      const m = this.m;
      return {
        x: m.padL + i * m.pitch,
        y: m.topFrame + t * m.rowH + m.rowH - m.boardFront + Math.round(m.boardFront * 0.06) - (id ? this.hOf(id) : m.canH),
      };
    }

    /* ---------- 照明（レイヤー2：棚全体） ----------
     * 各段の上に、間隔と強さが少し不揃いなダウンライトを配置（規則的すぎるとCGっぽく見えるため）。
     * 缶はその位置に応じた明るさ（--lit）を受け取り、缶の上部が暖色に照らされる。 */
    /* 照明の並び方は、棚のデザイン（NS.presets）ごとに違う
     *  random：間隔と強さが少し不揃いなダウンライト（木の棚）
     *  even  ：等間隔のライン照明（白・インダストリアル）
     *  slot  ：缶の区画ごとに 1 灯（ART CUBE） */
    _spotCfg() { return (NS.presets && NS.presets.SHELF[NS.presets.shelfKey()].spot) || { mode: 'random', inner: '255,198,128', outer: '255,160,80', a: 0.4 }; }
    _spots(t, width) {
      const r = NS.data.rng(97 + t * 31);
      const out = [];
      const m = this.m, p = (m && m.pitch) || 90;   // 照明の間隔とたまりの大きさは缶の間隔に比例させる
      const mode = this._spotCfg().mode;
      if (mode === 'slot') for (let i = 0; i < m.N; i++) out.push({ x: m.padL + i * p + m.canW / 2, a: 1, w: 0.62 });
      else if (mode === 'even') for (let x = p * 1.2; x < width + p * 3; x += p * 2.4) out.push({ x, a: 0.9, w: 1.9 });
      else for (let x = p * (0.6 + r()); x < width + p * 3; x += p * (2.6 + r() * 1.1)) out.push({ x, a: 0.72 + r() * 0.28, w: 1.7 });
      return out;
    }
    _buildSpots(width) {
      if (width <= this._spotsW) return;
      this._spotsW = width + 600;
      this.spotList = [];
      const c = this._spotCfg();
      this.cabinet.querySelectorAll('.tier').forEach((tier, t) => {
        const list = this._spots(t, this._spotsW);
        this.spotList[t] = list;
        tier.querySelector('.spots').style.backgroundImage = list.map((s) =>
          `radial-gradient(ellipse ${Math.round(this.m.pitch * s.w)}px 105% at ${s.x.toFixed(0)}px -6%, rgba(${c.inner},${(c.a * s.a).toFixed(3)}), rgba(${c.outer},${(0.3 * c.a * s.a).toFixed(3)}) 52%, rgba(${c.outer},0) 80%)`).join(',');
      });
    }
    lightAt(t, x) {
      const list = (this.spotList && this.spotList[t]) || [];
      let v = 0;
      for (const s of list) { const d = (x - s.x) / (this.m.pitch * s.w); v = Math.max(v, s.a * Math.exp(-d * d)); }
      return 0.35 + 0.65 * v;
    }
    /* 棚のデザインを切り替えたとき：照明を作り直し、缶ごとの当たり方も更新する */
    refreshLook() {
      this._spotsW = 0; this._w = 0;
      this._setContentWidth(this.state.tiers);
      this.render();
    }

    _setContentWidth(tiers) {
      const m = this.m;
      // 段数が変わったら棚を組み直す（缶の位置計算は段数に依存しないので、組み直しても缶は動かない）
      if (this.tierCount(tiers) !== m.T && !this.drag) { this.m = this.metrics(); this._buildCabinet(); }
      const w = this.m.vpW;
      if (w !== this._w) { this._w = w; this.content.style.width = w + 'px'; this._buildSpots(w); }
    }

    render(tiers = this.state.tiers) {
      const seen = new Set();
      if (this._byIdSrc !== this.state.cans || this._byIdN !== this.state.cans.length) {
        this._byIdSrc = this.state.cans; this._byIdN = this.state.cans.length;
        this._byId = new Map(this.state.cans.map((c) => [c.id, c]));
      }
      this._setContentWidth(tiers);
      tiers.forEach((row, t) => row.forEach((id, i) => {
        seen.add(id);
        const el = this._el(id);
        if (this.drag && this.drag.id === id) return;
        const p = this.pos(t, i, id);
        const sz = this.sizeOf(id), key = sz.w + 'x' + sz.h;
        if (el._h !== key) { el._h = key; el.style.height = sz.h + 'px'; el.style.width = sz.w + 'px'; el.style.setProperty('--sw', sz.w + 'px'); }
        el.style.transform = `translate3d(${p.x + Math.round((this.m.canW - sz.w) / 2)}px,${p.y}px,0)`;
        const lit = this.lightAt(t, p.x + this.m.canW / 2).toFixed(2);
        if (el._lit !== lit) { el._lit = lit; el.style.setProperty('--lit', lit); }
      }));
      for (const [id, el] of this.els) {
        if (!seen.has(id)) { el.remove(); this.els.delete(id); }
      }
      this._setContentWidth(tiers);
      this.labels.querySelectorAll('.tier-count').forEach((el, t) => {
        const n = tiers[t] ? tiers[t].length : 0;
        el.querySelector('b').textContent = n;
        el.hidden = n === 0 && !this.drag;
      });
    }

    _el(id) {
      let el = this.els.get(id);
      if (el) return el;
      el = document.createElement('div');
      el.className = 'can';
      el.dataset.id = id;
      el.innerHTML = '<div class="can-inner"><div class="can-back"></div><div class="can-shadow"></div><img class="can-img" alt="" draggable="false" decoding="async"><div class="can-shade"></div><div class="can-glow"></div></div>';
      const can = this.state.cans.find((c) => c.id === id);
      if (can) el.querySelector('img').alt = can.beerName;
      if (this.m) { const sz = this.sizeOf(id); el._h = sz.w + 'x' + sz.h; el.style.height = sz.h + 'px'; el.style.width = sz.w + 'px'; el.style.setProperty('--sw', sz.w + 'px'); }
      this.layer.appendChild(el);
      this.els.set(id, el);
      const url = this.urls.get(id);
      if (url) this._applyArt(el, url);
      return el;
    }

    setArt(id, url) {
      this.urls.set(id, url);
      const el = this.els.get(id);
      if (el) this._applyArt(el, url);
    }
    _applyArt(el, url) {
      const img = el.querySelector('img');
      img.onerror = () => { if (!img._retried) { img._retried = true; setTimeout(() => { img.src = url; }, 300); } };
      img.src = url;
      el.querySelectorAll('.can-shade, .can-glow').forEach((l) => { l.style.webkitMaskImage = l.style.maskImage = `url("${url}")`; });
      el.classList.add('ready');
    }

    /* ---------- 入力 ---------- */
    _bind() {
      this.layer.addEventListener('pointerdown', (e) => this._down(e));
      this.layer.addEventListener('contextmenu', (e) => e.preventDefault());
      // ドラッグ中はネイティブのスクロールを止める（iOS/Android）
      const stopTouch = (e) => { if (this.drag) e.preventDefault(); };
      document.addEventListener('touchmove', stopTouch, { passive: false });
      this._move = (e) => this._onMove(e);
      this._up = (e) => this._onUp(e);
      this._cancel = (e) => this._onCancel(e);
      let rt;
      window.addEventListener('resize', () => { clearTimeout(rt); rt = setTimeout(() => this.layout(), 120); });
    }

    _down(e) {
      if (this.drag || this.press) return;
      const el = e.target.closest('.can');
      if (!el || (e.pointerType === 'mouse' && e.button !== 0)) return;
      const touch = e.pointerType !== 'mouse';
      this.press = { id: el.dataset.id, el, pointerId: e.pointerId, touch, x0: e.clientX, y0: e.clientY, x: e.clientX, y: e.clientY, t0: performance.now() };
      if (!touch) e.preventDefault();
      el.classList.add('pressing');
      this.press.timer = setTimeout(() => this._beginDrag(), touch ? 230 : 160);
      if (touch) {
        // スマホ：棚は縦スクロールなので、缶の上で指を縦に動かすとブラウザがスクロールとして扱い、
        // ポインターイベントが途切れることがある。指の追跡はタッチイベントで行う（長押し後は touchmove を止めてスクロールさせない）
        const pid = e.pointerId;
        const pt = (ev) => ev.touches[0] || ev.changedTouches[0];
        this._tmove = (ev) => { const t = pt(ev); if (t) this._onMove({ pointerId: pid, clientX: t.clientX, clientY: t.clientY, preventDefault: () => { if (ev.cancelable) ev.preventDefault(); } }); };
        this._tend = (ev) => { const t = pt(ev); if (t && this.press) { this.press.x = t.clientX; this.press.y = t.clientY; } this._onUp({ pointerId: pid }); };
        window.addEventListener('touchmove', this._tmove, { passive: false });
        window.addEventListener('touchend', this._tend);
        window.addEventListener('touchcancel', this._tend);
        window.addEventListener('pointerup', this._up);   // タッチイベントが来ない環境向けの保険
      } else {
        window.addEventListener('pointermove', this._move, { passive: false });
        window.addEventListener('pointerup', this._up);
        window.addEventListener('pointercancel', this._cancel);
      }
    }

    _onMove(e) {
      const p = this.press;
      if (!p || e.pointerId !== p.pointerId) return;
      p.x = e.clientX; p.y = e.clientY;
      if (!this.drag) {
        const dist = Math.hypot(p.x - p.x0, p.y - p.y0);
        if (!p.touch && dist > 4) this._beginDrag();
        else if (p.touch && dist > 10) this._endPress(); // スワイプ＝スクロールとみなす
        return;
      }
      e.preventDefault();
      this._updateDrag();
    }

    _onUp(e) {
      const p = this.press;
      if (!p || e.pointerId !== p.pointerId) return;
      if (this.drag) { this._drop(); return; }
      const dist = Math.hypot(p.x - p.x0, p.y - p.y0);
      const id = p.id;
      this._endPress();
      if (dist < 10) this.hooks.onTap(id);
    }

    _onCancel(e) {
      const p = this.press;
      if (!p || e.pointerId !== p.pointerId) return;
      if (this.drag) this._drop(); else this._endPress();
    }

    _endPress() {
      const p = this.press;
      if (!p) return;
      clearTimeout(p.timer);
      p.el.classList.remove('pressing');
      this.press = null;
      window.removeEventListener('pointermove', this._move);
      window.removeEventListener('pointerup', this._up);
      window.removeEventListener('pointercancel', this._cancel);
      if (this._tmove) {
        window.removeEventListener('touchmove', this._tmove);
        window.removeEventListener('touchend', this._tend);
        window.removeEventListener('touchcancel', this._tend);
        this._tmove = this._tend = null;
      }
    }

    _contentPoint(cx, cy) {
      const r = this.scroller.getBoundingClientRect();
      return { x: cx - r.left + this.scroller.scrollLeft, y: cy - r.top + this.scroller.scrollTop };
    }

    _beginDrag() {
      const p = this.press;
      if (!p || this.drag) return;
      clearTimeout(p.timer);
      const from = this._find(p.id);
      if (!from) { this._endPress(); return; }
      const start = this.pos(from.t, from.i, p.id);
      start.x += Math.round((this.m.canW - this.sizeOf(p.id).w) / 2);
      const pt = this._contentPoint(p.x, p.y);
      this.drag = { id: p.id, el: p.el, offX: pt.x - start.x, offY: pt.y - start.y, target: { ...from } };
      this.preview = this.state.tiers.map((r) => r.slice());
      p.el.classList.remove('pressing');
      p.el.classList.add('dragging');
      this.root.classList.add('is-dragging');
      if (navigator.vibrate) { try { navigator.vibrate(8); } catch (_) { /* noop */ } }
      this._updateDrag();
      const loop = () => {
        if (!this.drag) return;
        this._autoScroll();
        this.drag.raf = requestAnimationFrame(loop);
      };
      this.drag.raf = requestAnimationFrame(loop);
    }

    _find(id) {
      for (let t = 0; t < this.state.tiers.length; t++) {
        const i = this.state.tiers[t].indexOf(id);
        if (i >= 0) return { t, i };
      }
      return null;
    }

    _updateDrag() {
      const d = this.drag, p = this.press, m = this.m;
      const pt = this._contentPoint(p.x, p.y);
      const x = pt.x - d.offX, y = pt.y - d.offY;
      d.el.style.transform = `translate3d(${x}px,${y}px,0)`;
      // 落下先：指の高さで段、缶の左端で位置を決める
      const rows = this.state.tiers.map((r) => r.filter((id) => id !== d.id));
      // タブバーの「バックヤード」に重ねて離すと収納
      const z = this.hooks.dropZone && this.hooks.dropZone.getBoundingClientRect();
      const overZone = !!z && p.x >= z.left - 8 && p.x <= z.right + 8 && p.y >= z.top - 16 && p.y <= z.bottom + 8;
      if (overZone !== !!d.toBackyard) {
        d.toBackyard = overZone;
        this.hooks.dropZone.classList.toggle('drop-hot', overZone);
        d.el.classList.toggle('to-backyard', overZone);
        if (overZone) {
          d.target = { t: -1, i: -1 };
          this.preview = rows; this.render(rows);
          this.labels.querySelectorAll('.tier-count').forEach((el) => el.classList.remove('hot'));
          return;
        }
      }
      if (overZone) return;
      const t = clamp(Math.floor((pt.y - m.topFrame) / m.rowH), 0, m.T - 1);
      while (rows.length <= t) rows.push([]);          // 空き段に置く
      const i = clamp(Math.round((x - m.padL) / m.pitch), 0, Math.min(rows[t].length, m.N));
      if (t !== d.target.t || i !== d.target.i || !d.placed) {
        d.target = { t, i }; d.placed = true;
        rows[t].splice(i, 0, d.id);
        this.preview = rows;
        this.render(rows);
        this.labels.querySelectorAll('.tier-count').forEach((el, k) => el.classList.toggle('hot', k === t));
      }
    }

    _autoScroll() {
      const p = this.press;
      if (!p) return;
      const r = this.scroller.getBoundingClientRect();
      // 上下の端に近づけたら縦にスクロール
      const edge = Math.min(72, r.height * 0.14);
      let v = 0;
      if (p.y < r.top + edge) v = -((r.top + edge - p.y) / edge);
      else if (p.y > r.bottom - edge) v = (p.y - (r.bottom - edge)) / edge;
      if (v) {
        const before = this.scroller.scrollTop;
        this.scroller.scrollTop += clamp(v, -1, 1) * 14;
        if (this.scroller.scrollTop !== before) this._updateDrag();
      }
    }

    _drop() {
      const d = this.drag;
      cancelAnimationFrame(d.raf);
      this.state.tiers = (this.preview || this.state.tiers).filter((r, k, a) => r.length || a.slice(k).some((x) => x.length));
      this.preview = null;
      this.drag = null;
      if (this.hooks.dropZone) this.hooks.dropZone.classList.remove('drop-hot');
      d.el.classList.remove('dragging', 'to-backyard');
      d.el.classList.add('settling');
      setTimeout(() => d.el.classList.remove('settling'), 320);
      this.root.classList.remove('is-dragging');
      this.labels.querySelectorAll('.tier-count').forEach((el) => el.classList.remove('hot'));
      this._endPress();
      this.render();
      if (d.toBackyard) this.hooks.onToBackyard(d.id);
      else this.hooks.onChange();
    }

    /* 棚から外す（バックヤードへ／削除） */
    remove(id) {
      this.state.tiers = this.state.tiers.map((r) => r.filter((x) => x !== id));
      this.render();
    }

    flash(id) {
      const el = this.els.get(id);
      if (!el) return;
      el.classList.remove('flash'); void el.offsetWidth; el.classList.add('flash');
      setTimeout(() => el.classList.remove('flash'), 1600);
    }

    scrollToCan(id) {
      const f = this._find(id);
      if (!f) return;
      const y = this.m.topFrame + f.t * this.m.rowH;
      this.scroller.scrollTo({ top: Math.max(0, y - (this.m.vpH - this.m.rowH) / 2), behavior: 'smooth' });
    }
  }

  NS.Shelf = Shelf;
})(window.CanShelf = window.CanShelf || {});

