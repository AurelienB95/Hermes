/**
 * Commit atomique multi-fichiers via Git Data API GitHub,
 * avec encodage de branche compatible "/", garde-fou branche protégée,
 * et vérification des SHA attendus contre l'arbre distant.
 */

const GITHUB_API = 'https://api.github.com';
const PROTECTED_BRANCHES = new Set(['main', 'master']);

function toBase64Utf8(str) {
  const bytes = new TextEncoder().encode(String(str ?? ''));
  let bin = '';
  for (let i = 0; i < bytes.length; i++) bin += String.fromCharCode(bytes[i]);
  return btoa(bin);
}

function encodeBranchPath(branch) {
  return String(branch || '').split('/').map(encodeURIComponent).join('/');
}

async function ghFetch(endpoint, token, options = {}) {
  const res = await fetch(`${GITHUB_API}${endpoint}`, {
    ...options,
    headers: {
      Authorization: `Bearer ${token}`,
      Accept: 'application/vnd.github+json',
      'X-GitHub-Api-Version': '2022-11-28',
      ...(options.headers || {}),
    },
  });
  const data = await res.json().catch(() => null);
  if (!res.ok) {
    const err = new Error(`${data?.message || `HTTP ${res.status}`} (${res.status})`);
    err.status = res.status;
    throw err;
  }
  return data;
}

function sanitizeBranchName(name) {
  const clean = String(name || '').trim().replace(/^refs\/heads\//, '');
  if (!clean || clean.includes('..') || clean.startsWith('/') || clean.endsWith('/')) {
    throw new Error(`Nom de branche invalide : ${name}`);
  }
  return clean;
}

export async function executeAtomicCommit({ token, patch, baseShaMap = {} }) {
  if (!token) throw new Error('Token GitHub manquant.');
  if (!patch || !patch.repo) throw new Error('Patch invalide.');

  const owner = String(patch.repo.owner || '').trim();
  const repo = String(patch.repo.name || '').trim();
  const baseBranch = sanitizeBranchName(patch.repo.base_branch || 'main');
  const targetBranch = sanitizeBranchName(patch.repo.target_branch || baseBranch);
  if (!owner || !repo) throw new Error('owner/name requis dans le patch.');
  if (PROTECTED_BRANCHES.has(targetBranch.toLowerCase())) {
    throw new Error(`Branche cible protégée (${targetBranch}) : utilisez une branche dédiée (ex: hermes/...).`);
  }

  const baseRef = await ghFetch(`/repos/${owner}/${repo}/git/ref/heads/${encodeBranchPath(baseBranch)}`, token);
  const baseCommitSha = baseRef.object.sha;
  const baseCommit = await ghFetch(`/repos/${owner}/${repo}/git/commits/${baseCommitSha}`, token);
  const baseTreeSha = baseCommit.tree.sha;
  const remoteTree = await ghFetch(`/repos/${owner}/${repo}/git/trees/${baseTreeSha}?recursive=1`, token);
  const remoteShaMap = Object.fromEntries(
    (remoteTree.tree || []).filter((i) => i.type === 'blob').map((i) => [i.path, i.sha]),
  );

  const treeItems = [];
  for (const ch of patch.changes || []) {
    const expectedSha = ch.expected_sha || baseShaMap?.[ch.path] || '';
    const remoteSha = remoteShaMap[ch.path] || '';
    if (expectedSha && remoteSha && expectedSha !== remoteSha) {
      throw new Error(`Conflit SHA sur ${ch.path} : attendu ${expectedSha.slice(0, 7)}, distant ${remoteSha.slice(0, 7)}.`);
    }
    if (ch.action === 'delete') {
      if (expectedSha && !remoteSha) {
        throw new Error(`Conflit sur ${ch.path} : fichier déjà absent sur ${baseBranch}.`);
      }
      if (!remoteSha) continue;
      treeItems.push({ path: ch.path, mode: '100644', type: 'blob', sha: null });
    } else {
      if (remoteSha && !expectedSha) {
        throw new Error(`Conflit SHA sur ${ch.path} : fichier existant sans expected_sha.`);
      }
      const blob = await ghFetch(`/repos/${owner}/${repo}/git/blobs`, token, {
        method: 'POST',
        body: JSON.stringify({ content: toBase64Utf8(ch.content), encoding: 'base64' }),
      });
      treeItems.push({ path: ch.path, mode: '100644', type: 'blob', sha: blob.sha });
    }
  }

  if (!treeItems.length) {
    throw new Error('Aucun changement applicable à commiter.');
  }

  const newTree = await ghFetch(`/repos/${owner}/${repo}/git/trees`, token, {
    method: 'POST',
    body: JSON.stringify({ base_tree: baseTreeSha, tree: treeItems }),
  });

  const newCommit = await ghFetch(`/repos/${owner}/${repo}/git/commits`, token, {
    method: 'POST',
    body: JSON.stringify({ message: patch.commit_message, tree: newTree.sha, parents: [baseCommitSha] }),
  });

  let targetHeadSha = baseCommitSha;
  let refExists = true;
  try {
    const targetRef = await ghFetch(`/repos/${owner}/${repo}/git/ref/heads/${encodeBranchPath(targetBranch)}`, token);
    targetHeadSha = targetRef.object.sha;
  } catch (err) {
    if (err?.status === 404) {
      refExists = false;
    } else {
      throw err;
    }
  }

  if (!refExists) {
    await ghFetch(`/repos/${owner}/${repo}/git/refs`, token, {
      method: 'POST',
      body: JSON.stringify({ ref: `refs/heads/${targetBranch}`, sha: newCommit.sha }),
    });
  } else if (targetHeadSha === baseCommitSha) {
    await ghFetch(`/repos/${owner}/${repo}/git/refs/heads/${encodeBranchPath(targetBranch)}`, token, {
      method: 'PATCH',
      body: JSON.stringify({ sha: newCommit.sha, force: false }),
    });
  } else {
    throw new Error(`La branche cible ${targetBranch} a divergé de ${baseBranch}.`);
  }

  return {
    owner,
    repo,
    branch: targetBranch,
    commitSha: newCommit.sha,
    commitUrl: `https://github.com/${owner}/${repo}/commit/${newCommit.sha}`,
  };
}