import {
  clearChangeLog,
  computePendingDiff,
  formatTimeClock,
  getChangeLog,
  getLastChangeEntry,
} from '../core/changeLog';
import {
  getActiveCloudTrack,
  getCloudBaselineSnapshot,
  isCloudTrackDirty,
  parseTagsInput,
} from '../core/cloudTracks';
import { serializeState, state } from '../core/state';
import { mountInteractiveDiff, renderProjectDiffHtml } from './diffView';
import { showToast } from './toast';

type ChangesTab = 'unsaved' | 'last' | 'log';

export interface SaveReviewPayload {
  mode: 'create' | 'update';
  title: string;
  tags: string[];
  note: string;
}

export interface SaveReviewCallbacks {
  onConfirmSave: (payload: SaveReviewPayload) => Promise<void>;
  onOpenSaveReview?: () => void;
  onDiscardChanges?: () => Promise<void>;
}

let activeChangesTab: ChangesTab = 'unsaved';
let saveReviewCallbacks: SaveReviewCallbacks | null = null;
let saveReviewSubmitting = false;
let confirmingChangesDiscard = false;
let currentReviewSuggestedNote = '';
let currentReviewHasProjectChanges = true;
let expandedLogIds = new Set<string>();
let viewingVersionGetter: () => number | null = () => null;

function esc(text: string): string {
  return text
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

export function setViewingVersionGetter(fn: () => number | null): void {
  viewingVersionGetter = fn;
}

export function isChangesModalOpen(): boolean {
  const el = document.getElementById('changes-modal');
  return Boolean(el && !el.classList.contains('hidden'));
}

export function isSaveReviewModalOpen(): boolean {
  const el = document.getElementById('save-review-modal');
  return Boolean(el && !el.classList.contains('hidden'));
}

export function hasPendingDiscardableChanges(): boolean {
  if (!isCloudTrackDirty()) return false;
  const baseline = getCloudBaselineSnapshot();
  const active = getActiveCloudTrack();
  if (baseline === null) return Boolean(active);
  const diff = computePendingDiff(baseline, serializeState(state));
  return Boolean(diff && !diff.isEmpty);
}

export function updateLiveChangesUI(): void {
  const active = getActiveCloudTrack();
  const dirty = isCloudTrackDirty();
  const baseline = getCloudBaselineSnapshot();
  const missingBaseline = Boolean(active && baseline === null);
  const curSnap = serializeState(state);
  const diff = missingBaseline ? null : computePendingDiff(baseline, curSnap);
  const lastEntry = getLastChangeEntry();
  const viewingVer = viewingVersionGetter();

  // Score info strip live pill
  const pillBtn = document.getElementById('btn-live-changes');
  const dot = document.getElementById('live-changes-dot');
  const label = document.getElementById('live-changes-label');
  if (pillBtn && dot && label) {
    if (dirty && missingBaseline) {
      pillBtn.className = 'changes-live-pill has-changes';
      dot.className = 'w-1.5 h-1.5 rounded-full unsaved-dot shrink-0';
      label.textContent = 'Unsaved (reloaded)';
      pillBtn.title = 'Unsaved changes exist from before reload. Reopen from History to compare, or review before saving.';
    } else if (dirty && diff && !diff.isEmpty) {
      pillBtn.className = 'changes-live-pill has-changes';
      dot.className = 'w-1.5 h-1.5 rounded-full unsaved-dot shrink-0';
      const shortCount = `${diff.totalChangeCount} change${diff.totalChangeCount === 1 ? '' : 's'}`;
      const headline = diff.headline.length > 34 ? `${diff.headline.slice(0, 33)}…` : diff.headline;
      label.textContent = headline || shortCount;
      pillBtn.title = `Unsaved changes: ${diff.headline}${lastEntry ? `\nLast edit: ${lastEntry.summary}` : ''}\nClick to inspect exact diff.`;
    } else if (lastEntry && !dirty) {
      pillBtn.className = 'changes-live-pill is-clean';
      dot.className = 'w-1.5 h-1.5 rounded-full bg-[#4FA88B] shrink-0';
      label.textContent = active ? `Synced · v${viewingVer ?? active.latestVersion}` : 'No unsaved changes';
      pillBtn.title = `All changes saved. Last edit: ${lastEntry.summary}. Click to view log.`;
    } else {
      pillBtn.className = 'changes-live-pill is-clean';
      dot.className = 'w-1.5 h-1.5 rounded-full bg-[#4FA88B] shrink-0';
      label.textContent = active ? `Synced · v${viewingVer ?? active.latestVersion}` : 'No changes';
      pillBtn.title = 'Click to inspect changes and session edit log.';
    }
  }

  // Sidebar live summary row
  const sbBtn = document.getElementById('btn-sidebar-changes');
  const sbText = document.getElementById('sidebar-changes-text');
  if (sbBtn && sbText) {
    if (dirty && diff && !diff.isEmpty) {
      sbBtn.className =
        'w-full flex items-center justify-between gap-1.5 px-2 py-1 rounded-[3px] bg-[#241D11] hover:bg-[#2F2515] border border-[#664C22] text-[10px] font-mono-tech text-[#FFD584] cursor-pointer transition-colors';
      sbText.textContent = diff.headline;
      sbBtn.title = `Unsaved changes: ${diff.headline}`;
    } else {
      sbBtn.className =
        'w-full flex items-center justify-between gap-1.5 px-2 py-1 rounded-[3px] bg-[#14171D] hover:bg-[#1C222B] border border-[#2A313E] text-[10px] font-mono-tech text-[#9A958B] cursor-pointer transition-colors';
      sbText.textContent = active ? `No changes since v${viewingVer ?? active.latestVersion}` : 'No changes yet';
      sbBtn.title = 'Inspect exact bar, note, and setting changes';
    }
  }

  // Library modal inline save preview summary (only shown when dirty to avoid clutter)
  const libPreviewBtn = document.getElementById('btn-lib-preview-diff');
  const libSummary = document.getElementById('lib-save-diff-summary');
  const canShowDiff = dirty && (missingBaseline || Boolean(diff && !diff.isEmpty));
  if (libPreviewBtn) libPreviewBtn.classList.toggle('hidden', !canShowDiff);
  if (libSummary) {
    if (dirty && missingBaseline) {
      libSummary.textContent = 'View changes';
    } else if (dirty && diff && !diff.isEmpty) {
      libSummary.textContent = `${diff.headline} · View`;
    } else {
      libSummary.textContent = '';
    }
  }

  // Change tracker modal save & discard buttons
  if (!dirty) confirmingChangesDiscard = false;
  syncChangesDiscardUI();
  syncChangesSaveUI();
}

function syncChangesSaveUI(): void {
  const active = getActiveCloudTrack();
  const dirty = isCloudTrackDirty();
  const viewingVer = viewingVersionGetter();
  const canSave = !active || dirty || viewingVer !== null;
  const saveBtn = document.getElementById('btn-chg-review-save') as HTMLButtonElement | null;
  if (saveBtn) {
    saveBtn.disabled = !canSave;
    saveBtn.classList.toggle('primary-active', canSave);
    saveBtn.title = canSave ? 'Review changes and save to MongoDB' : 'No unsaved changes to save';
  }
}

function syncChangesDiscardUI(): void {
  const canDiscard = hasPendingDiscardableChanges();
  if (!canDiscard) confirmingChangesDiscard = false;
  const btn = document.getElementById('btn-chg-discard') as HTMLButtonElement | null;
  const confirm = document.getElementById('chg-discard-confirm');
  if (btn) {
    btn.classList.toggle('hidden', !canDiscard || confirmingChangesDiscard);
    btn.disabled = !canDiscard;
    btn.setAttribute('aria-disabled', String(!canDiscard));
    btn.classList.toggle('text-[#F2B3A4]', canDiscard);
    btn.classList.toggle('border-[#5C2A21]/80', canDiscard);
    btn.classList.toggle('hover:border-[#E05A3A]/70', canDiscard);
    btn.classList.toggle('hover:bg-[#341B16]', canDiscard);
    btn.title = canDiscard
      ? 'Revert all unsaved changes back to the last saved state (Ctrl+Z undoes this)'
      : 'No unsaved changes to discard';
  }
  if (confirm) confirm.classList.toggle('hidden', !canDiscard || !confirmingChangesDiscard);
}

function syncSaveReviewConfirmUI(): void {
  const confirmBtn = document.getElementById('btn-sr-confirm') as HTMLButtonElement | null;
  if (!confirmBtn) return;
  const mode = confirmBtn.dataset.saveMode === 'update' ? 'update' : 'create';
  const active = getActiveCloudTrack();
  const titleInp = document.getElementById('sr-title') as HTMLInputElement | null;
  const tagsInp = document.getElementById('sr-tags') as HTMLInputElement | null;
  let metaChanged = false;
  if (mode === 'update' && active) {
    const nextTitle = (titleInp?.value ?? '').trim();
    const nextTags = parseTagsInput(tagsInp?.value ?? '').join(',');
    const prevTags = (active.tags ?? []).join(',');
    metaChanged = (nextTitle.length > 0 && nextTitle !== active.title) || nextTags !== prevTags;
  }
  const canSave = mode === 'create' || !active || currentReviewHasProjectChanges || viewingVersionGetter() !== null || metaChanged;
  confirmBtn.disabled = saveReviewSubmitting || !canSave;
  confirmBtn.classList.toggle('primary-active', canSave);
  confirmBtn.title = canSave ? '' : 'No changes to save';
}

function syncChangesTabs(): void {
  const tabs: Array<[ChangesTab, string, string]> = [
    ['unsaved', 'chg-tab-unsaved', 'chg-panel-unsaved'],
    ['last', 'chg-tab-last', 'chg-panel-last'],
    ['log', 'chg-tab-log', 'chg-panel-log'],
  ];
  for (const [id, btnId, panelId] of tabs) {
    const isActive = activeChangesTab === id;
    const btn = document.getElementById(btnId);
    const panel = document.getElementById(panelId);
    panel?.classList.toggle('hidden', !isActive);
    if (btn) {
      btn.className = `px-2.5 py-1 text-[11.5px] font-semibold rounded-[3px] cursor-pointer ${
        isActive ? 'bg-[#E8E4DA] text-[#141517]' : 'text-[#A6A196] hover:text-[#E8E4DA]'
      }`;
    }
  }
}

function renderChangesModalContent(): void {
  const active = getActiveCloudTrack();
  const viewingVer = viewingVersionGetter();
  const baseline = getCloudBaselineSnapshot();
  const curSnap = serializeState(state);
  const unsavedPanel = document.getElementById('chg-panel-unsaved');
  const lastPanel = document.getElementById('chg-panel-last');
  const logPanel = document.getElementById('chg-panel-log');
  const footerHint = document.getElementById('chg-footer-hint');

  const log = getChangeLog();
  if (footerHint) {
    footerHint.textContent = `${log.length} edit${log.length === 1 ? '' : 's'} tracked this session`;
  }

  if (unsavedPanel) {
    if (active && baseline === null) {
      unsavedPanel.innerHTML = `<div class="diff-empty">This tab was reloaded with unsaved changes — the exact previous snapshot isn't in memory. Open the track's <strong>History</strong> and compare against <strong>Current Draft</strong> to inspect every difference.</div>`;
    } else {
      const diff = computePendingDiff(baseline, curSnap);
      if (!diff || diff.isEmpty) {
        unsavedPanel.innerHTML = `<div class="diff-empty">No unsaved changes${
          active ? ` since v${viewingVer ?? active.latestVersion} of "${esc(active.title)}"` : ' yet'
        }.</div>`;
      } else {
        mountInteractiveDiff(unsavedPanel, diff, {
          showFilters: true,
          fromLabel: active ? `v${viewingVer ?? active.latestVersion}` : 'Baseline',
          toLabel: 'Current Draft',
        });
      }
    }
  }

  if (lastPanel) {
    const last = getLastChangeEntry();
    if (!last) {
      lastPanel.innerHTML = `<div class="diff-empty">Make any edit (add a bar, change a note, tweak BPM or synth) to see it here.</div>`;
    } else {
      const wrap = document.createElement('div');
      wrap.className = 'flex flex-col gap-2';
      const meta = document.createElement('div');
      meta.className = 'flex items-center justify-between gap-2 text-[11px] font-mono-tech text-[#9A958B] px-1';
      meta.innerHTML = `<span>${esc(last.label ? `Action: ${last.label}` : 'Most recent edit')}</span><span>${esc(formatTimeClock(last.timestamp))}</span>`;
      const body = document.createElement('div');
      mountInteractiveDiff(body, last.diff, { showFilters: true, fromLabel: 'Before Edit', toLabel: 'After Edit' });
      wrap.appendChild(meta);
      wrap.appendChild(body);
      lastPanel.innerHTML = '';
      lastPanel.appendChild(wrap);
    }
  }

  if (logPanel) {
    if (!log.length) {
      logPanel.innerHTML = `<div class="diff-empty">No edits logged yet in this session.</div>`;
    } else {
      logPanel.innerHTML = log
        .map((entry) => {
          const isExp = expandedLogIds.has(entry.id);
          return `
            <div class="changelog-entry" data-log-id="${esc(entry.id)}">
              <div class="changelog-entry-header">
                <div class="flex items-center gap-2 min-w-0">
                  <span class="font-mono-tech text-[10px] text-[#78746C] shrink-0">${esc(formatTimeClock(entry.timestamp))}</span>
                  ${entry.label ? `<span class="diff-chip is-info shrink-0">${esc(entry.label)}</span>` : ''}
                  <span class="text-[11.5px] font-mono-tech text-[#E8E4DA] truncate">${esc(entry.summary)}</span>
                </div>
                <span class="text-[10px] font-mono-tech text-[#8AC4F7] shrink-0">${isExp ? 'Hide ▴' : 'Details ▾'}</span>
              </div>
              ${isExp ? `<div class="changelog-entry-body">${renderProjectDiffHtml(entry.diff, { compact: true, maxNotesPerTrack: 20 })}</div>` : ''}
            </div>
          `;
        })
        .join('');

      logPanel.querySelectorAll<HTMLElement>('.changelog-entry-header').forEach((hdr) => {
        hdr.addEventListener('click', () => {
          const id = hdr.closest<HTMLElement>('.changelog-entry')?.dataset.logId;
          if (!id) return;
          if (expandedLogIds.has(id)) expandedLogIds.delete(id);
          else expandedLogIds.add(id);
          renderChangesModalContent();
        });
      });
    }
  }
}

export function openChangesModal(tab: ChangesTab = 'unsaved'): void {
  const modal = document.getElementById('changes-modal');
  if (!modal) return;
  activeChangesTab = tab;
  confirmingChangesDiscard = false;
  syncChangesTabs();
  syncChangesDiscardUI();
  syncChangesSaveUI();
  renderChangesModalContent();
  modal.classList.remove('hidden');
}

export function closeChangesModal(): void {
  confirmingChangesDiscard = false;
  syncChangesDiscardUI();
  document.getElementById('changes-modal')?.classList.add('hidden');
}

export interface OpenSaveReviewOptions {
  mode: 'create' | 'update';
  title?: string;
  tags?: string[];
  note?: string;
}

export function openSaveReviewModal(options: OpenSaveReviewOptions): void {
  const modal = document.getElementById('save-review-modal');
  if (!modal) return;
  const active = getActiveCloudTrack();
  const viewingVer = viewingVersionGetter();
  const effectiveMode: 'create' | 'update' = options.mode === 'update' && active ? 'update' : 'create';
  const curSnap = serializeState(state);
  const baseline = effectiveMode === 'update' ? getCloudBaselineSnapshot() : null;
  const missingBaseline = Boolean(effectiveMode === 'update' && active && baseline === null);
  const diff = missingBaseline ? null : computePendingDiff(baseline, curSnap);

  currentReviewSuggestedNote = diff?.suggestedNote ?? '';
  currentReviewHasProjectChanges = missingBaseline || Boolean(diff && !diff.isEmpty);

  const flowEl = document.getElementById('sr-version-flow');
  const subEl = document.getElementById('sr-subtitle');
  const titleInp = document.getElementById('sr-title') as HTMLInputElement | null;
  const tagsInp = document.getElementById('sr-tags') as HTMLInputElement | null;
  const noteInp = document.getElementById('sr-note') as HTMLInputElement | null;
  const confirmBtn = document.getElementById('btn-sr-confirm') as HTMLButtonElement | null;
  const copyBtn = document.getElementById('btn-sr-save-copy') as HTMLButtonElement | null;
  const diffContainer = document.getElementById('sr-diff-container');

  if (flowEl) {
    flowEl.textContent =
      effectiveMode === 'update' && active
        ? `v${viewingVer ?? active.latestVersion} → v${active.latestVersion + 1}`
        : 'New Track · v1';
  }
  if (subEl) {
    if (effectiveMode === 'update' && active) {
      subEl.textContent =
        diff && !diff.isEmpty
          ? `Review every change before creating v${active.latestVersion + 1} (v${active.latestVersion} stays in History).`
          : `No changes detected since v${viewingVer ?? active.latestVersion} — saving will store a duplicate snapshot.`;
    } else {
      subEl.textContent = 'Review your initial composition snapshot before saving v1 to MongoDB.';
    }
  }
  if (titleInp) titleInp.value = options.title ?? active?.title ?? state.metadata.title ?? 'Untitled Composition';
  if (tagsInp) tagsInp.value = (options.tags ?? active?.tags ?? []).join(', ');
  if (noteInp) noteInp.value = options.note ?? '';
  if (confirmBtn) {
    confirmBtn.textContent =
      effectiveMode === 'update' && active
        ? `Confirm & Save v${active.latestVersion + 1}`
        : 'Confirm & Save v1';
    confirmBtn.dataset.saveMode = effectiveMode;
  }
  syncSaveReviewConfirmUI();
  if (copyBtn) {
    copyBtn.classList.toggle('hidden', !(effectiveMode === 'update' && active));
    copyBtn.disabled = false;
  }

  if (diffContainer) {
    if (missingBaseline) {
      diffContainer.innerHTML = `<div class="diff-empty">Previous version snapshot isn't cached after reload — use <strong>History → Compare vs Current Draft</strong> for an exact diff, or confirm saving v${active ? active.latestVersion + 1 : 1}.</div>`;
    } else if (!diff) {
      diffContainer.innerHTML = `<div class="diff-empty">Could not compute diff.</div>`;
    } else {
      mountInteractiveDiff(diffContainer, diff, {
        showFilters: !diff.isEmpty,
        fromLabel: effectiveMode === 'update' && active ? `v${viewingVer ?? active.latestVersion}` : 'Empty',
        toLabel: effectiveMode === 'update' && active ? `New v${active.latestVersion + 1}` : 'New v1',
      });
    }
  }

  modal.classList.remove('hidden');
  noteInp?.focus();
}

export function closeSaveReviewModal(): void {
  if (saveReviewSubmitting) return;
  document.getElementById('save-review-modal')?.classList.add('hidden');
}

async function submitSaveReview(modeOverride?: 'create' | 'update'): Promise<void> {
  if (saveReviewSubmitting || !saveReviewCallbacks) return;
  const confirmBtn = document.getElementById('btn-sr-confirm') as HTMLButtonElement | null;
  const copyBtn = document.getElementById('btn-sr-save-copy') as HTMLButtonElement | null;
  const titleInp = document.getElementById('sr-title') as HTMLInputElement | null;
  const tagsInp = document.getElementById('sr-tags') as HTMLInputElement | null;
  const noteInp = document.getElementById('sr-note') as HTMLInputElement | null;

  const mode: 'create' | 'update' =
    modeOverride ?? (confirmBtn?.dataset.saveMode === 'update' ? 'update' : 'create');
  const title = (titleInp?.value ?? '').trim() || getActiveCloudTrack()?.title || state.metadata.title || 'Untitled Composition';
  const tags = parseTagsInput(tagsInp?.value ?? '');
  const note = (noteInp?.value ?? '').trim();

  saveReviewSubmitting = true;
  if (confirmBtn) confirmBtn.disabled = true;
  if (copyBtn) copyBtn.disabled = true;
  try {
    await saveReviewCallbacks.onConfirmSave({ mode, title, tags, note });
    saveReviewSubmitting = false;
    closeSaveReviewModal();
  } finally {
    saveReviewSubmitting = false;
    syncSaveReviewConfirmUI();
    if (copyBtn) copyBtn.disabled = false;
  }
}

export function bindChangeReviewEvents(callbacks: SaveReviewCallbacks): void {
  saveReviewCallbacks = callbacks;

  // Live change pills -> open Change Tracker Modal
  document.getElementById('btn-live-changes')?.addEventListener('click', () => {
    openChangesModal(isCloudTrackDirty() ? 'unsaved' : getLastChangeEntry() ? 'last' : 'unsaved');
  });
  document.getElementById('btn-sidebar-changes')?.addEventListener('click', () => {
    openChangesModal(isCloudTrackDirty() ? 'unsaved' : getLastChangeEntry() ? 'last' : 'unsaved');
  });
  document.getElementById('btn-lib-preview-diff')?.addEventListener('click', () => {
    openChangesModal('unsaved');
  });

  // Change Tracker Modal controls
  document.getElementById('btn-close-changes')?.addEventListener('click', closeChangesModal);
  document.getElementById('btn-chg-done')?.addEventListener('click', closeChangesModal);
  document.getElementById('changes-modal')?.addEventListener('click', (e) => {
    if (e.target === e.currentTarget) closeChangesModal();
  });
  document.getElementById('chg-tab-unsaved')?.addEventListener('click', () => {
    activeChangesTab = 'unsaved';
    syncChangesTabs();
    renderChangesModalContent();
  });
  document.getElementById('chg-tab-last')?.addEventListener('click', () => {
    activeChangesTab = 'last';
    syncChangesTabs();
    renderChangesModalContent();
  });
  document.getElementById('chg-tab-log')?.addEventListener('click', () => {
    activeChangesTab = 'log';
    syncChangesTabs();
    renderChangesModalContent();
  });
  document.getElementById('btn-chg-clear-log')?.addEventListener('click', () => {
    clearChangeLog();
    expandedLogIds.clear();
    renderChangesModalContent();
    updateLiveChangesUI();
    showToast('Cleared session edit log.');
  });
  document.getElementById('btn-chg-review-save')?.addEventListener('click', () => {
    closeChangesModal();
    callbacks.onOpenSaveReview?.();
  });
  document.getElementById('btn-chg-discard')?.addEventListener('click', () => {
    if (!hasPendingDiscardableChanges()) {
      confirmingChangesDiscard = false;
      syncChangesDiscardUI();
      return;
    }
    confirmingChangesDiscard = true;
    syncChangesDiscardUI();
  });
  document.getElementById('btn-chg-discard-no')?.addEventListener('click', () => {
    confirmingChangesDiscard = false;
    syncChangesDiscardUI();
  });
  document.getElementById('btn-chg-discard-yes')?.addEventListener('click', () => {
    const canDiscard = hasPendingDiscardableChanges();
    confirmingChangesDiscard = false;
    syncChangesDiscardUI();
    if (!canDiscard) return;
    void callbacks.onDiscardChanges?.().then(() => {
      if (isChangesModalOpen()) renderChangesModalContent();
    });
  });

  // Pre-Save Review Modal controls
  document.getElementById('btn-close-save-review')?.addEventListener('click', closeSaveReviewModal);
  document.getElementById('btn-sr-cancel')?.addEventListener('click', closeSaveReviewModal);
  document.getElementById('save-review-modal')?.addEventListener('click', (e) => {
    if (e.target === e.currentTarget) closeSaveReviewModal();
  });
  document.getElementById('btn-sr-auto-note')?.addEventListener('click', () => {
    const noteInp = document.getElementById('sr-note') as HTMLInputElement | null;
    if (!noteInp) return;
    noteInp.value = currentReviewSuggestedNote || 'Updated composition';
    noteInp.focus();
  });
  document.getElementById('btn-sr-confirm')?.addEventListener('click', () => void submitSaveReview());
  document.getElementById('btn-sr-save-copy')?.addEventListener('click', () => void submitSaveReview('create'));
  document.getElementById('sr-title')?.addEventListener('input', syncSaveReviewConfirmUI);
  document.getElementById('sr-tags')?.addEventListener('input', syncSaveReviewConfirmUI);
  document.getElementById('sr-note')?.addEventListener('keydown', (e) => {
    if (e.key === 'Enter') {
      e.preventDefault();
      void submitSaveReview();
    }
  });

  updateLiveChangesUI();
}
