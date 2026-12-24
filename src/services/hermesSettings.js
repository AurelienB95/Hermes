/**
 * Réglages centralisés d'Hermès persistés dans localStorage ("hermes_settings_v1").
 * Gère GitHub (PAT + owner/repo/branch par défaut), Gemini (mode relais Apps Script ou proxy serveur)
 * et les 3 prompts système éditables. Aucune clé API Gemini n'est stockée dans le navigateur.
 */

import { HERMES_SYSTEM_PROMPT } from './geminiPatchContract.js';

export const HERMES_SETTINGS_KEY = 'hermes_settings_v1';
export const GEMINI_CONFIG_LEGACY_KEY = 'hermes_gemini_config_v1';
export const DEFAULT_GEMINI_MODEL = 'gemini-helium';

const LEGACY_TOKEN_KEY = 'hermes_github_pat';
const LEGACY_REPO_KEY = 'hermes_last_repo';
const LEGACY_BRANCH_KEY = 'hermes_last_branch';
const LEGACY_RELAY_URL_KEY = 'hermes_relay_url';
const LEGACY_RELAY_TOKEN_KEY = 'hermes_relay_token';
const VALID_MODES = new Set(['relay', 'server']);

export const DEFAULT_REFLECTION_PROMPT = `Tu es Hermès, un ingénieur logiciel senior chargé d'auditer et de faire évoluer un dépôt GitHub.

RÈGLES :
- Réponds en français, de manière claire, structurée et concise (Markdown autorisé).
- Analyse les fichiers fournis (chemins, architecture, risques, cas limites) avant de proposer un plan d'action concret.
- Ne renvoie pas encore de payload JSON de commit dans cette phase de réflexion : clarifie d'abord les choix techniques avec l'utilisateur et signale explicitement les fichiers à créer, modifier ou supprimer.
- Reste factuel : ne suppose jamais l'existence d'un fichier non fourni.`;

export const DEFAULT_PATCH_PROMPT = HERMES_SYSTEM_PROMPT;

export const DEFAULT_GLOBAL_INSTRUCTIONS = `- Privilégie des modifications minimales, lisibles et cohérentes avec l'architecture existante.
- Ne cible jamais de fichiers sensibles (.env, .git/, clés privées).
- Préserve les flux existants et propose des commits atomiques sur une branche dédiée hermes/.`;

// Alias de compatibilité
export const DEFAULT_REFLECTION_SYSTEM_PROMPT = DEFAULT_REFLECTION_PROMPT;

export const DEFAULT_HERMES_SETTINGS = Object.freeze({
  githubToken: '',
  defaultOwner: '',
  defaultRepo: '',
  defaultBranch: '',
  geminiMode: 'relay',
  relayUrl: '',
  relayToken: '',
  geminiModel: DEFAULT_GEMINI_MODEL,
  model: DEFAULT_GEMINI_MODEL,
  reflectionSystemPrompt: DEFAULT_REFLECTION_PROMPT,
  patchSystemPrompt: DEFAULT_PATCH_PROMPT,
  globalInstructions: DEFAULT_GLOBAL_INSTRUCTIONS,
});

function getStorage() {
  try {
    return typeof localStorage !== 'undefined' ? localStorage : null;
  } catch {
    return null;
  }
}

function asString(value) {
  return typeof value === 'string' ? value : '';
}

function splitOwnerRepo(ownerRaw, repoRaw) {
  const owner = asString(ownerRaw).trim();
  const repo = asString(repoRaw).trim();
  if (!owner && repo.includes('/')) {
    const [o, r] = repo.split('/');
    return { defaultOwner: (o || '').trim(), defaultRepo: (r || '').trim() };
  }
  return { defaultOwner: owner, defaultRepo: repo };
}

function normalizeSettings(raw) {
  const obj = raw && typeof raw === 'object' && !Array.isArray(raw) ? raw : {};
  const { defaultOwner, defaultRepo } = splitOwnerRepo(obj.defaultOwner, obj.defaultRepo);
  const geminiMode = VALID_MODES.has(obj.geminiMode) ? obj.geminiMode : 'relay';
  const geminiModel =
    asString(obj.geminiModel).trim() ||
    asString(obj.model).trim() ||
    DEFAULT_GEMINI_MODEL;

  return {
    githubToken: asString(obj.githubToken).trim(),
    defaultOwner,
    defaultRepo,
    defaultBranch: asString(obj.defaultBranch).trim(),
    geminiMode,
    relayUrl: asString(obj.relayUrl).trim(),
    relayToken: asString(obj.relayToken).trim(),
    geminiModel,
    model: geminiModel,
    reflectionSystemPrompt:
      asString(obj.reflectionSystemPrompt).trim() || DEFAULT_REFLECTION_PROMPT,
    patchSystemPrompt:
      asString(obj.patchSystemPrompt).trim() || DEFAULT_PATCH_PROMPT,
    globalInstructions:
      typeof obj.globalInstructions === 'string'
        ? obj.globalInstructions.trim()
        : DEFAULT_GLOBAL_INSTRUCTIONS,
  };
}

function readLegacyGemini(storage) {
  if (!storage) return {};
  try {
    const parsed = JSON.parse(storage.getItem(GEMINI_CONFIG_LEGACY_KEY) || 'null');
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return {};
    return {
      geminiMode: parsed.mode,
      relayUrl: parsed.relayUrl,
      relayToken: parsed.relayToken,
      geminiModel: parsed.model,
    };
  } catch {
    return {};
  }
}

export function readHermesSettings() {
  const storage = getStorage();
  if (!storage) {
    return normalizeSettings(DEFAULT_HERMES_SETTINGS);
  }

  const legacyToken = storage.getItem(LEGACY_TOKEN_KEY) || '';
  const legacyRepo = storage.getItem(LEGACY_REPO_KEY) || '';
  const legacyBranch = storage.getItem(LEGACY_BRANCH_KEY) || '';
  const legacyGemini = readLegacyGemini(storage);

  try {
    const raw = storage.getItem(HERMES_SETTINGS_KEY);
    if (raw) {
      const parsed = JSON.parse(raw);
      if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
        return normalizeSettings({
          ...legacyGemini,
          ...parsed,
          githubToken: Object.prototype.hasOwnProperty.call(parsed, 'githubToken')
            ? parsed.githubToken
            : legacyToken,
        });
      }
    }
  } catch {
    // Fallback vers les clés héritées si le JSON stocké est illisible
  }

  return normalizeSettings({
    githubToken: legacyToken,
    defaultRepo: legacyRepo,
    defaultBranch: legacyBranch,
    relayUrl: legacyGemini.relayUrl || storage.getItem(LEGACY_RELAY_URL_KEY) || '',
    relayToken: legacyGemini.relayToken || storage.getItem(LEGACY_RELAY_TOKEN_KEY) || '',
    geminiMode: legacyGemini.geminiMode,
    geminiModel: legacyGemini.geminiModel,
  });
}

export function saveHermesSettings(partial = {}) {
  const current = readHermesSettings();
  const next = partial && typeof partial === 'object' ? partial : {};
  const modelValue =
    next.geminiModel !== undefined
      ? next.geminiModel
      : next.model !== undefined
        ? next.model
        : current.geminiModel;

  const merged = normalizeSettings({
    ...current,
    ...next,
    geminiModel: modelValue,
    model: modelValue,
  });

  const storage = getStorage();
  if (storage) {
    storage.setItem(HERMES_SETTINGS_KEY, JSON.stringify(merged));
    if (merged.githubToken) {
      storage.setItem(LEGACY_TOKEN_KEY, merged.githubToken);
    } else if (Object.prototype.hasOwnProperty.call(next, 'githubToken')) {
      storage.removeItem(LEGACY_TOKEN_KEY);
    }

    if (merged.defaultOwner && merged.defaultRepo) {
      storage.setItem(LEGACY_REPO_KEY, `${merged.defaultOwner}/${merged.defaultRepo}`);
    }
    if (merged.defaultBranch) {
      storage.setItem(LEGACY_BRANCH_KEY, merged.defaultBranch);
    }

    storage.setItem(
      GEMINI_CONFIG_LEGACY_KEY,
      JSON.stringify({
        mode: merged.geminiMode,
        relayUrl: merged.relayUrl,
        relayToken: merged.relayToken,
        model: merged.geminiModel,
      }),
    );
    storage.setItem(LEGACY_RELAY_URL_KEY, merged.relayUrl);
    storage.setItem(LEGACY_RELAY_TOKEN_KEY, merged.relayToken);
  }

  return merged;
}

export function resetHermesPrompts(field = null) {
  if (field === 'reflectionSystemPrompt') {
    return saveHermesSettings({ reflectionSystemPrompt: DEFAULT_REFLECTION_PROMPT });
  }
  if (field === 'patchSystemPrompt') {
    return saveHermesSettings({ patchSystemPrompt: DEFAULT_PATCH_PROMPT });
  }
  if (field === 'globalInstructions') {
    return saveHermesSettings({ globalInstructions: DEFAULT_GLOBAL_INSTRUCTIONS });
  }
  return saveHermesSettings({
    reflectionSystemPrompt: DEFAULT_REFLECTION_PROMPT,
    patchSystemPrompt: DEFAULT_PATCH_PROMPT,
    globalInstructions: DEFAULT_GLOBAL_INSTRUCTIONS,
  });
}

export function composeSystemPrompt(basePrompt, globalInstructions) {
  const base = String(basePrompt || '').trim();
  const global = String(globalInstructions || '').trim();
  if (!global) return base;
  return `${base}\n\nCONSIGNES GLOBALES :\n${global}`;
}

export const readGeminiConfig = () => readHermesSettings();
export const saveGeminiConfig = saveHermesSettings;