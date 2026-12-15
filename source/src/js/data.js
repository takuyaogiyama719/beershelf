/* data.js */
/* データ層（現在：localStorage。STEP 3 で Supabase 実装に差し替える）
 * 形は DB 設計（can_entries / placements）に合わせている。
 * 初期データは、撮影いただいた実物の缶のみ（ダミーなし）。 */
(function (NS) {
  'use strict';

  const STORAGE_KEY = 'canshelf.v5';
  // v5: Google Drive の全コレクション(124本)に入れ替え。旧データは読み込まずに破棄する
  const OLD_KEYS = [];
  const DROP_KEYS = ['canshelf.v3', 'canshelf.v4'];

  function rng(seed) {
    let a = seed >>> 0;
    return function () {
      a = (a + 0x6d2b79f5) | 0;
      let t = Math.imul(a ^ (a >>> 15), 1 | a);
      t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
  }

  function localToday() {
    const d = new Date();
    return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
  }

  // 初期データは src/js/seeds.js（tools/seed_build.py が生成）。
  // 切り抜きは未補正のまま保持し、補正パラメータ（tone）を当てて表示する。
  const IMAGE_FIELDS = ['cutoutImagePath', 'cutoutAspect', 'sizeClass', 'tone'];
  function seedEntry(r, now, today) {
    return {
      id: 'u' + r.key, userId: 'local', beerName: r.name, brewery: r.brewery, drankOn: today, review: '',
      originalImagePath: 'seed-src:' + r.key, cutoutImagePath: 'seed:' + r.key,
      cutoutAspect: r.aspect, sizeClass: r.sizeClass, tone: r.tone, createdAt: now,
      style: r.style || '', country: r.country || '', volumeMl: r.volume || null,
    };
  }

  function makeInitial() {
    const today = localToday();
    const now = new Date().toISOString();
    const cans = (NS.SEEDS || []).map((r) => seedEntry(r, now, today));
    // 全部マイシェルフへ（段への振り分けは表示時に 1段あたりの本数で決まる）。バックヤードは空
    return { cans, tiers: [cans.map((c) => c.id)], backyard: [], layoutN: 0 };
  }

  /* 初期データの画像処理を改善したときは、ユーザーの編集（名称・日付・レビュー・並び）を残したまま
   * 画像関連の項目だけを最新の処理結果に差し替える */
  function refreshSeedImages(state) {
    const byKey = new Map((NS.SEEDS || []).map((r) => [r.key, r]));
    for (const c of state.cans) {
      const r = c.id.startsWith('u') && byKey.get(c.id.slice(1));
      if (!r) continue;
      c.cutoutImagePath = 'seed:' + r.key; c.originalImagePath = 'seed-src:' + r.key;
      c.cutoutAspect = r.aspect; c.sizeClass = r.sizeClass; c.tone = r.tone;
      // 種別・国名・容量：ユーザーがまだ入力していない項目だけ埋める
      if (c.style == null) c.style = r.style || '';
      if (c.country == null) c.country = r.country || '';
      if (c.volumeMl === undefined) c.volumeMl = r.volume || null;
      delete c.toned;
    }
    return state;
  }

  /* コレクション番号（No.）：登録した順に付け、並べ替えても変わらない。
   * まだ番号のない缶は、登録日時の順（同時刻の初期データは初期データの並び順）に、今ある最大の番号の続きから付ける */
  function ensureNos(state) {
    const seedIdx = new Map((NS.SEEDS || []).map((r, i) => ['u' + r.key, i]));
    let max = state.cans.reduce((m, c) => Math.max(m, c.no || 0), 0);
    const todo = state.cans.filter((c) => !c.no).sort((a, b) =>
      (a.createdAt || '').localeCompare(b.createdAt || '') || (seedIdx.get(a.id) ?? 1e9) - (seedIdx.get(b.id) ?? 1e9));
    for (const c of todo) c.no = ++max;
    return state;
  }
  const nextNo = (state) => state.cans.reduce((m, c) => Math.max(m, c.no || 0), 0) + 1;

  function load() {
    try {
      if (DROP_KEYS.some((k) => localStorage.getItem(k) != null)) {
        for (const k of DROP_KEYS) localStorage.removeItem(k);
        try { NS.images && NS.images.clearAll && NS.images.clearAll(); } catch (e) { /* ignore */ }
      }
      for (const key of [STORAGE_KEY, ...OLD_KEYS]) {
        const raw = localStorage.getItem(key);
        if (!raw) continue;
        const s = JSON.parse(raw);
        if (s && Array.isArray(s.cans) && Array.isArray(s.tiers)) return ensureNos(refreshSeedImages(s));
      }
    } catch (e) { /* storage unavailable */ }
    return ensureNos(makeInitial());
  }

  function save(state) {
    try { localStorage.setItem(STORAGE_KEY, JSON.stringify(state)); } catch (e) { /* ignore */ }
  }

  function reset() {
    try { localStorage.removeItem(STORAGE_KEY); } catch (e) { /* ignore */ }
    return ensureNos(makeInitial());
  }

  /* placements 形式（DB 保存用）に変換 */
  function toPlacements(state) {
    const rows = [];
    state.tiers.forEach((ids, t) => ids.forEach((id, i) =>
      rows.push({ entryId: id, location: 'shelf', tier: t + 1, position: i })));
    state.backyard.forEach((id, i) => rows.push({ entryId: id, location: 'backyard', tier: null, position: i }));
    return rows;
  }

  /* ---------- 棚の段割り ----------
   * 1段あたりの本数（N）は「少なめ／標準／多め」と画面幅で決まる。
   * 各段は最大 N 本。あふれた缶は次の段の先頭へ送る（缶を抜いても、他の段の缶は動かさない）。
   * N が変わったときだけ、並び順を保ったまま全体を N 本ずつに詰め直す。 */
  const DENSITY = { few: [4, 7, 10], std: [6, 10, 15], many: [8, 13, 20] };   // [スマホ, タブレット, PC]
  function perTier(width, density = NS.settings.density) {
    const d = DENSITY[density] || DENSITY.std;
    return width < 640 ? d[0] : width < 1024 ? d[1] : d[2];
  }
  function reflow(state, N) {
    let rows;
    if (state.layoutN !== N) {
      const flat = state.tiers.flat();
      rows = [];
      for (let i = 0; i < flat.length; i += N) rows.push(flat.slice(i, i + N));
      state.layoutN = N;
    } else {
      rows = []; let carry = [];
      for (const r of state.tiers) {
        const row = carry.concat(r);
        carry = row.slice(N); rows.push(row.slice(0, N));
      }
      while (carry.length) { rows.push(carry.slice(0, N)); carry = carry.slice(N); }
    }
    while (rows.length > 1 && !rows[rows.length - 1].length) rows.pop();   // 末尾の空き段は詰める
    if (!rows.length) rows.push([]);
    const changed = JSON.stringify(rows) !== JSON.stringify(state.tiers);
    state.tiers = rows;
    return changed;
  }

  /* 表示設定（端末ごと） */
  const SETTINGS_KEY = 'canshelf.settings';
  const BRIGHTNESS_DEFAULT = 1.3;
  NS.settings = { normalize: true, lighting: true, brightness: BRIGHTNESS_DEFAULT, density: 'std', light: 'standard', v: 2,
    shelf: 'wood',          // 棚のデザインプリセット（既存ユーザーは今までの木の棚のまま）
    presetVals: {},         // プリセットごとに覚えておく調整値 { wood: { light, density, brightness }, ... }
    gallery: 'dark',        // 鑑賞モードで最後に選んだスタイル
    space: 'space' };       // デジタルギャラリーで最後に選んだ展示テーマ
  try {
    const saved = JSON.parse(localStorage.getItem(SETTINGS_KEY) || '{}');
    // v2：缶の明るさの初期値を引き上げた（1.15 → 1.3）。以前の保存値は新しい初期値に置き換える
    if (saved.v !== 2) { delete saved.brightness; saved.v = 2; }
    Object.assign(NS.settings, saved);
  } catch (e) { /* ignore */ }
  function saveSettings() { try { localStorage.setItem(SETTINGS_KEY, JSON.stringify(NS.settings)); } catch (e) { /* ignore */ } }

  NS.data = { IMAGE_FIELDS, saveSettings, nextNo, perTier, reflow, load, save, reset, toPlacements, rng, localToday };
})(window.CanShelf = window.CanShelf || {});

