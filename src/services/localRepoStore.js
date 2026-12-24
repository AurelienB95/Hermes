/**
 * Stockage local IndexedDB pour les snapshots de dépôts récupérés dans l'Atelier Hermès.
 */

const DB_NAME = 'hermes_repo_store_v1';
const DB_VERSION = 1;
const STORE_FILES = 'repo_files';
const STORE_META = 'repo_meta';

let dbPromise = null;

function openDb() {
  if (typeof indexedDB === 'undefined') {
    return Promise.reject(new Error('IndexedDB indisponible dans cet environnement.'));
  }
  if (dbPromise) return dbPromise;

  dbPromise = new Promise((resolve, reject) => {
    const req = indexedDB.open(DB_NAME, DB_VERSION);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains(STORE_FILES)) {
        const filesStore = db.createObjectStore(STORE_FILES, { keyPath: 'key' });
        filesStore.createIndex('repoKey', 'repoKey', { unique: false });
      }
      if (!db.objectStoreNames.contains(STORE_META)) {
        db.createObjectStore(STORE_META, { keyPath: 'repoKey' });
      }
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => {
      dbPromise = null;
      reject(req.error || new Error('Échec d’ouverture IndexedDB.'));
    };
  });

  return dbPromise;
}

const repoKeyOf = (owner, repo, branch) => `${owner}/${repo}@${branch}`;

function waitTx(tx) {
  return new Promise((resolve, reject) => {
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error || new Error('Erreur transaction IndexedDB.'));
    tx.onabort = () => reject(tx.error || new Error('Transaction IndexedDB annulée.'));
  });
}

export async function saveRepoFiles({ owner, repo, branch = 'main', files = [] }) {
  const db = await openDb();
  const repoKey = repoKeyOf(owner, repo, branch);
  const tx = db.transaction([STORE_FILES, STORE_META], 'readwrite');
  const filesStore = tx.objectStore(STORE_FILES);
  const metaStore = tx.objectStore(STORE_META);
  const idx = filesStore.index('repoKey');
  const curReq = idx.getAllKeys(IDBKeyRange.only(repoKey));

  curReq.onsuccess = () => {
    for (const k of curReq.result || []) {
      filesStore.delete(k);
    }
    const now = Date.now();
    for (const f of files || []) {
      if (!f?.path) continue;
      filesStore.put({
        key: `${repoKey}::${f.path}`,
        repoKey,
        path: f.path,
        sha: f.sha || '',
        size: f.size || 0,
        content: f.content ?? '',
        updatedAt: now,
      });
    }
    metaStore.put({
      repoKey,
      owner,
      repo,
      branch,
      count: (files || []).length,
      updatedAt: now,
    });
  };

  await waitTx(tx);
}

export async function loadRepoSnapshotFromStore({ owner, repo, branch = 'main' }) {
  const db = await openDb();
  const repoKey = repoKeyOf(owner, repo, branch);
  const tx = db.transaction([STORE_FILES, STORE_META], 'readonly');
  const filesStore = tx.objectStore(STORE_FILES);
  const metaStore = tx.objectStore(STORE_META);

  return new Promise((resolve, reject) => {
    const metaReq = metaStore.get(repoKey);
    const filesReq = filesStore.index('repoKey').getAll(IDBKeyRange.only(repoKey));
    let meta = null;
    let rows = [];
    metaReq.onsuccess = () => {
      meta = metaReq.result || null;
    };
    filesReq.onsuccess = () => {
      rows = filesReq.result || [];
    };
    tx.oncomplete = () => resolve({ meta, files: rows });
    tx.onerror = () => reject(tx.error || new Error('Erreur lecture IndexedDB.'));
  });
}

export async function clearRepoStore(repoKey = null) {
  const db = await openDb();
  const tx = db.transaction([STORE_FILES, STORE_META], 'readwrite');
  const filesStore = tx.objectStore(STORE_FILES);
  const metaStore = tx.objectStore(STORE_META);

  if (!repoKey) {
    filesStore.clear();
    metaStore.clear();
  } else {
    const idx = filesStore.index('repoKey');
    const req = idx.getAllKeys(IDBKeyRange.only(repoKey));
    req.onsuccess = () => {
      for (const k of req.result || []) {
        filesStore.delete(k);
      }
    };
    metaStore.delete(repoKey);
  }

  await waitTx(tx);
}

export async function getRepoStoreStats() {
  const db = await openDb();
  const tx = db.transaction([STORE_META], 'readonly');
  const req = tx.objectStore(STORE_META).getAll();
  return new Promise((resolve, reject) => {
    req.onsuccess = () => resolve(req.result || []);
    req.onerror = () => reject(req.error || new Error('Erreur lecture stats IndexedDB.'));
  });
}