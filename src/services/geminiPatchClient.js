/**
 * Client front-end pour solliciter une proposition de patch structurée via le relais Gemini.
 * Utilise text/plain;charset=utf-8 afin d'éviter la requête CORS pré-vol sur Google Apps Script.
 */

import {
  HERMES_SYSTEM_PROMPT,
  GEMINI_RESPONSE_SCHEMA,
  validatePatchPayload,
} from './geminiPatchContract.js';

const DEFAULT_MODEL = 'gemini-helium';

function isValidHttpUrl(value) {
  if (typeof value !== 'string' || !value.trim()) return false;
  try {
    const parsed = new URL(value.trim());
    return parsed.protocol === 'https:' || parsed.protocol === 'http:';
  } catch {
    return false;
  }
}

function buildUserPrompt(userIntent, contextPayload) {
  const intent = typeof userIntent === 'string' ? userIntent.trim() : '';
  const context = typeof contextPayload === 'string' ? contextPayload.trim() : '';

  if (context && intent && !context.includes(intent)) {
    return `# Demande utilisateur\n${intent}\n\n${context}`;
  }
  return context || intent;
}

/**
 * Demande un patch JSON à Gemini via le relais Apps Script puis le valide contre le contrat Hermès.
 *
 * @param {{
 *   relayUrl: string,
 *   relayToken: string,
 *   userIntent?: string,
 *   contextPayload?: string,
 *   baseShaMap?: Record<string, string>,
 *   model?: string,
 * }} params
 * @returns {Promise<{
 *   ok: boolean,
 *   patch: object | null,
 *   errors: string[],
 *   rawText: string,
 * }>}
 */
export async function requestGeminiPatch({
  relayUrl,
  relayToken,
  userIntent = '',
  contextPayload = '',
  baseShaMap = {},
  model = DEFAULT_MODEL,
  systemPrompt = HERMES_SYSTEM_PROMPT,
}) {
  if (!isValidHttpUrl(relayUrl)) {
    return {
      ok: false,
      patch: null,
      errors: ['URL du relais Apps Script invalide (http/https requis).'],
      rawText: '',
    };
  }

  const cleanToken = typeof relayToken === 'string' ? relayToken.trim() : '';
  if (!cleanToken) {
    return {
      ok: false,
      patch: null,
      errors: ['Le token du relais (relayToken) est requis.'],
      rawText: '',
    };
  }

  const userPrompt = buildUserPrompt(userIntent, contextPayload);
  if (!userPrompt) {
    return {
      ok: false,
      patch: null,
      errors: ['Fournissez userIntent ou contextPayload.'],
      rawText: '',
    };
  }

  const selectedModel = typeof model === 'string' && model.trim() ? model.trim() : DEFAULT_MODEL;

  let response;
  try {
    response = await fetch(relayUrl.trim(), {
      method: 'POST',
      headers: {
        'Content-Type': 'text/plain;charset=utf-8',
      },
      body: JSON.stringify({
        relayToken: cleanToken,
        systemPrompt: (typeof systemPrompt === 'string' && systemPrompt.trim()) ? systemPrompt.trim() : HERMES_SYSTEM_PROMPT,
        userPrompt,
        responseSchema: GEMINI_RESPONSE_SCHEMA,
        responseMimeType: 'application/json',
        model: selectedModel,
      }),
    });
  } catch (err) {
    return {
      ok: false,
      patch: null,
      errors: [`Échec réseau vers le relais : ${err instanceof Error ? err.message : String(err)}`],
      rawText: '',
    };
  }

  let relayData = null;
  try {
    relayData = await response.json();
  } catch {
    return {
      ok: false,
      patch: null,
      errors: [`Réponse du relais non JSON (HTTP ${response.status}).`],
      rawText: '',
    };
  }

  if (!response.ok || !relayData || relayData.ok !== true) {
    const message = relayData?.error || `Erreur relais (HTTP ${response.status}).`;
    return {
      ok: false,
      patch: null,
      errors: [message],
      rawText: typeof relayData?.rawJsonText === 'string' ? relayData.rawJsonText : '',
    };
  }

  const rawText = typeof relayData.rawJsonText === 'string' ? relayData.rawJsonText.trim() : '';
  if (!rawText) {
    return {
      ok: false,
      patch: null,
      errors: ['Le relais a renvoyé un rawJsonText vide.'],
      rawText: '',
    };
  }

  let parsed;
  try {
    parsed = JSON.parse(rawText);
  } catch (err) {
    return {
      ok: false,
      patch: null,
      errors: [`JSON Gemini invalide : ${err instanceof Error ? err.message : String(err)}`],
      rawText,
    };
  }

  const validation = validatePatchPayload(parsed, baseShaMap);
  if (!validation.valid) {
    return {
      ok: false,
      patch: null,
      errors: validation.errors,
      rawText,
    };
  }

  return {
    ok: true,
    patch: validation.normalized,
    errors: [],
    rawText,
  };
}

/**
 * Demande un patch JSON via le proxy serveur POST /api/gemini/patch (aucune clé API côté navigateur).
 *
 * @param {{
 *   userIntent?: string,
 *   contextPayload?: string,
 *   baseShaMap?: Record<string, string>,
 *   model?: string,
 * }} params
 * @returns {Promise<{
 *   ok: boolean,
 *   patch: object | null,
 *   errors: string[],
 *   rawText: string,
 * }>}
 */
export async function requestServerGeminiPatch({
  userIntent = '',
  contextPayload = '',
  baseShaMap = {},
  model = DEFAULT_MODEL,
  systemPrompt = HERMES_SYSTEM_PROMPT,
}) {
  const userPrompt = buildUserPrompt(userIntent, contextPayload);
  if (!userPrompt) {
    return {
      ok: false,
      patch: null,
      errors: ['Fournissez userIntent ou contextPayload.'],
      rawText: '',
    };
  }

  const selectedModel = typeof model === 'string' && model.trim() ? model.trim() : DEFAULT_MODEL;
  const resolvedSystemPrompt = (typeof systemPrompt === 'string' && systemPrompt.trim())
    ? systemPrompt.trim()
    : HERMES_SYSTEM_PROMPT;

  let response;
  try {
    response = await fetch('/api/gemini/patch', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        userPrompt,
        systemPrompt: resolvedSystemPrompt,
        baseShaMap: baseShaMap && typeof baseShaMap === 'object' ? baseShaMap : {},
        model: selectedModel,
      }),
    });
  } catch (err) {
    return {
      ok: false,
      patch: null,
      errors: [`Échec réseau vers le serveur : ${err instanceof Error ? err.message : String(err)}`],
      rawText: '',
    };
  }

  let data = null;
  try {
    data = await response.json();
  } catch {
    return {
      ok: false,
      patch: null,
      errors: [`Réponse serveur invalide (HTTP ${response.status}).`],
      rawText: '',
    };
  }

  if (!response.ok || !data || data.ok !== true) {
    return {
      ok: false,
      patch: null,
      errors: Array.isArray(data?.errors) && data.errors.length
        ? data.errors
        : [data?.error || `Erreur serveur (HTTP ${response.status}).`],
      rawText: typeof data?.rawText === 'string' ? data.rawText : '',
    };
  }

  return {
    ok: true,
    patch: data.patch,
    errors: [],
    rawText: typeof data.rawText === 'string' ? data.rawText : '',
  };
}

/**
 * Envoie une discussion libre (Markdown) à Gemini via le mode configuré ("relay" ou "server").
 *
 * @param {{
 *   mode?: 'relay' | 'server',
 *   relayUrl?: string,
 *   relayToken?: string,
 *   model?: string,
 *   systemPrompt?: string,
 *   messages: Array<{ role: 'user' | 'model', text: string }>,
 * }} params
 * @returns {Promise<{ ok: boolean, text: string, error: string | null }>}
 */
export async function requestGeminiChat({
  mode = 'relay',
  relayUrl = '',
  relayToken = '',
  model = DEFAULT_MODEL,
  systemPrompt = '',
  messages = [],
}) {
  const validMessages = Array.isArray(messages)
    ? messages
        .filter((m) => m && typeof m.text === 'string' && m.text.trim())
        .map((m) => ({
          role: m.role === 'model' ? 'model' : 'user',
          text: m.text.trim(),
        }))
    : [];

  if (!validMessages.length) {
    return { ok: false, text: '', error: 'Aucun message à envoyer.' };
  }

  const selectedModel = typeof model === 'string' && model.trim() ? model.trim() : DEFAULT_MODEL;
  const cleanSystemPrompt = typeof systemPrompt === 'string' ? systemPrompt.trim() : '';

  if (mode === 'relay') {
    if (!isValidHttpUrl(relayUrl)) {
      return { ok: false, text: '', error: 'URL du relais Apps Script manquante ou invalide (onglet Paramètres).' };
    }
    const cleanToken = typeof relayToken === 'string' ? relayToken.trim() : '';
    if (!cleanToken) {
      return { ok: false, text: '', error: 'Token du relais Apps Script manquant (onglet Paramètres).' };
    }

    try {
      const response = await fetch(relayUrl.trim(), {
        method: 'POST',
        headers: { 'Content-Type': 'text/plain;charset=utf-8' },
        body: JSON.stringify({
          relayToken: cleanToken,
          systemPrompt: cleanSystemPrompt,
          messages: validMessages,
          responseMimeType: 'text/plain',
          model: selectedModel,
        }),
      });
      const data = await response.json();
      if (!response.ok || !data || data.ok !== true) {
        return { ok: false, text: '', error: data?.error || `Erreur relais (HTTP ${response.status}).` };
      }
      const text = typeof data.rawJsonText === 'string' ? data.rawJsonText.trim() : '';
      return text
        ? { ok: true, text, error: null }
        : { ok: false, text: '', error: 'Réponse Gemini vide.' };
    } catch (err) {
      return { ok: false, text: '', error: `Échec réseau vers le relais : ${err instanceof Error ? err.message : String(err)}` };
    }
  }

  // Mode proxy serveur
  try {
    const response = await fetch('/api/gemini/chat', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        systemPrompt: cleanSystemPrompt,
        messages: validMessages,
        model: selectedModel,
      }),
    });
    const data = await response.json();
    if (!response.ok || !data || data.ok !== true) {
      return { ok: false, text: '', error: data?.error || `Erreur serveur (HTTP ${response.status}).` };
    }
    const text = typeof data.text === 'string' ? data.text.trim() : '';
    return text
      ? { ok: true, text, error: null }
      : { ok: false, text: '', error: 'Réponse Gemini vide.' };
  } catch (err) {
    return { ok: false, text: '', error: `Échec réseau vers le serveur : ${err instanceof Error ? err.message : String(err)}` };
  }
}
