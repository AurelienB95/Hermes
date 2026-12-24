/**
 * Commit atomique multi-fichiers via la Git Data API de GitHub.
 * Refuse tout conflit SHA, chemin interdit ou push direct sur main/master par défaut.
 */

import { validatePatchPayload } from './geminiPatchContract.js';

const GITHUB_API = 'https://api.github.com';
const GITHUB_API_VERSION = '2022-11-28';
const PROTECTED_BRANCHES = new Set(['main', 'master']);
const INVALID_BRANCH_PATTERN = /[\s~^:?*\[\\]|\.\.|@{|\0/;

function toBase64Utf8(str) {
  const bytes = new TextEncoder().encode(str);
  const chunkSize = 0x8000;
  let binary = '';
  for (let i = 0; i < bytes.length; i += chunkSize) {
    binary += String.fromCharCode(...bytes.subarray(i, i + chunkSize));
  }
  return btoa(binary);
}

function encodeBranchRef(branch) {
  return branch.split('/').map(encodeURIComponent).join('/');
}

function isValidBranchName(branch) {
  if (typeof branch !== 'string') return false;
  const trimmed = branch.trim();
  if (!trimmed) return false;
  if (trimmed.startsWith('/') || trimmed.endsWith('/') || trimmed.endsWith('.')) return false;
  if (trimmed.endsWith('.lock') || trimmed.includes('//')) return false;
  return !INVALID_BRANCH_PATTERN.test(trimmed);
}

async function ghRequest(endpoint, token, options = {}) {
  const res = await fetch(`${GITHUB_API}${endpoint}`, {
    ...options,
    headers: {
      Authorization: `Bearer ${token}`,
      Accept: 'application/vnd.github+json',
      'X-GitHub-Api-Version': GITHUB_API_VERSION,
      ...(options.body ? { 'Content-Type': 'application/json' } : {}),
      ...(options.headers || {}),
    },
  });

  let data = null;
  try {
    data = await res.json();
  } catch {
    data = null;
  }

  return { ok: res.ok, status: res.status, data };
}

function buildGitHubError(context, status, data) {
  const apiMessage = data?.message || `HTTP ${status}`;
  const err = new Error(`${context} — GitHub (${status}) : ${apiMessage}`);
  err.status = status;
  err.githubData = data;
  return err;
}

/**
 * Applique un lot de changements (upsert/delete) en un seul commit atomique sur targetBranch.
 *
 * @param {{
 *   owner: string,
 *   repo: string,
 *   baseBranch: string,
 *   targetBranch: string,
 *   commitMessage: string,
 *   changes: Array<{ path: string, action: 'upsert' | 'delete', content?: string, expected_sha?: string }>,
 *   baseShaMap?: Record<string, string>,
 *   token: string,
 *   allowProtectedBranch?: boolean,
 * }} params
 * @returns {Promise<{
 *   ok: true,
 *   branch: string,
 *   commitSha: string,
 *   commitUrl: string,
 * }>}
 */
export async function applyAtomicPatchToGitHub({
  owner,
  repo,
  baseBranch,
  targetBranch,
  commitMessage,
  changes,
  baseShaMap = {},
  token,
  allowProtectedBranch = false,
}) {
  const cleanOwner = typeof owner === 'string' ? owner.trim() : '';
  const cleanRepo = typeof repo === 'string' ? repo.trim() : '';
  const cleanBaseBranch = typeof baseBranch === 'string' ? baseBranch.trim() : '';
  const cleanTargetBranch = typeof targetBranch === 'string' ? targetBranch.trim() : '';
  const cleanMessage = typeof commitMessage === 'string' ? commitMessage.trim() : '';
  const cleanToken = typeof token === 'string' ? token.trim() : '';

  if (!cleanToken) {
    throw new Error('Token GitHub requis pour exécuter un commit atomique.');
  }
  if (!cleanOwner || !cleanRepo) {
    throw new Error('Les paramètres "owner" et "repo" sont requis.');
  }
  if (!isValidBranchName(cleanBaseBranch)) {
    throw new Error(`Nom de branche de base invalide : "${baseBranch}".`);
  }
  if (!isValidBranchName(cleanTargetBranch)) {
    throw new Error(`Nom de branche cible invalide : "${targetBranch}".`);
  }
  if (!allowProtectedBranch && PROTECTED_BRANCHES.has(cleanTargetBranch.toLowerCase())) {
    throw new Error(
      `Push direct refusé sur la branche protégée "${cleanTargetBranch}". Utilisez une branche dédiée (ex. hermes/...).`,
    );
  }

  // Validation finale stricte (chemins interdits, doublons, types, et anti-conflit SHA)
  const validation = validatePatchPayload(
    {
      repo: {
        owner: cleanOwner,
        name: cleanRepo,
        base_branch: cleanBaseBranch,
        target_branch: cleanTargetBranch,
      },
      commit_message: cleanMessage,
      summary: [],
      changes,
      risks: [],
      tests_to_run: [],
    },
    baseShaMap,
  );

  if (!validation.valid) {
    const conflictErr = new Error(`Validation / conflit SHA avant commit :\n- ${validation.errors.join('\n- ')}`);
    conflictErr.code = 'PATCH_VALIDATION_ERROR';
    conflictErr.details = validation.errors;
    throw conflictErr;
  }

  const normalizedChanges = validation.normalized.changes;
  const repoPath = `/repos/${encodeURIComponent(cleanOwner)}/${encodeURIComponent(cleanRepo)}`;

  // 1. Dernier commit de la branche de base
  const encodedBase = encodeBranchRef(cleanBaseBranch);
  const baseRefRes = await ghRequest(`${repoPath}/git/ref/heads/${encodedBase}`, cleanToken);
  if (!baseRefRes.ok) {
    throw buildGitHubError(`Lecture de la branche "${cleanBaseBranch}" impossible`, baseRefRes.status, baseRefRes.data);
  }
  const baseCommitSha = baseRefRes.data?.object?.sha;
  if (!baseCommitSha) {
    throw new Error(`SHA introuvable pour la branche "${cleanBaseBranch}".`);
  }

  // 2. Arborescence (tree) du commit de base
  const baseCommitRes = await ghRequest(`${repoPath}/git/commits/${baseCommitSha}`, cleanToken);
  if (!baseCommitRes.ok) {
    throw buildGitHubError('Lecture du commit de base impossible', baseCommitRes.status, baseCommitRes.data);
  }
  const baseTreeSha = baseCommitRes.data?.tree?.sha;
  if (!baseTreeSha) {
    throw new Error(`tree.sha introuvable pour le commit ${baseCommitSha.slice(0, 7)}.`);
  }

  // 3. Création des blobs UTF-8 (upsert) et entrées de suppression (delete)
  const treeItems = [];
  for (const change of normalizedChanges) {
    if (change.action === 'delete') {
      treeItems.push({
        path: change.path,
        mode: '100644',
        type: 'blob',
        sha: null,
      });
      continue;
    }

    const blobRes = await ghRequest(`${repoPath}/git/blobs`, cleanToken, {
      method: 'POST',
      body: JSON.stringify({
        content: toBase64Utf8(change.content),
        encoding: 'base64',
      }),
    });
    if (!blobRes.ok) {
      throw buildGitHubError(`Création du blob "${change.path}" impossible`, blobRes.status, blobRes.data);
    }
    treeItems.push({
      path: change.path,
      mode: '100644',
      type: 'blob',
      sha: blobRes.data.sha,
    });
  }

  // 4. Création du nouveau tree basé sur baseTreeSha
  const newTreeRes = await ghRequest(`${repoPath}/git/trees`, cleanToken, {
    method: 'POST',
    body: JSON.stringify({
      base_tree: baseTreeSha,
      tree: treeItems,
    }),
  });
  if (!newTreeRes.ok) {
    throw buildGitHubError('Création du tree atomique impossible', newTreeRes.status, newTreeRes.data);
  }

  // 5. Création du commit unique
  const newCommitRes = await ghRequest(`${repoPath}/git/commits`, cleanToken, {
    method: 'POST',
    body: JSON.stringify({
      message: cleanMessage,
      tree: newTreeRes.data.sha,
      parents: [baseCommitSha],
    }),
  });
  if (!newCommitRes.ok) {
    throw buildGitHubError('Création du commit impossible', newCommitRes.status, newCommitRes.data);
  }
  const newCommitSha = newCommitRes.data.sha;

  // 6. Création (ou mise à jour fast-forward) de targetBranch
  const createRefRes = await ghRequest(`${repoPath}/git/refs`, cleanToken, {
    method: 'POST',
    body: JSON.stringify({
      ref: `refs/heads/${cleanTargetBranch}`,
      sha: newCommitSha,
    }),
  });

  if (!createRefRes.ok) {
    const alreadyExists =
      createRefRes.status === 422 &&
      /already exists/i.test(createRefRes.data?.message || '');

    if (!alreadyExists) {
      throw buildGitHubError(
        `Création de la branche "${cleanTargetBranch}" impossible`,
        createRefRes.status,
        createRefRes.data,
      );
    }

    const encodedTarget = encodeBranchRef(cleanTargetBranch);
    const updateRefRes = await ghRequest(`${repoPath}/git/refs/heads/${encodedTarget}`, cleanToken, {
      method: 'PATCH',
      body: JSON.stringify({
        sha: newCommitSha,
        force: false,
      }),
    });
    if (!updateRefRes.ok) {
      throw buildGitHubError(
        `Mise à jour de la branche "${cleanTargetBranch}" impossible`,
        updateRefRes.status,
        updateRefRes.data,
      );
    }
  }

  const commitUrl = `https://github.com/${encodeURIComponent(cleanOwner)}/${encodeURIComponent(cleanRepo)}/commit/${newCommitSha}`;

  return {
    ok: true,
    branch: cleanTargetBranch,
    commitSha: newCommitSha,
    commitUrl,
  };
}
