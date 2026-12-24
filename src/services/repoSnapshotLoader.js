/**
 * Chargement filtré d'un dépôt GitHub complet pour l'onglet Atelier :
 * lit l'arborescence récursive, exclut les dossiers/binaires inutiles,
 * charge contenus + SHA via fetchRepoContext et met en cache dans sessionStorage.
 */

import { fetchRepoContext } from './githubContextLoader.js';

export const SNAPSHOT_CACHE_KEY = 'hermes_repo_snapshot_v1';
export const MAX_SNAPSHOT_FILE_BYTES = 100 * 1024;
export const MAX_SNAPSHOT_FILES = 40;
export const MAX_SNAPSHOT_TOTAL_CHARS = 180_000;

const GITHUB_API = 'https://api.github.com';
const EXCLUDED_PATH_REGEX =
  /(^|\/)(node_modules|dist|build|\.git|\.next|coverage|out|\.cache)(\/|$)|package-lock\.json$|yarn\.lock$|pnpm-lock\.yaml$|\.(png|jpe?g|gif|webp|ico|bmp|svg|woff2?|ttf|eot|otf|pdf|zip|tar|gz|7z|rar|mp3|mp4|mov|webm|wav|bin|wasm|exe|dll|so|dylib|sqlite|db)$/i;

function encodeBranchPath(branch) {
  return String(branch || '').split('/').map(encodeURIComponent).join('/');
}

function getSessionStorage() {
  try {
    return typeof sessionStorage !== 'undefined' ? sessionStorage : null;
  } catch {
    return null;
  }
}

export function readSnapshotCache() {
  const storage = getSessionStorage();
  if (!storage) return null;
  try {
    const raw = storage.getItem(SNAPSHOT_CACHE_KEY);
    return raw ? JSON.parse(raw) : null;
  } catch {
    return null;
  }
}

export function clearSnapshotCache() {
  const storage = getSessionStorage();
  if (storage) {
    storage.removeItem(SNAPSHOT_CACHE_KEY);
  }
}

/**
 * Récupère l'arborescence d'une branche, filtre les fichiers texte utiles et charge leur contenu + SHA.
 *
 * @param {{
 *   owner: string,
 *   repo: string,
 *   branch: string,
 *   token?: string,
 * }} params
 */
export async function fetchRepoSnapshot({ owner, repo, branch, token }) {
  const cleanOwner = typeof owner === 'string' ? owner.trim() : '';
  const cleanRepo = typeof repo === 'string' ? repo.trim() : '';
  const cleanBranch = typeof branch === 'string' ? branch.trim() : '';

  if (!cleanOwner || !cleanRepo || !cleanBranch) {
    throw new Error('Sélectionnez un dépôt et une branche valides.');
  }

  const headers = {
    Accept: 'application/vnd.github+json',
    'X-GitHub-Api-Version': '2022-11-28',
  };
  if (typeof token === 'string' && token.trim()) {
    headers.Authorization = `Bearer ${token.trim()}`;
  }

  const treeUrl = `${GITHUB_API}/repos/${encodeURIComponent(cleanOwner)}/${encodeURIComponent(cleanRepo)}/git/trees/${encodeBranchPath(cleanBranch)}?recursive=1`;
  const treeRes = await fetch(treeUrl, { headers });
  let treeData = null;
  try {
    treeData = await treeRes.json();
  } catch {
    treeData = null;
  }

  if (!treeRes.ok) {
    const msg = treeData?.message || `HTTP ${treeRes.status}`;
    throw new Error(`Impossible de lire l'arborescence GitHub (${treeRes.status}) : ${msg}`);
  }

  const rawItems = Array.isArray(treeData?.tree) ? treeData.tree : [];
  const textBlobs = rawItems.filter(
    (item) =>
      item &&
      item.type === 'blob' &&
      typeof item.path === 'string' &&
      !EXCLUDED_PATH_REGEX.test(item.path),
  );

  const oversized = [];
  const eligible = [];
  for (const item of textBlobs) {
    if ((item.size || 0) > MAX_SNAPSHOT_FILE_BYTES) {
      oversized.push(item.path);
    } else {
      eligible.push(item);
    }
  }

  const skippedCount = Math.max(0, eligible.length - MAX_SNAPSHOT_FILES);
  const selectedPaths = eligible.slice(0, MAX_SNAPSHOT_FILES).map((item) => item.path);

  if (!selectedPaths.length) {
    throw new Error(
      oversized.length
        ? `Aucun fichier texte chargeable : tous dépassent ${(MAX_SNAPSHOT_FILE_BYTES / 1024).toFixed(0)} Ko.`
        : 'Aucun fichier texte pertinent trouvé sur cette branche.',
    );
  }

  const context = await fetchRepoContext({
    owner: cleanOwner,
    repo: cleanRepo,
    branch: cleanBranch,
    paths: selectedPaths,
    token,
    maxChars: MAX_SNAPSHOT_FILE_BYTES,
  });

  // Limite globale du contexte pour éviter de saturer la requête Gemini ou sessionStorage
  let totalChars = 0;
  let cappedByTotalSize = false;
  const keptFiles = [];
  const baseShaMap = {};

  for (const file of context.files) {
    if (file.error) {
      keptFiles.push(file);
      continue;
    }
    const len = (file.content || '').length;
    if (totalChars + len > MAX_SNAPSHOT_TOTAL_CHARS) {
      cappedByTotalSize = true;
      continue;
    }
    totalChars += len;
    keptFiles.push(file);
    if (file.sha) baseShaMap[file.path] = file.sha;
  }

  const warnings = [];
  if (treeData?.truncated) {
    warnings.push('Arborescence GitHub partiellement tronquée (dépôt très volumineux).');
  }
  if (oversized.length) {
    warnings.push(`${oversized.length} fichier(s) > ${(MAX_SNAPSHOT_FILE_BYTES / 1024).toFixed(0)} Ko ignoré(s).`);
  }
  if (skippedCount > 0) {
    warnings.push(`Limite atteinte : ${skippedCount} fichier(s) supplémentaire(s) non chargé(s) (max ${MAX_SNAPSHOT_FILES}).`);
  }
  if (cappedByTotalSize) {
    warnings.push(`Budget global atteint (${Math.round(MAX_SNAPSHOT_TOTAL_CHARS / 1000)}k car.) : certains fichiers ont été omis.`);
  }

  const snapshot = {
    repo: context.repo,
    files: keptFiles,
    baseShaMap,
    totalChars,
    loadedAt: new Date().toISOString(),
    warnings,
    persisted: false,
  };

  const storage = getSessionStorage();
  if (storage) {
    try {
      storage.setItem(SNAPSHOT_CACHE_KEY, JSON.stringify(snapshot));
      snapshot.persisted = true;
    } catch {
      snapshot.warnings.push('Cache sessionStorage plein : snapshot conservé uniquement en mémoire.');
    }
  }

  return snapshot;
}
