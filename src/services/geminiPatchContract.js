export const HERMES_SYSTEM_PROMPT = 'Tu es Hermès, assistant de patch JSON strict. Réponds uniquement en JSON valide respectant le schéma.';

export const SENSITIVE_PATH_PATTERNS = [
  /(^|\/)\.env($|\.|\b)/i,
  /(^|\/)\.git(\/|$)/i,
  /(^|\/)id_rsa/i,
  /\.(pem|key|p12|pfx)$/i
];

export const EXCLUDED_SNAPSHOT_PATTERNS = [
  ...SENSITIVE_PATH_PATTERNS,
  /(^|\/)node_modules(\/|$)/i,
  /(^|\/)dist(\/|$)/i,
  /(^|\/)build(\/|$)/i,
  /(^|\/)coverage(\/|$)/i,
  /(^|\/)bun\.lock$/i
];

export function isSensitivePath(path) {
  const p = String(path || '').replace(/^\/+/, '');
  return !p || p.includes('..') || SENSITIVE_PATH_PATTERNS.some((r) => r.test(p));
}

export function isExcludedSnapshotPath(path) {
  const p = String(path || '').replace(/^\/+/, '');
  return !p || p.includes('..') || EXCLUDED_SNAPSHOT_PATTERNS.some((r) => r.test(p));
}

export const GEMINI_RESPONSE_SCHEMA = {
  type: 'OBJECT',
  properties: {
    repo: {
      type: 'OBJECT',
      properties: {
        owner: { type: 'STRING' },
        name: { type: 'STRING' },
        base_branch: { type: 'STRING' },
        target_branch: { type: 'STRING' }
      },
      required: ['owner', 'name', 'base_branch', 'target_branch']
    },
    commit_message: { type: 'STRING' },
    summary: { type: 'ARRAY', items: { type: 'STRING' } },
    changes: {
      type: 'ARRAY',
      items: {
        type: 'OBJECT',
        properties: {
          path: { type: 'STRING' },
          action: { type: 'STRING' },
          content: { type: 'STRING' },
          expected_sha: { type: 'STRING' }
        },
        required: ['path', 'action']
      }
    },
    risks: { type: 'ARRAY', items: { type: 'STRING' } },
    tests_to_run: { type: 'ARRAY', items: { type: 'STRING' } }
  },
  required: ['repo', 'commit_message', 'summary', 'changes', 'risks', 'tests_to_run']
};

export function validatePatchPayload(raw, baseShaMap = {}) {
  const errors = [];
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    return { valid: false, errors: ['Payload JSON invalide.'], normalized: null };
  }
  const repo = raw.repo || {};
  for (const k of ['owner', 'name', 'base_branch', 'target_branch']) {
    if (typeof repo[k] !== 'string' || !repo[k].trim()) errors.push(`repo.${k} requis.`);
  }
  const commit_message = typeof raw.commit_message === 'string' ? raw.commit_message.trim() : '';
  if (!commit_message) errors.push('commit_message requis.');
  const changes = Array.isArray(raw.changes) ? raw.changes : [];
  if (!changes.length) errors.push('changes doit contenir au moins un élément.');
  const normChanges = [];
  for (let i = 0; i < changes.length; i++) {
    const c = changes[i] || {};
    const path = String(c.path || '').replace(/^\/+/, '').trim();
    const action = c.action;
    if (!path) { errors.push(`changes[${i}].path requis.`); continue; }
    if (isSensitivePath(path)) { errors.push(`Chemin interdit : ${path}`); continue; }
    if (action !== 'upsert' && action !== 'delete') { errors.push(`action invalide pour ${path}`); continue; }
    if (action === 'upsert' && typeof c.content !== 'string') { errors.push(`content requis pour ${path}`); continue; }
    const expected = baseShaMap && Object.prototype.hasOwnProperty.call(baseShaMap, path) ? baseShaMap[path] : '';
    const sha = typeof c.expected_sha === 'string' && c.expected_sha.trim() ? c.expected_sha.trim() : expected;
    normChanges.push({
      path,
      action,
      ...(action === 'upsert' ? { content: c.content } : {}),
      ...(sha ? { expected_sha: sha } : {})
    });
  }
  if (errors.length) return { valid: false, errors, normalized: null };
  return {
    valid: true,
    errors: [],
    normalized: {
      repo: {
        owner: repo.owner.trim(),
        name: repo.name.trim(),
        base_branch: repo.base_branch.trim(),
        target_branch: repo.target_branch.trim()
      },
      commit_message,
      summary: Array.isArray(raw.summary) ? raw.summary.map(String) : [],
      changes: normChanges,
      risks: Array.isArray(raw.risks) ? raw.risks.map(String) : [],
      tests_to_run: Array.isArray(raw.tests_to_run) ? raw.tests_to_run.map(String) : []
    }
  };
}

export function buildGeminiPatchPrompt({ repo, branch, userIntent, files = [] }) {
  const header = `Repo: ${repo?.owner || ''}/${repo?.name || ''} (base: ${branch || 'main'})\nIntent: ${userIntent || ''}`;
  const body = (files || []).map((f) => `--- ${f.path} ---\n${f.content || ''}`).join('\n\n');
  return `${header}\n\n${body}`.trim();
}

export const parseGeminiPatchResponse = (txt) => {
  try {
    return JSON.parse(String(txt || '').replace(/^```(?:json)?\s*/i, '').replace(/\s*```$/i, '').trim());
  } catch {
    return null;
  }
};
