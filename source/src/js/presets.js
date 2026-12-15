/* presets.js */
/* 見せ方のプリセット：棚のデザイン（シェルフデザイン）と、鑑賞モードのスタイル。
 * 追加するときは、ここに 1 件足して、styles.css に body[data-shelf="キー"] / .gal[data-style="キー"] の見た目を書く。
 * 缶の画像そのものには触らない（照明・背景・棚の素材だけを変える）。 */
(function (NS) {
  'use strict';

  // 小さな見本（設定画面のプレビュー）。缶は色違いの角丸の長方形で表す
  const CANS = ['#e8b84a', '#c94f4f', '#4f86c9', '#7fb069', '#d98cc4', '#efe6d2'];
  const cansRow = (y, h, x0, step, w, n, shadow) => Array.from({ length: n }, (_, i) =>
    `${shadow ? `<ellipse cx="${x0 + i * step + w / 2}" cy="${y + h}" rx="${w * 0.62}" ry="1.6" fill="${shadow}"/>` : ''}<rect x="${x0 + i * step}" y="${y}" width="${w}" height="${h}" rx="1.6" fill="${CANS[(i + Math.round(y)) % CANS.length]}"/>`).join('');
  const svg = (body) => `<svg viewBox="0 0 120 80" preserveAspectRatio="xMidYMid slice" aria-hidden="true">${body}</svg>`;

  const SHELF = {
    wood: {
      label: 'CLASSIC WOOD', sub: 'クラフトビールバーのような温かみ',
      defaults: { light: 'standard' },
      // 照明：段ごとに不揃いな暖色のダウンライト
      spot: { mode: 'random', inner: '255,198,128', outer: '255,160,80', a: 0.4 },
      preview: svg(`<rect width="120" height="80" fill="#3a2212"/>
        <rect y="30" width="120" height="4" fill="#8a5a2e"/><rect y="62" width="120" height="4" fill="#8a5a2e"/>
        <rect width="6" height="80" fill="#5a3516"/><rect x="114" width="6" height="80" fill="#5a3516"/>
        <ellipse cx="34" cy="4" rx="16" ry="18" fill="#ffb466" opacity=".25"/><ellipse cx="86" cy="36" rx="16" ry="18" fill="#ffb466" opacity=".22"/>
        ${cansRow(12, 18, 12, 17, 11, 6)}${cansRow(44, 18, 12, 17, 11, 6)}`),
    },
    white: {
      label: 'WHITE GALLERY', sub: '現代美術館のようなミニマルな白',
      defaults: { light: 'bright' },
      spot: { mode: 'even', inner: '255,255,255', outer: '255,250,240', a: 0.22 },
      preview: svg(`<rect width="120" height="80" fill="#ecebe7"/>
        <rect y="30" width="120" height="2" fill="#ffffff"/><rect y="32" width="120" height="1.5" fill="#cfcdc7"/>
        <rect y="62" width="120" height="2" fill="#ffffff"/><rect y="64" width="120" height="1.5" fill="#cfcdc7"/>
        ${cansRow(12, 18, 14, 17, 11, 6, 'rgba(0,0,0,.12)')}${cansRow(44, 18, 14, 17, 11, 6, 'rgba(0,0,0,.12)')}`),
    },
    industrial: {
      label: 'INDUSTRIAL', sub: 'コンクリートと金属のブルワリー',
      defaults: { light: 'standard' },
      spot: { mode: 'even', inner: '226,236,255', outer: '190,205,230', a: 0.3 },
      preview: svg(`<rect width="120" height="80" fill="#6b6b69"/>
        <rect width="120" height="80" fill="#000" opacity=".12"/>
        <rect y="30" width="120" height="3.5" fill="#2a2c2f"/><rect y="30" width="120" height=".8" fill="#8a9096"/>
        <rect y="62" width="120" height="3.5" fill="#2a2c2f"/><rect y="62" width="120" height=".8" fill="#8a9096"/>
        <rect x="3" width="3.5" height="80" fill="#1d1f22"/><rect x="113.5" width="3.5" height="80" fill="#1d1f22"/>
        ${cansRow(12, 18, 12, 17, 11, 6)}${cansRow(44, 18, 12, 17, 11, 6)}`),
    },
    cube: {
      label: 'ART CUBE', sub: '美術館のニッチに、一本ずつ飾る',
      defaults: { light: 'standard' },   // 1段の本数は変えない（段の組み方＝並びを崩さないため）
      // 照明：缶ひとつにつき 1 灯（棚の区画の真上）
      spot: { mode: 'slot', inner: '255,236,205', outer: '255,214,160', a: 0.35 },
      preview: svg(`<rect width="120" height="80" fill="#1b201c"/>
        ${[0, 1, 2, 3].map((i) => [6, 44].map((y) => `<rect x="${8 + i * 27}" y="${y}" width="22" height="30" rx="5" fill="#b89a80"/>
          <ellipse cx="${19 + i * 27}" cy="${y + 4}" rx="10" ry="16" fill="#ffd9a6" opacity=".45"/>
          <rect x="${14.5 + i * 27}" y="${y + 12}" width="9" height="16" rx="1.4" fill="${CANS[(i + y) % CANS.length]}"/>`).join('')).join('')}`),
    },
  };

  const GALLERY = {
    dark: { label: 'DARK GALLERY', sub: '黒の空間にスポットライト' },
    white: { label: 'WHITE STUDIO', sub: '柔らかい光の商品撮影' },
    color: { label: 'COLOR STUDIO', sub: '缶の色を背景に' },
  };

  const shelfKey = () => (SHELF[NS.settings.shelf] ? NS.settings.shelf : 'wood');
  const galleryKey = () => (GALLERY[NS.settings.gallery] ? NS.settings.gallery : 'dark');

  /* 棚のプリセットを切り替える。切り替える前の調整値はそのプリセットに保存し、
   * 切り替え先に保存した値があればそれを、なければ切り替え先の初期値を使う */
  const ADJ = ['light', 'density', 'brightness'];
  function switchShelf(next) {
    if (!SHELF[next]) return false;
    const s = NS.settings, cur = shelfKey();
    if (next === cur) return false;
    s.presetVals = s.presetVals || {};
    s.presetVals[cur] = { ...Object.fromEntries(ADJ.map((k) => [k, s[k]])), v: 2 };
    const saved = s.presetVals[next] && (next !== 'cube' || s.presetVals[next].v === 2) ? s.presetVals[next] : null;
    const base = { light: 'standard', density: 'std', brightness: 1.3, ...SHELF[next].defaults };
    ADJ.forEach((k) => { s[k] = saved && saved[k] != null ? saved[k] : base[k]; });
    s.shelf = next;
    NS.data.saveSettings();
    return true;
  }

  NS.presets = { SHELF, GALLERY, shelfKey, galleryKey, switchShelf };
})(window.CanShelf = window.CanShelf || {});
