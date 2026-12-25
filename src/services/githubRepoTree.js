const TREE_CACHE = new Map();

export async function fetchRepoTree({
  token = '',
  owner,
  repo,
  branch = 'main',
  recursive = true,
  forceRefresh = false,
} = {}) {
  const cleanOwner = String(owner || '').trim();
  const cleanRepo = String(repo || '').trim();
  const cleanBranch = String(branch || 'main').trim() || 'main';
  if (!cleanOwner || !cleanRepo) {
    throw new Error('Dépôt GitHub incomplet (owner/repo requis).');
  }

  const cacheKey = `${cleanOwner}/${cleanRepo}@${cleanBranch}:${recursive ? 'r' : 'flat'}`;
  if (!forceRefresh && TREE_CACHE.has(cacheKey)) {
    return TREE_CACHE.get(cacheKey);
  }

  const url = `https://api.github.com/repos/${encodeURIComponent(cleanOwner)}/${encodeURIComponent(cleanRepo)}/git/trees/${encodeURIComponent(cleanBranch)}${recursive ? '?recursive=1' : ''}`;
  const headers = { Accept: 'application/vnd.github+json' };
  if (String(token || '').trim()) {
    headers.Authorization = `Bearer ${String(token).trim()}`;
  }

  const res = await fetch(url, { headers });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    throw new Error(data?.message || `Erreur GitHub Trees (HTTP ${res.status})`);
  }

  const entries = Array.isArray(data.tree) ? data.tree : [];
  const files = entries.filter((e) => e.type === 'blob').map((e) => e.path);
  const dirs = entries.filter((e) => e.type === 'tree').map((e) => e.path);

  const result = {
    sha: data.sha || '',
    branch: cleanBranch,
    truncated: Boolean(data.truncated),
    totalEntries: entries.length,
    dirs,
    files,
  };

  TREE_CACHE.set(cacheKey, result);
  return result;
}

export function formatRepoTreeForPrompt(treeData, { maxFiles = 400 } = {}) {
  if (!treeData || !Array.isArray(treeData.files)) return '';
  const shown = treeData.files.slice(0, maxFiles);
  const extra = treeData.files.length - shown.length;
  const lines = [
    `# Arborescence GitHub (${treeData.branch}, ${treeData.files.length} fichiers${treeData.truncated ? ', tronquée par GitHub' : ''})`,
    ...shown.map((p) => `- ${p}`),
  ];
  if (extra > 0) lines.push(`- ... (+${extra} autres fichiers)`);
  return lines.join('\n');
}

export function clearRepoTreeCache() {
  TREE_CACHE.clear();
}
