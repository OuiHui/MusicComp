import { audioEngine } from '../audio/engine';
import {
  CloudApiError,
  createCloudTrack,
  deleteCloudTrack,
  formatRelativeTime,
  getActiveCloudTrack,
  getCloudTrack,
  isCloudTrackDirty,
  listCloudTracks,
  parseTagsInput,
  renameCloudTrack,
  setActiveCloudTrack,
  updateCloudTrack,
  type CloudTrackSummary,
  type TrackSortOrder,
} from '../core/cloudTracks';
import {
  applySerializedProject,
  loadBlueprintIntoState,
  saveSnapshot,
  serializeState,
  state,
} from '../core/state';
import type { SerializedProject } from '../core/types';
import { showToast } from './toast';

let cachedTracks: CloudTrackSummary[] = [];
let currentQuery = '';
let currentSort: TrackSortOrder = 'updated';
let editingId: string | null = null;
let confirmingDeleteId: string | null = null;
let isBusy = false;
let searchDebounceTimer: number | undefined;
let modalOnChange: (() => void) | null = null;

function escapeHtml(text: string): string {
  return text
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function getSerializedProjectObject(): SerializedProject {
  return JSON.parse(serializeState(state)) as SerializedProject;
}

export function isTrackLibraryOpen(): boolean {
  const modal = document.getElementById('library-modal');
  return Boolean(modal && !modal.classList.contains('hidden'));
}

export function updateLibraryButtonUI(): void {
  const dot = document.getElementById('lib-status-dot');
  const btn = document.getElementById('btn-library');
  const active = getActiveCloudTrack();
  const dirty = isCloudTrackDirty();

  if (dot) {
    if (!active) {
      dot.className = 'w-2 h-2 rounded-full bg-[#5B606A]';
    } else if (dirty) {
      dot.className = 'w-2 h-2 rounded-full bg-[#E5A23A]';
    } else {
      dot.className = 'w-2 h-2 rounded-full bg-[#4FA88B]';
    }
  }
  if (btn) {
    if (!active) {
      btn.title = 'Cloud Track Library (MongoDB) — Save & open composed tracks';
    } else if (dirty) {
      btn.title = `"${active.title}" has unsaved changes (Ctrl+S to save)`;
    } else {
      btn.title = `Synced with MongoDB: "${active.title}"`;
    }
  }
}

function setStatusBanner(kind: 'loading' | 'ok' | 'error' | 'unconfigured', message: string): void {
  const el = document.getElementById('lib-status-banner');
  if (!el) return;
  const styles: Record<typeof kind, string> = {
    loading: 'bg-[#1B1D20] border-[#2C2F35] text-[#A6A196]',
    ok: 'bg-[#15221E] border-[#2E594A] text-[#A7DFC9]',
    error: 'bg-[#261715] border-[#5C2A21] text-[#F2B3A4]',
    unconfigured: 'bg-[#241E14] border-[#594422] text-[#EED097]',
  };
  el.className = `flex items-center justify-between gap-2 px-3 py-2 rounded-[4px] border text-[11.5px] ${styles[kind]}`;
  el.innerHTML = `<span class="min-w-0">${escapeHtml(message)}</span>${
    kind === 'error' || kind === 'unconfigured'
      ? '<button type="button" id="btn-lib-retry" class="hw-btn !min-h-[24px] !py-0.5 !px-2 text-[11px] shrink-0">Retry</button>'
      : ''
  }`;
  el.querySelector('#btn-lib-retry')?.addEventListener('click', () => {
    void refreshTrackList();
  });
}

function syncSaveFormFromState(): void {
  const active = getActiveCloudTrack();
  const titleInp = document.getElementById('lib-save-title') as HTMLInputElement | null;
  const tagsInp = document.getElementById('lib-save-tags') as HTMLInputElement | null;
  const updateBtn = document.getElementById('btn-lib-update-current') as HTMLButtonElement | null;
  const activeLbl = document.getElementById('lib-active-label');

  if (titleInp) titleInp.value = active?.title || state.metadata.title || 'Untitled Composition';
  if (tagsInp) tagsInp.value = (active?.tags ?? []).join(', ');
  if (updateBtn) {
    updateBtn.classList.toggle('hidden', !active);
    updateBtn.disabled = isBusy || !active;
  }
  if (activeLbl) {
    if (active) {
      const stateText = isCloudTrackDirty() ? 'unsaved edits' : 'synced';
      activeLbl.textContent = `Editing: "${active.title}" (${stateText})`;
      activeLbl.classList.remove('hidden');
    } else {
      activeLbl.textContent = 'Not yet saved to MongoDB';
      activeLbl.classList.remove('hidden');
    }
  }
}

function renderTrackList(): void {
  const listEl = document.getElementById('lib-track-list');
  if (!listEl) return;

  if (!cachedTracks.length) {
    listEl.innerHTML = `<div class="py-8 text-center text-[12px] text-[#8C8880]">${
      currentQuery.trim()
        ? 'No saved tracks match your search.'
        : 'No tracks saved yet. Name your composition above and click Save to Cloud.'
    }</div>`;
    return;
  }

  const activeId = getActiveCloudTrack()?.id ?? null;
  listEl.innerHTML = cachedTracks
    .map((tr) => {
      const isActive = tr.id === activeId;
      const isEditing = tr.id === editingId;
      const isConfirmingDel = tr.id === confirmingDeleteId;
      const rel = formatRelativeTime(tr.updatedAt);
      const tagChips = (tr.tags ?? [])
        .slice(0, 4)
        .map((t) => `<span class="px-1.5 py-0.5 rounded bg-[#23262C] text-[10px] text-[#B6B1A6]">${escapeHtml(t)}</span>`)
        .join('');

      if (isEditing) {
        return `
          <div class="lib-track-row p-2.5 rounded-[4px] border border-[#5A9BD4] bg-[#161B22] flex flex-wrap items-center gap-2" data-id="${escapeHtml(tr.id)}">
            <input type="text" class="lib-rename-input hw-select flex-1 min-w-[160px]" value="${escapeHtml(tr.title)}" maxlength="100" aria-label="New track title" />
            <input type="text" class="lib-rename-tags hw-select w-[150px]" value="${escapeHtml((tr.tags ?? []).join(', '))}" placeholder="tags (comma)" aria-label="Track tags" />
            <button type="button" class="hw-btn primary-active !min-h-[28px] !py-1 !px-2.5 text-[11px]" data-act="rename-save">Save</button>
            <button type="button" class="hw-btn !min-h-[28px] !py-1 !px-2 text-[11px]" data-act="rename-cancel">Cancel</button>
          </div>
        `;
      }

      return `
        <div class="lib-track-row p-2.5 rounded-[4px] border ${
          isActive ? 'border-[#4FA88B]/60 bg-[#151D1A]' : 'border-[#2C2F35] bg-[#141517]'
        } hover:border-[#454A55] flex flex-col sm:flex-row sm:items-center justify-between gap-2" data-id="${escapeHtml(tr.id)}">
          <div class="min-w-0 flex-1">
            <div class="flex items-center gap-2 min-w-0">
              <span class="font-medium text-[13px] text-[#E8E4DA] truncate">${escapeHtml(tr.title)}</span>
              ${
                isActive
                  ? '<span class="px-1.5 py-0.5 rounded text-[9.5px] font-mono-tech font-semibold uppercase bg-[#4FA88B]/20 text-[#86D9BC] shrink-0">Open</span>'
                  : ''
              }
            </div>
            <div class="flex flex-wrap items-center gap-x-2.5 gap-y-1 mt-1 text-[11px] font-mono-tech text-[#9A958B]">
              <span>${escapeHtml(tr.keyMode)}</span>
              <span>${tr.bpm} BPM</span>
              <span>${tr.totalBars} bar${tr.totalBars === 1 ? '' : 's'}</span>
              <span>${tr.trackCount} trk</span>
              ${rel ? `<span class="text-[#78746C]">${escapeHtml(rel)}</span>` : ''}
            </div>
            ${tagChips ? `<div class="flex flex-wrap gap-1 mt-1.5">${tagChips}</div>` : ''}
          </div>
          <div class="flex items-center gap-1 shrink-0">
            ${
              isConfirmingDel
                ? `
                  <span class="text-[11px] text-[#F2B3A4] mr-1">Delete?</span>
                  <button type="button" class="hw-btn primary-active !min-h-[26px] !py-0.5 !px-2 text-[11px]" data-act="delete-confirm">Yes</button>
                  <button type="button" class="hw-btn !min-h-[26px] !py-0.5 !px-2 text-[11px]" data-act="delete-cancel">No</button>
                `
                : `
                  <button type="button" class="hw-btn ${isActive ? '' : 'border-[#5A9BD4]/50 text-[#C8E1F8]'} !min-h-[26px] !py-0.5 !px-2.5 text-[11px]" data-act="open">Open</button>
                  <button type="button" class="hw-btn !min-h-[26px] !py-0.5 !px-2 text-[11px]" data-act="rename" title="Rename or edit tags">Rename</button>
                  <button type="button" class="hw-btn !min-h-[26px] !py-0.5 !px-2 text-[11px]" data-act="duplicate" title="Save a copy">Copy</button>
                  <button type="button" class="hw-btn !min-h-[26px] !py-0.5 !px-2 text-[11px] text-[#E89B88]" data-act="delete" title="Delete from MongoDB">Del</button>
                `
            }
          </div>
        </div>
      `;
    })
    .join('');

  listEl.querySelectorAll<HTMLElement>('.lib-track-row').forEach((row) => {
    const id = row.dataset.id!;
    row.querySelectorAll<HTMLButtonElement>('[data-act]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const act = btn.dataset.act!;
        if (act === 'open') void handleOpenTrack(id);
        else if (act === 'rename') { editingId = id; confirmingDeleteId = null; renderTrackList(); row.querySelector<HTMLInputElement>('.lib-rename-input')?.focus(); }
        else if (act === 'rename-cancel') { editingId = null; renderTrackList(); }
        else if (act === 'rename-save') {
          const tInp = row.querySelector<HTMLInputElement>('.lib-rename-input');
          const gInp = row.querySelector<HTMLInputElement>('.lib-rename-tags');
          void handleRenameTrack(id, tInp?.value ?? '', parseTagsInput(gInp?.value ?? ''));
        } else if (act === 'duplicate') void handleDuplicateTrack(id);
        else if (act === 'delete') { confirmingDeleteId = id; editingId = null; renderTrackList(); }
        else if (act === 'delete-cancel') { confirmingDeleteId = null; renderTrackList(); }
        else if (act === 'delete-confirm') void handleDeleteTrack(id);
      });
    });

    row.querySelector<HTMLInputElement>('.lib-rename-input')?.addEventListener('keydown', (e) => {
      if (e.key === 'Enter') {
        const tInp = row.querySelector<HTMLInputElement>('.lib-rename-input');
        const gInp = row.querySelector<HTMLInputElement>('.lib-rename-tags');
        void handleRenameTrack(id, tInp?.value ?? '', parseTagsInput(gInp?.value ?? ''));
      } else if (e.key === 'Escape') {
        e.stopPropagation();
        editingId = null;
        renderTrackList();
      }
    });
  });
}

function handleCloudError(err: unknown, fallback: string): void {
  if (err instanceof CloudApiError) {
    if (err.code === 'MONGO_NOT_CONFIGURED' || err.code === 'API_NOT_FOUND' || err.code === 'NETWORK_ERROR') {
      setStatusBanner('unconfigured', err.message);
    } else {
      setStatusBanner('error', err.message);
    }
    showToast(err.message, true);
    return;
  }
  const msg = err instanceof Error ? err.message : fallback;
  setStatusBanner('error', msg);
  showToast(msg, true);
}

export async function refreshTrackList(): Promise<void> {
  setStatusBanner('loading', 'Connecting to MongoDB…');
  try {
    cachedTracks = await listCloudTracks(currentQuery, currentSort);
    setStatusBanner(
      'ok',
      `Connected to MongoDB · ${cachedTracks.length} track${cachedTracks.length === 1 ? '' : 's'}${currentQuery.trim() ? ' matched' : ''}`
    );
    renderTrackList();
  } catch (err) {
    cachedTracks = [];
    renderTrackList();
    if (err instanceof CloudApiError && (err.code === 'MONGO_NOT_CONFIGURED' || err.code === 'API_NOT_FOUND' || err.code === 'NETWORK_ERROR')) {
      setStatusBanner('unconfigured', err.message);
    } else {
      setStatusBanner('error', err instanceof Error ? err.message : 'Could not load tracks.');
    }
  }
}

async function handleSaveTrack(mode: 'create' | 'update'): Promise<void> {
  if (isBusy) return;
  const titleInp = document.getElementById('lib-save-title') as HTMLInputElement | null;
  const tagsInp = document.getElementById('lib-save-tags') as HTMLInputElement | null;
  const title = (titleInp?.value ?? '').trim() || state.metadata.title || 'Untitled Composition';
  const tags = parseTagsInput(tagsInp?.value ?? '');
  const active = getActiveCloudTrack();

  isBusy = true;
  syncSaveFormFromState();
  try {
    state.metadata.title = title;
    const project = getSerializedProjectObject();
    const saved =
      mode === 'update' && active
        ? await updateCloudTrack(active.id, title, project, tags)
        : await createCloudTrack(title, project, tags);

    setActiveCloudTrack({ id: saved.id, title: saved.title, tags: saved.tags, updatedAt: saved.updatedAt });
    updateLibraryButtonUI();
    syncSaveFormFromState();
    modalOnChange?.();
    await refreshTrackList();
    showToast(mode === 'update' ? `Updated "${saved.title}" in MongoDB.` : `Saved "${saved.title}" to MongoDB!`);
  } catch (err) {
    handleCloudError(err, 'Could not save track.');
  } finally {
    isBusy = false;
    syncSaveFormFromState();
  }
}

async function handleOpenTrack(id: string): Promise<void> {
  if (isBusy) return;
  isBusy = true;
  try {
    const { track, project } = await getCloudTrack(id);
    saveSnapshot();
    applySerializedProject(project);
    state.metadata.title = track.title;
    setActiveCloudTrack({ id: track.id, title: track.title, tags: track.tags, updatedAt: track.updatedAt });
    audioEngine.syncAllChannelStrips();
    audioEngine.syncAllLaneReverbs();
    audioEngine.syncMasterFX();
    updateLibraryButtonUI();
    closeTrackLibraryModal();
    modalOnChange?.();
    showToast(`Opened "${track.title}" (${state.totalBars} bars).`);
  } catch (err) {
    handleCloudError(err, 'Could not open track.');
  } finally {
    isBusy = false;
  }
}

async function handleRenameTrack(id: string, rawTitle: string, tags: string[]): Promise<void> {
  const title = rawTitle.trim();
  if (!title) {
    showToast('Track title cannot be empty.', true);
    return;
  }
  try {
    const updated = await renameCloudTrack(id, title, tags);
    const active = getActiveCloudTrack();
    if (active && active.id === id) {
      state.metadata.title = updated.title;
      setActiveCloudTrack({ id: updated.id, title: updated.title, tags: updated.tags, updatedAt: updated.updatedAt });
      updateLibraryButtonUI();
      syncSaveFormFromState();
    }
    editingId = null;
    await refreshTrackList();
    showToast(`Renamed to "${updated.title}".`);
  } catch (err) {
    handleCloudError(err, 'Could not rename track.');
  }
}

async function handleDuplicateTrack(id: string): Promise<void> {
  try {
    const { track, project } = await getCloudTrack(id);
    const copyTitle = `${track.title} (Copy)`.slice(0, 100);
    await createCloudTrack(copyTitle, project, track.tags);
    await refreshTrackList();
    showToast(`Duplicated "${track.title}".`);
  } catch (err) {
    handleCloudError(err, 'Could not duplicate track.');
  }
}

async function handleDeleteTrack(id: string): Promise<void> {
  try {
    await deleteCloudTrack(id);
    const active = getActiveCloudTrack();
    if (active && active.id === id) {
      setActiveCloudTrack(null);
      updateLibraryButtonUI();
      syncSaveFormFromState();
    }
    confirmingDeleteId = null;
    await refreshTrackList();
    showToast('Deleted track from MongoDB.');
  } catch (err) {
    handleCloudError(err, 'Could not delete track.');
  }
}

export function openTrackLibraryModal(focusSave = false): void {
  const modal = document.getElementById('library-modal');
  if (!modal) return;
  editingId = null;
  confirmingDeleteId = null;
  syncSaveFormFromState();
  modal.classList.remove('hidden');
  void refreshTrackList();
  if (focusSave) {
    const inp = document.getElementById('lib-save-title') as HTMLInputElement | null;
    inp?.focus();
    inp?.select();
  }
}

export function closeTrackLibraryModal(): void {
  document.getElementById('library-modal')?.classList.add('hidden');
  editingId = null;
  confirmingDeleteId = null;
}

export async function quickSaveActiveTrack(onChange: () => void): Promise<void> {
  modalOnChange = onChange;
  const active = getActiveCloudTrack();
  if (!active) {
    openTrackLibraryModal(true);
    showToast('Name your track and click Save to Cloud.');
    return;
  }
  try {
    const title = state.metadata.title?.trim() || active.title;
    const saved = await updateCloudTrack(active.id, title, getSerializedProjectObject(), active.tags);
    setActiveCloudTrack({ id: saved.id, title: saved.title, tags: saved.tags, updatedAt: saved.updatedAt });
    updateLibraryButtonUI();
    showToast(`Saved "${saved.title}" to MongoDB.`);
  } catch (err) {
    if (err instanceof CloudApiError && err.status === 404) {
      setActiveCloudTrack(null);
      updateLibraryButtonUI();
      openTrackLibraryModal(true);
      showToast('Previously opened track was deleted — save as a new track.', true);
      return;
    }
    openTrackLibraryModal(false);
    handleCloudError(err, 'Could not save track.');
  }
}

export function bindTrackLibraryEvents(onChange: () => void): void {
  modalOnChange = onChange;
  updateLibraryButtonUI();

  document.getElementById('btn-library')?.addEventListener('click', () => openTrackLibraryModal(false));
  document.getElementById('btn-close-library')?.addEventListener('click', closeTrackLibraryModal);
  document.getElementById('library-modal')?.addEventListener('click', (e) => {
    if (e.target === e.currentTarget) closeTrackLibraryModal();
  });

  document.getElementById('btn-lib-save-new')?.addEventListener('click', () => void handleSaveTrack('create'));
  document.getElementById('btn-lib-update-current')?.addEventListener('click', () => void handleSaveTrack('update'));
  document.getElementById('lib-save-title')?.addEventListener('keydown', (e) => {
    if (e.key === 'Enter') {
      e.preventDefault();
      void handleSaveTrack(getActiveCloudTrack() ? 'update' : 'create');
    }
  });

  document.getElementById('lib-search')?.addEventListener('input', (e) => {
    currentQuery = (e.target as HTMLInputElement).value;
    window.clearTimeout(searchDebounceTimer);
    searchDebounceTimer = window.setTimeout(() => void refreshTrackList(), 220);
  });

  document.getElementById('lib-sort')?.addEventListener('change', (e) => {
    currentSort = (e.target as HTMLSelectElement).value as TrackSortOrder;
    void refreshTrackList();
  });

  document.getElementById('btn-lib-new-song')?.addEventListener('click', () => {
    loadBlueprintIntoState('bright', true);
    setActiveCloudTrack(null);
    updateLibraryButtonUI();
    closeTrackLibraryModal();
    onChange();
    showToast('Started a fresh 4-bar song (not yet saved to cloud).');
  });

  document.getElementById('btn-menu-open-library')?.addEventListener('click', () => {
    document.getElementById('file-menu')?.classList.add('hidden');
    document.getElementById('btn-file-menu')?.setAttribute('aria-expanded', 'false');
    openTrackLibraryModal(false);
  });
  document.getElementById('btn-menu-save-cloud')?.addEventListener('click', () => {
    document.getElementById('file-menu')?.classList.add('hidden');
    document.getElementById('btn-file-menu')?.setAttribute('aria-expanded', 'false');
    void quickSaveActiveTrack(onChange);
  });
}
