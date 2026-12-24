/**
 * Stockage local volumineux basé sur IndexedDB pour les dépôts récupérés par Hermès.
 * Base : "hermes_local_workspace", objectStore : "files" (compatible PWA Android/iOS).
 */

export const LOCAL_STORE_DB_NAME = 'hermes_local_workspace';
export const LOCAL_STORE_DB_VERSION = 1;
export const LOCAL_STORE_NAME = 'files';

const REPO_INDEX = 'by_repo';
const encoder = new TextEncoder();

let dbPromise = null;

function ensureIndexedDB() {
  if (typeof indexedDB === 'undefined') {
    throw new Error('IndexedDB n’est pas disponible dans cet environnement.');
  }
  return indexedDB;
}

function openWorkspaceDB() {
  if (dbPromise) return dbPromise;

  dbPromise = new Promise((resolve, reject) => {
    let request;
    try {
      request = ensureIndexedDB().open(LOCAL_STORE_DB_NAME, LOCAL_STORE_DB_VERSION);
    } catch (err) {
      dbPromise = null;
      reject(err);
      return;
    }

    request.onupgradeneeded = () => {
      const db = request.result;
      if (!db.objectStoreNames.contains(LOCAL_STORE_NAME)) {
        const store = db.createObjectStore(LOCAL_STORE_NAME, { keyPath: 'id' });
        store.createIndex(REPO_INDEX, 'repoKey', { unique: false });
      }
    };

    request.onsuccess = () => {
      const db = request.result;
      db.onversionchange = () => {
        db.close();
        dbPromise = null;
      };
      resolve(db);
    };

    request.onerror = () => {
      dbPromise = null;
      reject(request.error || new Error('Impossible d’ouvrir la base IndexedDB.'));
    };

    request.onblocked = () => {
      dbPromise = null;
      reject(new Error('Ouverture IndexedDB bloquée par un autre onglet.'));
    };
  });

  return dbPromise;
}

function waitForTransaction(tx) {
  return new Promise((resolve, reject) => {
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error || new Error('Transaction IndexedDB échouée.'));
    tx.onabort = () => reject(tx.error || new Error('Transaction IndexedDB interrompue.'));
  });
}

function computeByteSize(content, explicitSize) {
  if (Number.isFinite(explicitSize) && explicitSize >= 0) {
    return Math.floor(explicitSize);
  }
  return encoder.encode(typeof content === 'string' ? content : '').byteLength;
}

function assertRepoKey(repoKey) {
  const clean = typeof repoKey === 'string' ? repoKey.trim() : '';
  if (!clean) {
    throw new Error('Le paramètre "repoKey" est requis.');
  }
  return clean;
}

/**
 * Remplace atomiquement les fichiers stockés pour un dépôt donné.
 *
 * @param {string} repoKey - Identifiant du dépôt (ex. "owner/repo@branch").
 * @param {Array<{ path: string, sha?: string | null, content?: string, size?: number, updatedAt?: string }>} files
 * @returns {Promise<{ repoKey: string, fileCount: number, bytes: number }>}
 */
export async function saveRepoFiles(repoKey, files) {
  const key = assertRepoKey(repoKey);
  if (!Array.isArray(files)) {
    throw new Error('Le paramètre "files" doit être un tableau.');
  }

  const db = await openWorkspaceDB();
  const tx = db.transaction(LOCAL_STORE_NAME, 'readwrite');
  const store = tx.objectStore(LOCAL_STORE_NAME);
  const index = store.index(REPO_INDEX);
  const done = waitForTransaction(tx);

  // Supprime d'abord l'ancien snapshot de ce dépôt dans la même transaction
  const range = IDBKeyRange.only(key);
  await new Promise((resolve, reject) => {
    const cursorReq = index.openKeyCursor(range);
    cursorReq.onsuccess = () => {
      const cursor = cursorReq.result;
      if (!cursor) {
        resolve();
        return;
      }
      store.delete(cursor.primaryKey);
      cursor.continue();
    };
    cursorReq.onerror = () => reject(cursorReq.error);
  });

  const nowIso = new Date().toISOString();
  let fileCount = 0;
  let bytes = 0;

  for (const file of files) {
    if (!file || typeof file.path !== 'string' || !file.path.trim()) continue;
    const cleanPath = file.path.trim();
    const content = typeof file.content === 'string' ? file.content : '';
    const size = computeByteSize(content, file.size);
    const record = {
      id: `${key}::${cleanPath}`,
      repoKey: key,
      path: cleanPath,
      sha: typeof file.sha === 'string' ? file.sha : null,
      content,
      size,
      updatedAt: typeof file.updatedAt === 'string' && file.updatedAt ? file.updatedAt : nowIso,
    };
    store.put(record);
    fileCount += 1;
    bytes += size;
  }

  await done;
  return { repoKey: key, fileCount, bytes };
}

/**
 * Relit tous les fichiers enregistrés pour un dépôt donné.
 *
 * @param {string} repoKey
 * @returns {Promise<Array<{ path: string, sha: string | null, content: string, size: number, updatedAt: string }>>}
 */
export async function loadRepoFiles(repoKey) {
  const key = assertRepoKey(repoKey);
  const db = await openWorkspaceDB();
  const tx = db.transaction(LOCAL_STORE_NAME, 'readonly');
  const index = tx.objectStore(LOCAL_STORE_NAME).index(REPO_INDEX);

  const records = await new Promise((resolve, reject) => {
    const req = index.getAll(IDBKeyRange.only(key));
    req.onsuccess = () => resolve(Array.isArray(req.result) ? req.result : []);
    req.onerror = () => reject(req.error || new Error('Lecture IndexedDB échouée.'));
  });

  return records
    .map(({ path, sha, content, size, updatedAt }) => ({
      path,
      sha,
      content,
      size,
      updatedAt,
    }))
    .sort((a, b) => a.path.localeCompare(b.path));
}

/**
 * Calcule la volumétrie stockée localement (par dépôt et au total)
 * ainsi que l'estimation quota navigateur si disponible.
 *
 * @returns {Promise<{
 *   totalFiles: number,
 *   totalBytes: number,
 *   repos: Array<{ repoKey: string, fileCount: number, bytes: number }>,
 *   quota: { usage: number | null, quota: number | null, available: number | null } | null,
 * }>}
 */
export async function getStorageStats() {
  const db = await openWorkspaceDB();
  const tx = db.transaction(LOCAL_STORE_NAME, 'readonly');
  const store = tx.objectStore(LOCAL_STORE_NAME);

  const byRepo = new Map();
  let totalFiles = 0;
  let totalBytes = 0;

  await new Promise((resolve, reject) => {
    const req = store.openCursor();
    req.onsuccess = () => {
      const cursor = req.result;
      if (!cursor) {
        resolve();
        return;
      }
      const record = cursor.value;
      const key = record.repoKey;
      const size = computeByteSize(record.content, record.size);
      const entry = byRepo.get(key) || { repoKey: key, fileCount: 0, bytes: 0 };
      entry.fileCount += 1;
      entry.bytes += size;
      byRepo.set(key, entry);
      totalFiles += 1;
      totalBytes += size;
      cursor.continue();
    };
    req.onerror = () => reject(req.error || new Error('Calcul des statistiques IndexedDB échoué.'));
  });

  let quota = null;
  if (typeof navigator !== 'undefined' && navigator.storage && typeof navigator.storage.estimate === 'function') {
    try {
      const est = await navigator.storage.estimate();
      const usage = typeof est.usage === 'number' ? est.usage : null;
      const totalQuota = typeof est.quota === 'number' ? est.quota : null;
      const available = usage !== null && totalQuota !== null ? Math.max(0, totalQuota - usage) : null;
      quota = { usage, quota: totalQuota, available };
    } catch {
      quota = null;
    }
  }

  const repos = Array.from(byRepo.values()).sort((a, b) => a.repoKey.localeCompare(b.repoKey));
  return { totalFiles, totalBytes, repos, quota };
}

/**
 * Supprime uniquement les fichiers associés à un dépôt donné.
 *
 * @param {string} repoKey
 * @returns {Promise<{ repoKey: string, deletedCount: number }>}
 */
export async function clearRepo(repoKey) {
  const key = assertRepoKey(repoKey);
  const db = await openWorkspaceDB();
  const tx = db.transaction(LOCAL_STORE_NAME, 'readwrite');
  const store = tx.objectStore(LOCAL_STORE_NAME);
  const index = store.index(REPO_INDEX);
  const done = waitForTransaction(tx);

  let deletedCount = 0;
  await new Promise((resolve, reject) => {
    const req = index.openKeyCursor(IDBKeyRange.only(key));
    req.onsuccess = () => {
      const cursor = req.result;
      if (!cursor) {
        resolve();
        return;
      }
      store.delete(cursor.primaryKey);
      deletedCount += 1;
      cursor.continue();
    };
    req.onerror = () => reject(req.error || new Error('Suppression du dépôt échouée.'));
  });

  await done;
  return { repoKey: key, deletedCount };
}

/**
 * Vide intégralement la base locale et vérifie que la taille retombe bien à 0.
 *
 * @returns {Promise<{
 *   confirmed: boolean,
 *   totalFiles: number,
 *   totalBytes: number,
 *   repos: Array<{ repoKey: string, fileCount: number, bytes: number }>,
 * }>}
 */
export async function clearAllLocalStorage() {
  const db = await openWorkspaceDB();
  const tx = db.transaction(LOCAL_STORE_NAME, 'readwrite');
  const done = waitForTransaction(tx);
  tx.objectStore(LOCAL_STORE_NAME).clear();
  await done;

  const stats = await getStorageStats();
  return {
    confirmed: stats.totalFiles === 0 && stats.totalBytes === 0,
    totalFiles: stats.totalFiles,
    totalBytes: stats.totalBytes,
    repos: stats.repos,
  };
}
