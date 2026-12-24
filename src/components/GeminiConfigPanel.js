/**
 * Formulaire de configuration Gemini (relais Apps Script ou proxy serveur /api/gemini/patch).
 * Composant DOM ESM pur aligné sur le thème Tailwind existant d'Hermès.
 */

import {
  DEFAULT_GEMINI_MODEL,
  readHermesGeminiConfig,
  saveHermesGeminiConfig,
} from '../services/geminiConfig.js';

function createEl(tag, className = '', text = null) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text !== null) node.textContent = text;
  return node;
}

/**
 * Monte le panneau de configuration Gemini dans container.
 *
 * @param {HTMLElement} container
 * @param {{
 *   onSave?: (config: { mode: 'relay' | 'server', relayUrl: string, relayToken: string, model: string }) => void,
 * }} [options]
 */
export function mountGeminiConfigPanel(container, options = {}) {
  let draft = readHermesGeminiConfig();
  let savedMessage = '';
  let errorMessage = '';
  let showRelayToken = false;

  function render() {
    container.innerHTML = '';

    const form = createEl('form', 'rounded-xl border border-gh-border bg-gh-bg/70 p-3.5 space-y-3');
    form.addEventListener('submit', (e) => {
      e.preventDefault();
      savedMessage = '';
      errorMessage = '';

      if (draft.mode === 'relay') {
        if (draft.relayUrl.trim()) {
          try {
            const parsedUrl = new URL(draft.relayUrl.trim());
            if (parsedUrl.protocol !== 'https:' && parsedUrl.protocol !== 'http:') {
              errorMessage = 'L’URL du relais doit commencer par https:// ou http://.';
              render();
              return;
            }
          } catch {
            errorMessage = 'L’URL du relais Apps Script est invalide.';
            render();
            return;
          }
        }
      }

      const saved = saveHermesGeminiConfig(draft);
      draft = { ...saved };
      savedMessage = `Configuration enregistrée (${saved.mode === 'relay' ? 'relais Apps Script' : 'proxy serveur'}).`;
      if (typeof options.onSave === 'function') {
        options.onSave(saved);
      }
      render();
    });

    // En-tête
    const head = createEl('div', 'flex flex-wrap items-center justify-between gap-2');
    head.appendChild(createEl('h3', 'text-xs font-semibold text-white', 'Configuration Gemini'));
    head.appendChild(
      createEl(
        'span',
        'text-[10px] font-mono text-indigo-300 bg-indigo-500/15 border border-indigo-500/30 px-2 py-0.5 rounded-full',
        draft.mode === 'relay' ? 'Mode relais' : 'Mode serveur',
      ),
    );
    form.appendChild(head);

    // Sélecteur de mode
    const modeGrid = createEl('div', 'grid grid-cols-2 gap-2');
    const relayModeBtn = createEl(
      'button',
      draft.mode === 'relay'
        ? 'px-3 py-2 rounded-lg text-xs font-semibold border border-indigo-400 bg-indigo-500/20 text-white transition'
        : 'px-3 py-2 rounded-lg text-xs font-medium border border-gh-border bg-gh-canvas text-gh-muted hover:text-white transition',
      'Relais Apps Script (recommandé)',
    );
    relayModeBtn.type = 'button';
    relayModeBtn.addEventListener('click', () => {
      draft.mode = 'relay';
      savedMessage = '';
      errorMessage = '';
      render();
    });

    const serverModeBtn = createEl(
      'button',
      draft.mode === 'server'
        ? 'px-3 py-2 rounded-lg text-xs font-semibold border border-indigo-400 bg-indigo-500/20 text-white transition'
        : 'px-3 py-2 rounded-lg text-xs font-medium border border-gh-border bg-gh-canvas text-gh-muted hover:text-white transition',
      'Proxy serveur (/api)',
    );
    serverModeBtn.type = 'button';
    serverModeBtn.addEventListener('click', () => {
      draft.mode = 'server';
      savedMessage = '';
      errorMessage = '';
      render();
    });

    modeGrid.appendChild(relayModeBtn);
    modeGrid.appendChild(serverModeBtn);
    form.appendChild(modeGrid);

    // Champs conditionnels selon le mode
    if (draft.mode === 'relay') {
      const urlWrap = createEl('div', 'space-y-1');
      const urlLabel = createEl('label', 'block text-[11px] font-medium text-gh-muted', 'URL du relais Apps Script (relayUrl)');
      urlLabel.htmlFor = 'geminiCfgRelayUrl';
      const urlInput = createEl(
        'input',
        'w-full bg-gh-canvas border border-gh-border rounded-lg px-3 py-2 text-xs font-mono text-gh-text placeholder:text-gh-muted/50 focus:outline-none focus:ring-2 focus:ring-indigo-500/60',
      );
      urlInput.id = 'geminiCfgRelayUrl';
      urlInput.type = 'url';
      urlInput.autocomplete = 'off';
      urlInput.placeholder = 'https://script.google.com/macros/s/.../exec';
      urlInput.value = draft.relayUrl;
      urlInput.addEventListener('input', () => {
        draft.relayUrl = urlInput.value;
        savedMessage = '';
      });
      urlWrap.appendChild(urlLabel);
      urlWrap.appendChild(urlInput);
      form.appendChild(urlWrap);

      const tokWrap = createEl('div', 'space-y-1');
      const tokLabel = createEl('label', 'block text-[11px] font-medium text-gh-muted', 'Token partagé du relais (HERMES_RELAY_TOKEN)');
      tokLabel.htmlFor = 'geminiCfgRelayToken';
      const tokRow = createEl('div', 'relative flex items-center');
      const tokInput = createEl(
        'input',
        'w-full bg-gh-canvas border border-gh-border rounded-lg px-3 py-2 pr-16 text-xs font-mono text-gh-text placeholder:text-gh-muted/50 focus:outline-none focus:ring-2 focus:ring-indigo-500/60',
      );
      tokInput.id = 'geminiCfgRelayToken';
      tokInput.type = showRelayToken ? 'text' : 'password';
      tokInput.autocomplete = 'off';
      tokInput.placeholder = 'Token défini dans Apps Script';
      tokInput.value = draft.relayToken;
      tokInput.addEventListener('input', () => {
        draft.relayToken = tokInput.value;
        savedMessage = '';
      });

      const toggleBtn = createEl(
        'button',
        'absolute right-2 text-[10px] font-medium text-gh-muted hover:text-white px-1.5 py-0.5 rounded',
        showRelayToken ? 'Masquer' : 'Afficher',
      );
      toggleBtn.type = 'button';
      toggleBtn.addEventListener('click', () => {
        showRelayToken = !showRelayToken;
        render();
      });

      tokRow.appendChild(tokInput);
      tokRow.appendChild(toggleBtn);
      tokWrap.appendChild(tokLabel);
      tokWrap.appendChild(tokRow);
      form.appendChild(tokWrap);
    } else {
      const info = createEl(
        'div',
        'rounded-lg border border-indigo-500/30 bg-indigo-500/10 p-3 text-xs text-indigo-100 leading-relaxed',
        'Les appels passent par la route serveur POST /api/gemini/patch. Votre clé API est gérée côté serveur via les secrets d’environnement (aucune clé n’est saisie ni stockée dans le navigateur).',
      );
      form.appendChild(info);
    }

    // Champ modèle
    const modelWrap = createEl('div', 'space-y-1');
    const modelLabel = createEl('label', 'block text-[11px] font-medium text-gh-muted', 'Modèle Gemini');
    modelLabel.htmlFor = 'geminiCfgModel';
    const modelInput = createEl(
      'input',
      'w-full bg-gh-canvas border border-gh-border rounded-lg px-3 py-2 text-xs font-mono text-gh-text placeholder:text-gh-muted/50 focus:outline-none focus:ring-2 focus:ring-indigo-500/60',
    );
    modelInput.id = 'geminiCfgModel';
    modelInput.type = 'text';
    modelInput.autocomplete = 'off';
    modelInput.placeholder = DEFAULT_GEMINI_MODEL;
    modelInput.value = draft.model;
    modelInput.addEventListener('input', () => {
      draft.model = modelInput.value;
      savedMessage = '';
    });
    modelWrap.appendChild(modelLabel);
    modelWrap.appendChild(modelInput);
    form.appendChild(modelWrap);

    if (errorMessage) {
      form.appendChild(
        createEl('p', 'text-xs text-red-300 bg-red-950/60 border border-gh-red/40 rounded-lg px-3 py-2', errorMessage),
      );
    }

    if (savedMessage) {
      form.appendChild(
        createEl('p', 'text-xs text-emerald-300 bg-emerald-950/50 border border-emerald-500/40 rounded-lg px-3 py-2', savedMessage),
      );
    }

    const submitBtn = createEl(
      'button',
      'w-full sm:w-auto inline-flex items-center justify-center bg-indigo-600 hover:bg-indigo-500 text-white text-xs font-semibold px-4 py-2 rounded-lg transition active:scale-95',
      'Enregistrer',
    );
    submitBtn.type = 'submit';
    form.appendChild(submitBtn);

    container.appendChild(form);
  }

  render();

  return {
    getConfig: () => readHermesGeminiConfig(),
    refresh() {
      draft = readHermesGeminiConfig();
      render();
    },
  };
}
