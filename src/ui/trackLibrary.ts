import { audioEngine } from '../audio/engine';
import {
  CloudApiError,
  copyTrackFromVersion,
  createCloudTrack,
  deleteCloudTrack,
  formatRelativeTime,
  getActiveCloudTrack,
  getCloudTrack,
  isCloudTrackDirty,
  listCloudTracks,
  listTrackVersions,
  parseTagsInput,
  renameCloudTrack,
  restoreTrackVersion,
  setActiveCloudTrack,
  updateCloudTrack,
  type CloudTrackSummary,
  type CloudTrackVersionSummary,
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

type LibraryTab = 'tracks' | 'history';

const SIDEBAR_OPEN_KEY = 'cadencelab_tracks_sidebar_open_v1';

let cachedTracks: CloudTrackSummary[] = [];
let cachedVersions: CloudTrackVersionSummary[] = [];
let historyTrack: CloudTrackSummary | null = null;
let activeTab: LibraryTab = 'tracks';
let currentQuery = '';
let sidebarQuery = '';
let currentSort: TrackSortOrder = 'updated';
let editingId: string | null = null;
let confirmingDeleteId: string | null = null;
let isBusy = false;
let searchDebounceTimer: number | undefined;
let sidebarDebounceTimer: number | undefined;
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

function isSidebarOpen(): boolean {
  const el = document.getElementById('tracks-sidebar');
  return Boolean(el && !el.classList.contains('hidden'));
}

function readSidebarPref(): boolean {
  try {
    return localStorage.getItem(SIDEBAR_OPEN_KEY) === '1';
  } catch {
    return false;
  }
}

function saveSidebarPref(open: boolean): void {
  try {
    localStorage.setItem(SIDEBAR_OPEN_KEY, open ? '1' : '0');
  } catch {
    // ignore storage errors
  }
}

export function isTrackLibraryOpen(): boolean {
  const modal = document.getElementById('library-modal');
  return Boolean(modal && !modal.classList.contains('hidden'));
}

export function updateLibraryButtonUI(): void {
  const dot = document.getElementById('lib-status-dot');
  const btn = document.getElementById('btn-library');
  const nameLbl = document.getElementById('lib-btn-label');
  const prevBtn = document.getElementById('btn-track-prev') as HTMLButtonElement | null;
  const nextBtn = document.getElementById('btn-track-next') as HTMLButtonElement | null;
  const active = getActiveCloudTrack();
  const dirty = isCloudTrackDirty();

  if (dot) {
    if (!active) dot.className = 'w-2 h-2 rounded-full bg-[#5B606A] shrink-0';
    else if (dirty) dot.className = 'w-2 h-2 rounded-full bg-[#E5A23A] shrink-0';
    else dot.className = 'w-2 h-2 rounded-full bg-[#4FA88B] shrink-0';
  }
  if (nameLbl) {
    if (active) {
      const short = active.title.length > 16 ? `${active.title.slice(0, 15)}…` : active.title;
      nameLbl.textContent = `${short} · v${active.latestVersion}`;
    } else {
      nameLbl.textContent = 'Library';
    }
  }
  if (btn) {
    if (!active) btn.title = 'Cloud Track Library (MongoDB) — Save & open composed tracks';
    else if (dirty) btn.title = `"${active.title}" (v${active.latestVersion}) has unsaved changes (Ctrl+S to save)`;
    else btn.title = `Synced with MongoDB: "${active.title}" (v${active.latestVersion})`;
  }

  const canCycle = cachedTracks.length >= 2;
  if (prevBtn) prevBtn.disabled = !canCycle || isBusy;
  if (nextBtn) nextBtn.disabled = !canCycle || isBusy;

  const sideBtn = document.getElementById('btn-tracks-sidebar');
  if (sideBtn) sideBtn.classList.toggle('active', isSidebarOpen());

  updateSidebarActiveHeader();
}

function updateSidebarActiveHeader(): void {
  const active = getActiveCloudTrack();
  const el = document.getElementById('sidebar-active-info');
  const verBtn = document.getElementById('btn-sidebar-history') as HTMLButtonElement | null;
  if (el) {
    if (active) {
      el.textContent = `${active.title} · v${active.latestVersion}${isCloudTrackDirty() ? ' •' : ''}`;
      el.title = active.title;
    } else {
      el.textContent = 'Unsaved track';
      el.title = 'Save to create v1 in MongoDB';
    }
  }
  if (verBtn) verBtn.disabled = !active;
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

function syncModalTabs(): void {
  const tracksBtn = document.getElementById('lib-tab-tracks');
  const histBtn = document.getElementById('lib-tab-history');
  const tracksPanel = document.getElementById('lib-panel-tracks');
  const histPanel = document.getElementById('lib-panel-history');
  const isTracks = activeTab === 'tracks';

  tracksPanel?.classList.toggle('hidden', !isTracks);
  histPanel?.classList.toggle('hidden', isTracks);
  if (tracksBtn) {
    tracksBtn.className = `px-3 py-1 text-[12px] font-semibold rounded-[3px] cursor-pointer ${
      isTracks ? 'bg-[#E8E4DA] text-[#141517]' : 'text-[#A6A196] hover:text-[#E8E4DA]'
    }`;
  }
  if (histBtn) {
    histBtn.className = `px-3 py-1 text-[12px] font-semibold rounded-[3px] cursor-pointer ${
      !isTracks ? 'bg-[#E8E4DA] text-[#141517]' : 'text-[#A6A196] hover:text-[#E8E4DA]'
    }`;
  }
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
    if (active) updateBtn.textContent = `Save v${active.latestVersion + 1}`;
  }
  if (activeLbl) {
    if (active) {
      const stateText = isCloudTrackDirty() ? 'unsaved edits' : 'synced';
      activeLbl.textContent = `Editing "${active.title}" · v${active.latestVersion} (${stateText})`;
      activeLbl.classList.remove('hidden');
    } else {
      activeLbl.textContent = 'Not yet saved to MongoDB';
      activeLbl.classList.remove('hidden');
    }
  }
}

function renderSidebarList(): void {
  const listEl = document.getElementById('sidebar-track-list');
  if (!listEl) return;

  const q = sidebarQuery.trim().toLowerCase();
  const items = q
    ? cachedTracks.filter(
        (t) =>
          t.title.toLowerCase().includes(q) ||
          t.keyMode.toLowerCase().includes(q) ||
          (t.tags ?? []).some((tag) => tag.toLowerCase().includes(q))
      )
    : cachedTracks;

  if (!items.length) {
    listEl.innerHTML = `<div class="p-3 text-center text-[11px] text-[#8C8880]">${
      q ? 'No matching tracks.' : 'No saved tracks yet.'
    }</div>`;
    return;
  }

  const activeId = getActiveCloudTrack()?.id ?? null;
  listEl.innerHTML = items
    .map((tr) => {
      const isActive = tr.id === activeId;
      return `
        <div class="sb-track-item p-2 rounded-[3px] border cursor-pointer transition-colors ${
          isActive
            ? 'border-[#4FA88B]/70 bg-[#15221E]'
            : 'border-[#262930] bg-[#141517] hover:border-[#454A55] hover:bg-[#191C21]'
        }" data-id="${escapeHtml(tr.id)}">
          <div class="flex items-center justify-between gap-1.5 min-w-0">
            <span class="text-[12px] font-medium text-[#E8E4DA] truncate">${escapeHtml(tr.title)}</span>
            <span class="font-mono-tech text-[9.5px] px-1 py-0.5 rounded bg-[#23262C] text-[#A6A196] shrink-0">v${tr.latestVersion}</span>
          </div>
          <div class="flex items-center justify-between gap-1 mt-1">
            <span class="font-mono-tech text-[10px] text-[#8C8880] truncate">${escapeHtml(tr.keyMode)} · ${tr.bpm} · ${tr.totalBars}b</span>
            <div class="flex items-center gap-0.5 shrink-0">
              <button type="button" class="px-1 py-0.5 rounded text-[10px] text-[#8AC4F7] hover:bg-white/10 cursor-pointer" data-sb-act="history" title="Version history">Hist</button>
              <button type="button" class="px-1 py-0.5 rounded text-[10px] text-[#A6A196] hover:bg-white/10 cursor-pointer" data-sb-act="copy" title="Make a copy">Copy</button>
            </div>
          </div>
        </div>
      `;
    })
    .join('');

  listEl.querySelectorAll<HTMLElement>('.sb-track-item').forEach((row) => {
    const id = row.dataset.id!;
    row.addEventListener('click', (e) => {
      if ((e.target as HTMLElement).closest('[data-sb-act]')) return;
      void handleOpenTrack(id, false);
    });
    row.querySelector<HTMLButtonElement>('[data-sb-act="history"]')?.addEventListener('click', (e) => {
      e.stopPropagation();
      void openHistoryForTrack(id);
    });
    row.querySelector<HTMLButtonElement>('[data-sb-act="copy"]')?.addEventListener('click', (e) => {
      e.stopPropagation();
      void handleDuplicateTrack(id);
    });
  });
}

function renderTrackList(): void {
  renderSidebarList();
  const listEl = document.getElementById('lib-track-list');
  if (!listEl) return;

  if (!cachedTracks.length) {
    listEl.innerHTML = `<div class="py-8 text-center text-[12px] text-[#8C8880]">${
      currentQuery.trim()
        ? 'No saved tracks match your search.'
        : 'No tracks saved yet. Name your composition above and click Save as New.'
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
              <span class="px-1.5 py-0.5 rounded text-[9.5px] font-mono-tech bg-[#23262C] text-[#B6B1A6] shrink-0">v${tr.latestVersion} (${tr.versionCount})</span>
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
                  <button type="button" class="hw-btn !min-h-[26px] !py-0.5 !px-2 text-[11px]" data-act="history" title="View saved version history">History</button>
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
        if (act === 'open') void handleOpenTrack(id, true);
        else if (act === 'history') void openHistoryForTrack(id);
        else if (act === 'rename') {
          editingId = id;
          confirmingDeleteId = null;
          renderTrackList();
          const newInp = document.querySelector<HTMLInputElement>(`.lib-track-row[data-id="${id}"] .lib-rename-input`);
          newInp?.focus();
        } else if (act === 'rename-cancel') {
          editingId = null;
          renderTrackList();
        } else if (act === 'rename-save') {
          const tInp = row.querySelector<HTMLInputElement>('.lib-rename-input');
          const gInp = row.querySelector<HTMLInputElement>('.lib-rename-tags');
          void handleRenameTrack(id, tInp?.value ?? '', parseTagsInput(gInp?.value ?? ''));
        } else if (act === 'duplicate') void handleDuplicateTrack(id);
        else if (act === 'delete') {
          confirmingDeleteId = id;
          editingId = null;
          renderTrackList();
        } else if (act === 'delete-cancel') {
          confirmingDeleteId = null;
          renderTrackList();
        } else if (act === 'delete-confirm') void handleDeleteTrack(id);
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

function renderHistoryList(): void {
  const titleEl = document.getElementById('lib-history-track-title');
  const listEl = document.getElementById('lib-history-list');
  if (!listEl) return;

  if (!historyTrack) {
    if (titleEl) titleEl.textContent = 'Select a track to inspect its saved versions';
    listEl.innerHTML = `<div class="py-8 text-center text-[12px] text-[#8C8880]">Open a track or click <strong>History</strong> on any track in the list.</div>`;
    return;
  }

  if (titleEl) {
    titleEl.textContent = `${historyTrack.title} · ${cachedVersions.length} version${cachedVersions.length === 1 ? '' : 's'}`;
  }

  if (!cachedVersions.length) {
    listEl.innerHTML = `<div class="py-8 text-center text-[12px] text-[#8C8880]">No saved versions found yet.</div>`;
    return;
  }

  const latestVer = cachedVersions[0]?.version ?? 0;
  const trackId = historyTrack.id;

  listEl.innerHTML = cachedVersions
    .map((ver) => {
      const isLatest = ver.version === latestVer;
      const rel = formatRelativeTime(ver.createdAt);
      const abs = Number.isNaN(Date.parse(ver.createdAt)) ? '' : new Date(ver.createdAt).toLocaleString();
      return `
        <div class="ver-row p-2.5 rounded-[4px] border ${
          isLatest ? 'border-[#4FA88B]/60 bg-[#151D1A]' : 'border-[#2C2F35] bg-[#141517]'
        } flex flex-col sm:flex-row sm:items-center justify-between gap-2" data-vid="${escapeHtml(ver.id)}">
          <div class="min-w-0 flex-1">
            <div class="flex items-center gap-2 flex-wrap">
              <span class="font-mono-tech font-semibold text-[12px] text-[#E8E4DA]">v${ver.version}</span>
              ${
                isLatest
                  ? '<span class="px-1.5 py-0.5 rounded text-[9.5px] font-mono-tech uppercase bg-[#4FA88B]/20 text-[#86D9BC]">Latest</span>'
                  : ''
              }
              <span class="text-[12px] text-[#D8D4CA] truncate">${escapeHtml(ver.note || 'Saved version')}</span>
            </div>
            <div class="flex flex-wrap items-center gap-x-2.5 mt-1 text-[11px] font-mono-tech text-[#9A958B]" title="${escapeHtml(abs)}">
              <span>${escapeHtml(ver.keyMode)}</span>
              <span>${ver.bpm} BPM</span>
              <span>${ver.totalBars} bar${ver.totalBars === 1 ? '' : 's'}</span>
              <span>${ver.trackCount} trk</span>
              ${rel ? `<span class="text-[#78746C]">${escapeHtml(rel)}</span>` : ''}
            </div>
          </div>
          <div class="flex items-center gap-1 shrink-0">
            <button type="button" class="hw-btn ${isLatest ? '' : 'border-[#5A9BD4]/50 text-[#C8E1F8]'} !min-h-[26px] !py-0.5 !px-2.5 text-[11px]" data-vact="restore" title="Load this version as a new latest version (non-destructive)">${isLatest ? 'Load' : 'Restore'}</button>
            <button type="button" class="hw-btn !min-h-[26px] !py-0.5 !px-2.5 text-[11px]" data-vact="copy" title="Create a new separate track from this version">Make Copy</button>
          </div>
        </div>
      `;
    })
    .join('');

  listEl.querySelectorAll<HTMLElement>('.ver-row').forEach((row) => {
    const vid = row.dataset.vid!;
    row.querySelector<HTMLButtonElement>('[data-vact="restore"]')?.addEventListener('click', () => {
      void handleRestoreVersion(trackId, vid);
    });
    row.querySelector<HTMLButtonElement>('[data-vact="copy"]')?.addEventListener('click', () => {
      void handleCopyVersion(trackId, vid);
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

export async function refreshTrackList(silent = false): Promise<void> {
  if (!silent) setStatusBanner('loading', 'Connecting to MongoDB…');
  try {
    cachedTracks = await listCloudTracks(currentQuery, currentSort);
    if (!silent) {
      setStatusBanner(
        'ok',
        `Connected to MongoDB · ${cachedTracks.length} track${cachedTracks.length === 1 ? '' : 's'}${currentQuery.trim() ? ' matched' : ''}`
      );
    }
    renderTrackList();
    updateLibraryButtonUI();
  } catch (err) {
    if (!silent) {
      cachedTracks = [];
      renderTrackList();
      if (err instanceof CloudApiError && (err.code === 'MONGO_NOT_CONFIGURED' || err.code === 'API_NOT_FOUND' || err.code === 'NETWORK_ERROR')) {
        setStatusBanner('unconfigured', err.message);
      } else {
        setStatusBanner('error', err instanceof Error ? err.message : 'Could not load tracks.');
      }
    }
    updateLibraryButtonUI();
  }
}

async function openHistoryForTrack(trackId: string): Promise<void> {
  activeTab = 'history';
  const modal = document.getElementById('library-modal');
  modal?.classList.remove('hidden');
  syncModalTabs();
  const listEl = document.getElementById('lib-history-list');
  if (listEl) listEl.innerHTML = `<div class="py-8 text-center text-[12px] text-[#8C8880]">Loading version history…</div>`;

  try {
    const res = await listTrackVersions(trackId);
    historyTrack = res.track;
    cachedVersions = res.versions;
    renderHistoryList();
  } catch (err) {
    handleCloudError(err, 'Could not load version history.');
    renderHistoryList();
  }
}

async function handleSaveTrack(mode: 'create' | 'update', noteOverride?: string): Promise<void> {
  if (isBusy) return;
  const titleInp = document.getElementById('lib-save-title') as HTMLInputElement | null;
  const tagsInp = document.getElementById('lib-save-tags') as HTMLInputElement | null;
  const noteInp = document.getElementById('lib-save-note') as HTMLInputElement | null;
  const active = getActiveCloudTrack();
  const title = (titleInp?.value ?? '').trim() || active?.title || state.metadata.title || 'Untitled Composition';
  const tags = tagsInp ? parseTagsInput(tagsInp.value) : (active?.tags ?? []);
  const note = (noteOverride ?? noteInp?.value ?? '').trim();

  isBusy = true;
  syncSaveFormFromState();
  try {
    state.metadata.title = title;
    const project = getSerializedProjectObject();
    const saved =
      mode === 'update' && active
        ? await updateCloudTrack(active.id, title, project, tags, note)
        : await createCloudTrack(title, project, tags, note);

    if (noteInp) noteInp.value = '';
    const sbNote = document.getElementById('sidebar-save-note') as HTMLInputElement | null;
    if (sbNote) sbNote.value = '';

    setActiveCloudTrack({
      id: saved.id,
      title: saved.title,
      tags: saved.tags,
      latestVersion: saved.latestVersion,
      updatedAt: saved.updatedAt,
    });
    updateLibraryButtonUI();
    syncSaveFormFromState();
    modalOnChange?.();
    await refreshTrackList();
    if (activeTab === 'history' && historyTrack?.id === saved.id) {
      await openHistoryForTrack(saved.id);
    }
    showToast(
      mode === 'update'
        ? `Saved v${saved.latestVersion} of "${saved.title}".`
        : `Saved "${saved.title}" (v1) to MongoDB!`
    );
  } catch (err) {
    handleCloudError(err, 'Could not save track.');
  } finally {
    isBusy = false;
    syncSaveFormFromState();
  }
}

async function handleOpenTrack(id: string, closeModal: boolean): Promise<void> {
  if (isBusy) return;
  isBusy = true;
  try {
    const { track, project } = await getCloudTrack(id);
    saveSnapshot();
    applySerializedProject(project);
    state.metadata.title = track.title;
    setActiveCloudTrack({
      id: track.id,
      title: track.title,
      tags: track.tags,
      latestVersion: track.latestVersion,
      updatedAt: track.updatedAt,
    });
    audioEngine.syncAllChannelStrips();
    audioEngine.syncAllLaneReverbs();
    audioEngine.syncMasterFX();
    updateLibraryButtonUI();
    if (closeModal) closeTrackLibraryModal();
    renderTrackList();
    modalOnChange?.();
    showToast(`Opened "${track.title}" (v${track.latestVersion}, ${state.totalBars} bars).`);
  } catch (err) {
    handleCloudError(err, 'Could not open track.');
  } finally {
    isBusy = false;
    updateLibraryButtonUI();
  }
}

async function handleCycleTrack(delta: number): Promise<void> {
  if (cachedTracks.length < 2 || isBusy) return;
  const activeId = getActiveCloudTrack()?.id ?? null;
  const idx = activeId ? cachedTracks.findIndex((t) => t.id === activeId) : -1;
  const nextIdx = (idx + delta + cachedTracks.length) % cachedTracks.length;
  const target = cachedTracks[nextIdx];
  if (target) await handleOpenTrack(target.id, false);
}

async function handleRestoreVersion(trackId: string, versionId: string): Promise<void> {
  if (isBusy) return;
  isBusy = true;
  try {
    const res = await restoreTrackVersion(trackId, versionId);
    saveSnapshot();
    applySerializedProject(res.project);
    state.metadata.title = res.track.title;
    setActiveCloudTrack({
      id: res.track.id,
      title: res.track.title,
      tags: res.track.tags,
      latestVersion: res.track.latestVersion,
      updatedAt: res.track.updatedAt,
    });
    audioEngine.syncAllChannelStrips();
    audioEngine.syncAllLaneReverbs();
    audioEngine.syncMasterFX();
    updateLibraryButtonUI();
    closeTrackLibraryModal();
    modalOnChange?.();
    void refreshTrackList(true);
    showToast(`Restored v${res.restoredFromVersion} as v${res.track.latestVersion} of "${res.track.title}".`);
  } catch (err) {
    handleCloudError(err, 'Could not restore version.');
  } finally {
    isBusy = false;
  }
}

async function handleCopyVersion(trackId: string, versionId: string): Promise<void> {
  if (isBusy) return;
  isBusy = true;
  try {
    const res = await copyTrackFromVersion(trackId, versionId);
    saveSnapshot();
    applySerializedProject(res.project);
    state.metadata.title = res.track.title;
    setActiveCloudTrack({
      id: res.track.id,
      title: res.track.title,
      tags: res.track.tags,
      latestVersion: res.track.latestVersion,
      updatedAt: res.track.updatedAt,
    });
    audioEngine.syncAllChannelStrips();
    audioEngine.syncAllLaneReverbs();
    audioEngine.syncMasterFX();
    updateLibraryButtonUI();
    closeTrackLibraryModal();
    modalOnChange?.();
    void refreshTrackList(true);
    showToast(`Created copy "${res.track.title}"!`);
  } catch (err) {
    handleCloudError(err, 'Could not copy version.');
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
      setActiveCloudTrack({
        id: updated.id,
        title: updated.title,
        tags: updated.tags,
        latestVersion: updated.latestVersion,
        updatedAt: updated.updatedAt,
      });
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
    await createCloudTrack(copyTitle, project, track.tags, `Copy of "${track.title}" v${track.latestVersion}`);
    await refreshTrackList();
    showToast(`Copied "${track.title}".`);
  } catch (err) {
    handleCloudError(err, 'Could not copy track.');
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
    if (historyTrack?.id === id) {
      historyTrack = null;
      cachedVersions = [];
    }
    confirmingDeleteId = null;
    await refreshTrackList();
    showToast('Deleted track and its version history.');
  } catch (err) {
    handleCloudError(err, 'Could not delete track.');
  }
}

export function toggleTracksSidebar(): void {
  const sidebar = document.getElementById('tracks-sidebar');
  if (!sidebar) return;
  const willOpen = sidebar.classList.contains('hidden');
  sidebar.classList.toggle('hidden', !willOpen);
  sidebar.classList.toggle('flex', willOpen);
  saveSidebarPref(willOpen);
  updateLibraryButtonUI();
  if (willOpen) void refreshTrackList(true);
}

export function openTrackLibraryModal(focusSave = false, tab: LibraryTab = 'tracks'): void {
  const modal = document.getElementById('library-modal');
  if (!modal) return;
  editingId = null;
  confirmingDeleteId = null;
  activeTab = tab;
  syncModalTabs();
  syncSaveFormFromState();
  modal.classList.remove('hidden');
  if (tab === 'history') {
    const active = getActiveCloudTrack();
    if (active) void openHistoryForTrack(active.id);
    else renderHistoryList();
  } else {
    void refreshTrackList();
  }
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

export async function quickSaveActiveTrack(onChange: () => void, note = ''): Promise<void> {
  modalOnChange = onChange;
  const active = getActiveCloudTrack();
  if (!active) {
    openTrackLibraryModal(true, 'tracks');
    showToast('Name your track and click Save as New.');
    return;
  }
  try {
    const title = state.metadata.title?.trim() || active.title;
    const saved = await updateCloudTrack(active.id, title, getSerializedProjectObject(), active.tags, note);
    setActiveCloudTrack({
      id: saved.id,
      title: saved.title,
      tags: saved.tags,
      latestVersion: saved.latestVersion,
      updatedAt: saved.updatedAt,
    });
    updateLibraryButtonUI();
    void refreshTrackList(true);
    showToast(`Saved v${saved.latestVersion} of "${saved.title}".`);
  } catch (err) {
    if (err instanceof CloudApiError && err.status === 404) {
      setActiveCloudTrack(null);
      updateLibraryButtonUI();
      openTrackLibraryModal(true, 'tracks');
      showToast('Previously opened track was deleted — save as a new track.', true);
      return;
    }
    openTrackLibraryModal(false, 'tracks');
    handleCloudError(err, 'Could not save track.');
  }
}

export function bindTrackLibraryEvents(onChange: () => void): void {
  modalOnChange = onChange;

  // Restore saved tracks sidebar open/closed preference
  const sidebar = document.getElementById('tracks-sidebar');
  if (sidebar && readSidebarPref()) {
    sidebar.classList.remove('hidden');
    sidebar.classList.add('flex');
  }

  updateLibraryButtonUI();
  void refreshTrackList(true);

  document.getElementById('btn-tracks-sidebar')?.addEventListener('click', toggleTracksSidebar);
  document.getElementById('btn-close-sidebar')?.addEventListener('click', toggleTracksSidebar);
  document.getElementById('btn-library')?.addEventListener('click', () => openTrackLibraryModal(false, 'tracks'));
  document.getElementById('btn-close-library')?.addEventListener('click', closeTrackLibraryModal);
  document.getElementById('library-modal')?.addEventListener('click', (e) => {
    if (e.target === e.currentTarget) closeTrackLibraryModal();
  });

  document.getElementById('btn-track-prev')?.addEventListener('click', () => void handleCycleTrack(-1));
  document.getElementById('btn-track-next')?.addEventListener('click', () => void handleCycleTrack(1));

  // Modal Tabs
  document.getElementById('lib-tab-tracks')?.addEventListener('click', () => {
    activeTab = 'tracks';
    syncModalTabs();
    void refreshTrackList();
  });
  document.getElementById('lib-tab-history')?.addEventListener('click', () => {
    const active = getActiveCloudTrack();
    if (active) void openHistoryForTrack(active.id);
    else {
      activeTab = 'history';
      syncModalTabs();
      renderHistoryList();
    }
  });

  // Save actions (Modal)
  document.getElementById('btn-lib-save-new')?.addEventListener('click', () => void handleSaveTrack('create'));
  document.getElementById('btn-lib-update-current')?.addEventListener('click', () => void handleSaveTrack('update'));
  document.getElementById('lib-save-title')?.addEventListener('keydown', (e) => {
    if (e.key === 'Enter') {
      e.preventDefault();
      void handleSaveTrack(getActiveCloudTrack() ? 'update' : 'create');
    }
  });

  // Save / History / New actions (Sidebar)
  document.getElementById('btn-sidebar-save')?.addEventListener('click', () => {
    const sbNote = document.getElementById('sidebar-save-note') as HTMLInputElement | null;
    const note = sbNote?.value.trim() ?? '';
    if (getActiveCloudTrack()) {
      void quickSaveActiveTrack(onChange, note).then(() => {
        if (sbNote) sbNote.value = '';
      });
    } else {
      openTrackLibraryModal(true, 'tracks');
    }
  });
  document.getElementById('sidebar-save-note')?.addEventListener('keydown', (e) => {
    if (e.key === 'Enter') {
      e.preventDefault();
      document.getElementById('btn-sidebar-save')?.click();
    }
  });
  document.getElementById('btn-sidebar-history')?.addEventListener('click', () => {
    const active = getActiveCloudTrack();
    if (active) void openHistoryForTrack(active.id);
  });
  document.getElementById('btn-sidebar-new')?.addEventListener('click', () => {
    loadBlueprintIntoState('bright', true);
    setActiveCloudTrack(null);
    updateLibraryButtonUI();
    onChange();
    showToast('Started a fresh 4-bar song (not yet saved to cloud).');
  });
  document.getElementById('btn-sidebar-refresh')?.addEventListener('click', () => void refreshTrackList(true));
  document.getElementById('sidebar-search')?.addEventListener('input', (e) => {
    sidebarQuery = (e.target as HTMLInputElement).value;
    window.clearTimeout(sidebarDebounceTimer);
    sidebarDebounceTimer = window.setTimeout(() => renderSidebarList(), 120);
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
    openTrackLibraryModal(false, 'tracks');
  });
  document.getElementById('btn-menu-save-cloud')?.addEventListener('click', () => {
    document.getElementById('file-menu')?.classList.add('hidden');
    document.getElementById('btn-file-menu')?.setAttribute('aria-expanded', 'false');
    void quickSaveActiveTrack(onChange);
  });
}
