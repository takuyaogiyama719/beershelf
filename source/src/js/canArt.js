/* canArt.js */
/* 仮の缶画像（背景透過）を Canvas で生成する。
 * STEP 2 以降は、背景除去済みの実写画像（cutoutImagePath）に置き換わる。 */
(function (NS) {
  'use strict';

  const W = 180, H = 336;              // 350ml 缶の比率（表示は約 1/3）
  const X0 = 5, X1 = W - 5, BW = X1 - X0, CX = W / 2;
  const LID_CY = 14, LID_RY = 8, NECK_RX = BW * 0.43;
  const YS = 36, YB = H - 24, E = 7;  // ラベル上端/下端、円柱の楕円の深さ
  const BOT_Y = H - 8, BOT_RX = BW * 0.44, BOT_RY = 6;

  function outline(ctx) {
    ctx.beginPath();
    ctx.moveTo(X0, YS);
    ctx.lineTo(X0, YB);
    ctx.quadraticCurveTo(X0, BOT_Y - 2, CX - BOT_RX, BOT_Y);
    ctx.ellipse(CX, BOT_Y, BOT_RX, BOT_RY, 0, Math.PI, 0, true);
    ctx.quadraticCurveTo(X1, BOT_Y - 2, X1, YB);
    ctx.lineTo(X1, YS);
    ctx.bezierCurveTo(X1, YS - 9, CX + NECK_RX + 1, LID_CY + 10, CX + NECK_RX, LID_CY);
    ctx.ellipse(CX, LID_CY, NECK_RX, LID_RY, 0, 0, Math.PI, true);
    ctx.bezierCurveTo(CX - NECK_RX - 1, LID_CY + 10, X0, YS - 9, X0, YS);
    ctx.closePath();
  }
  function labelPath(ctx) {
    ctx.beginPath();
    ctx.moveTo(X0, YS);
    ctx.ellipse(CX, YS, BW / 2, E, 0, Math.PI, 0, true);
    ctx.lineTo(X1, YB);
    ctx.ellipse(CX, YB, BW / 2, E, 0, 0, Math.PI, false);
    ctx.closePath();
  }

  const fitFont = (ctx, text, maxW, size, family, weight = '700', style = '') => {
    let s = size;
    do { ctx.font = `${style} ${weight} ${s}px ${family}`; s -= 1; } while (ctx.measureText(text).width > maxW && s > 8);
    return s + 1;
  };
  const SERIF = 'Georgia, "Times New Roman", "Noto Serif CJK JP", serif';
  const SANS = '"Helvetica Neue", Arial, "Noto Sans CJK JP", sans-serif';

  function spaced(ctx, px) { if ('letterSpacing' in ctx) ctx.letterSpacing = px + 'px'; }

  function markText(ctx, mark, y, color) {
    ctx.save();
    ctx.fillStyle = color; ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
    spaced(ctx, 2);
    fitFont(ctx, mark, BW * 0.7, 11, SANS, '700');
    ctx.fillText(mark, CX, y);
    ctx.restore();
  }
  function nameText(ctx, name, y, color, opts = {}) {
    ctx.save();
    ctx.fillStyle = color; ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
    const fam = opts.serif ? SERIF : SANS;
    fitFont(ctx, name, BW * (opts.width || 0.8), opts.size || 26, fam, opts.weight || '700', opts.italic ? 'italic' : '');
    if (opts.stroke) { ctx.lineWidth = 4; ctx.strokeStyle = opts.stroke; ctx.lineJoin = 'round'; ctx.strokeText(name, CX, y); }
    ctx.fillText(name, CX, y);
    ctx.restore();
  }
  function styleText(ctx, s, y, color) {
    ctx.save();
    ctx.fillStyle = color; ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
    spaced(ctx, 1.5);
    ctx.font = `600 9px ${SANS}`;
    ctx.fillText(s.toUpperCase(), CX, y);
    ctx.restore();
  }
  // 名前を2行に分割（"Velvet Orbit" → ["Velvet","Orbit"]）
  const split2 = (n) => { const p = n.split(' '); return p.length > 1 ? [p[0], p.slice(1).join(' ')] : [n]; };

  const PAL = {
    pastel: [['#f7a8c8', '#c6a5f0', '#8fd3f4', '#ffe28a'], ['#ff9aa2', '#ffb7b2', '#e2f0cb', '#b5ead7'],
      ['#a0e7e5', '#b4f8c8', '#fbe7c6', '#ffaebc'], ['#cdb4db', '#ffc8dd', '#bde0fe', '#a2d2ff'],
      ['#e05bb5', '#f6c1e6', '#7a5cf0', '#f9e1f3']],
    bold: ['#e86a1c', '#1f8a4c', '#5b2a86', '#1e4fa8', '#c4262e', '#11847f', '#e9b824', '#2b2d42', '#d94f8a', '#3d6b2e'],
    vivid: [['#ff5f6d', '#ffc371', '#47e5bc'], ['#7f00ff', '#e100ff', '#ff6a00'], ['#00c6ff', '#0072ff', '#a1ffce'],
      ['#f9d423', '#ff4e50', '#8e2de2'], ['#43e97b', '#38f9d7', '#2b5876'], ['#fc466b', '#3f5efb', '#ffd86f']],
    geo: [['#ef476f', '#ffd166', '#06d6a0', '#118ab2', '#073b4c'], ['#264653', '#2a9d8f', '#e9c46a', '#f4a261', '#e76f51'],
      ['#f72585', '#7209b7', '#3a0ca3', '#4361ee', '#4cc9f0'], ['#003049', '#d62828', '#f77f00', '#fcbf49', '#eae2b7']],
    retro: [['#f3e9d2', '#e76f51', '#f4a261', '#e9c46a', '#2a9d8f'], ['#fdf0d5', '#c1121f', '#fb8500', '#ffb703', '#003049'],
      ['#f1e4c3', '#6b2737', '#d1495b', '#edae49', '#00798c']],
    dots: [['#ff006e', '#ffd6ec'], ['#3a86ff', '#cfe1ff'], ['#06d6a0', '#e6fff7'], ['#ffbe0b', '#2b2d42'], ['#8338ec', '#ffd23f'], ['#fb5607', '#fff3e6']],
  };

  const R = { x: X0, y: YS - E, w: BW, h: YB - YS + E * 2 };

  const families = {
    pastelBlobs(ctx, r, c) {
      const pal = PAL.pastel[Math.floor(r() * PAL.pastel.length)];
      ctx.fillStyle = '#f5f1ea'; ctx.fillRect(R.x, R.y, R.w, R.h);
      for (let i = 0; i < 16; i++) {
        const x = R.x + r() * R.w, y = R.y + 40 + r() * (R.h - 80), rad = 22 + r() * 46;
        const g = ctx.createRadialGradient(x, y, 0, x, y, rad);
        const col = pal[Math.floor(r() * pal.length)];
        g.addColorStop(0, col); g.addColorStop(0.62, col); g.addColorStop(1, col + '00');
        ctx.fillStyle = g; ctx.beginPath(); ctx.arc(x, y, rad, 0, Math.PI * 2); ctx.fill();
      }
      ctx.fillStyle = 'rgba(245,241,234,0.92)'; ctx.fillRect(R.x, R.y, R.w, 52);
      markText(ctx, c.demo.mark, YS + 20, '#3b3550');
      ctx.fillStyle = 'rgba(245,241,234,0.9)'; ctx.fillRect(R.x, YB - 54, R.w, 60);
      nameText(ctx, c.beerName, YB - 32, '#3b3550', { size: 20, serif: true });
      styleText(ctx, c.demo.style, YB - 14, '#6b6480');
    },
    solidEmblem(ctx, r, c) {
      const col = PAL.bold[Math.floor(r() * PAL.bold.length)];
      const g = ctx.createLinearGradient(0, R.y, 0, R.y + R.h);
      g.addColorStop(0, col); g.addColorStop(1, shade(col, -0.25));
      ctx.fillStyle = g; ctx.fillRect(R.x, R.y, R.w, R.h);
      markText(ctx, c.demo.mark, YS + 18, 'rgba(255,255,255,0.92)');
      // フォックス風エンブレム（幾何学）
      const ey = YS + 120;
      ctx.save(); ctx.translate(CX, ey);
      ctx.strokeStyle = 'rgba(255,255,255,0.9)'; ctx.lineWidth = 3;
      ctx.beginPath(); ctx.arc(0, 0, 50, 0, Math.PI * 2); ctx.stroke();
      ctx.lineWidth = 1.2; ctx.beginPath(); ctx.arc(0, 0, 44, 0, Math.PI * 2); ctx.stroke();
      ctx.fillStyle = '#fff8ec';
      ctx.beginPath();
      ctx.moveTo(-30, -26); ctx.lineTo(-14, -6); ctx.lineTo(14, -6); ctx.lineTo(30, -26);
      ctx.lineTo(26, 6); ctx.lineTo(0, 34); ctx.lineTo(-26, 6); ctx.closePath(); ctx.fill();
      ctx.fillStyle = col;
      ctx.beginPath(); ctx.moveTo(-14, 4); ctx.lineTo(-5, 8); ctx.lineTo(-14, 11); ctx.closePath(); ctx.fill();
      ctx.beginPath(); ctx.moveTo(14, 4); ctx.lineTo(5, 8); ctx.lineTo(14, 11); ctx.closePath(); ctx.fill();
      ctx.beginPath(); ctx.moveTo(-5, 24); ctx.lineTo(5, 24); ctx.lineTo(0, 32); ctx.closePath(); ctx.fill();
      ctx.restore();
      nameText(ctx, c.beerName, YB - 52, '#fff', { size: 28, serif: true, italic: true, weight: '600' });
      styleText(ctx, c.demo.style, YB - 24, 'rgba(255,255,255,0.85)');
    },
    botanical(ctx, r, c) {
      ctx.fillStyle = '#efe8d6'; ctx.fillRect(R.x, R.y, R.w, R.h);
      const greens = ['#3f7d3a', '#5c9a45', '#2f5e33', '#c9a227', '#7da453'];
      for (let i = 0; i < 9; i++) {
        const x = R.x + 6 + r() * (R.w * 0.75);
        const y = i % 2 ? YS + 50 + r() * 80 : YS + 238 + r() * 60;
        const len = 26 + r() * 30, ang = -Math.PI / 2 + (r() - 0.5) * 2.2;
        ctx.save(); ctx.translate(x, y); ctx.rotate(ang);
        ctx.fillStyle = greens[Math.floor(r() * greens.length)];
        ctx.beginPath(); ctx.moveTo(0, 0);
        ctx.bezierCurveTo(len * 0.35, -len * 0.38, len * 0.8, -len * 0.25, len, 0);
        ctx.bezierCurveTo(len * 0.8, len * 0.25, len * 0.35, len * 0.38, 0, 0); ctx.fill();
        ctx.strokeStyle = 'rgba(30,40,20,0.75)'; ctx.lineWidth = 1; ctx.stroke();
        ctx.beginPath(); ctx.moveTo(0, 0); ctx.lineTo(len * 0.95, 0); ctx.stroke();
        for (let k = 1; k < 5; k++) {
          ctx.beginPath(); ctx.moveTo(len * k / 5, 0); ctx.lineTo(len * k / 5 + 6, -len * 0.14); ctx.stroke();
          ctx.beginPath(); ctx.moveTo(len * k / 5, 0); ctx.lineTo(len * k / 5 + 6, len * 0.14); ctx.stroke();
        }
        ctx.restore();
      }
      ctx.strokeStyle = 'rgba(40,40,30,0.5)'; ctx.lineWidth = 1;
      ctx.beginPath(); ctx.moveTo(R.x, YS + 34); ctx.lineTo(R.x + R.w, YS + 34); ctx.stroke();
      markText(ctx, c.demo.mark, YS + 18, '#2d2a22');
      const [a, b] = split2(c.beerName);
      nameText(ctx, a, YS + 165, '#2a2620', { size: 26, serif: true, weight: '500', width: 0.6 });
      if (b) nameText(ctx, b, YS + 192, '#2a2620', { size: 26, serif: true, weight: '500', width: 0.6 });
      styleText(ctx, c.demo.style, YS + 216, '#8a6a20');
    },
    darkOrb(ctx, r, c) {
      ctx.fillStyle = '#0f1020'; ctx.fillRect(R.x, R.y, R.w, R.h);
      const pal = PAL.vivid[Math.floor(r() * PAL.vivid.length)];
      const oy = YS + 130;
      if (r() < 0.5) {
        const g = ctx.createRadialGradient(CX - 14, oy - 18, 4, CX, oy, 62);
        g.addColorStop(0, pal[2]); g.addColorStop(0.5, pal[1]); g.addColorStop(1, pal[0]);
        ctx.fillStyle = g; ctx.beginPath(); ctx.arc(CX, oy, 60, 0, Math.PI * 2); ctx.fill();
      } else {
        for (let i = 0; i < 26; i++) {
          ctx.strokeStyle = pal[i % 3]; ctx.globalAlpha = 0.85; ctx.lineWidth = 2.2;
          ctx.beginPath();
          for (let x = R.x; x <= R.x + R.w; x += 4) {
            const y = R.y + 30 + i * 11 + Math.sin(x / 18 + i * 0.4) * 14 + Math.sin(x / 41 + i) * 10;
            x === R.x ? ctx.moveTo(x, y) : ctx.lineTo(x, y);
          }
          ctx.stroke();
        }
        ctx.globalAlpha = 1;
      }
      markText(ctx, c.demo.mark, YS + 18, '#f2f2f2');
      nameText(ctx, c.beerName.toUpperCase(), YB - 40, '#fff', { size: 15, weight: '700' });
      styleText(ctx, c.demo.style, YB - 22, 'rgba(255,255,255,0.7)');
    },
    gradientWave(ctx, r, c) {
      const pal = PAL.vivid[Math.floor(r() * PAL.vivid.length)];
      const g = ctx.createLinearGradient(0, R.y, 0, R.y + R.h);
      g.addColorStop(0, pal[0]); g.addColorStop(0.5, pal[1]); g.addColorStop(1, pal[2]);
      ctx.fillStyle = g; ctx.fillRect(R.x, R.y, R.w, R.h);
      ctx.strokeStyle = 'rgba(255,255,255,0.35)'; ctx.lineWidth = 1.4;
      const ph = r() * 10;
      for (let i = 0; i < 30; i++) {
        ctx.beginPath();
        for (let x = R.x; x <= R.x + R.w; x += 3) {
          const y = R.y + i * 11 + Math.sin(x / 22 + i * 0.35 + ph) * 9;
          x === R.x ? ctx.moveTo(x, y) : ctx.lineTo(x, y);
        }
        ctx.stroke();
      }
      markText(ctx, c.demo.mark, YS + 18, '#fff');
      nameText(ctx, c.beerName, YB - 44, '#fff', { size: 24, weight: '800', stroke: 'rgba(0,0,0,0.18)' });
      styleText(ctx, c.demo.style, YB - 20, 'rgba(255,255,255,0.9)');
    },
    geoTiles(ctx, r, c) {
      const pal = PAL.geo[Math.floor(r() * PAL.geo.length)];
      const cols = 5, cell = R.w / cols, rows = Math.ceil(R.h / cell);
      for (let y = 0; y < rows; y++) for (let x = 0; x < cols; x++) {
        const px = R.x + x * cell, py = R.y + y * cell;
        ctx.fillStyle = pal[Math.floor(r() * pal.length)]; ctx.fillRect(px, py, cell + 0.5, cell + 0.5);
        ctx.fillStyle = pal[Math.floor(r() * pal.length)];
        const k = Math.floor(r() * 4);
        ctx.beginPath();
        if (k === 0) { ctx.moveTo(px, py); ctx.lineTo(px + cell, py); ctx.lineTo(px, py + cell); }
        else if (k === 1) { ctx.arc(px + cell / 2, py + cell / 2, cell * 0.36, 0, Math.PI * 2); }
        else if (k === 2) { ctx.moveTo(px, py + cell); ctx.arc(px, py + cell, cell, -Math.PI / 2, 0); }
        ctx.fill();
      }
      ctx.fillStyle = '#fbf8f1'; ctx.fillRect(R.x, YS + 6, R.w, 26);
      markText(ctx, c.demo.mark, YS + 19, '#222');
      ctx.fillStyle = '#fbf8f1'; ctx.fillRect(R.x, YB - 66, R.w, 50);
      nameText(ctx, c.beerName, YB - 48, '#1d1d1d', { size: 18, weight: '800' });
      styleText(ctx, c.demo.style, YB - 28, '#555');
    },
    retroStripes(ctx, r, c) {
      const pal = PAL.retro[Math.floor(r() * PAL.retro.length)];
      ctx.fillStyle = pal[0]; ctx.fillRect(R.x, R.y, R.w, R.h);
      const sy = YS + 120;
      ctx.fillStyle = pal[3]; ctx.beginPath(); ctx.arc(CX, sy, 48, Math.PI, 0); ctx.fill();
      for (let i = 1; i < 5; i++) {
        ctx.fillStyle = pal[i];
        const y = sy + (i - 1) * 16;
        ctx.beginPath(); ctx.moveTo(R.x, y);
        ctx.bezierCurveTo(R.x + R.w * 0.3, y - 10, R.x + R.w * 0.7, y + 10, R.x + R.w, y);
        ctx.lineTo(R.x + R.w, y + 12);
        ctx.bezierCurveTo(R.x + R.w * 0.7, y + 22, R.x + R.w * 0.3, y + 2, R.x, y + 12); ctx.fill();
      }
      markText(ctx, c.demo.mark, YS + 22, pal[4]);
      nameText(ctx, c.beerName, YB - 46, pal[1], { size: 24, serif: true, weight: '800' });
      styleText(ctx, c.demo.style, YB - 22, pal[4]);
    },
    popDots(ctx, r, c) {
      const pal = PAL.dots[Math.floor(r() * PAL.dots.length)];
      ctx.fillStyle = pal[0]; ctx.fillRect(R.x, R.y, R.w, R.h);
      ctx.fillStyle = pal[1];
      const step = 12;
      for (let y = 0; y < R.h / step + 1; y++) for (let x = 0; x < R.w / step + 1; x++) {
        const px = R.x + x * step + (y % 2) * step / 2, py = R.y + y * step;
        const t = Math.abs(Math.sin((py - R.y) / 70 + px / 90));
        ctx.beginPath(); ctx.arc(px, py, 1 + t * 4.2, 0, Math.PI * 2); ctx.fill();
      }
      ctx.fillStyle = pal[0]; ctx.fillRect(R.x, YS + 6, R.w, 26);
      markText(ctx, c.demo.mark, YS + 19, pal[1]);
      const [a, b] = split2(c.beerName);
      nameText(ctx, a.toUpperCase(), YS + 150, '#fff', { size: 30, weight: '900', stroke: '#1b1b1b', width: 0.82 });
      if (b) nameText(ctx, b.toUpperCase(), YS + 184, '#fff', { size: 30, weight: '900', stroke: '#1b1b1b', width: 0.82 });
      styleText(ctx, c.demo.style, YB - 20, pal[1]);
    },
  };

  function shade(hex, amt) {
    const n = parseInt(hex.slice(1), 16);
    const f = (v) => Math.max(0, Math.min(255, Math.round(v + v * amt)));
    return `rgb(${f(n >> 16)},${f((n >> 8) & 255)},${f(n & 255)})`;
  }

  function render(entry) {
    const cv = document.createElement('canvas');
    cv.width = W; cv.height = H;
    const ctx = cv.getContext('2d');
    const r = NS.data.rng(entry.demo ? entry.demo.seed : 1);

    // 1) 金属ベース
    let g = ctx.createLinearGradient(X0, 0, X1, 0);
    g.addColorStop(0, '#77797d'); g.addColorStop(0.3, '#c9ccd0'); g.addColorStop(0.55, '#b3b6bb');
    g.addColorStop(0.8, '#a9acb1'); g.addColorStop(1, '#66686c');
    outline(ctx); ctx.fillStyle = g; ctx.fill();

    // 2) ラベル（デザイン）
    ctx.save(); labelPath(ctx); ctx.clip();
    (families[entry.demo ? entry.demo.family : 'gradientWave'] || families.gradientWave)(ctx, r, entry);
    ctx.restore();

    // 3) 円柱の陰影とハイライト
    ctx.save(); outline(ctx); ctx.clip();
    g = ctx.createLinearGradient(X0, 0, X1, 0);
    // 光沢（白いハイライト）は入れず、円柱の陰影だけ（マットな印刷面）
    g.addColorStop(0.00, 'rgba(0,0,0,0.42)');
    g.addColorStop(0.07, 'rgba(0,0,0,0.18)');
    g.addColorStop(0.22, 'rgba(0,0,0,0.02)');
    g.addColorStop(0.40, 'rgba(0,0,0,0.00)');
    g.addColorStop(0.68, 'rgba(0,0,0,0.04)');
    g.addColorStop(0.88, 'rgba(0,0,0,0.20)');
    g.addColorStop(1.00, 'rgba(0,0,0,0.46)');
    ctx.fillStyle = g; ctx.fillRect(0, 0, W, H);
    // ラベル境界の細い線（印刷の端）
    ctx.strokeStyle = 'rgba(0,0,0,0.25)'; ctx.lineWidth = 1;
    ctx.beginPath(); ctx.ellipse(CX, YB, BW / 2, E, 0, 0, Math.PI); ctx.stroke();
    ctx.beginPath(); ctx.ellipse(CX, YS, BW / 2, E, 0, 0, Math.PI); ctx.stroke();
    // 下部リムのハイライト
    ctx.strokeStyle = 'rgba(255,255,255,0.25)'; ctx.lineWidth = 1;
    ctx.beginPath(); ctx.ellipse(CX, BOT_Y - 4, BOT_RX + 4, BOT_RY, 0, 0.15 * Math.PI, 0.85 * Math.PI); ctx.stroke();
    ctx.restore();

    // 4) フタ
    ctx.save();
    g = ctx.createLinearGradient(0, LID_CY - LID_RY, 0, LID_CY + LID_RY);
    g.addColorStop(0, '#f4f5f7'); g.addColorStop(1, '#9ea2a8');
    ctx.fillStyle = g;
    ctx.beginPath(); ctx.ellipse(CX, LID_CY, NECK_RX, LID_RY, 0, 0, Math.PI * 2); ctx.fill();
    g = ctx.createLinearGradient(0, LID_CY - LID_RY, 0, LID_CY + LID_RY);
    g.addColorStop(0, '#7c8086'); g.addColorStop(1, '#d4d7dc');
    ctx.fillStyle = g;
    ctx.beginPath(); ctx.ellipse(CX, LID_CY + 0.6, NECK_RX - 6, LID_RY - 2.4, 0, 0, Math.PI * 2); ctx.fill();
    ctx.fillStyle = '#c9ccd1'; // プルタブ
    ctx.beginPath(); ctx.ellipse(CX + 6, LID_CY, 14, 3.2, 0, 0, Math.PI * 2); ctx.fill();
    ctx.strokeStyle = 'rgba(70,72,76,0.6)'; ctx.lineWidth = 0.8; ctx.stroke();
    ctx.strokeStyle = 'rgba(255,255,255,0.45)'; ctx.lineWidth = 1.2;
    ctx.beginPath(); ctx.ellipse(CX, LID_CY, NECK_RX - 0.5, LID_RY - 0.5, 0, Math.PI * 1.05, Math.PI * 1.75); ctx.stroke();
    ctx.restore();

    return new Promise((resolve) => {
      if (cv.toBlob) cv.toBlob((b) => resolve(b ? URL.createObjectURL(b) : cv.toDataURL()), 'image/png');
      else resolve(cv.toDataURL());
    });
  }

  NS.canArt = { render, ASPECT: W / H };
})(window.CanShelf = window.CanShelf || {});

