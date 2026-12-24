/**
 * Chargeur de contexte multi-fichiers depuis l'API GitHub pour Hermès.
 * Module ESM pur (Node.js 22 & navigateur) aligné sur les en-têtes GitHub existants.
 */

const GITHUB_API = 'https://api.github.com';
const GITHUB_API_VERSION = '2022-11-28';
const MAX_FILE_CHARS = 50_000;

/**
 * Décode une chaîne Base64 en texte UTF-8 sans corrompre les accents ni les emojis.
 *
 * @param {string} base64
 * @returns {string}
 */
function decodeBase64Utf8(base64) {
  const cleaned = (base64 || '').replace(/\s/g, '');
  const binary = atob(cleaned);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) {
    bytes[i] = binary.charCodeAt(i);
  }
  return new TextDecoder('utf-8').decode(bytes);
}

/**
 * Tronque une chaîne à maxChars sans couper une paire de surrogates UTF-16 (emoji).
 *
 * @param {string} text
 * @param {number} maxChars
 * @returns {{ content: string, truncated: boolean }}
 */
function truncateUtf8Safe(text, maxChars) {
  if (text.length <= maxChars) {
    return { content: text, truncated: false };
  }
  let end = maxChars;
  const lastCode = text.charCodeAt(end - 1);
  if (lastCode >= 0xd800 && lastCode <= 0xdbff) {
    end -= 1;
  }
  return { content: text.slice(0, end), truncated: true };
}

function encodeGitHubPath(filePath) {
  return filePath
    .replace(/^\/+/, '')
    .split('/')
    .map(encodeURIComponent)
    .join('/');
}

function buildGitHubHeaders(token) {
  const headers = {
    Accept: 'application/vnd.github+json',
    'X-GitHub-Api-Version': GITHUB_API_VERSION,
  };
  const cleanToken = typeof token === 'string' ? token.trim() : '';
  if (cleanToken) {
    headers.Authorization = `Bearer ${cleanToken}`;
  }
  return headers;
}

/**
 * Choisit une clôture Markdown qui ne collisionne pas avec le contenu du fichier.
 *
 * @param {string} content
 * @returns {string}
 */
function pickCodeFence(content) {
  const matches = content.match(/`{3,}/g);
  if (!matches) return '```';
  const maxLen = Math.max(...matches.map((m) => m.length));
  return '`'.repeat(maxLen + 1);
}

/**
 * Récupère en parallèle le contenu et le SHA de plusieurs fichiers sur une branche GitHub.
 * Les erreurs unitaires (404, dossier, fichier trop volumineux…) sont isolées par fichier.
 *
 * @param {{
 *   owner: string,
 *   repo: string,
 *   branch: string,
 *   paths: string[],
 *   token?: string,
 *   maxChars?: number,
 * }} params
 * @returns {Promise<{
 *   repo: { owner: string, name: string, branch: string },
 *   files: Array<{ path: string, sha: string | null, content: string | null, truncated: boolean, error: string | null }>,
 *   baseShaMap: Record<string, string>,
 * }>}
 */
export async function fetchRepoContext({
  owner,
  repo,
  branch,
  paths,
  token,
  maxChars = MAX_FILE_CHARS,
}) {
  if (typeof owner !== 'string' || !owner.trim()) {
    throw new Error('Le paramètre "owner" est requis.');
  }
  if (typeof repo !== 'string' || !repo.trim()) {
    throw new Error('Le paramètre "repo" est requis.');
  }
  if (typeof branch !== 'string' || !branch.trim()) {
    throw new Error('Le paramètre "branch" est requis.');
  }
  if (!Array.isArray(paths)) {
    throw new Error('Le paramètre "paths" doit être un tableau de chemins.');
  }

  const cleanOwner = owner.trim();
  const cleanRepo = repo.trim();
  const cleanBranch = branch.trim();
  const safeLimit = Number.isInteger(maxChars) && maxChars > 0 ? maxChars : MAX_FILE_CHARS;
  const headers = buildGitHubHeaders(token);

  const uniquePaths = [];
  const seen = new Set();
  for (const rawPath of paths) {
    const normalized = typeof rawPath === 'string' ? rawPath.trim() : '';
    if (!seen.has(normalized)) {
      seen.add(normalized);
      uniquePaths.push(normalized);
    }
  }

  const files = await Promise.all(
    uniquePaths.map(async (path) => {
      if (!path) {
        return {
          path: '',
          sha: null,
          content: null,
          truncated: false,
          error: 'Chemin de fichier vide ou invalide.',
        };
      }

      const encodedPath = encodeGitHubPath(path);
      const url = `${GITHUB_API}/repos/${encodeURIComponent(cleanOwner)}/${encodeURIComponent(cleanRepo)}/contents/${encodedPath}?ref=${encodeURIComponent(cleanBranch)}`;

      try {
        const res = await fetch(url, { headers });
        let data = null;
        try {
          data = await res.json();
        } catch {
          data = null;
        }

        if (!res.ok) {
          const message = data?.message || `HTTP ${res.status}`;
          return {
            path,
            sha: null,
            content: null,
            truncated: false,
            error: `GitHub (${res.status}) : ${message}`,
          };
        }

        if (Array.isArray(data)) {
          return {
            path,
            sha: null,
            content: null,
            truncated: false,
            error: 'Le chemin cible un dossier et non un fichier.',
          };
        }

        if (!data || data.type !== 'file') {
          return {
            path,
            sha: null,
            content: null,
            truncated: false,
            error: `Type d'entrée non pris en charge : ${data?.type || 'inconnu'}.`,
          };
        }

        if (typeof data.sha !== 'string' || !data.sha) {
          return {
            path,
            sha: null,
            content: null,
            truncated: false,
            error: 'SHA manquant dans la réponse GitHub.',
          };
        }

        if (data.encoding !== 'base64' || typeof data.content !== 'string') {
          return {
            path,
            sha: data.sha,
            content: null,
            truncated: false,
            error: 'Contenu base64 indisponible (fichier trop volumineux ou encodage non supporté).',
          };
        }

        const decoded = decodeBase64Utf8(data.content);
        const { content, truncated } = truncateUtf8Safe(decoded, safeLimit);

        return {
          path,
          sha: data.sha,
          content,
          truncated,
          error: null,
        };
      } catch (err) {
        return {
          path,
          sha: null,
          content: null,
          truncated: false,
          error: err instanceof Error ? err.message : String(err),
        };
      }
    }),
  );

  const baseShaMap = {};
  for (const file of files) {
    if (!file.error && file.sha) {
      baseShaMap[file.path] = file.sha;
    }
  }

  return {
    repo: { owner: cleanOwner, name: cleanRepo, branch: cleanBranch },
    files,
    baseShaMap,
  };
}

/**
 * Formate la demande utilisateur et les fichiers lus (path + sha + contenu)
 * en une chaîne structurée prête à être envoyée à l'API Gemini.
 *
 * @param {{
 *   repo: string | { owner: string, name: string, branch?: string },
 *   branch?: string,
 *   userIntent: string,
 *   files: Array<{ path: string, sha: string | null, content: string | null, truncated?: boolean, error?: string | null }>,
 * }} params
 * @returns {string}
 */
export function buildGeminiContextPayload({ repo, branch, userIntent, files }) {
  const repoLabel =
    typeof repo === 'string'
      ? repo.trim()
      : repo && typeof repo === 'object'
        ? `${repo.owner}/${repo.name}`
        : 'inconnu';
  const branchLabel =
    (typeof branch === 'string' && branch.trim()) ||
    (repo && typeof repo === 'object' && repo.branch) ||
    'inconnue';
  const intentText = typeof userIntent === 'string' ? userIntent.trim() : '';
  const fileList = Array.isArray(files) ? files : [];

  const sections = [
    `# Contexte du dépôt`,
    `- Dépôt : ${repoLabel}`,
    `- Branche de base : ${branchLabel}`,
    '',
    `# Demande utilisateur`,
    intentText || '(aucune demande précisée)',
    '',
    `# Fichiers fournis (${fileList.length})`,
  ];

  for (const file of fileList) {
    if (!file || typeof file !== 'object') continue;
    if (file.error) {
      sections.push(
        '',
        `## ${file.path || '(chemin invalide)'}`,
        `- Statut : erreur (${file.error})`,
        ...(file.sha ? [`- expected_sha : ${file.sha}`] : []),
      );
      continue;
    }

    const content = typeof file.content === 'string' ? file.content : '';
    const fence = pickCodeFence(content);
    const ext = (file.path.split('.').pop() || '').toLowerCase();
    const lang = /^[a-z0-9_+-]+$/.test(ext) ? ext : '';

    sections.push(
      '',
      `## ${file.path}`,
      `- expected_sha : ${file.sha ?? 'null'}`,
      ...(file.truncated ? ['- Attention : contenu tronqué (limite de taille atteinte).'] : []),
      `${fence}${lang}`,
      content,
      fence,
    );
  }

  return sections.join('\n');
}
