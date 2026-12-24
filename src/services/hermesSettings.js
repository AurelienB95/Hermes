/**
 * Réglages centralisés d'Hermès persistés dans localStorage (hermes_settings_v1).
 * N'enregistre aucune clé API Gemini dans le navigateur :
 * - mode "relay"  : passe par le relais Google Apps Script (recommandé)
 * - mode "server" : passe par le proxy serveur /api/gemini/* (clé côté serveur)
 */

import { HERMES_SYSTEM_PROMPT } from './geminiPatchContract.js';
import {
  DEFAULT_GEMINI_MODEL,
  readHermesGeminiConfig,
  saveHermesGeminiConfig,
} from './geminiConfig.js';

export const HERMES_SETTINGS_KEY = 'hermes_settings_v1';

export const DEFAULT_REFLECTION_SYSTEM_PROMPT = `Tu es Hermès, un ingénieur logiciel senior chargé d'auditer et de faire évoluer un dépôt GitHub.

RÈGLES :
- Réponds en français, de manière claire, structurée et concise (Markdown autorisé).
- Analyse les fichiers fournis (chemins, architecture, risques, cas limites) avant de proposer un plan d'action concret.
- Ne renvoie pas encore de payload JSON de commit dans cette phase de réflexion : clarifie d'abord les choix techniques avec l'utilisateur et signale explicitement les fichiers à créer, modifier ou supprimer.
- Reste factuel : ne suppose jamais l'existence d'un fichier non fourni.`;

export const DEFAULT_GLOBAL_INSTRUCTIONS = `- Privilégie des modifications minimales, lisibles et cohérentes avec l'architecture existante.
- Ne cible jamais de fichiers sensibles (.env, .git/, clés privées).
- Préserve les flux existants et propose des commits atomiques sur une branche dédiée hermes/.`;

export const DEFAULT_HERMES_SETTINGS = Object.freeze({
  defaultRepo: '',
  geminiMode: 'relay',
  relayUrl: '',
  relayToken: '',
  model: DEFAULT_GEMINI_MODEL,
  reflectionSystemPrompt: DEFAULT_REFLECTION_SYSTEM_PROMPT,
  patchSystemPrompt: HERMES_SYSTEM_PROMPT,
  globalInstructions: DEFAULT_GLOBAL_INSTRUCTIONS,
});

const VALID_MODES = new Set(['relay', 'server']);

function getStorage() {
  try {
    return typeof localStorage !== 'undefined' ? localStorage : null;
  } catch {
    return null;
  }
}

function asString(value, fallback = '') {
  return typeof value === 'string' ? value : fallback;
}

function normalizeSettings(raw) {
  const obj = raw && typeof raw === 'object' && !Array.isArray(raw) ? raw : {};
  const geminiMode = VALID_MODES.has(obj.geminiMode) ? obj.geminiMode : 'relay';
  const model = asString(obj.model).trim() || DEFAULT_GEMINI_MODEL;

  return {
    defaultRepo: asString(obj.defaultRepo).trim(),
    geminiMode,
    relayUrl: asString(obj.relayUrl).trim(),
    relayToken: asString(obj.relayToken).trim(),
    model,
    reflectionSystemPrompt:
      asString(obj.reflectionSystemPrompt).trim() || DEFAULT_REFLECTION_SYSTEM_PROMPT,
    patchSystemPrompt:
      asString(obj.patchSystemPrompt).trim() || HERMES_SYSTEM_PROMPT,
    globalInstructions:
      typeof obj.globalInstructions === 'string'
        ? obj.globalInstructions.trim()
        : DEFAULT_GLOBAL_INSTRUCTIONS,
  };
}

/**
 * Lit les réglages Hermès depuis localStorage (avec migration depuis hermes_gemini_config_v1).
 */
export function readHermesSettings() {
  const storage = getStorage();
  if (!storage) {
    return normalizeSettings(DEFAULT_HERMES_SETTINGS);
  }

  try {
    const raw = storage.getItem(HERMES_SETTINGS_KEY);
    if (raw) {
      return normalizeSettings(JSON.parse(raw));
    }
  } catch {
    // Repli vers les valeurs héritées / défaut
  }

  const legacyGemini = readHermesGeminiConfig();
  return normalizeSettings({
    defaultRepo: storage.getItem('hermes_last_repo') || '',
    geminiMode: legacyGemini.mode,
    relayUrl: legacyGemini.relayUrl,
    relayToken: legacyGemini.relayToken,
    model: legacyGemini.model,
  });
}

/**
 * Fusionne et sauvegarde les réglages Hermès dans localStorage.
 * Synchronise également hermes_gemini_config_v1 pour compatibilité.
 */
export function saveHermesSettings(partial = {}) {
  const current = readHermesSettings();
  const merged = normalizeSettings({
    ...current,
    ...(partial && typeof partial === 'object' ? partial : {}),
  });

  const storage = getStorage();
  if (storage) {
    storage.setItem(HERMES_SETTINGS_KEY, JSON.stringify(merged));
    saveHermesGeminiConfig({
      mode: merged.geminiMode,
      relayUrl: merged.relayUrl,
      relayToken: merged.relayToken,
      model: merged.model,
    });
  }

  return merged;
}

/**
 * Réinitialise uniquement les prompts et consignes globales aux valeurs par défaut.
 */
export function resetHermesPrompts() {
  return saveHermesSettings({
    reflectionSystemPrompt: DEFAULT_REFLECTION_SYSTEM_PROMPT,
    patchSystemPrompt: HERMES_SYSTEM_PROMPT,
    globalInstructions: DEFAULT_GLOBAL_INSTRUCTIONS,
  });
}

/**
 * Compose un prompt système final en combinant le prompt spécifique et les consignes globales.
 */
export function composeSystemPrompt(basePrompt, globalInstructions) {
  const base = typeof basePrompt === 'string' ? basePrompt.trim() : '';
  const global = typeof globalInstructions === 'string' ? globalInstructions.trim() : '';
  if (!global) return base;
  return `${base}\n\nCONSIGNES GLOBALES :\n${global}`;
}
