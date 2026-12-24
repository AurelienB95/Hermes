/**
 * Chargement et mise en cache des snapshots de dépôt pour l'Atelier Hermès.
 * Réutilise le filtrage partagé de geminiPatchContract.js et persiste via localRepoStore.js.
 */

import { isExcludedSnapshotPath } from './geminiPatchContract.js';
import { saveRepoFiles, loadRepoSnapshotFromStore, clearRepoStore } from './localRepoStore.js';

const GITHUB_API = 'https://api.github.com';
const MAX_FILES = 40;
const MAX_FILE_BYTES = 180 * 1024;
const MAX_TOTAL_CHARS = 180000;

let memorySnapshot = null;

function encodeBranchPath(branch) {
  return String(branch || '').split('/').map(encodeURIComponent).join('/');
}

function decodeBase64Utf8(b64) {
  const binary = atob(String(b64 || '').replace(/\s/g, ''));
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
  return new TextDecoder('utf-8').decode(bytes);
}

async function ghFetch(endpoint, token) {
  const res = await fetch(`${GITHUB_API}${endpoint}`, {
    headers: {
      Authorization: `Bearer ${token}`,
      Accept: 'application/vnd.github+json',
      'X-GitHub-Api-Version': '2022-11-28',
    },
  });
  const data = await res.json().catch(() => null);
  if (!res.ok) throw new Error(`${data?.message || `HTTP ${res.status}`} (${res.status})`);
  return data;
}

export function readSnapshotCache() {
  return memorySnapshot;
}

export function clearSnapshotCache(repoKey = null) {
  memorySnapshot = null;
  return clearRepoStore(repoKey).catch(() => {});
}

export async function fetchRepoSnapshot({ owner, repo, branch = 'main', token }) {
  if (!token) throw new Error('Token GitHub manquant.');
  if (!owner || !repo) throw new Error('Dépôt invalide.');

  const treeData = await ghFetch(
    `/repos/${owner}/${repo}/git/trees/${encodeBranchPath(branch)}?recursive=1`,
    token,
  );
  const warnings = [];
  if (treeData?.truncated) {
    warnings.push('Arborescence tronquée par GitHub (truncated: true) : certains fichiers sont absents.');
  }

  const candidates = (treeData.tree || [])
    .filter((item) => item && item.type === 'blob' && typeof item.path === 'string')
    .filter((item) => !isExcludedSnapshotPath(item.path))
    .filter((item) => (item.size || 0) <= MAX_FILE_BYTES)
    .slice(0, MAX_FILES);

  const files = [];
  const baseShaMap = {};
  let totalChars = 0;

  for (const item of candidates) {
    try {
      const blob = await ghFetch(`/repos/${owner}/${repo}/git/blobs/${item.sha}`, token);
      if (blob?.encoding && blob.encoding !== 'base64') continue;
      const content = decodeBase64Utf8(blob?.content || '');
      if (totalChars + content.length > MAX_TOTAL_CHARS) {
        warnings.push(`Budget contexte atteint (${MAX_TOTAL_CHARS} car.) : arrêt avant ${item.path}.`);
        break;
      }
      totalChars += content.length;
      baseShaMap[item.path] = item.sha;
      files.push({ path: item.path, sha: item.sha, size: item.size || content.length, content });
    } catch (err) {
      files.push({ path: item.path, sha: item.sha, size: item.size || 0, content: '', error: err.message });
    }
  }

  const snapshot = {
    repo: { owner, name: repo, branch },
    files,
    baseShaMap,
    totalChars,
    warnings,
    fetchedAt: Date.now(),
  };

  memorySnapshot = snapshot;
  await saveRepoFiles({ owner, repo, branch, files }).catch(() => {});
  return snapshot;
}

export async function hydrateSnapshotFromStore({ owner, repo, branch = 'main' }) {
  const stored = await loadRepoSnapshotFromStore({ owner, repo, branch });
  if (!stored?.files?.length) return null;
  const baseShaMap = {};
  let totalChars = 0;
  const files = stored.files.map((r) => {
    if (r.sha) baseShaMap[r.path] = r.sha;
    totalChars += (r.content || '').length;
    return { path: r.path, sha: r.sha || '', size: r.size || 0, content: r.content || '' };
  });
  memorySnapshot = {
    repo: { owner, name: repo, branch },
    files,
    baseShaMap,
    totalChars,
    warnings: [],
    fetchedAt: stored.meta?.updatedAt || Date.now(),
  };
  return memorySnapshot;
}