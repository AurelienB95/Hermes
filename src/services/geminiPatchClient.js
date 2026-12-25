/**
 * Client front-end pour solliciter Gemini (discussion Atelier ou patch JSON strict)
 * via le relais Google Apps Script (relay) ou le proxy serveur (/api/gemini/*).
 * Aucune clé API Gemini n'est envoyée ni stockée côté navigateur.
 */

import {
  HERMES_SYSTEM_PROMPT,
  GEMINI_RESPONSE_SCHEMA,
  validatePatchPayload,
} from './geminiPatchContract.js';

const DEFAULT_MODEL = 'gemini-helium';

function isValidHttpUrl(value) {
  try {
    const parsed = new URL(String(value || '').trim());
    return parsed.protocol === 'https:' || parsed.protocol === 'http:';
  } catch {
    return false;
  }
}

function buildUserPrompt(userIntent, contextPayload) {
  const intent = String(userIntent || '').trim();
  const context = String(contextPayload || '').trim();
  if (context && intent && !context.includes(intent)) {
    return `# Demande utilisateur\n${intent}\n\n${context}`;
  }
  return context || intent;
}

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
    return { ok: false, patch: null, errors: ['URL du relais Apps Script invalide.'], rawText: '' };
  }
  const token = String(relayToken || '').trim();
  if (!token) {
    return { ok: false, patch: null, errors: ['Le token du relais est requis.'], rawText: '' };
  }
  const userPrompt = buildUserPrompt(userIntent, contextPayload);
  if (!userPrompt) {
    return { ok: false, patch: null, errors: ['Fournissez userIntent ou contextPayload.'], rawText: '' };
  }

  let response;
  try {
    response = await fetch(relayUrl.trim(), {
      method: 'POST',
      headers: { 'Content-Type': 'text/plain;charset=utf-8' },
      body: JSON.stringify({
        relayToken: token,
        systemPrompt: systemPrompt?.trim() || HERMES_SYSTEM_PROMPT,
        userPrompt,
        responseSchema: GEMINI_RESPONSE_SCHEMA,
        responseMimeType: 'application/json',
        model: model?.trim() || DEFAULT_MODEL,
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

  const data = await response.json().catch(() => null);
  if (!response.ok || !data?.ok) {
    return {
      ok: false,
      patch: null,
      errors: [data?.error || `Erreur relais (HTTP ${response.status}).`],
      rawText: data?.rawJsonText || '',
    };
  }

  const rawText = String(data.rawJsonText || '').trim();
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
  return validation.valid
    ? { ok: true, patch: validation.normalized, errors: [], rawText }
    : { ok: false, patch: null, errors: validation.errors, rawText };
}

export async function _disabledServerGeminiPatch({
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

  let response;
  try {
    response = await fetch('/api/gemini/patch', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        userPrompt,
        systemPrompt: systemPrompt?.trim() || HERMES_SYSTEM_PROMPT,
        baseShaMap: baseShaMap || {},
        model: model?.trim() || DEFAULT_MODEL,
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

  const data = await response.json().catch(() => null);
  if (!response.ok || !data?.ok) {
    return {
      ok: false,
      patch: null,
      errors: Array.isArray(data?.errors) && data.errors.length
        ? data.errors
        : [data?.error || `Erreur serveur (HTTP ${response.status}).`],
      rawText: data?.rawText || '',
    };
  }

  return { ok: true, patch: data.patch, errors: [], rawText: data.rawText || '' };
}

function readLocalGeminiConfig() {
  try {
    const g = JSON.parse(localStorage.getItem('hermes_gemini_config_v1') || '{}');
    const s = JSON.parse(localStorage.getItem('hermes_settings_v1') || '{}');
    const apiKey = String(g.geminiApiKey || g.apiKey || s.geminiApiKey || s.apiKey || '').trim();
    const model = String(g.model || s.geminiModel || s.model || DEFAULT_MODEL).trim() || DEFAULT_MODEL;
    return { apiKey, model };
  } catch {
    return { apiKey: '', model: DEFAULT_MODEL };
  }
}

export async function requestDirectGeminiPatch({
  apiKey = '',
  userIntent = '',
  contextPayload = '',
  baseShaMap = {},
  model = DEFAULT_MODEL,
  systemPrompt = HERMES_SYSTEM_PROMPT,
} = {}) {
  const local = readLocalGeminiConfig();
  const key = String(apiKey || local.apiKey || '').trim();
  if (!key) {
    return { ok: false, patch: null, errors: ['Clé API Gemini manquante dans Paramètres.'], rawText: '' };
  }
  const userPrompt = buildUserPrompt(userIntent, contextPayload);
  if (!userPrompt) {
    return { ok: false, patch: null, errors: ['Fournissez userIntent ou contextPayload.'], rawText: '' };
  }
  const selectedModel = String(model || local.model || DEFAULT_MODEL).trim() || DEFAULT_MODEL;
  try {
    const response = await fetch(
      `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(selectedModel)}:generateContent?key=${encodeURIComponent(key)}`,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          systemInstruction: { parts: [{ text: systemPrompt?.trim() || HERMES_SYSTEM_PROMPT }] },
          contents: [{ role: 'user', parts: [{ text: userPrompt }] }],
          generationConfig: {
            responseMimeType: 'application/json',
            responseSchema: GEMINI_RESPONSE_SCHEMA,
          },
        }),
      },
    );
    const data = await response.json().catch(() => null);
    if (!response.ok) {
      return { ok: false, patch: null, errors: [data?.error?.message || `Erreur Gemini (HTTP ${response.status}).`], rawText: '' };
    }
    const rawText = (data?.candidates?.[0]?.content?.parts || []).map((p) => p.text || '').join('').trim();
    let parsed;
    try {
      parsed = JSON.parse(rawText);
    } catch (err) {
      return { ok: false, patch: null, errors: [`JSON Gemini invalide : ${err instanceof Error ? err.message : String(err)}`], rawText };
    }
    const validation = validatePatchPayload(parsed, baseShaMap);
    return validation.valid
      ? { ok: true, patch: validation.normalized, errors: [], rawText }
      : { ok: false, patch: null, errors: validation.errors, rawText };
  } catch (err) {
    return { ok: false, patch: null, errors: [`Échec réseau Gemini : ${err instanceof Error ? err.message : String(err)}`], rawText: '' };
  }
}

export async function requestServerGeminiPatch(opts = {}) { return requestDirectGeminiPatch(opts); }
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

  const selectedModel = model?.trim() || DEFAULT_MODEL;
  const cleanSystemPrompt = String(systemPrompt || '').trim();

  if (mode === 'relay') {
    if (!isValidHttpUrl(relayUrl)) {
      return { ok: false, text: '', error: 'URL du relais Apps Script manquante ou invalide.' };
    }
    const token = String(relayToken || '').trim();
    if (!token) {
      return { ok: false, text: '', error: 'Token du relais Apps Script manquant.' };
    }
    try {
      const response = await fetch(relayUrl.trim(), {
        method: 'POST',
        headers: { 'Content-Type': 'text/plain;charset=utf-8' },
        body: JSON.stringify({
          relayToken: token,
          systemPrompt: cleanSystemPrompt,
          messages: validMessages,
          responseMimeType: 'text/plain',
          model: selectedModel,
        }),
      });
      const data = await response.json().catch(() => null);
      if (!response.ok || !data?.ok) {
        return { ok: false, text: '', error: data?.error || `Erreur relais (HTTP ${response.status}).` };
      }
      const text = String(data.rawJsonText || '').trim();
      return text
        ? { ok: true, text, error: null }
        : { ok: false, text: '', error: 'Réponse Gemini vide.' };
    } catch (err) {
      return {
        ok: false,
        text: '',
        error: `Échec réseau vers le relais : ${err instanceof Error ? err.message : String(err)}`,
      };
    }
  }

  const local = readLocalGeminiConfig();
  const apiKey = local.apiKey;
  if (!apiKey) {
    return { ok: false, text: '', error: 'Clé API Gemini manquante dans Paramètres.' };
  }
  const directModel = selectedModel || local.model;
  try {
    const response = await fetch(
      `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(directModel)}:generateContent?key=${encodeURIComponent(apiKey)}`,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          ...(cleanSystemPrompt ? { systemInstruction: { parts: [{ text: cleanSystemPrompt }] } } : {}),
          contents: validMessages.map((m) => ({
            role: m.role === 'model' ? 'model' : 'user',
            parts: [{ text: m.text }],
          })),
        }),
      },
    );
    const data = await response.json().catch(() => null);
    if (!response.ok) {
      return { ok: false, text: '', error: data?.error?.message || `Erreur Gemini (HTTP ${response.status}).` };
    }
    const text = (data?.candidates?.[0]?.content?.parts || []).map((p) => p.text || '').join('').trim();
    return text
      ? { ok: true, text, error: null }
      : { ok: false, text: '', error: 'Réponse Gemini vide.' };
  } catch (err) {
    return {
      ok: false,
      text: '',
      error: `Échec réseau Gemini : ${err instanceof Error ? err.message : String(err)}`,
    };
  }
}