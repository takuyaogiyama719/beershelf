/* images.js */
/* 画像ストア（STEP 2：端末内 IndexedDB。STEP 3 で Supabase Storage に置き換え）
 * パスの形式：
 *   seed:0719      … 初期データの缶。サイズ別に3種類ある
 *                    t: 縦96px（HTML に同梱。起動直後のプレースホルダ）
 *                    m: 縦540px（棚用。assets/seed/m/ から左順に遅延読み込み）
 *                    l: 縦1400px（詳細用。assets/seed/l/ から開いたときだけ読み込み）
 *   idb:cut:<id>   … 登録時に保存した切り抜き画像
 *   idb:orig:<id>  … 登録時に保存した元画像（縮小版）
 *   null           … デモ缶（手続き生成） */
(function (NS) {
  'use strict';

  const DB = 'canshelf-images', STORE = 'blobs';
  const mem = new Map();          // IndexedDB が使えない環境のフォールバック
  const urlCache = new Map();
  let dbp = null;
  NS.images = { persistent: true };

  function open() {
    if (dbp) return dbp;
    dbp = new Promise((resolve) => {
      try {
        const req = indexedDB.open(DB, 1);
        req.onupgradeneeded = () => req.result.createObjectStore(STORE);
        req.onsuccess = () => resolve(req.result);
        req.onerror = () => { NS.images.persistent = false; resolve(null); };
      } catch (e) { NS.images.persistent = false; resolve(null); }
    });
    return dbp;
  }

  async function tx(mode, fn) {
    const db = await open();
    if (!db) return fn(null);
    return new Promise((resolve, reject) => {
      try {
        const t = db.transaction(STORE, mode);
        const r = fn(t.objectStore(STORE));
        t.oncomplete = () => resolve(r && 'result' in r ? r.result : undefined);
        t.onerror = () => reject(t.error);
      } catch (e) { reject(e); }
    });
  }

  /* iOS Safari では IndexedDB に Blob を入れると、読み出し時に壊れていることがある。
   * そのため中身（バイト列）と種類を分けて保存し、読み出すときに Blob に戻す。 */
  async function put(key, blob) {
    let val = blob;
    try { if (blob && blob.arrayBuffer) val = { type: blob.type || 'image/jpeg', buf: await blob.arrayBuffer() }; } catch (e) { val = blob; }
    try { await tx('readwrite', (s) => (s ? s.put(val, key) : mem.set(key, blob))); }
    catch (e) { NS.images.persistent = false; mem.set(key, blob); }
    urlCache.delete(key);
  }
  async function get(key) {
    if (mem.has(key)) return mem.get(key);
    try {
      const v = (await tx('readonly', (s) => (s ? s.get(key) : null))) || null;
      if (v && v.buf) return new Blob([v.buf], { type: v.type });
      return v;
    } catch (e) { return null; }
  }
  async function del(key) {
    mem.delete(key);
    try { await tx('readwrite', (s) => s && s.delete(key)); } catch (e) { /* ignore */ }
    const u = urlCache.get(key);
    if (u) { URL.revokeObjectURL(u); urlCache.delete(key); }
  }

  async function urlFor(path) {
    if (!path) return null;
    if (path.startsWith('seed-src:')) return null;   // 初期データの元画像はリポジトリ（seed_src/orig）で保持
    if (path.startsWith('seed:')) {
      // 同梱画像は data: 文字列のまま使わず、Blob URL に変換して共有する（スマホのメモリ負荷を軽減）
      const key = path;
      if (urlCache.has(key)) return urlCache.get(key);
      const d = NS.assets && NS.assets.seeds[path.slice(5)];
      if (!d) return null;
      try {
        const [head, b64] = d.split(',');
        const bin = atob(b64), arr = new Uint8Array(bin.length);
        for (let i = 0; i < bin.length; i++) arr[i] = bin.charCodeAt(i);
        const u = URL.createObjectURL(new Blob([arr], { type: head.slice(5, head.indexOf(';')) }));
        urlCache.set(key, u);
        return u;
      } catch (e) { return d; }
    }
    if (path.startsWith('idb:')) {
      const key = path.slice(4);
      if (urlCache.has(key)) return urlCache.get(key);
      const b = await get(key);
      if (!b) return null;
      const u = URL.createObjectURL(b);
      urlCache.set(key, u);
      return u;
    }
    return null;
  }

  const SEED_SIZES = { m: 'assets/seed/m/', l: 'assets/seed/l/' };
  const isSeed = (entry) => !!(entry && entry.cutoutImagePath && entry.cutoutImagePath.startsWith('seed:'));
  function preload(u) {
    return new Promise((resolve, reject) => { const im = new Image(); im.onload = () => resolve(u); im.onerror = reject; im.src = u; });
  }

  /** 缶の表示用画像 URL（切り抜き → なければデモ生成）。size: 't' | 'm' | 'l'（初期データの缶のみ有効） */
  async function canURL(entry, size = 't') {
    const p = entry.cutoutImagePath;
    let u, key = p;
    if (isSeed(entry) && SEED_SIZES[size]) {
      u = SEED_SIZES[size] + p.slice(5) + '.webp'; key = p + '@' + size;
      try { await preload(u); } catch (e) { return size === 'l' ? canURL(entry, 'm') : canURL(entry, 't'); }   // 読めなければ一段下のサイズで表示
    } else {
      u = await urlFor(p);
    }
    if (!u) return NS.canArt.render(entry);
    // 切り抜き画像は未補正のまま保持。表示時だけ補正値（entry.tone）を当てる
    if (NS.settings.normalize && !entry.toneOff) return NS.tone.displayURL(u, key + '#' + (entry.toneRev || 0) + '#b' + NS.settings.brightness, entry.tone);
    return u;
  }

  async function removeEntryImages(entry) {
    for (const p of [entry.cutoutImagePath, entry.originalImagePath, entry.panoImagePath, entry.memoryImagePath]) {
      if (p && p.startsWith('idb:')) await del(p.slice(4));
    }
  }

  async function clearAll() {
    mem.clear();
    try { await tx('readwrite', (s) => s && s.clear()); } catch (e) { /* ignore */ }
  }

  function forget(path) { if (path && path.startsWith('idb:')) { const k = path.slice(4), u = urlCache.get(k); if (u) URL.revokeObjectURL(u); urlCache.delete(k); } }
  Object.assign(NS.images, { isSeed, forget, put, get, del, urlFor, canURL, removeEntryImages, clearAll });
})(window.CanShelf = window.CanShelf || {});

