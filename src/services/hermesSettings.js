import { HERMES_SYSTEM_PROMPT } from './geminiPatchContract.js';
export const HERMES_SETTINGS_KEY = 'hermes_settings_v1';
export const GEMINI_CONFIG_LEGACY_KEY = 'hermes_gemini_config_v1';
export const DEFAULT_GEMINI_MODEL = 'gemini-helium';
const LEG_TOK = 'hermes_github_pat';
const LEG_REPO = 'hermes_last_repo';
const LEG_BR = 'hermes_last_branch';
export const DEFAULT_REFLECTION_PROMPT = 'Tu es Hermès, ingénieur logiciel senior. Réponds en français (Markdown), analyse le code fourni et ne renvoie pas de JSON de commit en phase de réflexion.';
export const DEFAULT_PATCH_PROMPT = HERMES_SYSTEM_PROMPT;
export const DEFAULT_GLOBAL_INSTRUCTIONS = '- Privilégie des modifications minimales et atomiques.\n- Ne cible jamais de fichiers sensibles (.env, .git/, clés privées).';
export const DEFAULT_REFLECTION_SYSTEM_PROMPT = DEFAULT_REFLECTION_PROMPT;
export const DEFAULT_HERMES_SETTINGS = Object.freeze({
  githubToken: '',
  defaultOwner: '',
  defaultRepo: '',
  defaultBranch: '',
  geminiMode: 'direct',
  geminiApiKey: '',
  relayUrl: '',
  relayToken: '',
  geminiModel: DEFAULT_GEMINI_MODEL,
  model: DEFAULT_GEMINI_MODEL,
  reflectionSystemPrompt: DEFAULT_REFLECTION_PROMPT,
  patchSystemPrompt: DEFAULT_PATCH_PROMPT,
  globalInstructions: DEFAULT_GLOBAL_INSTRUCTIONS
});
const store = () => { try { return typeof localStorage !== 'undefined' ? localStorage : null; } catch { return null; } };
const str = (v) => (typeof v === 'string' ? v : '');
function normalize(raw) {
  const o = raw && typeof raw === 'object' && !Array.isArray(raw) ? raw : {};
  let owner = str(o.defaultOwner).trim();
  let repo = str(o.defaultRepo).trim();
  if (!owner && repo.includes('/')) { const [a, b] = repo.split('/'); owner = (a || '').trim(); repo = (b || '').trim(); }
  const model = str(o.geminiModel).trim() || str(o.model).trim() || DEFAULT_GEMINI_MODEL;
  return {
    githubToken: str(o.githubToken).trim(),
    defaultOwner: owner,
    defaultRepo: repo,
    defaultBranch: str(o.defaultBranch).trim(),
    geminiMode: 'direct',
    geminiApiKey: str(o.geminiApiKey || o.apiKey).trim(),
    relayUrl: str(o.relayUrl).trim(),
    relayToken: str(o.relayToken).trim(),
    geminiModel: model,
    model,
    reflectionSystemPrompt: str(o.reflectionSystemPrompt).trim() || DEFAULT_REFLECTION_PROMPT,
    patchSystemPrompt: str(o.patchSystemPrompt).trim() || DEFAULT_PATCH_PROMPT,
    globalInstructions: typeof o.globalInstructions === 'string' ? o.globalInstructions.trim() : DEFAULT_GLOBAL_INSTRUCTIONS
  };
}
function readLegacyGemini(s) {
  if (!s) return {};
  try {
    const p = JSON.parse(s.getItem(GEMINI_CONFIG_LEGACY_KEY) || 'null');
    if (!p || typeof p !== 'object' || Array.isArray(p)) return {};
    return { geminiApiKey: p.geminiApiKey || p.apiKey || '', relayUrl: p.relayUrl || '', relayToken: p.relayToken || '', geminiModel: p.model || '' };
  } catch { return {}; }
}
export function readHermesSettings() {
  const s = store();
  if (!s) return normalize(DEFAULT_HERMES_SETTINGS);
  const tok = s.getItem(LEG_TOK) || '';
  const repo = s.getItem(LEG_REPO) || '';
  const br = s.getItem(LEG_BR) || '';
  const legG = readLegacyGemini(s);
  try {
    const raw = s.getItem(HERMES_SETTINGS_KEY);
    if (raw) { const p = JSON.parse(raw); return normalize({ ...legG, ...p, githubToken: p.githubToken ?? tok }); }
  } catch {}
  return normalize({ githubToken: tok, defaultRepo: repo, defaultBranch: br, ...legG });
}
export function saveHermesSettings(partial = {}) {
  const cur = readHermesSettings();
  const next = partial && typeof partial === 'object' ? partial : {};
  const model = next.geminiModel !== undefined ? next.geminiModel : (next.model !== undefined ? next.model : cur.geminiModel);
  const merged = normalize({ ...cur, ...next, geminiApiKey: next.geminiApiKey ?? next.apiKey ?? cur.geminiApiKey, geminiModel: model, model });
  const s = store();
  if (s) {
    s.setItem(HERMES_SETTINGS_KEY, JSON.stringify(merged));
    if (merged.githubToken) s.setItem(LEG_TOK, merged.githubToken);
    else if (Object.prototype.hasOwnProperty.call(next, 'githubToken')) s.removeItem(LEG_TOK);
    if (merged.defaultOwner && merged.defaultRepo) s.setItem(LEG_REPO, `${merged.defaultOwner}/${merged.defaultRepo}`);
    if (merged.defaultBranch) s.setItem(LEG_BR, merged.defaultBranch);
    s.setItem(GEMINI_CONFIG_LEGACY_KEY, JSON.stringify({ mode: 'direct', geminiApiKey: merged.geminiApiKey, apiKey: merged.geminiApiKey, model: merged.geminiModel }));
  }
  return merged;
}
export function resetHermesPrompts(field = null) {
  if (field === 'reflectionSystemPrompt') return saveHermesSettings({ reflectionSystemPrompt: DEFAULT_REFLECTION_PROMPT });
  if (field === 'patchSystemPrompt') return saveHermesSettings({ patchSystemPrompt: DEFAULT_PATCH_PROMPT });
  if (field === 'globalInstructions') return saveHermesSettings({ globalInstructions: DEFAULT_GLOBAL_INSTRUCTIONS });
  return saveHermesSettings({ reflectionSystemPrompt: DEFAULT_REFLECTION_PROMPT, patchSystemPrompt: DEFAULT_PATCH_PROMPT, globalInstructions: DEFAULT_GLOBAL_INSTRUCTIONS });
}
export function composeSystemPrompt(base, global) {
  const b = String(base || '').trim();
  const g = String(global || '').trim();
  return g ? `${b}\n\nCONSIGNES GLOBALES :\n${g}` : b;
}
export const readGeminiConfig = () => readHermesSettings();
export const saveGeminiConfig = saveHermesSettings;
