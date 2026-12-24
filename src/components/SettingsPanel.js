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

/**
 * Monte le panneau Paramètres (3 blocs toujours visibles) dans container.
 *
 * @param {HTMLElement} container
 * @param {{
 *   onSave?: (settings: object, previous: object) => void,
 * }} [options]
 */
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
    input.value = value;
    input.addEventListener('input', () => onInput(input.value));

    const toggleBtn = createEl(
      'button',
      'absolute right-2.5 text-[11px] font-medium text-gh-muted hover:text-white px-1.5 py-0.5 rounded',
      isVisible ? 'Masquer' : 'Afficher',
    );
    toggleBtn.type = 'button';
    toggleBtn.addEventListener('click', onToggle);

    row.appendChild(input);
    row.appendChild(toggleBtn);
    wrap.appendChild(lbl);
    wrap.appendChild(row);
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
    header.appendChild(lbl);
    header.appendChild(resetBtn);

    const textarea = createEl('textarea', TEXTAREA_CLASS);
    textarea.id = id;
    textarea.rows = rows;
    textarea.spellcheck = false;
    textarea.value = value;
    textarea.addEventListener('input', () => onInput(textarea.value));

    wrap.appendChild(header);
    wrap.appendChild(textarea);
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

      const previous = readHermesSettings();
      const saved = saveHermesSettings(draft);
      draft = { ...saved };
      savedMsg = 'Paramètres enregistrés dans localStorage.';
      if (typeof options.onSave === 'function') {
        options.onSave(saved, previous);
      }
      render();
    });

    // ============================================================
    // BLOC 1 — CONNEXION GITHUB
    // ============================================================
    const ghCard = createEl('section', 'bg-gh-canvas border border-gh-border rounded-2xl p-4 sm:p-5 shadow-lg space-y-3');
    const ghHeader = createEl('div', 'flex items-center justify-between gap-2');
    ghHeader.appendChild(createEl('h3', 'text-sm font-semibold text-white', '1. Connexion GitHub'));
    ghHeader.appendChild(
      createEl(
        'span',
        'text-[10px] font-mono text-gh-muted bg-gh-bg border border-gh-border px-2 py-0.5 rounded-full',
        draft.githubToken ? 'PAT renseigné' : 'PAT manquant',
      ),
    );
    ghCard.appendChild(ghHeader);

    ghCard.appendChild(
      makePasswordField({
        id: 'settingsGithubToken',
        label: 'Token GitHub (PAT)',
        value: draft.githubToken,
        placeholder: 'ghp_... ou github_pat_...',
        isVisible: showGithubToken,
        onInput: (val) => {
          draft.githubToken = val;
          savedMsg = '';
        },
        onToggle: () => {
          showGithubToken = !showGithubToken;
          render();
        },
      }),
    );

    const ghGrid = createEl('div', 'grid grid-cols-1 sm:grid-cols-3 gap-2.5');
    for (const field of [
      { id: 'settingsDefaultOwner', key: 'defaultOwner', label: 'Owner par défaut', placeholder: 'ex: AurelienB95' },
      { id: 'settingsDefaultRepo', key: 'defaultRepo', label: 'Dépôt par défaut', placeholder: 'ex: Hermes' },
      { id: 'settingsDefaultBranch', key: 'defaultBranch', label: 'Branche par défaut', placeholder: 'ex: main' },
    ]) {
      const wrap = createEl('div', 'space-y-1');
      const lbl = createEl('label', 'block text-xs font-medium text-gh-muted', field.label);
      lbl.htmlFor = field.id;
      const input = createEl('input', INPUT_CLASS);
      input.id = field.id;
      input.type = 'text';
      input.autocomplete = 'off';
      input.placeholder = field.placeholder;
      input.value = draft[field.key];
      input.addEventListener('input', () => {
        draft[field.key] = input.value;
        savedMsg = '';
      });
      wrap.appendChild(lbl);
      wrap.appendChild(input);
      ghGrid.appendChild(wrap);
    }
    ghCard.appendChild(ghGrid);
    form.appendChild(ghCard);

    // ============================================================
    // BLOC 2 — CONNEXION API GEMINI (TOUJOURS VISIBLE)
    // ============================================================
    const gemCard = createEl('section', 'bg-gh-canvas border border-gh-border rounded-2xl p-4 sm:p-5 shadow-lg space-y-3');
    const gemHeader = createEl('div', 'flex flex-wrap items-center justify-between gap-2');
    gemHeader.appendChild(createEl('h3', 'text-sm font-semibold text-white', '2. Connexion API Gemini'));
    gemHeader.appendChild(
      createEl(
        'span',
        'text-[10px] font-mono text-indigo-300 bg-indigo-500/15 border border-indigo-500/30 px-2 py-0.5 rounded-full',
        draft.geminiMode === 'relay' ? 'Mode relais' : 'Mode proxy serveur',
      ),
    );
    gemCard.appendChild(gemHeader);

    const modeGrid = createEl('div', 'grid grid-cols-1 sm:grid-cols-2 gap-2');
    const relayBtn = createEl(
      'button',
      draft.geminiMode === 'relay'
        ? 'px-3 py-2.5 rounded-xl text-xs font-semibold border border-indigo-400 bg-indigo-500/20 text-white transition'
        : 'px-3 py-2.5 rounded-xl text-xs font-medium border border-gh-border bg-gh-bg text-gh-muted hover:text-white transition',
      'Relais Apps Script (recommandé)',
    );
    relayBtn.type = 'button';
    relayBtn.addEventListener('click', () => {
      draft.geminiMode = 'relay';
      savedMsg = '';
      errorMsg = '';
      render();
    });

    const serverBtn = createEl(
      'button',
      draft.geminiMode === 'server'
        ? 'px-3 py-2.5 rounded-xl text-xs font-semibold border border-indigo-400 bg-indigo-500/20 text-white transition'
        : 'px-3 py-2.5 rounded-xl text-xs font-medium border border-gh-border bg-gh-bg text-gh-muted hover:text-white transition',
      'Proxy serveur (/api/gemini)',
    );
    serverBtn.type = 'button';
    serverBtn.addEventListener('click', () => {
      draft.geminiMode = 'server';
      savedMsg = '';
      errorMsg = '';
      render();
    });

    modeGrid.appendChild(relayBtn);
    modeGrid.appendChild(serverBtn);
    gemCard.appendChild(modeGrid);

    if (draft.geminiMode === 'relay') {
      const urlWrap = createEl('div', 'space-y-1');
      const urlLbl = createEl('label', 'block text-xs font-medium text-gh-muted', 'URL du relais Apps Script (relayUrl)');
      urlLbl.htmlFor = 'settingsRelayUrl';
      const urlInput = createEl('input', INPUT_CLASS);
      urlInput.id = 'settingsRelayUrl';
      urlInput.type = 'url';
      urlInput.autocomplete = 'off';
      urlInput.placeholder = 'https://script.google.com/macros/s/.../exec';
      urlInput.value = draft.relayUrl;
      urlInput.addEventListener('input', () => {
        draft.relayUrl = urlInput.value;
        savedMsg = '';
      });
      urlWrap.appendChild(urlLbl);
      urlWrap.appendChild(urlInput);
      gemCard.appendChild(urlWrap);

      gemCard.appendChild(
        makePasswordField({
          id: 'settingsRelayToken',
          label: 'Token partagé du relais (HERMES_RELAY_TOKEN)',
          value: draft.relayToken,
          placeholder: 'Token défini dans Apps Script',
          isVisible: showRelayToken,
          onInput: (val) => {
            draft.relayToken = val;
            savedMsg = '';
          },
          onToggle: () => {
            showRelayToken = !showRelayToken;
            render();
          },
        }),
      );
    } else {
      gemCard.appendChild(
        createEl(
          'div',
          'rounded-xl border border-indigo-500/30 bg-indigo-500/10 p-3 text-xs text-indigo-100 leading-relaxed',
          'Les appels Atelier et Patch passent par les routes serveur /api/gemini/chat et /api/gemini/patch. Votre clé API GEMINI_API_KEY reste côté serveur (Settings > Secrets) et n’est jamais saisie ni stockée dans le navigateur.',
        ),
      );
    }

    const modelWrap = createEl('div', 'space-y-1');
    const modelLbl = createEl('label', 'block text-xs font-medium text-gh-muted', 'Modèle Gemini (geminiModel)');
    modelLbl.htmlFor = 'settingsGeminiModel';
    const modelInput = createEl('input', INPUT_CLASS);
    modelInput.id = 'settingsGeminiModel';
    modelInput.type = 'text';
    modelInput.autocomplete = 'off';
    modelInput.placeholder = DEFAULT_HERMES_SETTINGS.geminiModel;
    modelInput.value = draft.geminiModel;
    modelInput.addEventListener('input', () => {
      draft.geminiModel = modelInput.value;
      draft.model = modelInput.value;
      savedMsg = '';
    });
    modelWrap.appendChild(modelLbl);
    modelWrap.appendChild(modelInput);
    gemCard.appendChild(modelWrap);
    form.appendChild(gemCard);

    // ============================================================
    // BLOC 3 — PROMPTS & CONSIGNES IA (TOUJOURS VISIBLE)
    // ============================================================
    const promptCard = createEl('section', 'bg-gh-canvas border border-gh-border rounded-2xl p-4 sm:p-5 shadow-lg space-y-4');
    promptCard.appendChild(createEl('h3', 'text-sm font-semibold text-white', '3. Prompts & Consignes IA'));

    promptCard.appendChild(
      makePromptField({
        id: 'settingsReflectionPrompt',
        label: 'Prompt de réflexion (Atelier — discussion & audit)',
        value: draft.reflectionSystemPrompt,
        defaultValue: DEFAULT_REFLECTION_PROMPT,
        rows: 5,
        onInput: (val) => {
          draft.reflectionSystemPrompt = val;
          savedMsg = '';
        },
        onReset: (def) => {
          draft.reflectionSystemPrompt = def;
        },
      }),
    );

    promptCard.appendChild(
      makePromptField({
        id: 'settingsPatchPrompt',
        label: 'Prompt de génération de patch (JSON strict)',
        value: draft.patchSystemPrompt,
        defaultValue: DEFAULT_PATCH_PROMPT,
        rows: 7,
        onInput: (val) => {
          draft.patchSystemPrompt = val;
          savedMsg = '';
        },
        onReset: (def) => {
          draft.patchSystemPrompt = def;
        },
      }),
    );

    promptCard.appendChild(
      makePromptField({
        id: 'settingsGlobalInstructions',
        label: 'Consignes globales (appliquées partout)',
        value: draft.globalInstructions,
        defaultValue: DEFAULT_GLOBAL_INSTRUCTIONS,
        rows: 3,
        onInput: (val) => {
          draft.globalInstructions = val;
          savedMsg = '';
        },
        onReset: (def) => {
          draft.globalInstructions = def;
        },
      }),
    );
    form.appendChild(promptCard);

    if (errorMsg) {
      form.appendChild(
        createEl('p', 'rounded-xl border border-gh-red/50 bg-red-950/60 px-3 py-2.5 text-xs text-red-200', errorMsg),
      );
    }

    if (savedMsg) {
      form.appendChild(
        createEl('p', 'rounded-xl border border-emerald-500/40 bg-emerald-950/50 px-3 py-2.5 text-xs text-emerald-300', savedMsg),
      );
    }

    const saveBtn = createEl(
      'button',
      'w-full sm:w-auto inline-flex items-center justify-center bg-indigo-600 hover:bg-indigo-500 text-white text-sm font-semibold px-6 py-3 rounded-xl transition shadow-sm active:scale-[0.99]',
      'Enregistrer',
    );
    saveBtn.type = 'submit';
    form.appendChild(saveBtn);

    container.appendChild(form);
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
