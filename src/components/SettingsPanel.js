/**
 * Panneau Paramètres d'Hermès : dépôt par défaut, configuration Gemini (relais ou proxy serveur)
 * et prompts système éditables avec réinitialisation par défaut.
 */

import {
  DEFAULT_HERMES_SETTINGS,
  readHermesSettings,
  saveHermesSettings,
  resetHermesPrompts,
} from '../services/hermesSettings.js';

function createEl(tag, className = '', text = null) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text !== null) node.textContent = text;
  return node;
}

function makeLabel(text, htmlFor) {
  const label = createEl('label', 'block text-xs font-medium text-gh-muted mb-1', text);
  if (htmlFor) label.htmlFor = htmlFor;
  return label;
}

const INPUT_CLASS =
  'w-full bg-gh-bg border border-gh-border rounded-xl px-3 py-2 text-xs sm:text-sm font-mono text-gh-text placeholder:text-gh-muted/50 focus:outline-none focus:ring-2 focus:ring-indigo-500/60';
const TEXTAREA_CLASS =
  'w-full bg-gh-bg border border-gh-border rounded-xl p-3 text-xs font-mono text-gh-text placeholder:text-gh-muted/50 focus:outline-none focus:ring-2 focus:ring-indigo-500/60 leading-relaxed resize-y custom-scroll';

/**
 * Monte le panneau Paramètres dans container.
 *
 * @param {HTMLElement} container
 * @param {{ onSave?: (settings: object) => void }} [options]
 */
export function mountSettingsPanel(container, options = {}) {
  let draft = readHermesSettings();
  let showRelayToken = false;
  let savedMsg = '';
  let errorMsg = '';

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
            errorMsg = 'L’URL du relais doit commencer par https:// ou http://.';
            render();
            return;
          }
        } catch {
          errorMsg = 'URL du relais Apps Script invalide.';
          render();
          return;
        }
      }

      const saved = saveHermesSettings(draft);
      draft = { ...saved };
      savedMsg = 'Paramètres enregistrés localement.';
      if (typeof options.onSave === 'function') {
        options.onSave(saved);
      }
      render();
    });

    // 1. Préférence dépôt GitHub par défaut
    const ghCard = createEl('section', 'bg-gh-canvas border border-gh-border rounded-2xl p-4 sm:p-5 shadow-lg space-y-3');
    ghCard.appendChild(createEl('h3', 'text-sm font-semibold text-white', 'Dépôt GitHub par défaut'));
    const repoWrap = createEl('div');
    repoWrap.appendChild(makeLabel('owner/repo (optionnel)', 'settingsDefaultRepo'));
    const repoInput = createEl('input', INPUT_CLASS);
    repoInput.id = 'settingsDefaultRepo';
    repoInput.type = 'text';
    repoInput.autocomplete = 'off';
    repoInput.placeholder = 'ex: AurelienB95/Hermes';
    repoInput.value = draft.defaultRepo;
    repoInput.addEventListener('input', () => {
      draft.defaultRepo = repoInput.value;
      savedMsg = '';
    });
    repoWrap.appendChild(repoInput);
    ghCard.appendChild(repoWrap);
    form.appendChild(ghCard);

    // 2. Configuration Gemini
    const gemCard = createEl('section', 'bg-gh-canvas border border-gh-border rounded-2xl p-4 sm:p-5 shadow-lg space-y-3');
    const gemHead = createEl('div', 'flex flex-wrap items-center justify-between gap-2');
    gemHead.appendChild(createEl('h3', 'text-sm font-semibold text-white', 'Connexion Gemini'));
    gemHead.appendChild(
      createEl(
        'span',
        'text-[10px] font-mono text-indigo-300 bg-indigo-500/15 border border-indigo-500/30 px-2 py-0.5 rounded-full',
        draft.geminiMode === 'relay' ? 'Relais Apps Script' : 'Proxy serveur',
      ),
    );
    gemCard.appendChild(gemHead);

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
      const urlWrap = createEl('div');
      urlWrap.appendChild(makeLabel('URL du relais Apps Script (relayUrl)', 'settingsRelayUrl'));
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
      urlWrap.appendChild(urlInput);
      gemCard.appendChild(urlWrap);

      const tokWrap = createEl('div');
      tokWrap.appendChild(makeLabel('Token partagé du relais (HERMES_RELAY_TOKEN)', 'settingsRelayToken'));
      const tokRow = createEl('div', 'relative flex items-center');
      const tokInput = createEl('input', `${INPUT_CLASS} pr-16`);
      tokInput.id = 'settingsRelayToken';
      tokInput.type = showRelayToken ? 'text' : 'password';
      tokInput.autocomplete = 'off';
      tokInput.placeholder = 'Token défini dans Apps Script';
      tokInput.value = draft.relayToken;
      tokInput.addEventListener('input', () => {
        draft.relayToken = tokInput.value;
        savedMsg = '';
      });
      const toggleBtn = createEl(
        'button',
        'absolute right-2.5 text-[11px] font-medium text-gh-muted hover:text-white px-1.5 py-0.5 rounded',
        showRelayToken ? 'Masquer' : 'Afficher',
      );
      toggleBtn.type = 'button';
      toggleBtn.addEventListener('click', () => {
        showRelayToken = !showRelayToken;
        render();
      });
      tokRow.appendChild(tokInput);
      tokRow.appendChild(toggleBtn);
      tokWrap.appendChild(tokRow);
      gemCard.appendChild(tokWrap);
    } else {
      gemCard.appendChild(
        createEl(
          'p',
          'rounded-xl border border-indigo-500/30 bg-indigo-500/10 p-3 text-xs text-indigo-100 leading-relaxed',
          'Les appels Atelier et Patch passent par les routes serveur /api/gemini/chat et /api/gemini/patch. La clé GEMINI_API_KEY est gérée côté serveur via Settings > Secrets (jamais stockée dans le navigateur).',
        ),
      );
    }

    const modelWrap = createEl('div');
    modelWrap.appendChild(makeLabel('Modèle Gemini', 'settingsGeminiModel'));
    const modelInput = createEl('input', INPUT_CLASS);
    modelInput.id = 'settingsGeminiModel';
    modelInput.type = 'text';
    modelInput.autocomplete = 'off';
    modelInput.placeholder = DEFAULT_HERMES_SETTINGS.model;
    modelInput.value = draft.model;
    modelInput.addEventListener('input', () => {
      draft.model = modelInput.value;
      savedMsg = '';
    });
    modelWrap.appendChild(modelInput);
    gemCard.appendChild(modelWrap);
    form.appendChild(gemCard);

    // 3. Prompts & consignes
    const promptCard = createEl('section', 'bg-gh-canvas border border-gh-border rounded-2xl p-4 sm:p-5 shadow-lg space-y-4');
    const promptHead = createEl('div', 'flex flex-wrap items-center justify-between gap-2');
    promptHead.appendChild(createEl('h3', 'text-sm font-semibold text-white', 'Prompts & consignes'));
    const resetBtn = createEl(
      'button',
      'text-xs font-medium text-gh-muted hover:text-white bg-gh-subtle hover:bg-gh-border border border-gh-border px-3 py-1.5 rounded-lg transition',
      'Réinitialiser par défaut',
    );
    resetBtn.type = 'button';
    resetBtn.addEventListener('click', () => {
      const updated = resetHermesPrompts();
      draft = { ...updated };
      savedMsg = 'Prompts réinitialisés aux valeurs par défaut.';
      errorMsg = '';
      if (typeof options.onSave === 'function') {
        options.onSave(updated);
      }
      render();
    });
    promptHead.appendChild(resetBtn);
    promptCard.appendChild(promptHead);

    const reflectionWrap = createEl('div');
    reflectionWrap.appendChild(makeLabel('reflectionSystemPrompt — Discussion & audit (Atelier)', 'settingsReflectionPrompt'));
    const reflectionArea = createEl('textarea', TEXTAREA_CLASS);
    reflectionArea.id = 'settingsReflectionPrompt';
    reflectionArea.rows = 5;
    reflectionArea.value = draft.reflectionSystemPrompt;
    reflectionArea.addEventListener('input', () => {
      draft.reflectionSystemPrompt = reflectionArea.value;
      savedMsg = '';
    });
    reflectionWrap.appendChild(reflectionArea);
    promptCard.appendChild(reflectionWrap);

    const patchWrap = createEl('div');
    patchWrap.appendChild(makeLabel('patchSystemPrompt — Génération JSON stricte', 'settingsPatchPrompt'));
    const patchArea = createEl('textarea', TEXTAREA_CLASS);
    patchArea.id = 'settingsPatchPrompt';
    patchArea.rows = 7;
    patchArea.value = draft.patchSystemPrompt;
    patchArea.addEventListener('input', () => {
      draft.patchSystemPrompt = patchArea.value;
      savedMsg = '';
    });
    patchWrap.appendChild(patchArea);
    promptCard.appendChild(patchWrap);

    const globalWrap = createEl('div');
    globalWrap.appendChild(makeLabel('globalInstructions — Règles appliquées partout', 'settingsGlobalInstructions'));
    const globalArea = createEl('textarea', TEXTAREA_CLASS);
    globalArea.id = 'settingsGlobalInstructions';
    globalArea.rows = 3;
    globalArea.value = draft.globalInstructions;
    globalArea.addEventListener('input', () => {
      draft.globalInstructions = globalArea.value;
      savedMsg = '';
    });
    globalWrap.appendChild(globalArea);
    promptCard.appendChild(globalWrap);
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
      'w-full sm:w-auto inline-flex items-center justify-center bg-indigo-600 hover:bg-indigo-500 text-white text-sm font-semibold px-6 py-2.5 rounded-xl transition shadow-sm active:scale-[0.99]',
      'Enregistrer les paramètres',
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
