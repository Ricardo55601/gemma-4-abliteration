// IndexedDB 封装 + localStorage 设置
const DB_NAME = 'finreader';
const DB_VERSION = 1;
const SETTINGS_KEY = 'finreader.settings';

let dbPromise = null;

function openDB() {
  if (dbPromise) return dbPromise;
  dbPromise = new Promise((resolve, reject) => {
    const req = indexedDB.open(DB_NAME, DB_VERSION);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains('docs')) {
        db.createObjectStore('docs', { keyPath: 'id' });
      }
      if (!db.objectStoreNames.contains('textcache')) {
        const s = db.createObjectStore('textcache', { keyPath: 'key' });
        s.createIndex('docId', 'docId');
      }
      if (!db.objectStoreNames.contains('edgarcache')) {
        db.createObjectStore('edgarcache', { keyPath: 'key' });
      }
      if (!db.objectStoreNames.contains('pdfmetrics')) {
        const s = db.createObjectStore('pdfmetrics', { keyPath: 'key' });
        s.createIndex('docId', 'docId');
      }
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
  return dbPromise;
}

function tx(db, store, mode, fn) {
  return new Promise((resolve, reject) => {
    const t = db.transaction(store, mode);
    const result = fn(t.objectStore(store));
    t.oncomplete = () => resolve(result?.result !== undefined ? result.result : result);
    t.onerror = () => reject(t.error);
  });
}

async function idbPut(store, value) {
  const db = await openDB();
  return tx(db, store, 'readwrite', (s) => s.put(value));
}

async function idbGet(store, key) {
  const db = await openDB();
  return new Promise((resolve, reject) => {
    const t = db.transaction(store, 'readonly');
    const req = t.objectStore(store).get(key);
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

async function idbDelete(store, key) {
  const db = await openDB();
  return tx(db, store, 'readwrite', (s) => s.delete(key));
}

async function idbAll(store) {
  const db = await openDB();
  return new Promise((resolve, reject) => {
    const req = db.transaction(store, 'readonly').objectStore(store).getAll();
    req.onsuccess = () => resolve(req.result || []);
    req.onerror = () => reject(req.error);
  });
}

async function idbByIndex(store, index, value) {
  const db = await openDB();
  return new Promise((resolve, reject) => {
    const req = db.transaction(store, 'readonly').objectStore(store).index(index).getAll(value);
    req.onsuccess = () => resolve(req.result || []);
    req.onerror = () => reject(req.error);
  });
}

// ---------- 文档库 ----------

export async function sha256(buf) {
  const digest = await crypto.subtle.digest('SHA-256', buf);
  return Array.from(new Uint8Array(digest)).map((b) => b.toString(16).padStart(2, '0')).join('');
}

export async function saveDoc(file) {
  const buf = await file.arrayBuffer();
  const id = await sha256(buf);
  const existing = await idbGet('docs', id);
  if (existing) return existing;
  const doc = { id, name: file.name, size: file.size, addedAt: Date.now(), blob: new Blob([buf], { type: 'application/pdf' }), pageCount: 0 };
  await idbPut('docs', doc);
  try { await navigator.storage?.persist?.(); } catch { /* 忽略 */ }
  return doc;
}

export const getDoc = (id) => idbGet('docs', id);
export const listDocs = () => idbAll('docs');
export const updateDoc = (doc) => idbPut('docs', doc);

export async function deleteDoc(id) {
  await idbDelete('docs', id);
  for (const row of await idbByIndex('textcache', 'docId', id)) await idbDelete('textcache', row.key);
  for (const row of await idbByIndex('pdfmetrics', 'docId', id)) await idbDelete('pdfmetrics', row.key);
}

// ---------- 页文本缓存 ----------

export const savePageText = (docId, pageNo, text) =>
  idbPut('textcache', { key: `${docId}:${pageNo}`, docId, pageNo, text });

export async function getDocTexts(docId) {
  const rows = await idbByIndex('textcache', 'docId', docId);
  return rows.sort((a, b) => a.pageNo - b.pageNo);
}

// ---------- EDGAR 缓存 ----------

export async function cacheGet(key, maxAgeMs) {
  const row = await idbGet('edgarcache', key);
  if (!row) return null;
  if (maxAgeMs && Date.now() - row.fetchedAt > maxAgeMs) return null;
  return row.json;
}

export const cachePut = (key, json) => idbPut('edgarcache', { key, fetchedAt: Date.now(), json });

// ---------- PDF 提取指标 ----------

export const savePdfMetric = (docId, metric, periodKey, val) =>
  idbPut('pdfmetrics', { key: `${docId}:${metric}:${periodKey}`, docId, metric, periodKey, val, source: 'pdf' });

export const allPdfMetrics = () => idbAll('pdfmetrics');

// ---------- 设置 ----------

const DEFAULT_SETTINGS = {
  llmBaseUrl: '',
  llmApiKey: '',
  llmModel: '',
  edgarDataBase: 'https://data.sec.gov',
  edgarWwwBase: 'https://www.sec.gov',
};

export function getSettings() {
  try {
    return { ...DEFAULT_SETTINGS, ...JSON.parse(localStorage.getItem(SETTINGS_KEY) || '{}') };
  } catch {
    return { ...DEFAULT_SETTINGS };
  }
}

export function saveSettings(patch) {
  const merged = { ...getSettings(), ...patch };
  localStorage.setItem(SETTINGS_KEY, JSON.stringify(merged));
  return merged;
}

export async function storageEstimate() {
  try {
    const { usage = 0, quota = 0 } = await navigator.storage.estimate();
    return { usage, quota };
  } catch {
    return null;
  }
}
