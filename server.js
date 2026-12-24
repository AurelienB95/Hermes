import express from 'express';
import path from 'path';
import { fileURLToPath } from 'url';
import { GoogleGenAI } from '@google/genai';
import {
  HERMES_SYSTEM_PROMPT,
  GEMINI_RESPONSE_SCHEMA,
  validatePatchPayload,
} from './src/services/geminiPatchContract.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const app = express();
const PORT = process.env.PORT || 3000;
const HOST = '0.0.0.0';
const DEFAULT_GEMINI_MODEL = 'gemini-helium';
const MODEL_NAME_PATTERN = /^[a-zA-Z0-9._-]+$/;

const indexPath = path.join(__dirname, 'index.html');
const srcDir = path.join(__dirname, 'src');

app.use(express.json({ limit: '2mb' }));

app.post('/api/gemini/chat', async (req, res) => {
  const apiKey = process.env.GEMINI_API_KEY;
  if (!apiKey) {
    return res.status(503).json({
      ok: false,
      text: '',
      error: 'Clé Gemini serveur non configurée. Ajoutez GEMINI_API_KEY dans Settings > Secrets ou utilisez le relais Apps Script dans Paramètres.',
    });
  }

  const systemPrompt = typeof req.body?.systemPrompt === 'string' ? req.body.systemPrompt.trim() : '';
  const rawModel = typeof req.body?.model === 'string' ? req.body.model.trim() : '';
  const model = rawModel || DEFAULT_GEMINI_MODEL;
  const rawMessages = Array.isArray(req.body?.messages) ? req.body.messages : [];

  if (!MODEL_NAME_PATTERN.test(model)) {
    return res.status(400).json({ ok: false, text: '', error: 'Nom de modèle invalide.' });
  }

  const validMessages = rawMessages
    .filter((m) => m && typeof m.text === 'string' && m.text.trim())
    .map((m) => ({
      role: m.role === 'model' ? 'Assistant' : 'Utilisateur',
      text: m.text.trim(),
    }));

  if (!validMessages.length) {
    return res.status(400).json({ ok: false, text: '', error: 'Aucun message valide fourni.' });
  }

  const transcript = validMessages.length === 1
    ? validMessages[0].text
    : validMessages.map((m) => `[${m.role}]\n${m.text}`).join('\n\n');

  try {
    const ai = new GoogleGenAI({
      apiKey,
      httpOptions: { headers: { 'User-Agent': 'aistudio-build' } },
    });

    const interaction = await ai.interactions.create({
      model,
      input: transcript,
      ...(systemPrompt ? { system_instruction: systemPrompt } : {}),
      store: false,
    });

    const text = (interaction.output_text || '').trim();
    if (!text) {
      return res.status(502).json({ ok: false, text: '', error: 'Réponse Gemini vide.' });
    }
    return res.json({ ok: true, text, error: null });
  } catch (err) {
    const status = Number(err?.status) >= 400 && Number(err?.status) < 600 ? Number(err.status) : 502;
    return res.status(status).json({
      ok: false,
      text: '',
      error: `Erreur API Gemini : ${err instanceof Error ? err.message : String(err)}`,
    });
  }
});

app.post('/api/gemini/patch', async (req, res) => {
  const apiKey = process.env.GEMINI_API_KEY;
  if (!apiKey) {
    return res.status(503).json({
      ok: false,
      patch: null,
      errors: ['Clé Gemini serveur non configurée. Ajoutez GEMINI_API_KEY dans Settings > Secrets ou utilisez le mode relais Apps Script dans Paramètres.'],
      rawText: '',
    });
  }

  const userPrompt = typeof req.body?.userPrompt === 'string' ? req.body.userPrompt.trim() : '';
  const customSystemPrompt = typeof req.body?.systemPrompt === 'string' ? req.body.systemPrompt.trim() : '';
  const rawModel = typeof req.body?.model === 'string' ? req.body.model.trim() : '';
  const model = rawModel || DEFAULT_GEMINI_MODEL;
  const baseShaMap =
    req.body?.baseShaMap && typeof req.body.baseShaMap === 'object' && !Array.isArray(req.body.baseShaMap)
      ? req.body.baseShaMap
      : {};

  if (!userPrompt) {
    return res.status(400).json({
      ok: false,
      patch: null,
      errors: ['Le champ "userPrompt" est requis.'],
      rawText: '',
    });
  }
  if (!MODEL_NAME_PATTERN.test(model)) {
    return res.status(400).json({
      ok: false,
      patch: null,
      errors: ['Nom de modèle invalide.'],
      rawText: '',
    });
  }

  try {
    const ai = new GoogleGenAI({
      apiKey,
      httpOptions: { headers: { 'User-Agent': 'aistudio-build' } },
    });

    const interaction = await ai.interactions.create({
      model,
      input: userPrompt,
      system_instruction: customSystemPrompt || HERMES_SYSTEM_PROMPT,
      store: false,
      response_format: {
        type: 'text',
        mime_type: 'application/json',
        schema: GEMINI_RESPONSE_SCHEMA,
      },
    });

    const rawText = (interaction.output_text || '').trim();
    if (!rawText) {
      return res.status(502).json({
        ok: false,
        patch: null,
        errors: ['Réponse Gemini vide.'],
        rawText: '',
      });
    }

    let parsed;
    try {
      parsed = JSON.parse(rawText);
    } catch (err) {
      return res.status(422).json({
        ok: false,
        patch: null,
        errors: [`JSON Gemini invalide : ${err instanceof Error ? err.message : String(err)}`],
        rawText,
      });
    }

    const validation = validatePatchPayload(parsed, baseShaMap);
    if (!validation.valid) {
      return res.status(422).json({
        ok: false,
        patch: null,
        errors: validation.errors,
        rawText,
      });
    }

    return res.json({
      ok: true,
      patch: validation.normalized,
      errors: [],
      rawText,
    });
  } catch (err) {
    const status = Number(err?.status) >= 400 && Number(err?.status) < 600 ? Number(err.status) : 502;
    return res.status(status).json({
      ok: false,
      patch: null,
      errors: [`Erreur API Gemini : ${err instanceof Error ? err.message : String(err)}`],
      rawText: '',
    });
  }
});

app.use('/src', (req, res, next) => {
  if (!req.path.endsWith('.js')) {
    return res.status(404).end();
  }
  const resolved = path.resolve(srcDir, `.${req.path}`);
  if (!resolved.startsWith(`${srcDir}${path.sep}`)) {
    return res.status(403).end();
  }
  res.set('Cache-Control', 'no-store');
  res.type('application/javascript; charset=utf-8');
  return res.sendFile(resolved, (err) => {
    if (err) next();
  });
});

app.get(['/', '/index.html'], (_req, res) => {
  res.set('Cache-Control', 'no-store');
  res.sendFile(indexPath);
});

app.use((_req, res) => {
  res.set('Cache-Control', 'no-store');
  res.sendFile(indexPath);
});

app.listen(PORT, HOST, () => {
  console.log(`Hermès server running at http://${HOST}:${PORT}`);
});
