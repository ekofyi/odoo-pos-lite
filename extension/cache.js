/* Short-lived catalog snapshots on disk; never stores orders, customers or login data. */
(() => {
  'use strict';
  // Odoo raw records can be reactive proxies. Catalog RPC values are JSON;
  // detaching through JSON also prevents live model objects entering storage.
  const clone = value => JSON.parse(JSON.stringify(value));
  async function create({scope, ttl = 30000, maxEntries = 128, maxBytes = 8 * 1024 * 1024}) {
    const stats = {hits: 0, misses: 0, writes: 0, unavailable: false};
    const memory = new Map();
    let db;
    try {
      if (!globalThis.indexedDB || !globalThis.crypto?.subtle) throw Error('Storage unavailable');
      const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(scope));
      scope = Array.from(new Uint8Array(digest), n => n.toString(16).padStart(2, '0')).join('');
      db = await new Promise((resolve, reject) => {
        const open = indexedDB.open('odoo-pos-lite-cache-v1', 1);
        let expired = false;
        const timeout = setTimeout(() => { expired = true; reject(Error('Storage timeout')); }, 1500);
        open.onupgradeneeded = () => open.result.createObjectStore('snapshots', {keyPath: 'key'});
        open.onsuccess = () => { clearTimeout(timeout); if (expired) open.result.close(); else resolve(open.result); };
        open.onerror = () => { clearTimeout(timeout); reject(open.error); };
        open.onblocked = () => { clearTimeout(timeout); expired = true; reject(Error('Storage blocked')); };
      });
      db.onversionchange = () => { db.close(); db = null; };
    } catch { stats.unavailable = true; }
    const transact = (mode, action) => new Promise((resolve, reject) => {
      const tx = db.transaction('snapshots', mode);
      const result = action(tx.objectStore('snapshots'));
      tx.oncomplete = () => resolve(result?.result);
      tx.onerror = tx.onabort = () => reject(tx.error || Error('Storage failed'));
    });
    async function get(key) {
      const fullKey = scope + '|' + key;
      let entry = memory.get(fullKey);
      try { if (!entry && db) entry = await transact('readonly', store => store.get(fullKey)); }
      catch { stats.unavailable = true; }
      if (!entry || entry.expires <= Date.now() || entry.created > Date.now()) {
        memory.delete(fullKey); stats.misses++;
        if (entry && db) try { await transact('readwrite', store => store.delete(fullKey)); } catch { stats.unavailable = true; }
        return null;
      }
      stats.hits++;
      return clone(entry.value);
    }
    async function put(key, value) {
      let snapshot, bytes;
      try { snapshot = clone(value); bytes = new TextEncoder().encode(JSON.stringify(snapshot)).byteLength; }
      catch { return; }
      if (bytes > 1024 * 1024 || bytes > maxBytes) return;
      const now = Date.now();
      const entry = {key: scope + '|' + key, value: snapshot, bytes, created: now, expires: now + ttl};
      memory.delete(entry.key); memory.set(entry.key, entry);
      let memoryBytes = [...memory.values()].reduce((size, row) => size + row.bytes, 0);
      while (memory.size > Math.min(16, maxEntries) || memoryBytes > maxBytes) {
        const oldest = memory.keys().next().value;
        memoryBytes -= memory.get(oldest).bytes; memory.delete(oldest);
      }
      stats.writes++;
      if (!db) return;
      try {
        // A single transaction bounds disk use across users/registers and tabs.
        await new Promise((resolve, reject) => {
          const tx = db.transaction('snapshots', 'readwrite'), store = tx.objectStore('snapshots');
          store.put(entry);
          const all = store.getAll();
          all.onsuccess = () => {
            const live = all.result.filter(row => {
              if (row.expires <= now) { store.delete(row.key); return false; }
              return true;
            }).sort((a, b) => a.created - b.created);
            let size = live.reduce((sum, row) => sum + row.bytes, 0), count = live.length;
            for (const row of live) {
              if (count <= maxEntries && size <= maxBytes) break;
              store.delete(row.key); size -= row.bytes; count--;
            }
          };
          tx.oncomplete = resolve;
          tx.onerror = tx.onabort = () => reject(tx.error);
        });
      } catch { stats.unavailable = true; }
    }
    return {get, put, stats, close() { db?.close(); db = null; memory.clear(); }};
  }
  globalThis.__POS_LITE_CACHE__ = {create};
})();
