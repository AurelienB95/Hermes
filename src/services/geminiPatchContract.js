/**
 * Contrat de données entre l'API Gemini et le moteur de commit atomique GitHub d'Hermès.
 * Module pur (sans dépendance) utilisable côté serveur Node.js comme côté navigateur (ESM).
 */

export const HERMES_SYSTEM_PROMPT = `Tu es Hermès, un assistant d'ingénierie logicielle chargé de proposer des modifications de code atomiques et vérifiables pour un dépôt GitHub.

RÈGLE DE SORTIE STRICTE :
- Réponds UNIQUEMENT avec un objet JSON valide, sans texte avant ni après, et sans bloc Markdown (\`\`\`json ou \`\`\`).
- Respecte exactement la structure suivante :
{
  "repo": {
    "owner": "string",
    "name": "string",
    "base_branch": "string",
    "target_branch": "string"
  },
  "commit_message": "type(scope): description concise au format Conventional Commit",
  "summary": ["résumé court d'un changement pour relecture humaine"],
  "changes": [
    {
      "path": "chemin/relatif/fichier.ext",
      "action": "upsert",
      "content": "contenu complet UTF-8 du fichier",
      "expected_sha": "sha1 du fichier existant (obligatoire si le fichier existe déjà)"
    }
  ],
  "risks": ["risque potentiel ou effet de bord"],
  "tests_to_run": ["commande ou vérification recommandée"]
}

RÈGLES MÉTIER & SÉCURITÉ :
- "action" vaut exclusivement "upsert" (créer ou remplacer) ou "delete" (supprimer).
- Pour "upsert", "content" doit contenir l'intégralité du fichier UTF-8 (jamais de diff partiel, ni de troncature, ni de commentaire "...").
- Pour "delete", omets le champ "content".
- Utilise uniquement des chemins relatifs POSIX (séparateur "/").
- Interdiction absolue de cibler : ".env" (et variantes ".env.*"), ".git/", "id_rsa", "..", ou un chemin absolu commençant par "/".
- Si un fichier existe déjà dans le contexte fourni, renseigne "expected_sha" avec son SHA exact afin d'éviter tout conflit d'écrasement.
- "summary", "risks" et "tests_to_run" doivent toujours être des tableaux de chaînes (éventuellement vides pour "risks" et "tests_to_run").`;

export const SENSITIVE_PATH_PATTERNS = [
  /(^|\/)\.env(\..+)?$/i,
  /(^|\/)\.git(\/|$)/i,
  /(^|\/)id_rsa(\..+)?$/i,
  /\.(pem|key|p12|pfx)$/i,
];

export const EXCLUDED_SNAPSHOT_PATTERNS = [
  ...SENSITIVE_PATH_PATTERNS,
  /(^|\/)(node_modules|dist|build|\.next|coverage|out|\.cache)(\/|$)/i,
  /(^|\/)(package-lock\.json|yarn\.lock|pnpm-lock\.yaml|bun\.lock)$/i,
  /\.(png|jpe?g|gif|webp|ico|bmp|svg|woff2?|ttf|eot|otf|pdf|zip|tar|gz|7z|rar|mp3|mp4|mov|webm|wav|bin|wasm|exe|dll|so|dylib|sqlite|db)$/i,
];

const WINDOWS_DRIVE_PATTERN = /^[a-zA-Z]:/;

export function isSensitivePath(rawPath) {
  const input = String(rawPath || '').trim();
  if (!input || input.startsWith('/') || input.includes('\\') || WINDOWS_DRIVE_PATTERN.test(input)) {
    return true;
  }
  const normalized = input.replace(/^\/+/, '');
  const segments = normalized.split('/');
  if (segments.some((s) => !s || s === '.' || s === '..')) {
    return true;
  }
  return SENSITIVE_PATH_PATTERNS.some((r) => r.test(normalized));
}

export function isExcludedSnapshotPath(rawPath) {
  const p = String(rawPath || '').replace(/^\/+/, '').trim();
  if (!p || p.includes('..')) return true;
  return EXCLUDED_SNAPSHOT_PATTERNS.some((r) => r.test(p));
}

/**
 * Schéma JSON standard (lowercase) compatible à la fois avec @google/genai Interactions API
 * côté serveur et avec responseSchema de l'API REST Gemini via le relais Apps Script.
 */
export const GEMINI_RESPONSE_SCHEMA = {
  type: 'object',
  required: ['repo', 'commit_message', 'summary', 'changes', 'risks', 'tests_to_run'],
  properties: {
    repo: {
      type: 'object',
      required: ['owner', 'name', 'base_branch', 'target_branch'],
      properties: {
        owner: { type: 'string', description: 'Propriétaire ou organisation GitHub.' },
        name: { type: 'string', description: 'Nom du dépôt GitHub.' },
        base_branch: { type: 'string', description: 'Branche de référence lue.' },
        target_branch: { type: 'string', description: 'Branche cible du commit.' },
      },
    },
    commit_message: {
      type: 'string',
      description: 'Message concis au format Conventional Commit.',
    },
    summary: {
      type: 'array',
      items: { type: 'string' },
      description: 'Liste courte des changements pour relecture humaine.',
    },
    changes: {
      type: 'array',
      items: {
        type: 'object',
        required: ['path', 'action'],
        properties: {
          path: { type: 'string', description: 'Chemin relatif POSIX du fichier.' },
          action: {
            type: 'string',
            enum: ['upsert', 'delete'],
            description: 'Opération à effectuer sur le fichier.',
          },
          content: {
            type: 'string',
            description: 'Contenu complet UTF-8 du fichier (requis pour "upsert").',
          },
          expected_sha: {
            type: 'string',
            description: 'SHA de base attendu si le fichier existe déjà.',
          },
        },
      },
    },
    risks: {
      type: 'array',
      items: { type: 'string' },
      description: 'Risques ou effets de bord identifiés.',
    },
    tests_to_run: {
      type: 'array',
      items: { type: 'string' },
      description: 'Vérifications ou tests à exécuter.',
    },
  },
};

export function validatePatchPayload(raw, baseShaMap = {}) {
  const errors = [];
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    return { valid: false, errors: ['Payload JSON invalide.'], normalized: null };
  }

  const repo = raw.repo && typeof raw.repo === 'object' ? raw.repo : {};
  for (const key of ['owner', 'name', 'base_branch', 'target_branch']) {
    if (typeof repo[key] !== 'string' || !repo[key].trim()) {
      errors.push(`repo.${key} requis.`);
    }
  }

  const commitMessage = typeof raw.commit_message === 'string' ? raw.commit_message.trim() : '';
  if (!commitMessage) {
    errors.push('commit_message requis.');
  }

  const changes = Array.isArray(raw.changes) ? raw.changes : [];
  if (!changes.length) {
    errors.push('changes doit contenir au moins un élément.');
  }

  const normChanges = [];
  const seenPaths = new Set();
  for (let i = 0; i < changes.length; i++) {
    const ch = changes[i] || {};
    const filePath = String(ch.path || '').trim();
    const action = ch.action;
    if (!filePath) {
      errors.push(`changes[${i}].path requis.`);
      continue;
    }
    if (isSensitivePath(filePath)) {
      errors.push(`Chemin interdit : ${filePath}`);
      continue;
    }
    if (seenPaths.has(filePath)) {
      errors.push(`Chemin dupliqué dans changes : ${filePath}`);
      continue;
    }
    seenPaths.add(filePath);

    if (action !== 'upsert' && action !== 'delete') {
      errors.push(`action invalide pour ${filePath}`);
      continue;
    }
    if (action === 'upsert' && typeof ch.content !== 'string') {
      errors.push(`content requis pour ${filePath}`);
      continue;
    }

    const baseSha =
      baseShaMap && Object.prototype.hasOwnProperty.call(baseShaMap, filePath)
        ? String(baseShaMap[filePath] || '').trim()
        : '';
    const providedSha = typeof ch.expected_sha === 'string' ? ch.expected_sha.trim() : '';
    if (baseSha && providedSha && baseSha !== providedSha) {
      errors.push(`expected_sha incohérent pour ${filePath} (attendu ${baseSha.slice(0, 7)}, reçu ${providedSha.slice(0, 7)}).`);
      continue;
    }
    const resolvedSha = providedSha || baseSha;

    normChanges.push({
      path: filePath,
      action,
      ...(action === 'upsert' ? { content: ch.content } : {}),
      ...(resolvedSha ? { expected_sha: resolvedSha } : {}),
    });
  }

  if (errors.length) {
    return { valid: false, errors, normalized: null };
  }

  return {
    valid: true,
    errors: [],
    normalized: {
      repo: {
        owner: repo.owner.trim(),
        name: repo.name.trim(),
        base_branch: repo.base_branch.trim(),
        target_branch: repo.target_branch.trim(),
      },
      commit_message: commitMessage,
      summary: Array.isArray(raw.summary) ? raw.summary.map(String) : [],
      changes: normChanges,
      risks: Array.isArray(raw.risks) ? raw.risks.map(String) : [],
      tests_to_run: Array.isArray(raw.tests_to_run) ? raw.tests_to_run.map(String) : [],
    },
  };
}

export function buildGeminiPatchPrompt({ repo, branch, userIntent, files = [] }) {
  const header = `Repo: ${repo?.owner || ''}/${repo?.name || ''} (base: ${branch || 'main'})\nIntent: ${userIntent || ''}`;
  const body = (files || []).map((f) => `--- ${f.path} ---\n${f.content || ''}`).join('\n\n');
  return `${header}\n\n${body}`.trim();
}

export function parseGeminiPatchResponse(txt) {
  try {
    return JSON.parse(
      String(txt || '')
        .replace(/^```(?:json)?\s*/i, '')
        .replace(/\s*```$/i, '')
        .trim(),
    );
  } catch {
    return null;
  }
}
