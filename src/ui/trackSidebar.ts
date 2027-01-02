import {
  formatRelativeTime,
  getActiveCloudTrack,
  isCloudTrackDirty,
  listTrackVersions,
} from '../core/cloudTracks';
import { state } from '../core/state';
import { escapeHtml, handleCloudError, libUi } from './trackLibraryStore';

export interface TrackSidebarActions {
  onOpenTrack: (id: string, closeModal: boolean) => Promise<void>;
  onOpenHistory: (trackId: string, expandVersionId?: string) => Promise<void>;
  onDuplicateTrack: (id: string) => Promise<void>;
  onPreviewVersion: (trackId: string, versionId: string) => Promise<void>;
}

export function syncSidebarVersionSelect(): void {
  const active = getActiveCloudTrack();
  const picker = document.getElementById('sidebar-version-picker');
  const sel = document.getElementById('sidebar-version-select') as HTMLSelectElement | null;
  const latestBtn = document.getElementById('btn-sidebar-latest') as HTMLButtonElement | null;
  if (!picker || !sel) return;

  if (!active) {
    picker.classList.add('hidden');
    sel.innerHTML = '';
    if (latestBtn) latestBtn.classList.add('hidden');
    return;
  }

  picker.classList.remove('hidden');
  const targetVer = libUi.viewingVersion ?? active.latestVersion;
  const versions = libUi.sidebarVersionsTrackId === active.id ? libUi.sidebarVersions : [];

  if (!versions.length) {
    sel.innerHTML = `<option value="">v${active.latestVersion} (Latest)</option>`;
    sel.disabled = true;
  } else {
    sel.disabled = libUi.isBusy;
    sel.innerHTML = versions
      .map((v) => {
        const isLatest = v.version === active.latestVersion;
        const noteRaw = (v.note || '').trim();
        const noteShort = noteRaw ? ` · ${noteRaw.length > 18 ? `${noteRaw.slice(0, 17)}…` : noteRaw}` : '';
        const rel = formatRelativeTime(v.createdAt);
        const label = `v${v.version}${isLatest ? ' (Latest)' : ''}${noteShort || (rel ? ` · ${rel}` : '')}`;
        return `<option value="${escapeHtml(v.id)}" data-ver="${v.version}">${escapeHtml(label)}</option>`;
      })
      .join('');
    const matched = versions.find((v) => v.version === targetVer) ?? versions[0];
    if (matched) sel.value = matched.id;
  }

  if (latestBtn) {
    const showBack = libUi.viewingVersion !== null && libUi.viewingVersion !== active.latestVersion;
    latestBtn.classList.toggle('hidden', !showBack);
    latestBtn.textContent = `v${active.latestVersion}`;
    latestBtn.title = `Return to latest version (v${active.latestVersion})`;
  }
}

export async function loadSidebarVersionsForActive(force = false): Promise<void> {
  const active = getActiveCloudTrack();
  if (!active) {
    libUi.sidebarVersions = [];
    libUi.sidebarVersionsTrackId = null;
    syncSidebarVersionSelect();
    return;
  }
  if (!force && libUi.sidebarVersionsTrackId === active.id && libUi.sidebarVersions.length > 0) {
    syncSidebarVersionSelect();
    return;
  }
  try {
    const res = await listTrackVersions(active.id);
    libUi.sidebarVersionsTrackId = active.id;
    libUi.sidebarVersions = res.versions;
    libUi.sidebarTrackVersionsCache.set(active.id, res.versions);
    syncSidebarVersionSelect();
  } catch {
    syncSidebarVersionSelect();
  }
}

export function updateSidebarActiveHeader(): void {
  const active = getActiveCloudTrack();
  const dirty = isCloudTrackDirty();
  const el = document.getElementById('sidebar-active-info');
  const pill = document.getElementById('sidebar-dirty-pill');
  const flowEl = document.getElementById('sidebar-version-flow');
  const hintText = document.getElementById('sidebar-version-text');
  const hintBox = document.getElementById('sidebar-version-hint');
  const saveBtn = document.getElementById('btn-sidebar-save') as HTMLButtonElement | null;
  const verBtn = document.getElementById('btn-sidebar-history') as HTMLButtonElement | null;
  const baseVer = active ? (libUi.viewingVersion ?? active.latestVersion) : null;

  if (el) {
    if (active) {
      el.textContent = active.title;
      el.title = `${active.title} (viewing v${baseVer}, latest v${active.latestVersion})`;
    } else {
      el.textContent = state.metadata.title || 'Untitled Track';
      el.title = 'Not yet saved to MongoDB';
    }
  }
  if (pill) {
    if (dirty && active) {
      pill.className = 'save-state-pill is-dirty';
      pill.innerHTML = `<span class="w-1.5 h-1.5 rounded-full unsaved-dot"></span>${libUi.viewingVersion !== null ? `Unsaved · v${libUi.viewingVersion}` : 'Unsaved'}`;
    } else if (dirty) {
      pill.className = 'save-state-pill is-dirty';
      pill.innerHTML = '<span class="w-1.5 h-1.5 rounded-full unsaved-dot"></span>Unsaved';
    } else if (active && libUi.viewingVersion !== null) {
      pill.className = 'save-state-pill is-viewing';
      pill.textContent = `Viewing v${libUi.viewingVersion}`;
    } else if (active) {
      pill.className = 'save-state-pill is-saved';
      pill.textContent = `Saved · v${active.latestVersion}`;
    } else {
      pill.className = 'save-state-pill is-untracked';
      pill.textContent = 'Not saved';
    }
  }
  if (flowEl) {
    if (active) {
      flowEl.textContent = `v${baseVer} → v${active.latestVersion + 1}`;
      flowEl.className = `font-semibold shrink-0 ${dirty ? 'text-[#FFD584]' : 'text-[#8AC4F7]'}`;
    } else {
      flowEl.textContent = 'New v1';
      flowEl.className = `font-semibold shrink-0 ${dirty ? 'text-[#FFD584]' : 'text-[#8AC4F7]'}`;
    }
  }
  if (hintText) {
    hintText.textContent = active
      ? dirty
        ? `Save keeps v${active.latestVersion} in History`
        : libUi.viewingVersion !== null
          ? `Previewing · Save adds v${active.latestVersion + 1}`
          : 'Creates a new version'
      : 'Creates a new track';
  }
  if (hintBox) {
    hintBox.className = `flex items-center gap-1.5 text-[10px] font-mono-tech px-1.5 py-1 rounded-[3px] border ${
      dirty
        ? 'bg-[#261D10] border-[#664C22] text-[#EED097]'
        : libUi.viewingVersion !== null
          ? 'bg-[#141F2B] border-[#2C4866] text-[#B8D8F8]'
          : 'bg-[#161920] border-[#252A34] text-[#9A958B]'
    }`;
  }
  if (saveBtn) {
    const canSave = !active || dirty || libUi.viewingVersion !== null;
    const nextLabel = active ? `Save v${active.latestVersion + 1}` : 'Save v1';
    saveBtn.textContent = nextLabel;
    saveBtn.disabled = libUi.isBusy || !canSave;
    saveBtn.title = !canSave
      ? 'No unsaved changes to save'
      : active
        ? `Creates new version v${active.latestVersion + 1} — keeps v1–v${active.latestVersion} in History (Ctrl+S)`
        : 'Saves a new track (v1) to MongoDB (Ctrl+S)';
    saveBtn.classList.toggle('save-btn-dirty', dirty);
    saveBtn.classList.toggle('primary-active', canSave && !dirty);
  }
  if (verBtn) verBtn.disabled = !active;
  syncSidebarVersionSelect();
}

function buildDraftRowHtml(dirty: boolean): string {
  const title = (state.metadata.title || '').trim() || 'Untitled Composition';
  const meta = `${state.keyMode} · ${state.bpm} · ${state.totalBars}b`;
  const badge = dirty
    ? '<span class="sb-draft-pill save-state-pill !py-0 !px-1.5 !text-[9px] is-dirty"><span class="w-1.5 h-1.5 rounded-full unsaved-dot"></span>Unsaved</span>'
    : '<span class="sb-draft-pill save-state-pill !py-0 !px-1.5 !text-[9px] is-viewing">New</span>';
  const rowClasses = dirty
    ? 'border-[#E5A23A]/75 bg-[#231D12]'
    : 'border-[#5A9BD4]/70 bg-[#14202C]';
  return `
    <div class="sb-draft-item p-2 rounded-[3px] border cursor-default transition-colors ${rowClasses}" data-draft="1" title="Unsaved local track — click Save v1 to store it in MongoDB">
      <div class="flex items-center justify-between gap-1.5 min-w-0">
        <span class="sb-draft-title text-[12px] font-medium text-[#E8E4DA] truncate">${escapeHtml(title)}</span>
        <div class="flex items-center gap-1 shrink-0">
          ${badge}
          <span class="font-mono-tech text-[9.5px] px-1 py-0.5 rounded bg-[#23262C] text-[#A6A196]">draft</span>
        </div>
      </div>
      <div class="flex items-center justify-between gap-1 mt-1">
        <span class="sb-draft-meta font-mono-tech text-[10px] text-[#8C8880] truncate">${escapeHtml(meta)}</span>
        <span class="text-[9.5px] font-mono-tech text-[#8AC4F7] shrink-0">Not saved</span>
      </div>
    </div>
  `;
}

export function doesDraftMatchSidebarQuery(): boolean {
  const q = libUi.sidebarQuery.trim().toLowerCase();
  if (!q) return true;
  const draftTitle = ((state.metadata.title || '').trim() || 'Untitled Composition').toLowerCase();
  const dirty = isCloudTrackDirty();
  return (
    draftTitle.includes(q) ||
    state.keyMode.toLowerCase().includes(q) ||
    'draft'.includes(q) ||
    'new'.includes(q) ||
    (dirty && 'unsaved'.includes(q))
  );
}

export function renderSidebarList(actions: TrackSidebarActions, onRetry?: () => void): void {
  const listEl = document.getElementById('sidebar-track-list');
  if (!listEl) return;

  const activeId = getActiveCloudTrack()?.id ?? null;
  const dirty = isCloudTrackDirty();
  const isViewingOld = libUi.viewingVersion !== null && !dirty;
  const q = libUi.sidebarQuery.trim().toLowerCase();
  const showDraft = !activeId && doesDraftMatchSidebarQuery();

  const items = q
    ? libUi.cachedTracks.filter(
        (t) =>
          t.title.toLowerCase().includes(q) ||
          t.keyMode.toLowerCase().includes(q) ||
          (t.tags ?? []).some((tag) => tag.toLowerCase().includes(q))
      )
    : libUi.cachedTracks;

  const errorHtml = libUi.sidebarError
    ? `<div class="p-2 rounded-[3px] border border-[#5C2A21] bg-[#261715] text-[10.5px] text-[#F2B3A4] flex flex-col gap-1.5" role="alert">
        <span class="leading-snug break-words">Could not load saved tracks: ${escapeHtml(libUi.sidebarError)}</span>
        <button type="button" class="hw-btn !min-h-[22px] !py-0.5 !px-2 text-[10px] self-start" data-sb-retry="1">Retry</button>
      </div>`
    : '';

  if (!items.length && !showDraft) {
    listEl.innerHTML =
      errorHtml ||
      `<div class="p-3 text-center text-[11px] text-[#8C8880]">${
        q ? 'No matching tracks.' : 'No saved tracks yet.'
      }</div>`;
    listEl.querySelector<HTMLButtonElement>('[data-sb-retry]')?.addEventListener('click', () => {
      onRetry?.();
    });
    return;
  }

  const draftHtml = showDraft ? buildDraftRowHtml(dirty) : '';
  const emptySavedHint =
    showDraft && !items.length && !q && !libUi.sidebarError
      ? '<div class="px-2 py-2 text-center text-[10.5px] text-[#78746C]">No saved tracks yet.</div>'
      : '';

  listEl.innerHTML = errorHtml + draftHtml + items
    .map((tr) => {
      const isActive = tr.id === activeId;
      const isExpanded = libUi.expandedSidebarHistoryId === tr.id;
      const isLoading = libUi.loadingSidebarHistoryId === tr.id;
      const cachedVerList = libUi.sidebarTrackVersionsCache.get(tr.id) ?? [];
      const activeBadge = isActive
        ? dirty
          ? '<span class="sb-active-pill save-state-pill !py-0 !px-1.5 !text-[9px] is-dirty"><span class="w-1.5 h-1.5 rounded-full unsaved-dot"></span>Unsaved</span>'
          : libUi.viewingVersion !== null
            ? `<span class="sb-active-pill save-state-pill !py-0 !px-1.5 !text-[9px] is-viewing">Viewing v${libUi.viewingVersion}</span>`
            : '<span class="sb-active-pill save-state-pill !py-0 !px-1.5 !text-[9px] is-saved">Saved</span>'
        : '';

      const drawerHtml = isExpanded
        ? `<div class="sb-ver-drawer">
            ${
              isLoading
                ? '<div class="px-1.5 py-1 text-[10px] text-[#8C8880]">Loading versions…</div>'
                : cachedVerList.length
                  ? cachedVerList
                      .map((v) => {
                        const isLatest = v.version === tr.latestVersion;
                        const isCur = isActive && (libUi.viewingVersion ?? tr.latestVersion) === v.version;
                        const note = (v.note || '').trim();
                        const rel = formatRelativeTime(v.createdAt);
                        return `<div class="flex items-center gap-0.5">
                          <button type="button" class="sb-ver-item flex-1 min-w-0 ${isCur ? 'is-current' : ''}" data-sb-ver="${escapeHtml(v.id)}" data-sb-track="${escapeHtml(tr.id)}" title="${escapeHtml(note || 'Click to view this version')}">
                            <span class="flex items-center gap-1.5 min-w-0">
                              <span class="font-mono-tech font-semibold shrink-0">v${v.version}</span>
                              <span class="truncate text-[10px] opacity-85">${escapeHtml(note || (isLatest ? 'Latest' : 'Saved'))}</span>
                            </span>
                            <span class="font-mono-tech text-[9.5px] opacity-70 shrink-0">${isLatest ? 'latest' : escapeHtml(rel)}</span>
                          </button>
                          <button type="button" class="px-1.5 py-1 rounded-[3px] border border-transparent hover:border-[#394456] hover:bg-[#1C222B] text-[9.5px] font-mono-tech text-[#8AC4F7] cursor-pointer shrink-0" data-sb-ver-diff="${escapeHtml(v.id)}" data-sb-track="${escapeHtml(tr.id)}" title="Show what changed in v${v.version}${v.version > 1 ? ` vs v${v.version - 1}` : ''}">Δ</button>
                        </div>`;
                      })
                      .join('')
                  : '<div class="px-1.5 py-1 text-[10px] text-[#8C8880]">No versions found.</div>'
            }
            <button type="button" class="mt-0.5 text-[9.5px] font-mono-tech text-[#8AC4F7] hover:underline text-left px-1.5 py-0.5 cursor-pointer" data-sb-act="history-modal">Open full history…</button>
          </div>`
        : '';

      return `
        <div class="sb-track-item p-2 rounded-[3px] border cursor-pointer transition-colors ${
          isActive
            ? dirty
              ? 'border-[#E5A23A]/75 bg-[#231D12]'
              : isViewingOld
                ? 'border-[#5A9BD4]/70 bg-[#14202C]'
                : 'border-[#4FA88B]/70 bg-[#15221E]'
            : 'border-[#262930] bg-[#141517] hover:border-[#454A55] hover:bg-[#191C21]'
        }" data-id="${escapeHtml(tr.id)}">
          <div class="flex items-center justify-between gap-1.5 min-w-0">
            <span class="text-[12px] font-medium text-[#E8E4DA] truncate">${escapeHtml(tr.title)}</span>
            <div class="flex items-center gap-1 shrink-0">
              ${activeBadge}
              <span class="font-mono-tech text-[9.5px] px-1 py-0.5 rounded bg-[#23262C] text-[#A6A196]">v${tr.latestVersion}</span>
            </div>
          </div>
          <div class="flex items-center justify-between gap-1 mt-1">
            <span class="font-mono-tech text-[10px] text-[#8C8880] truncate">${escapeHtml(tr.keyMode)} · ${tr.bpm} · ${tr.totalBars}b</span>
            <div class="flex items-center gap-0.5 shrink-0">
              <button type="button" class="px-1 py-0.5 rounded text-[10px] text-[#8AC4F7] hover:bg-white/10 cursor-pointer ${isExpanded ? 'bg-[#5A9BD4]/18' : ''}" data-sb-act="history" title="Expand or collapse version history" aria-expanded="${isExpanded}">Hist ${isExpanded ? '▴' : '▾'}</button>
              <button type="button" class="px-1 py-0.5 rounded text-[10px] text-[#A6A196] hover:bg-white/10 cursor-pointer" data-sb-act="copy" title="Make a copy">Copy</button>
            </div>
          </div>
          ${drawerHtml}
        </div>
      `;
    })
    .join('') + emptySavedHint;

  listEl.querySelector<HTMLButtonElement>('[data-sb-retry]')?.addEventListener('click', () => {
    onRetry?.();
  });

  listEl.querySelectorAll<HTMLElement>('.sb-track-item').forEach((row) => {
    const id = row.dataset.id!;
    row.addEventListener('click', (e) => {
      if ((e.target as HTMLElement).closest('[data-sb-act], [data-sb-ver]')) return;
      void actions.onOpenTrack(id, false);
    });
    row.querySelector<HTMLButtonElement>('[data-sb-act="history"]')?.addEventListener('click', (e) => {
      e.stopPropagation();
      void toggleSidebarTrackHistory(id, actions, onRetry);
    });
    row.querySelector<HTMLButtonElement>('[data-sb-act="history-modal"]')?.addEventListener('click', (e) => {
      e.stopPropagation();
      void actions.onOpenHistory(id);
    });
    row.querySelector<HTMLButtonElement>('[data-sb-act="copy"]')?.addEventListener('click', (e) => {
      e.stopPropagation();
      void actions.onDuplicateTrack(id);
    });
    row.querySelectorAll<HTMLButtonElement>('[data-sb-ver]').forEach((btn) => {
      btn.addEventListener('click', (e) => {
        e.stopPropagation();
        const vid = btn.dataset.sbVer!;
        const tid = btn.dataset.sbTrack!;
        void actions.onPreviewVersion(tid, vid);
      });
    });
    row.querySelectorAll<HTMLButtonElement>('[data-sb-ver-diff]').forEach((btn) => {
      btn.addEventListener('click', (e) => {
        e.stopPropagation();
        const vid = btn.dataset.sbVerDiff!;
        const tid = btn.dataset.sbTrack!;
        void actions.onOpenHistory(tid, vid);
      });
    });
  });
}

export async function toggleSidebarTrackHistory(
  trackId: string,
  actions: TrackSidebarActions,
  onRetry?: () => void
): Promise<void> {
  if (libUi.expandedSidebarHistoryId === trackId) {
    libUi.expandedSidebarHistoryId = null;
    renderSidebarList(actions, onRetry);
    return;
  }
  libUi.expandedSidebarHistoryId = trackId;
  libUi.loadingSidebarHistoryId = !libUi.sidebarTrackVersionsCache.has(trackId) ? trackId : null;
  renderSidebarList(actions, onRetry);
  try {
    const res = await listTrackVersions(trackId);
    libUi.sidebarTrackVersionsCache.set(trackId, res.versions);
    if (getActiveCloudTrack()?.id === trackId) {
      libUi.sidebarVersionsTrackId = trackId;
      libUi.sidebarVersions = res.versions;
      syncSidebarVersionSelect();
    }
  } catch (err) {
    handleCloudError(err, 'Could not load version history.', onRetry);
  } finally {
    libUi.loadingSidebarHistoryId = null;
    renderSidebarList(actions, onRetry);
  }
}
