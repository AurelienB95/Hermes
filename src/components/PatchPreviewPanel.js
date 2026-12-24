/**
 * Carte de prévisualisation dry-run et validation d'un patch atomique Hermès.
 */

import { executeAtomicCommit } from '../services/githubAtomicCommit.js';

const el = (tag, className = '', text = null) => {
  const n = document.createElement(tag);
  if (className) n.className = className;
  if (text !== null) n.textContent = text;
  return n;
};

export function mountPatchPreviewPanel(container, options = {}) {
  let currentPatch = null;
  let currentShaMap = {};
  let isCommitting = false;
  let statusError = '';
  let lastResult = null;

  function render() {
    container.innerHTML = '';
    if (!currentPatch && !statusError && !lastResult) return;

    const card = el('section', 'bg-gh-canvas border border-indigo-500/40 rounded-2xl p-4 sm:p-5 shadow-lg space-y-3.5');
    const header = el('div', 'flex flex-wrap items-center justify-between gap-2');
    header.append(
      el('h3', 'text-sm font-semibold text-white', 'Prévisualisation du patch (dry-run)'),
      el('span', 'text-[10px] font-mono text-indigo-300 bg-indigo-500/15 border border-indigo-500/30 px-2 py-0.5 rounded-full', `${currentPatch?.changes?.length || 0} modification(s)`),
    );
    card.append(header);

    if (currentPatch) {
      const meta = el('div', 'rounded-xl bg-gh-bg border border-gh-border p-3 text-xs space-y-1');
      meta.append(
        el('p', 'font-mono text-gh-text', `Cible : ${currentPatch.repo.owner}/${currentPatch.repo.name} (${currentPatch.repo.base_branch} -> ${currentPatch.repo.target_branch})`),
        el('p', 'text-white font-medium', `Message : ${currentPatch.commit_message}`),
      );
      card.append(meta);

      const list = el('ul', 'space-y-1.5 max-h-56 overflow-y-auto custom-scroll pr-1');
      for (const ch of currentPatch.changes || []) {
        const row = el('li', 'flex items-center justify-between gap-2 bg-gh-bg border border-gh-border rounded-lg px-3 py-2 text-xs');
        const left = el('div', 'flex items-center gap-2 min-w-0');
        const badgeCls = ch.action === 'delete'
          ? 'text-[10px] font-mono px-1.5 py-0.5 rounded bg-red-500/20 text-red-300'
          : 'text-[10px] font-mono px-1.5 py-0.5 rounded bg-emerald-500/20 text-emerald-300';
        left.append(el('span', badgeCls, ch.action.toUpperCase()), el('span', 'font-mono text-gh-text truncate', ch.path));
        const right = el('span', 'shrink-0 text-[10px] font-mono text-gh-muted', ch.expected_sha ? `sha:${ch.expected_sha.slice(0, 7)}` : 'nouveau');
        row.append(left, right);
        list.append(row);
      }
      card.append(list);

      if (Array.isArray(currentPatch.summary) && currentPatch.summary.length) {
        const sumBox = el('div', 'rounded-xl bg-gh-bg/70 border border-gh-border/80 p-3 text-xs space-y-1');
        sumBox.append(el('p', 'font-semibold text-gh-muted', 'Résumé'));
        for (const s of currentPatch.summary) sumBox.append(el('p', 'text-gh-text', `- ${s}`));
        card.append(sumBox);
      }

      if (Array.isArray(currentPatch.risks) && currentPatch.risks.length) {
        const riskBox = el('div', 'rounded-xl bg-amber-500/10 border border-amber-500/30 p-3 text-xs space-y-1');
        riskBox.append(el('p', 'font-semibold text-amber-200', 'Points de vigilance'));
        for (const r of currentPatch.risks) riskBox.append(el('p', 'text-amber-100', `- ${r}`));
        card.append(riskBox);
      }
    }

    if (statusError) {
      card.append(el('p', 'rounded-xl border border-gh-red/50 bg-red-950/60 px-3 py-2.5 text-xs text-red-200 whitespace-pre-wrap', statusError));
    }

    if (lastResult) {
      const okBox = el('div', 'rounded-xl border border-emerald-500/40 bg-emerald-950/40 px-3 py-2.5 text-xs text-emerald-200 space-y-1');
      okBox.append(el('p', 'font-semibold', `Commit poussé sur ${lastResult.branch} (${lastResult.commitSha.slice(0, 7)})`));
      if (lastResult.commitUrl) {
        const link = el('a', 'inline-block text-indigo-300 hover:underline font-mono', 'Voir le commit sur GitHub ->');
        link.href = lastResult.commitUrl;
        link.target = '_blank';
        link.rel = 'noopener noreferrer';
        okBox.append(link);
      }
      card.append(okBox);
    }

    if (currentPatch) {
      const actions = el('div', 'flex flex-wrap items-center gap-2 pt-1');
      const commitBtn = el('button', 'bg-gh-green hover:bg-gh-greenHover disabled:opacity-60 text-white text-xs font-semibold px-4 py-2.5 rounded-xl transition', isCommitting ? 'Commit en cours...' : 'Valider & Commit');
      commitBtn.type = 'button';
      commitBtn.disabled = isCommitting;
      commitBtn.onclick = async () => {
        statusError = '';
        const token = options.getToken?.() || '';
        if (!token) {
          statusError = 'Token GitHub manquant : ouvrez l’onglet Paramètres pour le renseigner.';
          render();
          return;
        }
        isCommitting = true;
        render();
        try {
          const res = await executeAtomicCommit({ token, patch: currentPatch, baseShaMap: currentShaMap });
          lastResult = res;
          currentPatch = null;
          options.onCommitSuccess?.(res);
        } catch (err) {
          statusError = err instanceof Error ? err.message : String(err);
          options.onCommitError?.(err);
        } finally {
          isCommitting = false;
          render();
        }
      };

      const clearBtn = el('button', 'bg-gh-subtle hover:bg-gh-border text-gh-muted hover:text-white border border-gh-border text-xs font-medium px-3 py-2.5 rounded-xl transition', 'Ignorer');
      clearBtn.type = 'button';
      clearBtn.disabled = isCommitting;
      clearBtn.onclick = () => { currentPatch = null; statusError = ''; render(); };
      actions.append(commitBtn, clearBtn);
      card.append(actions);
    }

    container.append(card);
  }

  return {
    setPatch(patch, shaMap = {}) { currentPatch = patch; currentShaMap = shaMap || {}; statusError = ''; lastResult = null; render(); },
    clear() { currentPatch = null; statusError = ''; lastResult = null; render(); },
  };
}