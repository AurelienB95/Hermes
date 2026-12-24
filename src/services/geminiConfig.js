/**
 * Persistance locale de la configuration Gemini pour Hermès (sans clé API Gemini côté navigateur).
 * Stockée dans localStorage sous la clé "hermes_gemini_config_v1".
 */

export const HERMES_GEMINI_CONFIG_KEY = 'hermes_gemini_config_v1';
export const DEFAULT_GEMINI_MODEL = 'gemini-helium';

const LEGACY_RELAY_URL_KEY = 'hermes_relay_url';
const LEGACY_RELAY_TOKEN_KEY = 'hermes_relay_token';
const VALID_MODES = new Set(['relay', 'server']);

function getStorage() {
  try {
    return typeof localStorage !== 'undefined' ? localStorage : null;
  } catch {
    return null;
  }
}

function normalizeConfig(raw) {
  const obj = raw && typeof raw === 'object' && !Array.isArray(raw) ? raw : {};
  const mode = VALID_MODES.has(obj.mode) ? obj.mode : 'relay';
  const relayUrl = typeof obj.relayUrl === 'string' ? obj.relayUrl.trim() : '';
  const relayToken = typeof obj.relayToken === 'string' ? obj.relayToken.trim() : '';
  const model = typeof obj.model === 'string' && obj.model.trim()
    ? obj.model.trim()
    : DEFAULT_GEMINI_MODEL;

  return {
    mode,
    relayUrl,
    relayToken,
    model,
  };
}

/**
 * Lit et normalise la configuration Gemini depuis localStorage.
 * Toute éventuelle clé API Gemini héritée est volontairement ignorée et non conservée.
 *
 * @returns {{
 *   mode: 'relay' | 'server',
 *   relayUrl: string,
 *   relayToken: string,
 *   model: string,
 * }}
 */
export function readHermesGeminiConfig() {
  const storage = getStorage();
  if (!storage) {
    return normalizeConfig({});
  }

  try {
    const raw = storage.getItem(HERMES_GEMINI_CONFIG_KEY);
    if (raw) {
      const parsed = JSON.parse(raw);
      return normalizeConfig(parsed);
    }
  } catch {
    // Fallback sur la configuration par défaut si le JSON stocké est corrompu
  }

  return normalizeConfig({
    mode: 'relay',
    relayUrl: storage.getItem(LEGACY_RELAY_URL_KEY) || '',
    relayToken: storage.getItem(LEGACY_RELAY_TOKEN_KEY) || '',
    model: DEFAULT_GEMINI_MODEL,
  });
}

/**
 * Sauvegarde la configuration Gemini dans localStorage sous hermes_gemini_config_v1.
 *
 * @param {{
 *   mode?: 'relay' | 'server',
 *   relayUrl?: string,
 *   relayToken?: string,
 *   model?: string,
 * }} nextConfig
 * @returns {{
 *   mode: 'relay' | 'server',
 *   relayUrl: string,
 *   relayToken: string,
 *   model: string,
 * }}
 */
export function saveHermesGeminiConfig(nextConfig = {}) {
  const current = readHermesGeminiConfig();
  const merged = normalizeConfig({
    mode: nextConfig.mode ?? current.mode,
    relayUrl: nextConfig.relayUrl ?? current.relayUrl,
    relayToken: nextConfig.relayToken ?? current.relayToken,
    model: nextConfig.model ?? current.model,
  });

  const storage = getStorage();
  if (storage) {
    storage.setItem(HERMES_GEMINI_CONFIG_KEY, JSON.stringify(merged));
    // Synchronise les anciennes clés de relais pour compatibilité
    storage.setItem(LEGACY_RELAY_URL_KEY, merged.relayUrl);
    storage.setItem(LEGACY_RELAY_TOKEN_KEY, merged.relayToken);
  }

  return merged;
}

/**
 * Efface la configuration Gemini stockée localement.
 */
export function clearHermesGeminiConfig() {
  const storage = getStorage();
  if (storage) {
    storage.removeItem(HERMES_GEMINI_CONFIG_KEY);
    storage.removeItem(LEGACY_RELAY_URL_KEY);
    storage.removeItem(LEGACY_RELAY_TOKEN_KEY);
  }
}
