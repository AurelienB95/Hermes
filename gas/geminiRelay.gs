/**
 * Relais Google Apps Script (Web App) entre la PWA Hermès et l'API REST Gemini.
 *
 * Propriétés de script requises (Paramètres du projet > Propriétés du script) :
 * - GEMINI_API_KEY     : clé API Gemini (Google AI Studio / GCP)
 * - HERMES_RELAY_TOKEN : jeton secret partagé avec la PWA Hermès
 */

var DEFAULT_MODEL = 'gemini-helium';
var MODEL_NAME_PATTERN = /^[a-zA-Z0-9._-]+$/;

function jsonResponse(payload) {
  return ContentService
    .createTextOutput(JSON.stringify(payload))
    .setMimeType(ContentService.MimeType.JSON);
}

/**
 * Comparaison en temps constant de deux chaînes pour limiter les attaques temporelles.
 */
function safeEquals(a, b) {
  if (typeof a !== 'string' || typeof b !== 'string') return false;
  var len = Math.max(a.length, b.length);
  var diff = a.length ^ b.length;
  for (var i = 0; i < len; i++) {
    var codeA = i < a.length ? a.charCodeAt(i) : 0;
    var codeB = i < b.length ? b.charCodeAt(i) : 0;
    diff |= codeA ^ codeB;
  }
  return diff === 0;
}

function extractGeminiText(data) {
  var candidate = data && data.candidates && data.candidates[0];
  if (!candidate || !candidate.content || !Array.isArray(candidate.content.parts)) {
    return '';
  }
  var parts = candidate.content.parts;
  var chunks = [];
  for (var i = 0; i < parts.length; i++) {
    var part = parts[i];
    if (part && !part.thought && typeof part.text === 'string') {
      chunks.push(part.text);
    }
  }
  return chunks.join('');
}

function doPost(e) {
  try {
    var props = PropertiesService.getScriptProperties();
    var apiKey = props.getProperty('GEMINI_API_KEY');
    var expectedToken = props.getProperty('HERMES_RELAY_TOKEN');

    if (!apiKey || !expectedToken) {
      return jsonResponse({
        ok: false,
        error: 'Configuration incomplète : définissez GEMINI_API_KEY et HERMES_RELAY_TOKEN dans les propriétés du script.',
      });
    }

    var rawBody = e && e.postData && e.postData.contents;
    if (!rawBody) {
      return jsonResponse({ ok: false, error: 'Corps de requête vide.' });
    }

    var body;
    try {
      body = JSON.parse(rawBody);
    } catch (parseErr) {
      return jsonResponse({ ok: false, error: 'JSON de requête invalide.' });
    }

    if (!safeEquals(body && body.relayToken, expectedToken)) {
      return jsonResponse({ ok: false, error: 'Non autorisé : token relais invalide.' });
    }

    var systemPrompt = typeof body.systemPrompt === 'string' ? body.systemPrompt : '';
    var userPrompt = typeof body.userPrompt === 'string' ? body.userPrompt.trim() : '';
    var messages = Array.isArray(body.messages) ? body.messages : null;
    var responseSchema = body.responseSchema;
    var responseMimeType = body.responseMimeType === 'text/plain' ? 'text/plain' : 'application/json';
    var model = (typeof body.model === 'string' && body.model.trim())
      ? body.model.trim()
      : DEFAULT_MODEL;

    var contents = [];
    if (messages && messages.length > 0) {
      for (var m = 0; m < messages.length; m++) {
        var msg = messages[m];
        if (!msg || typeof msg.text !== 'string' || !msg.text.trim()) continue;
        contents.push({
          role: msg.role === 'model' ? 'model' : 'user',
          parts: [{ text: msg.text }],
        });
      }
    } else if (userPrompt) {
      contents.push({ role: 'user', parts: [{ text: userPrompt }] });
    }

    if (contents.length === 0) {
      return jsonResponse({ ok: false, error: 'Le champ "userPrompt" ou "messages" est requis.' });
    }

    if (!MODEL_NAME_PATTERN.test(model)) {
      return jsonResponse({ ok: false, error: 'Nom de modèle invalide.' });
    }

    var geminiPayload = {
      contents: contents,
      generationConfig: {
        responseMimeType: responseMimeType,
      },
    };

    if (systemPrompt) {
      geminiPayload.systemInstruction = { parts: [{ text: systemPrompt }] };
    }

    if (
      responseMimeType === 'application/json' &&
      responseSchema &&
      typeof responseSchema === 'object' &&
      !Array.isArray(responseSchema)
    ) {
      geminiPayload.generationConfig.responseSchema = responseSchema;
    }

    var endpoint = 'https://generativelanguage.googleapis.com/v1beta/models/'
      + encodeURIComponent(model)
      + ':generateContent';

    var response = UrlFetchApp.fetch(endpoint, {
      method: 'post',
      contentType: 'application/json',
      headers: {
        'x-goog-api-key': apiKey,
      },
      payload: JSON.stringify(geminiPayload),
      muteHttpExceptions: true,
    });

    var statusCode = response.getResponseCode();
    var responseText = response.getContentText() || '';
    var data;
    try {
      data = JSON.parse(responseText);
    } catch (jsonErr) {
      return jsonResponse({
        ok: false,
        error: 'Réponse Gemini illisible (HTTP ' + statusCode + ').',
      });
    }

    if (statusCode < 200 || statusCode >= 300) {
      var apiError = (data && data.error && data.error.message) || ('HTTP ' + statusCode);
      return jsonResponse({ ok: false, error: 'Erreur API Gemini : ' + apiError });
    }

    var rawJsonText = extractGeminiText(data);
    if (!rawJsonText) {
      var blockReason = (data && data.promptFeedback && data.promptFeedback.blockReason) || '';
      var finishReason = (data && data.candidates && data.candidates[0] && data.candidates[0].finishReason) || '';
      var detail = blockReason || finishReason || 'aucun contenu généré';
      return jsonResponse({ ok: false, error: 'Réponse Gemini vide (' + detail + ').' });
    }

    return jsonResponse({
      ok: true,
      rawJsonText: rawJsonText,
      usage: data.usageMetadata || null,
    });
  } catch (err) {
    return jsonResponse({
      ok: false,
      error: err && err.message ? err.message : String(err),
    });
  }
}
