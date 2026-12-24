/**
 * Panneau de validation dry-run d'un patch Gemini avant commit atomique sur GitHub.
 * Composant DOM ESM pur aligné sur le thème Tailwind existant d'Hermès (aucune dépendance React/JSX).
 */

import { applyAtomicPatchToGitHub } from '../services/githubAtomicCommit.js';

function createEl(tag, className = '', text = null) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text !== null) node.textContent = text;
  return node;
}

function encodeBranchUrlPath(branch) {
  return String(branch || '').split('/').map(encodeURIComponent).join('/');
}

function formatBytes(text) {
  const bytes = new Blob([text || '']).size;
  return `${(bytes / 1024).toFixed(2)} Ko`;
}

/**
 * Propose un nom de branche dédiée préfixé par "hermes/" à partir du message de commit.
 */
export function suggestTargetBranch(commitMessage = '') {
  const slug = String(commitMessage)
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 32) || 'patch';
  const stamp = new Date().toISOString().slice(11, 19).replace(/:/g, '');
  return `hermes/${slug}-${stamp}`;
}

/**
 * Monte le panneau de prévisualisation dry-run dans container.
 * Seul le bouton « Valider & Commit » déclenche applyAtomicPatchToGitHub(...).
 *
 * @param {HTMLElement} container
 * @param {{
 *   getToken?: () => string,
 *   onCommitSuccess?: (result: { ok: true, branch: string, commitSha: string, commitUrl: string }) => void,
 *   onCommitError?: (error: Error) => void,
 * }} [options]
 */
export function mountPatchPreviewPanel(container, options = {}) {
  const state = {
    patch: null,
    baseShaMap: {},
    isCommitting: false,
    lastError: '',
    lastResult: null,
    targetBranch: '',
    openPaths: new Set(),
  };

  function getToken() {
    return typeof options.getToken === 'function' ? (options.getToken() || '').trim() : '';
  }

  function render() {
    container.innerHTML = '';

    if (!state.patch) {
      const empty = createEl(
        'div',
        'rounded-2xl border border-gh-border bg-gh-canvas p-5 text-center text-xs text-gh-muted',
        'Aucun patch validé à prévisualiser. Générez ou collez un JSON conforme puis lancez la prévisualisation.',
      );
      container.appendChild(empty);
      return;
    }

    const patch = state.patch;
    const owner = patch.repo.owner;
    const repoName = patch.repo.name;
    const baseBranch = patch.repo.base_branch;

    const card = createEl('section', 'rounded-2xl border border-indigo-500/40 bg-gh-canvas p-4 sm:p-5 shadow-lg space-y-4');

    // En-tête & message de commit
    const header = createEl('div', 'flex flex-wrap items-start justify-between gap-2');
    const titleWrap = createEl('div', 'space-y-1 min-w-0 flex-1');
    titleWrap.appendChild(createEl('span', 'text-[11px] font-semibold uppercase tracking-wide text-indigo-400', 'Dry-run — Validation avant commit'));
    const commitMsg = createEl('h3', 'text-sm sm:text-base font-semibold text-white break-words', patch.commit_message);
    titleWrap.appendChild(commitMsg);
    header.appendChild(titleWrap);

    const repoPill = createEl(
      'span',
      'shrink-0 text-[11px] font-mono text-gh-muted bg-gh-bg border border-gh-border px-2.5 py-1 rounded-lg',
      `${owner}/${repoName} (${baseBranch})`,
    );
    header.appendChild(repoPill);
    card.appendChild(header);

    // Summary (liste à puces)
    const summaryBlock = createEl('div', 'space-y-1.5');
    summaryBlock.appendChild(createEl('h4', 'text-xs font-semibold text-gh-text', 'Résumé des changements'));
    if (patch.summary && patch.summary.length > 0) {
      const ul = createEl('ul', 'list-disc list-inside space-y-1 text-xs text-gh-muted bg-gh-bg border border-gh-border rounded-xl p-3');
      for (const line of patch.summary) {
        ul.appendChild(createEl('li', 'text-gh-text/90 leading-relaxed', line));
      }
      summaryBlock.appendChild(ul);
    } else {
      summaryBlock.appendChild(createEl('p', 'text-xs text-gh-muted italic', 'Aucun résumé fourni.'));
    }
    card.appendChild(summaryBlock);

    // Risks (alerte visuelle sobre)
    if (patch.risks && patch.risks.length > 0) {
      const riskBox = createEl('div', 'rounded-xl border border-amber-500/40 bg-amber-500/10 p-3 space-y-1.5');
      riskBox.appendChild(createEl('h4', 'text-xs font-semibold text-amber-300', 'Risques signalés'));
      const ul = createEl('ul', 'list-disc list-inside space-y-1 text-xs text-amber-200/90');
      for (const risk of patch.risks) {
        ul.appendChild(createEl('li', 'leading-relaxed', risk));
      }
      riskBox.appendChild(ul);
      card.appendChild(riskBox);
    }

    // Tests à exécuter
    if (patch.tests_to_run && patch.tests_to_run.length > 0) {
      const testsBox = createEl('div', 'space-y-1.5');
      testsBox.appendChild(createEl('h4', 'text-xs font-semibold text-gh-text', 'Tests / vérifications à exécuter'));
      const ul = createEl('ul', 'space-y-1');
      for (const cmd of patch.tests_to_run) {
        const li = createEl('li', 'font-mono text-[11px] text-gh-text bg-gh-bg border border-gh-border rounded-lg px-3 py-1.5 break-all', cmd);
        ul.appendChild(li);
      }
      testsBox.appendChild(ul);
      card.appendChild(testsBox);
    }

    // Liste des fichiers impactés + contenu repliable
    const filesSection = createEl('div', 'space-y-2');
    filesSection.appendChild(
      createEl('h4', 'text-xs font-semibold text-gh-text', `Fichiers impactés (${patch.changes.length})`),
    );

    const fileList = createEl('div', 'space-y-2');
    for (const change of patch.changes) {
      const isDelete = change.action === 'delete';
      const isOpen = state.openPaths.has(change.path);
      const itemWrap = createEl('div', 'rounded-xl border border-gh-border bg-gh-bg overflow-hidden');

      const rowBtn = createEl(
        'button',
        'w-full flex items-center justify-between gap-2 px-3 py-2.5 text-left hover:bg-gh-subtle/60 transition',
      );
      rowBtn.type = 'button';

      const left = createEl('div', 'flex items-center gap-2 min-w-0');
      const badgeClass = isDelete
        ? 'shrink-0 text-[10px] font-mono font-semibold px-1.5 py-0.5 rounded bg-red-500/20 text-red-300 border border-red-500/30'
        : 'shrink-0 text-[10px] font-mono font-semibold px-1.5 py-0.5 rounded bg-emerald-500/20 text-emerald-300 border border-emerald-500/30';
      left.appendChild(createEl('span', badgeClass, isDelete ? 'DELETE' : 'UPSERT'));
      left.appendChild(createEl('span', 'text-xs font-mono text-gh-text truncate', change.path));
      rowBtn.appendChild(left);

      const right = createEl('div', 'flex items-center gap-2 shrink-0 text-[10px] font-mono text-gh-muted');
      if (change.expected_sha) {
        right.appendChild(createEl('span', 'hidden sm:inline', `sha:${change.expected_sha.slice(0, 7)}`));
      }
      if (!isDelete) {
        right.appendChild(createEl('span', '', formatBytes(change.content)));
      }
      right.appendChild(createEl('span', 'text-gh-text', isOpen ? '▾' : '▸'));
      rowBtn.appendChild(right);

      rowBtn.addEventListener('click', () => {
        if (state.openPaths.has(change.path)) {
          state.openPaths.delete(change.path);
        } else {
          state.openPaths.add(change.path);
        }
        render();
      });

      itemWrap.appendChild(rowBtn);

      if (isOpen) {
        const previewBody = createEl('div', 'border-t border-gh-border bg-gh-canvas/70 p-3');
        if (isDelete) {
          previewBody.appendChild(
            createEl('p', 'text-xs text-red-300 font-mono', 'Ce fichier sera supprimé du dépôt dans le commit atomique.'),
          );
        } else {
          const pre = createEl('pre', 'text-[11px] font-mono text-gh-text overflow-x-auto max-h-72 overflow-y-auto custom-scroll whitespace-pre');
          const code = createEl('code', '', change.content ?? '');
          pre.appendChild(code);
          previewBody.appendChild(pre);
        }
        itemWrap.appendChild(previewBody);
      }

      fileList.appendChild(itemWrap);
    }
    filesSection.appendChild(fileList);
    card.appendChild(filesSection);

    // Zone branche cible & bouton unique de commit atomique
    const actionWrap = createEl('div', 'pt-3 border-t border-gh-border space-y-3');

    const branchField = createEl('div', 'space-y-1.5');
    const branchLabel = createEl('label', 'block text-xs font-medium text-gh-muted', 'Branche cible (nouvelle ou dédiée, jamais main directement)');
    branchLabel.htmlFor = 'hermesTargetBranchInput';
    const branchInput = createEl(
      'input',
      'w-full bg-gh-bg border border-gh-border rounded-xl px-3 py-2 text-xs sm:text-sm font-mono text-gh-text focus:outline-none focus:ring-2 focus:ring-indigo-500/60',
    );
    branchInput.id = 'hermesTargetBranchInput';
    branchInput.type = 'text';
    branchInput.value = state.targetBranch;
    branchInput.placeholder = 'hermes/mon-patch';
    branchInput.disabled = state.isCommitting;
    branchInput.addEventListener('input', () => {
      state.targetBranch = branchInput.value.trim();
    });
    branchField.appendChild(branchLabel);
    branchField.appendChild(branchInput);
    actionWrap.appendChild(branchField);

    // Erreur éventuelle
    if (state.lastError) {
      const errBox = createEl('div', 'rounded-xl border border-gh-red/50 bg-red-950/60 px-3 py-2.5 text-xs text-red-200 whitespace-pre-wrap break-words', state.lastError);
      actionWrap.appendChild(errBox);
    }

    // Succès + liens directs vers commit et branche
    if (state.lastResult) {
      const branchUrl = `https://github.com/${encodeURIComponent(owner)}/${encodeURIComponent(repoName)}/tree/${encodeBranchUrlPath(state.lastResult.branch)}`;
      const okBox = createEl('div', 'rounded-xl border border-emerald-500/40 bg-emerald-950/50 p-3 space-y-2');
      okBox.appendChild(
        createEl(
          'p',
          'text-xs font-semibold text-emerald-300',
          `Commit atomique créé (${state.lastResult.commitSha.slice(0, 7)}) sur ${state.lastResult.branch}`,
        ),
      );
      const links = createEl('div', 'flex flex-wrap gap-3 text-xs font-medium');
      const commitLink = createEl('a', 'text-gh-blue hover:underline', 'Voir le commit →');
      commitLink.href = state.lastResult.commitUrl;
      commitLink.target = '_blank';
      commitLink.rel = 'noopener noreferrer';
      const branchLink = createEl('a', 'text-emerald-300 hover:underline', 'Voir la branche →');
      branchLink.href = branchUrl;
      branchLink.target = '_blank';
      branchLink.rel = 'noopener noreferrer';
      links.appendChild(commitLink);
      links.appendChild(branchLink);
      okBox.appendChild(links);
      actionWrap.appendChild(okBox);
    }

    const commitBtn = createEl(
      'button',
      'w-full inline-flex items-center justify-center gap-2 bg-gh-green hover:bg-gh-greenHover disabled:opacity-60 disabled:cursor-not-allowed text-white text-sm font-semibold px-5 py-3 rounded-xl transition shadow-md active:scale-[0.99]',
      state.isCommitting ? 'Commit atomique en cours...' : 'Valider & Commit',
    );
    commitBtn.type = 'button';
    commitBtn.disabled = state.isCommitting;

    commitBtn.addEventListener('click', async () => {
      if (state.isCommitting) return;
      state.lastError = '';
      state.lastResult = null;

      const token = getToken();
      if (!token) {
        state.lastError = 'Connectez-vous d’abord à GitHub dans l’onglet API.';
        render();
        return;
      }

      const target = branchInput.value.trim();
      state.targetBranch = target;
      state.isCommitting = true;
      render();

      try {
        const result = await applyAtomicPatchToGitHub({
          owner: patch.repo.owner,
          repo: patch.repo.name,
          baseBranch: patch.repo.base_branch,
          targetBranch: target,
          commitMessage: patch.commit_message,
          changes: patch.changes,
          baseShaMap: state.baseShaMap,
          token,
        });
        state.lastResult = result;
        if (typeof options.onCommitSuccess === 'function') {
          options.onCommitSuccess(result);
        }
      } catch (err) {
        const message = err instanceof Error ? err.message : String(err);
        state.lastError = message;
        if (typeof options.onCommitError === 'function') {
          options.onCommitError(err instanceof Error ? err : new Error(message));
        }
      } finally {
        state.isCommitting = false;
        render();
      }
    });

    actionWrap.appendChild(commitBtn);
    card.appendChild(actionWrap);
    container.appendChild(card);
  }

  render();

  return {
    setPatch(patch, baseShaMap = {}) {
      state.patch = patch || null;
      state.baseShaMap = baseShaMap && typeof baseShaMap === 'object' ? { ...baseShaMap } : {};
      state.lastError = '';
      state.lastResult = null;
      state.openPaths.clear();
      const suggested = patch?.repo?.target_branch;
      if (suggested && /^hermes\//i.test(suggested)) {
        state.targetBranch = suggested;
      } else if (patch) {
        state.targetBranch = suggestTargetBranch(patch.commit_message);
      } else {
        state.targetBranch = '';
      }
      render();
    },
    clear() {
      state.patch = null;
      state.baseShaMap = {};
      state.lastError = '';
      state.lastResult = null;
      state.openPaths.clear();
      state.targetBranch = '';
      render();
    },
    getState() {
      return {
        hasPatch: Boolean(state.patch),
        targetBranch: state.targetBranch,
        isCommitting: state.isCommitting,
        lastResult: state.lastResult,
      };
    },
  };
}
