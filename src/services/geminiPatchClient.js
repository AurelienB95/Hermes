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
        systemPrompt: HERMES_SYSTEM_PROMPT,
        userPrompt,
        responseSchema: GEMINI_RESPONSE_SCHEMA,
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
