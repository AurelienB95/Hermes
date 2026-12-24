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

/**
 * Schéma JSON standard (compatible avec responseSchema / response_format.schema de l'API Gemini).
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

const VALID_ACTIONS = new Set(['upsert', 'delete']);
const ENV_FILE_PATTERN = /^\.env(\..+)?$/i;
const SSH_KEY_PATTERN = /^id_rsa(\..+)?$/i;
const WINDOWS_DRIVE_PATTERN = /^[a-zA-Z]:/;

function isPlainObject(value) {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

function isNonEmptyString(value) {
  return typeof value === 'string' && value.trim().length > 0;
}

function validateStringArray(value, fieldName, errors) {
  if (!Array.isArray(value)) {
    errors.push(`"${fieldName}" doit être un tableau de chaînes.`);
    return [];
  }
  const normalized = [];
  value.forEach((item, index) => {
    if (typeof item !== 'string') {
      errors.push(`"${fieldName}[${index}]" doit être une chaîne.`);
    } else {
      normalized.push(item.trim());
    }
  });
  return normalized;
}

function checkForbiddenPath(rawPath) {
  if (rawPath.includes('\0')) {
    return 'caractère nul interdit';
  }
  if (rawPath.startsWith('/')) {
    return 'chemin absolu interdit';
  }
  if (WINDOWS_DRIVE_PATTERN.test(rawPath)) {
    return 'chemin absolu Windows interdit';
  }
  if (rawPath.includes('\\')) {
    return 'antislash interdit (utiliser "/")';
  }

  const segments = rawPath.split('/');
  for (const segment of segments) {
    if (segment === '' || segment === '.') {
      return 'segment de chemin vide ou "." interdit';
    }
    if (segment === '..') {
      return 'traversée de répertoire ("..") interdite';
    }
    if (segment.toLowerCase() === '.git') {
      return 'accès au dossier ".git/" interdit';
    }
    if (ENV_FILE_PATTERN.test(segment)) {
      return 'fichier d\'environnement (".env") interdit';
    }
    if (SSH_KEY_PATTERN.test(segment)) {
      return 'fichier clé privée ("id_rsa") interdit';
    }
  }
  return null;
}

/**
 * Valide et normalise une proposition de patch renvoyée par Gemini.
 *
 * @param {unknown} payload - Objet JSON désérialisé.
 * @param {Record<string, string>} [allowedBaseShaMap={}] - Carte { [path]: sha } des fichiers existants sur la branche de base.
 * @returns {{ valid: boolean, errors: string[], normalized: object | null }}
 */
export function validatePatchPayload(payload, allowedBaseShaMap = {}) {
  const errors = [];

  if (!isPlainObject(payload)) {
    return {
      valid: false,
      errors: ['Le payload doit être un objet JSON.'],
      normalized: null,
    };
  }

  const shaMap = isPlainObject(allowedBaseShaMap) ? allowedBaseShaMap : null;
  if (allowedBaseShaMap !== undefined && shaMap === null) {
    errors.push('"allowedBaseShaMap" doit être un objet.');
  }

  // repo
  let normalizedRepo = null;
  if (!isPlainObject(payload.repo)) {
    errors.push('"repo" est requis et doit être un objet.');
  } else {
    const repoFields = ['owner', 'name', 'base_branch', 'target_branch'];
    normalizedRepo = {};
    for (const field of repoFields) {
      if (!isNonEmptyString(payload.repo[field])) {
        errors.push(`"repo.${field}" est requis et doit être une chaîne non vide.`);
      } else {
        normalizedRepo[field] = payload.repo[field].trim();
      }
    }
  }

  // commit_message
  let commitMessage = '';
  if (!isNonEmptyString(payload.commit_message)) {
    errors.push('"commit_message" est requis et doit être une chaîne non vide.');
  } else {
    commitMessage = payload.commit_message.trim();
  }

  // Tableaux de relecture
  const summary = validateStringArray(payload.summary, 'summary', errors);
  const risks = validateStringArray(payload.risks, 'risks', errors);
  const testsToRun = validateStringArray(payload.tests_to_run, 'tests_to_run', errors);

  // changes
  const normalizedChanges = [];
  const seenPaths = new Set();

  if (!Array.isArray(payload.changes) || payload.changes.length === 0) {
    errors.push('"changes" est requis et doit être un tableau non vide.');
  } else {
    payload.changes.forEach((change, index) => {
      const prefix = `changes[${index}]`;
      if (!isPlainObject(change)) {
        errors.push(`"${prefix}" doit être un objet.`);
        return;
      }

      // path
      let path = '';
      if (!isNonEmptyString(change.path)) {
        errors.push(`"${prefix}.path" est requis et doit être une chaîne non vide.`);
      } else {
        path = change.path.trim();
        const forbiddenReason = checkForbiddenPath(path);
        if (forbiddenReason) {
          errors.push(`"${prefix}.path" ("${path}") refusé : ${forbiddenReason}.`);
        } else if (seenPaths.has(path)) {
          errors.push(`"${prefix}.path" ("${path}") est en doublon.`);
        } else {
          seenPaths.add(path);
        }
      }

      // action
      const action = change.action;
      if (typeof action !== 'string' || !VALID_ACTIONS.has(action)) {
        errors.push(`"${prefix}.action" doit valoir "upsert" ou "delete".`);
      }

      // content
      let hasValidContent = false;
      if (action === 'upsert') {
        if (typeof change.content !== 'string') {
          errors.push(`"${prefix}.content" doit être une chaîne UTF-8 complète pour une action "upsert".`);
        } else {
          hasValidContent = true;
        }
      } else if (action === 'delete' && change.content !== undefined) {
        errors.push(`"${prefix}.content" doit être omis pour une action "delete".`);
      }

      // expected_sha (contrôle anti-conflit)
      const hasExpectedSha = change.expected_sha !== undefined;
      if (hasExpectedSha && !isNonEmptyString(change.expected_sha)) {
        errors.push(`"${prefix}.expected_sha" doit être une chaîne non vide lorsqu'il est fourni.`);
      }

      const expectedSha = hasExpectedSha && isNonEmptyString(change.expected_sha)
        ? change.expected_sha.trim()
        : undefined;

      if (path && shaMap) {
        const fileExists = Object.prototype.hasOwnProperty.call(shaMap, path);
        if (fileExists) {
          const baseSha = shaMap[path];
          if (!expectedSha) {
            errors.push(`"${prefix}.expected_sha" est requis pour le fichier existant "${path}".`);
          } else if (expectedSha !== baseSha) {
            errors.push(`Conflit SHA sur "${path}" : attendu "${baseSha}", reçu "${expectedSha}".`);
          }
        } else if (action === 'delete') {
          errors.push(`Suppression impossible : "${path}" est absent de allowedBaseShaMap.`);
        } else if (expectedSha !== undefined) {
          errors.push(`"${prefix}.expected_sha" fourni pour un nouveau fichier absent de allowedBaseShaMap : "${path}".`);
        }
      }

      if (path && VALID_ACTIONS.has(action)) {
        const normalizedChange = { path, action };
        if (action === 'upsert' && hasValidContent) {
          normalizedChange.content = change.content;
        }
        if (expectedSha !== undefined) {
          normalizedChange.expected_sha = expectedSha;
        }
        normalizedChanges.push(normalizedChange);
      }
    });
  }

  if (errors.length > 0) {
    return { valid: false, errors, normalized: null };
  }

  return {
    valid: true,
    errors: [],
    normalized: {
      repo: normalizedRepo,
      commit_message: commitMessage,
      summary,
      changes: normalizedChanges,
      risks,
      tests_to_run: testsToRun,
    },
  };
}
