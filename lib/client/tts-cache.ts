/**
 * IndexedDB cache for generated narration audio with quota-aware LRU pruning.
 * Old v1 entries (raw Uint8Array) remain readable; new entries carry a
 * timestamp and byte size so the cache can evict the oldest temporary audio.
 */
const DB_NAME = "ai-guru-tts-audio";
const STORE = "clips";
const META = "meta";
const DB_VERSION = 2;

type CacheEntry = { data: Uint8Array; bytes: number; lastAccess: number };

function openDb(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(DB_NAME, DB_VERSION);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains(STORE)) db.createObjectStore(STORE);
      if (!db.objectStoreNames.contains(META)) db.createObjectStore(META);
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

export function hashCacheKey(text: string, voice: string): string {
  let hash = 0x811c9dc5;
  const input = `${voice}::${text}`;
  for (let i = 0; i < input.length; i++) {
    hash ^= input.charCodeAt(i);
    hash = Math.imul(hash, 0x01000193);
  }
  return (hash >>> 0).toString(36);
}

function normalizeEntry(value: unknown): CacheEntry | null {
  if (value instanceof Uint8Array) return { data: value, bytes: value.byteLength, lastAccess: Date.now() };
  if (value && typeof value === "object" && "data" in value) {
    const v = value as any;
    const data = v.data instanceof Uint8Array ? v.data : new Uint8Array(v.data || []);
    return { data, bytes: Number(v.bytes || data.byteLength), lastAccess: Number(v.lastAccess || Date.now()) };
  }
  return null;
}

export async function getCachedTtsAudio(key: string): Promise<Uint8Array | null> {
  const db = await openDb();
  const entry = await new Promise<CacheEntry | null>((resolve, reject) => {
    const tx = db.transaction(STORE, "readonly");
    const req = tx.objectStore(STORE).get(key);
    req.onsuccess = () => resolve(normalizeEntry(req.result));
    req.onerror = () => reject(req.error);
  });
  db.close();
  if (!entry) return null;
  // Touch asynchronously; playback should never wait for the metadata write.
  void touchTtsCache(key, entry);
  return entry.data;
}

async function touchTtsCache(key: string, entry: CacheEntry) {
  try {
    const db = await openDb();
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(STORE, "readwrite");
      tx.objectStore(STORE).put({ ...entry, lastAccess: Date.now() }, key);
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
    });
    db.close();
  } catch {}
}

export async function setCachedTtsAudio(key: string, pcmBytes: Uint8Array): Promise<void> {
  const db = await openDb();
  const entry: CacheEntry = { data: pcmBytes, bytes: pcmBytes.byteLength, lastAccess: Date.now() };
  await new Promise<void>((resolve, reject) => {
    const tx = db.transaction(STORE, "readwrite");
    tx.objectStore(STORE).put(entry, key);
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
  });
  db.close();
  // Keep this cache bounded even when navigator.storage.estimate() is not
  // available (some embedded Android WebViews omit it).
  void pruneTtsCache({ maxEntries: 200, targetBytes: 32 * 1024 * 1024 });
}

export async function pruneTtsCache(options?: { maxEntries?: number; targetBytes?: number }): Promise<void> {
  const maxEntries = options?.maxEntries ?? 200;
  const targetBytes = options?.targetBytes ?? 32 * 1024 * 1024;
  try {
    const db = await openDb();
    const rows = await new Promise<Array<{ key: IDBValidKey; entry: CacheEntry }>>((resolve, reject) => {
      const out: Array<{ key: IDBValidKey; entry: CacheEntry }> = [];
      const tx = db.transaction(STORE, "readonly");
      const req = tx.objectStore(STORE).openCursor();
      req.onsuccess = () => {
        const cursor = req.result;
        if (!cursor) { resolve(out); return; }
        const entry = normalizeEntry(cursor.value);
        if (entry) out.push({ key: cursor.key, entry });
        cursor.continue();
      };
      req.onerror = () => reject(req.error);
    });
    db.close();

    let bytes = rows.reduce((sum, row) => sum + row.entry.bytes, 0);
    if (rows.length <= maxEntries && bytes <= targetBytes) return;
    rows.sort((a, b) => a.entry.lastAccess - b.entry.lastAccess);

    const db2 = await openDb();
    await new Promise<void>((resolve, reject) => {
      const tx = db2.transaction(STORE, "readwrite");
      const store = tx.objectStore(STORE);
      let remaining = rows.length;
      for (const row of rows) {
        if (remaining <= maxEntries && bytes <= targetBytes) break;
        store.delete(row.key);
        remaining -= 1;
        bytes -= row.entry.bytes;
      }
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
    });
    db2.close();
  } catch {
    // Cache is an optimization. Never fail a lesson because quota cleanup
    // is unavailable or IndexedDB is disabled.
  }
}
