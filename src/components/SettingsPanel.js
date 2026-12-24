/**
 * Onglet Paramètres d'Hermès : affiche en permanence les 3 blocs complets
 * (1. Connexion GitHub, 2. Connexion API Gemini, 3. Prompts & Consignes IA)
 * sans jamais masquer ni replier les sections.
 */

import {
  DEFAULT_REFLECTION_PROMPT,
  DEFAULT_PATCH_PROMPT,
  DEFAULT_GLOBAL_INSTRUCTIONS,
  DEFAULT_HERMES_SETTINGS,
  readHermesSettings,
  saveHermesSettings,
} from '../services/hermesSettings.js';

function createEl(tag, className = '', text = null) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text !== null) node.textContent = text;
  return node;
}

const INPUT_CLASS =
  'w-full bg-gh-bg border border-gh-border rounded-xl px-3 py-2 text-xs sm:text-sm font-mono text-gh-text placeholder:text-gh-muted/50 focus:outline-none focus:ring-2 focus:ring-indigo-500/60';
const TEXTAREA_CLASS =
  'w-full bg-gh-bg border border-gh-border rounded-xl p-3 text-xs font-mono text-gh-text placeholder:text-gh-muted/50 focus:outline-none focus:ring-2 focus:ring-indigo-500/60 leading-relaxed resize-y custom-scroll';

export function mountSettingsPanel(container, options = {}) {
  let draft = readHermesSettings();
  let showGithubToken = false;
  let showRelayToken = false;
  let savedMsg = '';
  let errorMsg = '';

  function makePasswordField({ id, label, value, placeholder, isVisible, onInput, onToggle }) {
    const wrap = createEl('div', 'space-y-1');
    const lbl = createEl('label', 'block text-xs font-medium text-gh-muted', label);
    lbl.htmlFor = id;
    const row = createEl('div', 'relative flex items-center');
    const input = createEl('input', `${INPUT_CLASS} pr-16`);
    input.id = id;
    input.type = isVisible ? 'text' : 'password';
    input.autocomplete = 'off';
    input.spellcheck = false;
    input.placeholder = placeholder;
    input.value = value || '';
    input.addEventListener('input', () => onInput(input.value));

    const toggleBtn = createEl(
      'button',
      'absolute right-2.5 text-[11px] font-medium text-gh-muted hover:text-white px-1.5 py-0.5 rounded',
      isVisible ? 'Masquer' : 'Afficher',
    );
    toggleBtn.type = 'button';
    toggleBtn.addEventListener('click', onToggle);

    row.append(input, toggleBtn);
    wrap.append(lbl, row);
    return wrap;
  }

  function makePromptField({ id, label, value, defaultValue, rows, onInput, onReset }) {
    const wrap = createEl('div', 'space-y-1.5');
    const header = createEl('div', 'flex flex-wrap items-center justify-between gap-2');
    const lbl = createEl('label', 'block text-xs font-medium text-gh-text', label);
    lbl.htmlFor = id;
    const resetBtn = createEl(
      'button',
      'text-[11px] font-medium text-gh-muted hover:text-white bg-gh-subtle hover:bg-gh-border border border-gh-border px-2.5 py-1 rounded-lg transition',
      'Réinitialiser par défaut',
    );
    resetBtn.type = 'button';
    resetBtn.addEventListener('click', () => {
      onReset(defaultValue);
      savedMsg = '';
      errorMsg = '';
      render();
    });
    header.append(lbl, resetBtn);

    const textarea = createEl('textarea', TEXTAREA_CLASS);
    textarea.id = id;
    textarea.rows = rows;
    textarea.spellcheck = false;
    textarea.value = value;
    textarea.addEventListener('input', () => onInput(textarea.value));

    wrap.append(header, textarea);
    return wrap;
  }

  function render() {
    container.innerHTML = '';
    const form = createEl('form', 'space-y-5');
    form.addEventListener('submit', (e) => {
      e.preventDefault();
      savedMsg = '';
      errorMsg = '';
      if (draft.geminiMode === 'relay' && draft.relayUrl.trim()) {
        try {
          const parsed = new URL(draft.relayUrl.trim());
          if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') {
            errorMsg = 'L’URL du relais Apps Script doit commencer par https:// ou http://.';
            render();
            return;
          }
        } catch {
          errorMsg = 'L’URL du relais Apps Script est invalide.';
          render();
          return;
        }
      }
      const m = (draft.geminiModel || draft.model || DEFAULT_HERMES_SETTINGS.geminiModel).trim();
      const previous = readHermesSettings();
      const saved = saveHermesSettings({ ...draft, geminiModel: m, model: m });
      draft = { ...saved };
      savedMsg = 'Paramètres enregistrés dans localStorage.';
      options.onSave?.(saved, previous);
      render();
    });

    const ghCard = createEl('section', 'bg-gh-canvas border border-gh-border rounded-2xl p-4 sm:p-5 shadow-lg space-y-3');
    const ghHeader = createEl('div', 'flex items-center justify-between gap-2');
    ghHeader.append(
      createEl('h3', 'text-sm font-semibold text-white', '1. Connexion GitHub'),
      createEl('span', 'text-[10px] font-mono text-gh-muted bg-gh-bg border border-gh-border px-2 py-0.5 rounded-full', draft.githubToken ? 'PAT renseigné' : 'PAT manquant'),
    );
    ghCard.append(
      ghHeader,
      makePasswordField({
        id: 'settingsGithubToken',
        label: 'Token GitHub (PAT)',
        value: draft.githubToken,
        placeholder: 'ghp_... ou github_pat_...',
        isVisible: showGithubToken,
        onInput: (v) => { draft.githubToken = v; savedMsg = ''; },
        onToggle: () => { showGithubToken = !showGithubToken; render(); },
      }),
    );

    const ghGrid = createEl('div', 'grid grid-cols-1 sm:grid-cols-3 gap-2.5');
    for (const f of [
      { id: 'settingsDefaultOwner', key: 'defaultOwner', label: 'Owner par défaut', placeholder: 'ex: AurelienB95' },
      { id: 'settingsDefaultRepo', key: 'defaultRepo', label: 'Dépôt par défaut', placeholder: 'ex: Hermes' },
      { id: 'settingsDefaultBranch', key: 'defaultBranch', label: 'Branche par défaut', placeholder: 'ex: main' },
    ]) {
      const w = createEl('div', 'space-y-1');
      const l = createEl('label', 'block text-xs font-medium text-gh-muted', f.label);
      l.htmlFor = f.id;
      const i = createEl('input', INPUT_CLASS);
      i.id = f.id;
      i.type = 'text';
      i.autocomplete = 'off';
      i.placeholder = f.placeholder;
      i.value = draft[f.key] || '';
      i.addEventListener('input', () => { draft[f.key] = i.value; savedMsg = ''; });
      w.append(l, i);
      ghGrid.append(w);
    }
    ghCard.append(ghGrid);

    const gemCard = createEl('section', 'bg-gh-canvas border border-gh-border rounded-2xl p-4 sm:p-5 shadow-lg space-y-3');
    const gemHeader = createEl('div', 'flex flex-wrap items-center justify-between gap-2');
    gemHeader.append(
      createEl('h3', 'text-sm font-semibold text-white', '2. Connexion API Gemini'),
      createEl('span', 'text-[10px] font-mono text-indigo-300 bg-indigo-500/15 border border-indigo-500/30 px-2 py-0.5 rounded-full', draft.geminiMode === 'relay' ? 'Mode relais' : 'Mode proxy serveur'),
    );
    const modeGrid = createEl('div', 'grid grid-cols-1 sm:grid-cols-2 gap-2');
    for (const [mode, label] of [
      ['relay', 'Relais Apps Script (recommandé)'],
      ['server', 'Proxy serveur (/api/gemini)'],
    ]) {
      const b = createEl(
        'button',
        draft.geminiMode === mode
          ? 'px-3 py-2.5 rounded-xl text-xs font-semibold border border-indigo-400 bg-indigo-500/20 text-white transition'
          : 'px-3 py-2.5 rounded-xl text-xs font-medium border border-gh-border bg-gh-bg text-gh-muted hover:text-white transition',
        label,
      );
      b.type = 'button';
      b.addEventListener('click', () => { draft.geminiMode = mode; savedMsg = ''; errorMsg = ''; render(); });
      modeGrid.append(b);
    }
    gemCard.append(gemHeader, modeGrid);

    if (draft.geminiMode === 'relay') {
      const uw = createEl('div', 'space-y-1');
      const ul = createEl('label', 'block text-xs font-medium text-gh-muted', 'URL du relais Apps Script (relayUrl)');
      ul.htmlFor = 'settingsRelayUrl';
      const ui = createEl('input', INPUT_CLASS);
      ui.id = 'settingsRelayUrl';
      ui.type = 'url';
      ui.autocomplete = 'off';
      ui.placeholder = 'https://script.google.com/macros/s/.../exec';
      ui.value = draft.relayUrl || '';
      ui.addEventListener('input', () => { draft.relayUrl = ui.value; savedMsg = ''; });
      uw.append(ul, ui);
      gemCard.append(
        uw,
        makePasswordField({
          id: 'settingsRelayToken',
          label: 'Token partagé du relais (HERMES_RELAY_TOKEN)',
          value: draft.relayToken,
          placeholder: 'Token défini dans Apps Script',
          isVisible: showRelayToken,
          onInput: (v) => { draft.relayToken = v; savedMsg = ''; },
          onToggle: () => { showRelayToken = !showRelayToken; render(); },
        }),
      );
    } else {
      gemCard.append(
        createEl(
          'div',
          'rounded-xl border border-indigo-500/30 bg-indigo-500/10 p-3 text-xs text-indigo-100 leading-relaxed',
          'Les appels Atelier et Patch passent par les routes serveur /api/gemini/chat et /api/gemini/patch. Votre clé GEMINI_API_KEY reste côté serveur (Settings > Secrets).',
        ),
      );
    }

    const mw = createEl('div', 'space-y-1');
    const ml = createEl('label', 'block text-xs font-medium text-gh-muted', 'Modèle Gemini (geminiModel)');
    ml.htmlFor = 'settingsGeminiModel';
    const mi = createEl('input', INPUT_CLASS);
    mi.id = 'settingsGeminiModel';
    mi.type = 'text';
    mi.autocomplete = 'off';
    mi.placeholder = DEFAULT_HERMES_SETTINGS.geminiModel;
    mi.value = draft.geminiModel || '';
    mi.addEventListener('input', () => { draft.geminiModel = mi.value; draft.model = mi.value; savedMsg = ''; });
    mw.append(ml, mi);
    gemCard.append(mw);

    const promptCard = createEl('section', 'bg-gh-canvas border border-gh-border rounded-2xl p-4 sm:p-5 shadow-lg space-y-4');
    promptCard.append(
      createEl('h3', 'text-sm font-semibold text-white', '3. Prompts & Consignes IA'),
      makePromptField({
        id: 'settingsReflectionPrompt',
        label: 'Prompt de réflexion (Atelier — discussion & audit)',
        value: draft.reflectionSystemPrompt,
        defaultValue: DEFAULT_REFLECTION_PROMPT,
        rows: 5,
        onInput: (v) => { draft.reflectionSystemPrompt = v; savedMsg = ''; },
        onReset: (d) => { draft.reflectionSystemPrompt = d; },
      }),
      makePromptField({
        id: 'settingsPatchPrompt',
        label: 'Prompt de génération de patch (JSON strict)',
        value: draft.patchSystemPrompt,
        defaultValue: DEFAULT_PATCH_PROMPT,
        rows: 7,
        onInput: (v) => { draft.patchSystemPrompt = v; savedMsg = ''; },
        onReset: (d) => { draft.patchSystemPrompt = d; },
      }),
      makePromptField({
        id: 'settingsGlobalInstructions',
        label: 'Consignes globales (appliquées partout)',
        value: draft.globalInstructions,
        defaultValue: DEFAULT_GLOBAL_INSTRUCTIONS,
        rows: 3,
        onInput: (v) => { draft.globalInstructions = v; savedMsg = ''; },
        onReset: (d) => { draft.globalInstructions = d; },
      }),
    );

    form.append(ghCard, gemCard, promptCard);
    if (errorMsg) form.append(createEl('p', 'rounded-xl border border-gh-red/50 bg-red-950/60 px-3 py-2.5 text-xs text-red-200', errorMsg));
    if (savedMsg) form.append(createEl('p', 'rounded-xl border border-emerald-500/40 bg-emerald-950/50 px-3 py-2.5 text-xs text-emerald-300', savedMsg));

    const saveBtn = createEl(
      'button',
      'w-full sm:w-auto inline-flex items-center justify-center bg-indigo-600 hover:bg-indigo-500 text-white text-sm font-semibold px-6 py-3 rounded-xl transition shadow-sm active:scale-[0.99]',
      'Enregistrer',
    );
    saveBtn.type = 'submit';
    form.append(saveBtn);
    container.append(form);
  }

  render();
  return {
    getSettings: () => readHermesSettings(),
    refresh() {
      draft = readHermesSettings();
      render();
    },
  };
}