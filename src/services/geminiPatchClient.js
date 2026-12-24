/**
 * Client front-end pour solliciter Gemini (mode direct avec clé locale, relais Apps Script ou proxy serveur).
 */

import {
  HERMES_SYSTEM_PROMPT,
  GEMINI_RESPONSE_SCHEMA,
  validatePatchPayload,
} from './geminiPatchContract.js';

const DEFAULT_MODEL = 'gemini-helium';
const SECONDARY_FALLBACK_MODEL = 'gemini-2.5-flash';
const FINAL_FALLBACK_MODEL = 'gemini-2.5-flash-lite';

function getModelAttemptChain(primaryModel) {
  const primary = (typeof primaryModel === 'string' ? primaryModel.trim() : '') || DEFAULT_MODEL;
  const chain = [primary];
  if (primary === FINAL_FALLBACK_MODEL) return chain;
  if (primary !== SECONDARY_FALLBACK_MODEL) chain.push(SECONDARY_FALLBACK_MODEL);
  chain.push(FINAL_FALLBACK_MODEL);
  return chain;
}

function isQuotaError(status, message = '') {
  if (status === 429) return true;
  const msg = String(message).toLowerCase();
  return (
    msg.includes('429') ||
    msg.includes('resource_exhausted') ||
    msg.includes('quota') ||
    msg.includes('rate limit')
  );
}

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

async function callGeminiDirectREST({ apiKey, model, systemPrompt, contents, generationConfig }) {
  const cleanKey = (apiKey || '').trim();
  if (!cleanKey) {
    return { ok: false, text: '', error: 'Clé API Gemini manquante (onglet Paramètres).' };
  }

  const chain = getModelAttemptChain(model);
  let lastError = '';

  for (let i = 0; i < chain.length; i++) {
    const currentModel = chain[i];
    const hasNext = i < chain.length - 1;
    const url = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(currentModel)}:generateContent?key=${encodeURIComponent(cleanKey)}`;

    const body = { contents };
    if (systemPrompt && systemPrompt.trim()) {
      body.systemInstruction = { parts: [{ text: systemPrompt.trim() }] };
    }
    if (generationConfig) {
      body.generationConfig = generationConfig;
    }

    try {
      const response = await fetch(url, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
      });

      const data = await response.json().catch(() => null);
      if (!response.ok) {
        const msg = data?.error?.message || `Erreur Gemini HTTP ${response.status}`;
        lastError = msg;
        if (isQuotaError(response.status, msg) && hasNext) {
          continue;
        }
        return { ok: false, text: '', error: msg };
      }

      const text =
        data?.candidates?.[0]?.content?.parts
          ?.map((p) => p?.text || '')
          .join('')
          .trim() || '';

      if (!text) {
        return { ok: false, text: '', error: 'Réponse Gemini vide.' };
      }

      return { ok: true, text, error: null, modelUsed: currentModel };
    } catch (err) {
      lastError = err instanceof Error ? err.message : String(err);
      if (!hasNext) {
        return { ok: false, text: '', error: `Échec réseau vers Gemini : ${lastError}` };
      }
    }
  }

  return { ok: false, text: '', error: lastError || 'Échec appel Gemini.' };
}

/**
 * Demande un patch JSON directement à l'API Gemini REST avec la clé locale (sans serveur).
 */
export async function requestDirectGeminiPatch({
  apiKey,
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

  const res = await callGeminiDirectREST({
    apiKey,
    model,
    systemPrompt: (typeof systemPrompt === 'string' && systemPrompt.trim()) ? systemPrompt.trim() : HERMES_SYSTEM_PROMPT,
    contents: [{ role: 'user', parts: [{ text: userPrompt }] }],
    generationConfig: {
      responseMimeType: 'application/json',
      responseSchema: GEMINI_RESPONSE_SCHEMA,
    },
  });

  if (!res.ok) {
    return { ok: false, patch: null, errors: [res.error], rawText: '' };
  }

  let parsed;
  try {
    parsed = JSON.parse(res.text);
  } catch (err) {
    return {
      ok: false,
      patch: null,
      errors: [`JSON Gemini invalide : ${err instanceof Error ? err.message : String(err)}`],
      rawText: res.text,
    };
  }

  const validation = validatePatchPayload(parsed, baseShaMap);
  if (!validation.valid) {
    return { ok: false, patch: null, errors: validation.errors, rawText: res.text };
  }

  return { ok: true, patch: validation.normalized, errors: [], rawText: res.text };
}

/**
 * Demande un patch JSON à Gemini via le relais Apps Script puis le valide contre le contrat Hermès.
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
      headers: { 'Content-Type': 'text/plain;charset=utf-8' },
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
    return { ok: false, patch: null, errors: ['Le relais a renvoyé un rawJsonText vide.'], rawText: '' };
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
    return { ok: false, patch: null, errors: validation.errors, rawText };
  }

  return { ok: true, patch: validation.normalized, errors: [], rawText };
}

/**
 * Demande un patch JSON via le proxy serveur POST /api/gemini/patch.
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
    return { ok: false, patch: null, errors: ['Fournissez userIntent ou contextPayload.'], rawText: '' };
  }

  const selectedModel = typeof model === 'string' && model.trim() ? model.trim() : DEFAULT_MODEL;
  const resolvedSystemPrompt = (typeof systemPrompt === 'string' && systemPrompt.trim())
    ? systemPrompt.trim()
    : HERMES_SYSTEM_PROMPT;

  let response;
  try {
    response = await fetch('/api/gemini/patch', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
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
    return { ok: false, patch: null, errors: [`Réponse serveur invalide (HTTP ${response.status}).`], rawText: '' };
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
 * Envoie une discussion libre (Markdown) à Gemini via "direct", "relay" ou "server".
 */
export async function requestGeminiChat({
  mode = 'direct',
  apiKey = '',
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

  if (mode === 'direct') {
    return callGeminiDirectREST({
      apiKey,
      model: selectedModel,
      systemPrompt: cleanSystemPrompt,
      contents: validMessages.map((m) => ({
        role: m.role,
        parts: [{ text: m.text }],
      })),
    });
  }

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