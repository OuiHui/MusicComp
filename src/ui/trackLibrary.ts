import { audioEngine } from '../audio/engine';
import { resetChangeObserver } from '../core/changeLog';
import {
  CloudApiError,
  copyTrackFromVersion,
  createCloudTrack,
  deleteCloudTrack,
  formatRelativeTime,
  getActiveCloudTrack,
  getCloudTrack,
  getTrackVersion,
  isCloudTrackDirty,
  listCloudTracks,
  listTrackVersions,
  parseTagsInput,
  patchCloudBaselineTitle,
  renameCloudTrack,
  restoreTrackVersion,
  setActiveCloudTrack,
  updateActiveCloudTrackMeta,
  updateCloudTrack,
  type CloudTrackSummary,
  type CloudTrackVersionSummary,
  type TrackSortOrder,
} from '../core/cloudTracks';
import { diffProjects, type ProjectDiff } from '../core/projectDiff';
import { clearSelectedBarRange, clearSelection } from '../core/selection';
import {
  applySerializedProject,
  repairAllPitchedBars,
  resetToEmptySheet,
  saveSnapshot,
  serializeState,
  state,
} from '../core/state';
import type { SerializedProject } from '../core/types';
import {
  bindChangeReviewEvents,
  openSaveReviewModal,
  setViewingVersionGetter,
  updateLiveChangesUI,
  type SaveReviewPayload,
} from './changeReview';
import { mountInteractiveDiff } from './diffView';
import { showToast } from './toast';
import { closeFileMenu } from './transport';

type LibraryTab = 'tracks' | 'history';

const SIDEBAR_OPEN_KEY = 'cadencelab_tracks_sidebar_open_v1';

let cachedTracks: CloudTrackSummary[] = [];
let cachedVersions: CloudTrackVersionSummary[] = [];
let historyTrack: CloudTrackSummary | null = null;
let sidebarVersions: CloudTrackVersionSummary[] = [];
let sidebarVersionsTrackId: string | null = null;
let viewingVersion: number | null = null;
let expandedSidebarHistoryId: string | null = null;
let loadingSidebarHistoryId: string | null = null;
const sidebarTrackVersionsCache = new Map<string, CloudTrackVersionSummary[]>();
const versionProjectCache = new Map<string, SerializedProject>();
const versionDiffCache = new Map<string, ProjectDiff>();
let expandedHistoryDiffId: string | null = null;
let loadingHistoryDiffId: string | null = null;
let comparePanelVisible = false;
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
  const unsavedBadge = document.getElementById('lib-unsaved-badge');
  const prevBtn = document.getElementById('btn-track-prev') as HTMLButtonElement | null;
  const nextBtn = document.getElementById('btn-track-next') as HTMLButtonElement | null;
  const active = getActiveCloudTrack();
  const dirty = isCloudTrackDirty();

  if (dot) {
    if (dirty) dot.className = 'w-2 h-2 rounded-full unsaved-dot shrink-0';
    else if (active && viewingVersion !== null) dot.className = 'w-2 h-2 rounded-full bg-[#5A9BD4] shrink-0';
    else if (active) dot.className = 'w-2 h-2 rounded-full bg-[#4FA88B] shrink-0';
    else dot.className = 'w-2 h-2 rounded-full bg-[#5B606A] shrink-0';
  }
  if (nameLbl) {
    if (active) {
      const short = active.title.length > 16 ? `${active.title.slice(0, 15)}…` : active.title;
      const shownVer = viewingVersion ?? active.latestVersion;
      nameLbl.textContent = `${short} · v${shownVer}`;
    } else {
      nameLbl.textContent = 'Library';
    }
  }
  if (unsavedBadge) {
    unsavedBadge.classList.toggle('hidden', !dirty);
  }
  if (btn) {
    const isViewingOld = Boolean(active) && viewingVersion !== null && !dirty;
    btn.classList.toggle('lib-btn-dirty', dirty);
    btn.classList.toggle('lib-btn-viewing', isViewingOld);
    btn.classList.toggle('lib-btn-synced', Boolean(active) && !dirty && viewingVersion === null);
    if (!active && dirty) {
      btn.title = 'Unsaved changes — press Ctrl+S or click to save as v1 in MongoDB';
    } else if (!active) {
      btn.title = 'Cloud Track Library (MongoDB) — Save & open composed tracks';
    } else if (dirty) {
      const shownVer = viewingVersion ?? active.latestVersion;
      btn.title = `"${active.title}" (from v${shownVer}) has unsaved changes — Ctrl+S saves as new version v${active.latestVersion + 1}`;
    } else if (viewingVersion !== null) {
      btn.title = `Viewing previous version v${viewingVersion} of "${active.title}" (latest is v${active.latestVersion}) — Save creates v${active.latestVersion + 1}`;
    } else {
      btn.title = `Saved in MongoDB: "${active.title}" (v${active.latestVersion}) · Next save creates v${active.latestVersion + 1}`;
    }
  }

  // Sync Export/Save dropdown menu item label
  const menuTitle = document.getElementById('menu-save-title');
  const menuDesc = document.getElementById('menu-save-desc');
  const menuBadge = document.getElementById('menu-save-badge');
  if (menuTitle) {
    menuTitle.textContent = active
      ? `Save New Version v${active.latestVersion + 1} (Ctrl+S)`
      : 'Save New Track · v1 (Ctrl+S)';
  }
  if (menuDesc) {
    menuDesc.textContent = active
      ? `Creates v${active.latestVersion + 1} · keeps v${active.latestVersion} preserved in History`
      : 'Creates a new track (v1) in MongoDB';
  }
  if (menuBadge) {
    menuBadge.classList.toggle('hidden', !dirty);
  }

  const canCycle = cachedTracks.length >= 2;
  if (prevBtn) prevBtn.disabled = !canCycle || isBusy;
  if (nextBtn) nextBtn.disabled = !canCycle || isBusy;

  const sidebarOpen = isSidebarOpen();
  const sideBtn = document.getElementById('btn-tracks-sidebar');
  if (sideBtn) {
    sideBtn.classList.toggle('active', sidebarOpen);
    sideBtn.setAttribute('aria-expanded', String(sidebarOpen));
  }
  const closeSideBtn = document.getElementById('btn-close-sidebar');
  if (closeSideBtn) {
    closeSideBtn.setAttribute('aria-expanded', String(sidebarOpen));
  }
  const reopenLeft = document.getElementById('tracks-sidebar-reopen');
  if (reopenLeft) {
    reopenLeft.classList.toggle('hidden', sidebarOpen);
    reopenLeft.classList.toggle('flex', !sidebarOpen);
    reopenLeft.setAttribute('aria-expanded', String(sidebarOpen));
  }

  updateSidebarActiveHeader();
  updateActiveRowIndicators();
  syncSaveFormFromState();
  updateLiveChangesUI();
}

function updateActiveRowIndicators(): void {
  const activeId = getActiveCloudTrack()?.id ?? null;
  const dirty = isCloudTrackDirty();
  const isViewingOld = viewingVersion !== null && !dirty;

  document.querySelectorAll<HTMLElement>('.sb-track-item').forEach((row) => {
    const isActive = Boolean(activeId && row.dataset.id === activeId);
    if (!isActive) return;
    row.classList.toggle('border-[#E5A23A]/75', dirty);
    row.classList.toggle('bg-[#231D12]', dirty);
    row.classList.toggle('border-[#5A9BD4]/70', isViewingOld);
    row.classList.toggle('bg-[#14202C]', isViewingOld);
    row.classList.toggle('border-[#4FA88B]/70', !dirty && !isViewingOld);
    row.classList.toggle('bg-[#15221E]', !dirty && !isViewingOld);
    const stateTag = row.querySelector<HTMLElement>('.sb-active-pill');
    if (stateTag) {
      if (dirty) {
        stateTag.className = 'sb-active-pill save-state-pill !py-0 !px-1.5 !text-[9px] is-dirty';
        stateTag.innerHTML = '<span class="w-1.5 h-1.5 rounded-full unsaved-dot"></span>Unsaved';
      } else if (viewingVersion !== null) {
        stateTag.className = 'sb-active-pill save-state-pill !py-0 !px-1.5 !text-[9px] is-viewing';
        stateTag.textContent = `Viewing v${viewingVersion}`;
      } else {
        stateTag.className = 'sb-active-pill save-state-pill !py-0 !px-1.5 !text-[9px] is-saved';
        stateTag.textContent = 'Saved';
      }
    }
  });

  document.querySelectorAll<HTMLElement>('.lib-track-row').forEach((row) => {
    const isActive = Boolean(activeId && row.dataset.id === activeId);
    if (!isActive || row.dataset.id === editingId) return;
    row.classList.toggle('border-[#E5A23A]/75', dirty);
    row.classList.toggle('bg-[#211B11]', dirty);
    row.classList.toggle('border-[#5A9BD4]/65', isViewingOld);
    row.classList.toggle('bg-[#14202C]', isViewingOld);
    row.classList.toggle('border-[#4FA88B]/60', !dirty && !isViewingOld);
    row.classList.toggle('bg-[#151D1A]', !dirty && !isViewingOld);
    const stateTag = row.querySelector<HTMLElement>('.lib-active-pill');
    if (stateTag) {
      if (dirty) {
        stateTag.className = 'lib-active-pill save-state-pill shrink-0 is-dirty';
        stateTag.innerHTML = '<span class="w-1.5 h-1.5 rounded-full unsaved-dot"></span>Unsaved';
      } else if (viewingVersion !== null) {
        stateTag.className = 'lib-active-pill save-state-pill shrink-0 is-viewing';
        stateTag.textContent = `Viewing v${viewingVersion}`;
      } else {
        stateTag.className = 'lib-active-pill save-state-pill shrink-0 is-saved';
        stateTag.textContent = 'Saved';
      }
    }
  });
}

function syncSidebarVersionSelect(): void {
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
  const targetVer = viewingVersion ?? active.latestVersion;
  const versions = sidebarVersionsTrackId === active.id ? sidebarVersions : [];

  if (!versions.length) {
    sel.innerHTML = `<option value="">v${active.latestVersion} (Latest)</option>`;
    sel.disabled = true;
  } else {
    sel.disabled = isBusy;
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
    const showBack = viewingVersion !== null && viewingVersion !== active.latestVersion;
    latestBtn.classList.toggle('hidden', !showBack);
    latestBtn.textContent = `v${active.latestVersion}`;
    latestBtn.title = `Return to latest version (v${active.latestVersion})`;
  }
}

async function loadSidebarVersionsForActive(force = false): Promise<void> {
  const active = getActiveCloudTrack();
  if (!active) {
    sidebarVersions = [];
    sidebarVersionsTrackId = null;
    syncSidebarVersionSelect();
    return;
  }
  if (!force && sidebarVersionsTrackId === active.id && sidebarVersions.length > 0) {
    syncSidebarVersionSelect();
    return;
  }
  try {
    const res = await listTrackVersions(active.id);
    sidebarVersionsTrackId = active.id;
    sidebarVersions = res.versions;
    sidebarTrackVersionsCache.set(active.id, res.versions);
    syncSidebarVersionSelect();
  } catch {
    syncSidebarVersionSelect();
  }
}

function updateSidebarActiveHeader(): void {
  const active = getActiveCloudTrack();
  const dirty = isCloudTrackDirty();
  const el = document.getElementById('sidebar-active-info');
  const pill = document.getElementById('sidebar-dirty-pill');
  const flowEl = document.getElementById('sidebar-version-flow');
  const hintText = document.getElementById('sidebar-version-text');
  const hintBox = document.getElementById('sidebar-version-hint');
  const saveBtn = document.getElementById('btn-sidebar-save') as HTMLButtonElement | null;
  const verBtn = document.getElementById('btn-sidebar-history') as HTMLButtonElement | null;
  const baseVer = active ? (viewingVersion ?? active.latestVersion) : null;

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
      pill.innerHTML = `<span class="w-1.5 h-1.5 rounded-full unsaved-dot"></span>${viewingVersion !== null ? `Unsaved · v${viewingVersion}` : 'Unsaved'}`;
    } else if (dirty) {
      pill.className = 'save-state-pill is-dirty';
      pill.innerHTML = '<span class="w-1.5 h-1.5 rounded-full unsaved-dot"></span>Unsaved';
    } else if (active && viewingVersion !== null) {
      pill.className = 'save-state-pill is-viewing';
      pill.textContent = `Viewing v${viewingVersion}`;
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
        : viewingVersion !== null
          ? `Previewing · Save adds v${active.latestVersion + 1}`
          : 'Creates a new version'
      : 'Creates a new track';
  }
  if (hintBox) {
    hintBox.className = `flex items-center gap-1.5 text-[10px] font-mono-tech px-1.5 py-1 rounded-[3px] border ${
      dirty
        ? 'bg-[#261D10] border-[#664C22] text-[#EED097]'
        : viewingVersion !== null
          ? 'bg-[#141F2B] border-[#2C4866] text-[#B8D8F8]'
          : 'bg-[#161920] border-[#252A34] text-[#9A958B]'
    }`;
  }
  if (saveBtn) {
    const nextLabel = active ? `Save v${active.latestVersion + 1}` : 'Save v1';
    saveBtn.textContent = nextLabel;
    saveBtn.title = active
      ? `Creates new version v${active.latestVersion + 1} — keeps v1–v${active.latestVersion} in History (Ctrl+S)`
      : 'Saves a new track (v1) to MongoDB (Ctrl+S)';
    saveBtn.classList.toggle('save-btn-dirty', dirty);
    saveBtn.classList.toggle('primary-active', !dirty);
  }
  if (verBtn) verBtn.disabled = !active;
  syncSidebarVersionSelect();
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
  const dirty = isCloudTrackDirty();
  const modal = document.getElementById('library-modal');
  const isModalVisible = Boolean(modal && !modal.classList.contains('hidden'));
  const titleInp = document.getElementById('lib-save-title') as HTMLInputElement | null;
  const tagsInp = document.getElementById('lib-save-tags') as HTMLInputElement | null;
  const saveNewBtn = document.getElementById('btn-lib-save-new') as HTMLButtonElement | null;
  const updateBtn = document.getElementById('btn-lib-update-current') as HTMLButtonElement | null;
  const activeLbl = document.getElementById('lib-active-label');
  const verCallout = document.getElementById('lib-version-callout');
  const verFlow = document.getElementById('lib-version-flow');
  const verDesc = document.getElementById('lib-version-desc');

  // Avoid overwriting what the user is actively typing while the modal is open
  if (titleInp && (!isModalVisible || document.activeElement !== titleInp) && !titleInp.value.trim()) {
    titleInp.value = active?.title || state.metadata.title || 'Untitled Composition';
  }
  if (tagsInp && (!isModalVisible || document.activeElement !== tagsInp) && !tagsInp.value.trim() && active?.tags?.length) {
    tagsInp.value = active.tags.join(', ');
  }
  if (updateBtn) {
    updateBtn.classList.toggle('hidden', !active);
    updateBtn.disabled = isBusy || !active;
    if (active) {
      updateBtn.textContent = `Save New v${active.latestVersion + 1}`;
      updateBtn.classList.toggle('save-btn-dirty', dirty);
      updateBtn.classList.toggle('primary-active', !dirty);
    }
  }
  if (saveNewBtn) {
    saveNewBtn.disabled = isBusy;
    saveNewBtn.textContent = active ? 'Save as Separate Track' : 'Save New Track (v1)';
    saveNewBtn.classList.toggle('primary-active', !active && !dirty);
    saveNewBtn.classList.toggle('save-btn-dirty', !active && dirty);
  }
  if (activeLbl) {
    if (active && dirty) {
      const shownVer = viewingVersion ?? active.latestVersion;
      activeLbl.className = 'save-state-pill is-dirty';
      activeLbl.innerHTML = `<span class="w-1.5 h-1.5 rounded-full unsaved-dot"></span>Unsaved changes · v${shownVer}`;
    } else if (active && viewingVersion !== null) {
      activeLbl.className = 'save-state-pill is-viewing';
      activeLbl.textContent = `Viewing v${viewingVersion} (latest v${active.latestVersion})`;
    } else if (active) {
      activeLbl.className = 'save-state-pill is-saved';
      activeLbl.textContent = `Saved · v${active.latestVersion}`;
    } else if (dirty) {
      activeLbl.className = 'save-state-pill is-dirty';
      activeLbl.innerHTML = '<span class="w-1.5 h-1.5 rounded-full unsaved-dot"></span>Unsaved changes';
    } else {
      activeLbl.className = 'save-state-pill is-untracked';
      activeLbl.textContent = 'Not saved yet';
    }
  }
  if (verCallout && verFlow && verDesc) {
    if (active) {
      const baseVer = viewingVersion ?? active.latestVersion;
      verFlow.textContent = `v${baseVer} → v${active.latestVersion + 1}`;
      verDesc.textContent = `Saving creates a new version (v${active.latestVersion + 1}) — v1–v${active.latestVersion} stay preserved in History.`;
      verCallout.className = `flex items-center gap-2 px-2.5 py-1.5 rounded-[4px] border text-[11px] ${
        dirty
          ? 'bg-[#251D11] border-[#664C22] text-[#F2D7A4]'
          : viewingVersion !== null
            ? 'bg-[#141F2B] border-[#2C4866] text-[#B8D8F8]'
            : 'bg-[#141A22] border-[#2B3D52] text-[#B9CCE0]'
      }`;
    } else {
      verFlow.textContent = 'New v1';
      verDesc.textContent = 'Saving creates version v1 — future saves add new versions in History.';
      verCallout.className = `flex items-center gap-2 px-2.5 py-1.5 rounded-[4px] border text-[11px] ${
        dirty
          ? 'bg-[#251D11] border-[#664C22] text-[#F2D7A4]'
          : 'bg-[#141A22] border-[#2B3D52] text-[#B9CCE0]'
      }`;
    }
  }
}

function populateSaveFormFields(): void {
  const active = getActiveCloudTrack();
  const titleInp = document.getElementById('lib-save-title') as HTMLInputElement | null;
  const tagsInp = document.getElementById('lib-save-tags') as HTMLInputElement | null;
  if (titleInp) titleInp.value = active?.title || state.metadata.title || 'Untitled Composition';
  if (tagsInp) tagsInp.value = (active?.tags ?? []).join(', ');
  syncSaveFormFromState();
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
  const dirty = isCloudTrackDirty();
  const isViewingOld = viewingVersion !== null && !dirty;
  listEl.innerHTML = items
    .map((tr) => {
      const isActive = tr.id === activeId;
      const isExpanded = expandedSidebarHistoryId === tr.id;
      const isLoading = loadingSidebarHistoryId === tr.id;
      const cachedVerList = sidebarTrackVersionsCache.get(tr.id) ?? [];
      const activeBadge = isActive
        ? dirty
          ? '<span class="sb-active-pill save-state-pill !py-0 !px-1.5 !text-[9px] is-dirty"><span class="w-1.5 h-1.5 rounded-full unsaved-dot"></span>Unsaved</span>'
          : viewingVersion !== null
            ? `<span class="sb-active-pill save-state-pill !py-0 !px-1.5 !text-[9px] is-viewing">Viewing v${viewingVersion}</span>`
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
                        const isCur = isActive && (viewingVersion ?? tr.latestVersion) === v.version;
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
    .join('');

  listEl.querySelectorAll<HTMLElement>('.sb-track-item').forEach((row) => {
    const id = row.dataset.id!;
    row.addEventListener('click', (e) => {
      if ((e.target as HTMLElement).closest('[data-sb-act], [data-sb-ver]')) return;
      void handleOpenTrack(id, false);
    });
    row.querySelector<HTMLButtonElement>('[data-sb-act="history"]')?.addEventListener('click', (e) => {
      e.stopPropagation();
      void toggleSidebarTrackHistory(id);
    });
    row.querySelector<HTMLButtonElement>('[data-sb-act="history-modal"]')?.addEventListener('click', (e) => {
      e.stopPropagation();
      void openHistoryForTrack(id);
    });
    row.querySelector<HTMLButtonElement>('[data-sb-act="copy"]')?.addEventListener('click', (e) => {
      e.stopPropagation();
      void handleDuplicateTrack(id);
    });
    row.querySelectorAll<HTMLButtonElement>('[data-sb-ver]').forEach((btn) => {
      btn.addEventListener('click', (e) => {
        e.stopPropagation();
        const vid = btn.dataset.sbVer!;
        const tid = btn.dataset.sbTrack!;
        void handlePreviewVersion(tid, vid);
      });
    });
    row.querySelectorAll<HTMLButtonElement>('[data-sb-ver-diff]').forEach((btn) => {
      btn.addEventListener('click', (e) => {
        e.stopPropagation();
        const vid = btn.dataset.sbVerDiff!;
        const tid = btn.dataset.sbTrack!;
        void openHistoryForTrack(tid, vid);
      });
    });
  });
}

async function toggleSidebarTrackHistory(trackId: string): Promise<void> {
  if (expandedSidebarHistoryId === trackId) {
    expandedSidebarHistoryId = null;
    renderSidebarList();
    return;
  }
  expandedSidebarHistoryId = trackId;
  loadingSidebarHistoryId = !sidebarTrackVersionsCache.has(trackId) ? trackId : null;
  renderSidebarList();
  try {
    const res = await listTrackVersions(trackId);
    sidebarTrackVersionsCache.set(trackId, res.versions);
    if (getActiveCloudTrack()?.id === trackId) {
      sidebarVersionsTrackId = trackId;
      sidebarVersions = res.versions;
      syncSidebarVersionSelect();
    }
  } catch (err) {
    handleCloudError(err, 'Could not load version history.');
  } finally {
    loadingSidebarHistoryId = null;
    renderSidebarList();
  }
}

async function handlePreviewVersion(trackId: string, versionId: string): Promise<void> {
  if (isBusy || !versionId) return;
  isBusy = true;
  syncSidebarVersionSelect();
  try {
    const { version, project } = await getTrackVersion(trackId, versionId);
    const trackMeta =
      cachedTracks.find((t) => t.id === trackId) ??
      (getActiveCloudTrack()?.id === trackId
        ? {
            id: trackId,
            title: getActiveCloudTrack()!.title,
            tags: getActiveCloudTrack()!.tags,
            latestVersion: getActiveCloudTrack()!.latestVersion,
            updatedAt: getActiveCloudTrack()!.updatedAt,
          }
        : null);

    let resolvedTrack = trackMeta;
    if (!resolvedTrack) {
      const fetched = await listTrackVersions(trackId);
      resolvedTrack = fetched.track;
      sidebarTrackVersionsCache.set(trackId, fetched.versions);
    }

    saveSnapshot();
    applySerializedProject(project);
    repairAllPitchedBars(state, { fillGapsWithRests: true });
    state.metadata.title = resolvedTrack.title;
    viewingVersion = version.version === resolvedTrack.latestVersion ? null : version.version;
    const snap = serializeState(state);
    setActiveCloudTrack(
      {
        id: resolvedTrack.id,
        title: resolvedTrack.title,
        tags: resolvedTrack.tags,
        latestVersion: resolvedTrack.latestVersion,
        updatedAt: resolvedTrack.updatedAt,
      },
      snap
    );
    resetChangeObserver(snap);
    versionProjectCache.set(`${resolvedTrack.id}:${version.id}`, project);
    audioEngine.syncAllChannelStrips();
    audioEngine.syncAllLaneReverbs();
    audioEngine.syncMasterFX();
    updateLibraryButtonUI();
    renderTrackList();
    modalOnChange?.();
    if (sidebarVersionsTrackId !== resolvedTrack.id) {
      void loadSidebarVersionsForActive(true);
    }
    showToast(
      viewingVersion !== null
        ? `Viewing v${viewingVersion} of "${resolvedTrack.title}" (Save creates new v${resolvedTrack.latestVersion + 1}).`
        : `Returned to latest v${resolvedTrack.latestVersion} of "${resolvedTrack.title}".`
    );
  } catch (err) {
    handleCloudError(err, 'Could not load version.');
  } finally {
    isBusy = false;
    syncSidebarVersionSelect();
    updateLibraryButtonUI();
  }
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
  const dirty = isCloudTrackDirty();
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
          isActive
            ? dirty
              ? 'border-[#E5A23A]/75 bg-[#211B11]'
              : viewingVersion !== null
                ? 'border-[#5A9BD4]/65 bg-[#14202C]'
                : 'border-[#4FA88B]/60 bg-[#151D1A]'
            : 'border-[#2C2F35] bg-[#141517]'
        } hover:border-[#454A55] flex flex-col sm:flex-row sm:items-center justify-between gap-2" data-id="${escapeHtml(tr.id)}">
          <div class="min-w-0 flex-1">
            <div class="flex items-center gap-2 min-w-0">
              <span class="font-medium text-[13px] text-[#E8E4DA] truncate">${escapeHtml(tr.title)}</span>
              <span class="px-1.5 py-0.5 rounded text-[9.5px] font-mono-tech bg-[#23262C] text-[#B6B1A6] shrink-0">v${tr.latestVersion} (${tr.versionCount})</span>
              ${
                isActive
                  ? dirty
                    ? '<span class="lib-active-pill save-state-pill is-dirty shrink-0"><span class="w-1.5 h-1.5 rounded-full unsaved-dot"></span>Unsaved</span>'
                    : viewingVersion !== null
                      ? `<span class="lib-active-pill save-state-pill is-viewing shrink-0">Viewing v${viewingVersion}</span>`
                      : '<span class="lib-active-pill save-state-pill is-saved shrink-0">Saved</span>'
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

async function fetchVersionProjectCached(trackId: string, versionId: string): Promise<SerializedProject> {
  const key = `${trackId}:${versionId}`;
  const hit = versionProjectCache.get(key);
  if (hit) return hit;
  const { project } = await getTrackVersion(trackId, versionId);
  versionProjectCache.set(key, project);
  return project;
}

function syncHistoryCompareBar(): void {
  const bar = document.getElementById('lib-history-compare-bar');
  const fromSel = document.getElementById('lib-cmp-from') as HTMLSelectElement | null;
  const toSel = document.getElementById('lib-cmp-to') as HTMLSelectElement | null;
  const hideBtn = document.getElementById('btn-lib-compare-close');
  const panel = document.getElementById('lib-history-compare-panel');
  if (!bar || !fromSel || !toSel) return;

  if (!historyTrack || cachedVersions.length === 0) {
    bar.classList.add('hidden');
    panel?.classList.add('hidden');
    return;
  }

  bar.classList.remove('hidden');
  const prevFrom = fromSel.value;
  const prevTo = toSel.value;
  const asc = [...cachedVersions].sort((a, b) => a.version - b.version);

  const verOpts = asc
    .map((v) => `<option value="${escapeHtml(v.id)}">v${v.version}${v.note ? ` · ${escapeHtml(v.note.slice(0, 18))}` : ''}</option>`)
    .join('');

  fromSel.innerHTML = verOpts;
  toSel.innerHTML = `${verOpts}<option value="__draft__">Current Draft</option>`;

  if (prevFrom && [...fromSel.options].some((o) => o.value === prevFrom)) {
    fromSel.value = prevFrom;
  } else if (asc.length >= 2) {
    fromSel.value = asc[asc.length - 2].id;
  } else {
    fromSel.value = asc[0].id;
  }

  if (prevTo && [...toSel.options].some((o) => o.value === prevTo)) {
    toSel.value = prevTo;
  } else {
    toSel.value = asc[asc.length - 1].id;
  }

  if (hideBtn) hideBtn.classList.toggle('hidden', !comparePanelVisible);
  if (panel) panel.classList.toggle('hidden', !comparePanelVisible);
}

async function handleRunVersionCompare(): Promise<void> {
  if (!historyTrack) return;
  const fromSel = document.getElementById('lib-cmp-from') as HTMLSelectElement | null;
  const toSel = document.getElementById('lib-cmp-to') as HTMLSelectElement | null;
  const panel = document.getElementById('lib-history-compare-panel');
  const hideBtn = document.getElementById('btn-lib-compare-close');
  if (!fromSel?.value || !toSel?.value || !panel) return;

  comparePanelVisible = true;
  panel.classList.remove('hidden');
  hideBtn?.classList.remove('hidden');
  panel.innerHTML = `<div class="py-4 text-center text-[11px] text-[#8C8880]">Computing version diff…</div>`;

  try {
    const fromVer = cachedVersions.find((v) => v.id === fromSel.value);
    const toIsDraft = toSel.value === '__draft__';
    const toVer = toIsDraft ? null : cachedVersions.find((v) => v.id === toSel.value);
    const fromProj = await fetchVersionProjectCached(historyTrack.id, fromSel.value);
    const toProj = toIsDraft
      ? (JSON.parse(serializeState(state)) as SerializedProject)
      : await fetchVersionProjectCached(historyTrack.id, toSel.value);

    const diff = diffProjects(fromProj, toProj);
    mountInteractiveDiff(panel, diff, {
      showFilters: !diff.isEmpty,
      fromLabel: fromVer ? `v${fromVer.version}` : 'From',
      toLabel: toIsDraft ? 'Current Draft' : toVer ? `v${toVer.version}` : 'To',
    });
  } catch (err) {
    panel.innerHTML = `<div class="py-3 text-center text-[11px] text-[#F2B3A4]">Could not compare versions.</div>`;
    handleCloudError(err, 'Could not compare versions.');
  }
}

async function toggleHistoryVersionDiff(trackId: string, versionId: string): Promise<void> {
  if (expandedHistoryDiffId === versionId) {
    expandedHistoryDiffId = null;
    renderHistoryList();
    return;
  }
  expandedHistoryDiffId = versionId;
  const ver = cachedVersions.find((v) => v.id === versionId);
  if (!ver) return;

  // cachedVersions is sorted descending by version
  const idx = cachedVersions.findIndex((v) => v.id === versionId);
  const prevVer = idx >= 0 && idx + 1 < cachedVersions.length ? cachedVersions[idx + 1] : null;
  const cacheKey = `${trackId}:${prevVer?.id ?? 'initial'}->${versionId}`;

  if (!versionDiffCache.has(cacheKey)) {
    loadingHistoryDiffId = versionId;
    renderHistoryList();
    try {
      const currProj = await fetchVersionProjectCached(trackId, versionId);
      const prevProj = prevVer ? await fetchVersionProjectCached(trackId, prevVer.id) : null;
      const diff = diffProjects(prevProj, currProj);
      versionDiffCache.set(cacheKey, diff);
    } catch (err) {
      expandedHistoryDiffId = null;
      handleCloudError(err, 'Could not load version diff.');
    } finally {
      loadingHistoryDiffId = null;
    }
  }
  renderHistoryList();
}

function renderHistoryList(): void {
  const titleEl = document.getElementById('lib-history-track-title');
  const listEl = document.getElementById('lib-history-list');
  if (!listEl) return;

  syncHistoryCompareBar();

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
    .map((ver, idx) => {
      const isLatest = ver.version === latestVer;
      const prevVer = idx + 1 < cachedVersions.length ? cachedVersions[idx + 1] : null;
      const isExpanded = expandedHistoryDiffId === ver.id;
      const isLoading = loadingHistoryDiffId === ver.id;
      const rel = formatRelativeTime(ver.createdAt);
      const abs = Number.isNaN(Date.parse(ver.createdAt)) ? '' : new Date(ver.createdAt).toLocaleString();
      const diffCacheKey = `${trackId}:${prevVer?.id ?? 'initial'}->${ver.id}`;
      const cachedDiff = versionDiffCache.get(diffCacheKey);
      const diffHeadline = cachedDiff && !cachedDiff.isEmpty ? cachedDiff.headline : '';

      return `
        <div class="ver-row rounded-[4px] border ${
          isLatest ? 'border-[#4FA88B]/60 bg-[#151D1A]' : 'border-[#2C2F35] bg-[#141517]'
        } flex flex-col" data-vid="${escapeHtml(ver.id)}">
          <div class="p-2.5 flex flex-col sm:flex-row sm:items-center justify-between gap-2">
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
              ${diffHeadline && !isExpanded ? `<div class="mt-1 text-[10px] font-mono-tech text-[#9ED1FF] truncate">${escapeHtml(diffHeadline)}</div>` : ''}
            </div>
            <div class="flex items-center gap-1 shrink-0">
              <button type="button" class="hw-btn ${isExpanded ? 'active' : 'border-[#5A9BD4]/45 text-[#9ED1FF]'} !min-h-[26px] !py-0.5 !px-2 text-[11px]" data-vact="diff" title="${prevVer ? `See exact changes vs v${prevVer.version}` : 'See initial version contents'}">${prevVer ? `Changes vs v${prevVer.version}` : 'Details'}</button>
              <button type="button" class="hw-btn ${isLatest ? '' : 'border-[#5A9BD4]/50 text-[#C8E1F8]'} !min-h-[26px] !py-0.5 !px-2.5 text-[11px]" data-vact="restore" title="Load this version as a new latest version (non-destructive)">${isLatest ? 'Load' : 'Restore'}</button>
              <button type="button" class="hw-btn !min-h-[26px] !py-0.5 !px-2.5 text-[11px]" data-vact="copy" title="Create a new separate track from this version">Make Copy</button>
            </div>
          </div>
          ${
            isExpanded
              ? `<div class="ver-diff-drawer" data-ver-diff-body="${escapeHtml(ver.id)}">${
                  isLoading ? '<div class="py-3 text-center text-[11px] text-[#8C8880]">Comparing with previous version…</div>' : ''
                }</div>`
              : ''
          }
        </div>
      `;
    })
    .join('');

  listEl.querySelectorAll<HTMLElement>('.ver-row').forEach((row) => {
    const vid = row.dataset.vid!;
    row.querySelector<HTMLButtonElement>('[data-vact="diff"]')?.addEventListener('click', () => {
      void toggleHistoryVersionDiff(trackId, vid);
    });
    row.querySelector<HTMLButtonElement>('[data-vact="restore"]')?.addEventListener('click', () => {
      void handleRestoreVersion(trackId, vid);
    });
    row.querySelector<HTMLButtonElement>('[data-vact="copy"]')?.addEventListener('click', () => {
      void handleCopyVersion(trackId, vid);
    });

    if (expandedHistoryDiffId === vid && loadingHistoryDiffId !== vid) {
      const idx = cachedVersions.findIndex((v) => v.id === vid);
      const ver = cachedVersions[idx];
      const prevVer = idx >= 0 && idx + 1 < cachedVersions.length ? cachedVersions[idx + 1] : null;
      const diff = versionDiffCache.get(`${trackId}:${prevVer?.id ?? 'initial'}->${vid}`);
      const drawer = row.querySelector<HTMLElement>(`[data-ver-diff-body="${vid}"]`);
      if (diff && drawer && ver) {
        mountInteractiveDiff(drawer, diff, {
          compact: true,
          showFilters: !diff.isEmpty,
          fromLabel: prevVer ? `v${prevVer.version}` : 'Empty',
          toLabel: `v${ver.version}`,
        });
      }
    }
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

async function openHistoryForTrack(trackId: string, expandVersionId?: string): Promise<void> {
  activeTab = 'history';
  comparePanelVisible = false;
  if (!expandVersionId) expandedHistoryDiffId = null;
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
    if (expandVersionId) {
      await toggleHistoryVersionDiff(trackId, expandVersionId);
    }
  } catch (err) {
    handleCloudError(err, 'Could not load version history.');
    renderHistoryList();
  }
}

async function executeConfirmedSave(payload: SaveReviewPayload): Promise<void> {
  if (isBusy) return;
  const active = getActiveCloudTrack();
  const { mode, title, tags, note } = payload;

  isBusy = true;
  syncSaveFormFromState();
  try {
    state.metadata.title = title;
    const snapshot = serializeState(state);
    const project = JSON.parse(snapshot) as SerializedProject;
    const saved =
      mode === 'update' && active
        ? await updateCloudTrack(active.id, title, project, tags, note)
        : await createCloudTrack(title, project, tags, note);

    const libNote = document.getElementById('lib-save-note') as HTMLInputElement | null;
    if (libNote) libNote.value = '';
    const sbNote = document.getElementById('sidebar-save-note') as HTMLInputElement | null;
    if (sbNote) sbNote.value = '';

    setActiveCloudTrack(
      {
        id: saved.id,
        title: saved.title,
        tags: saved.tags,
        latestVersion: saved.latestVersion,
        updatedAt: saved.updatedAt,
      },
      snapshot
    );
    resetChangeObserver(snapshot);
    viewingVersion = null;
    sidebarTrackVersionsCache.delete(saved.id);
    updateLibraryButtonUI();
    populateSaveFormFields();
    modalOnChange?.();
    await refreshTrackList();
    void loadSidebarVersionsForActive(true);
    if (activeTab === 'history' && historyTrack?.id === saved.id) {
      await openHistoryForTrack(saved.id);
    }
    showToast(
      mode === 'update'
        ? `Saved new version v${saved.latestVersion} of "${saved.title}" (previous version kept in History).`
        : `Saved "${saved.title}" (v1) to MongoDB!`
    );
  } catch (err) {
    if (err instanceof CloudApiError && err.status === 404 && mode === 'update') {
      setActiveCloudTrack(null);
      updateLibraryButtonUI();
      showToast('Previously opened track was deleted — save as a new track.', true);
      return;
    }
    handleCloudError(err, 'Could not save track.');
    throw err;
  } finally {
    isBusy = false;
    syncSaveFormFromState();
  }
}

function handleRequestSave(mode: 'create' | 'update', noteOverride?: string): void {
  const titleInp = document.getElementById('lib-save-title') as HTMLInputElement | null;
  const tagsInp = document.getElementById('lib-save-tags') as HTMLInputElement | null;
  const noteInp = document.getElementById('lib-save-note') as HTMLInputElement | null;
  const active = getActiveCloudTrack();
  const title = (titleInp?.value ?? '').trim() || active?.title || state.metadata.title || 'Untitled Composition';
  const tags = tagsInp ? parseTagsInput(tagsInp.value) : (active?.tags ?? []);
  const note = (noteOverride ?? noteInp?.value ?? '').trim();

  openSaveReviewModal({
    mode: mode === 'update' && active ? 'update' : 'create',
    title,
    tags,
    note,
  });
}

async function handleOpenTrack(id: string, closeModal: boolean): Promise<void> {
  if (isBusy) return;
  isBusy = true;
  try {
    const { track, project } = await getCloudTrack(id);
    saveSnapshot();
    applySerializedProject(project);
    repairAllPitchedBars(state, { fillGapsWithRests: true });
    state.metadata.title = track.title;
    viewingVersion = null;
    const snap = serializeState(state);
    setActiveCloudTrack(
      {
        id: track.id,
        title: track.title,
        tags: track.tags,
        latestVersion: track.latestVersion,
        updatedAt: track.updatedAt,
      },
      snap
    );
    resetChangeObserver(snap);
    audioEngine.syncAllChannelStrips();
    audioEngine.syncAllLaneReverbs();
    audioEngine.syncMasterFX();
    updateLibraryButtonUI();
    if (closeModal) closeTrackLibraryModal();
    renderTrackList();
    modalOnChange?.();
    void loadSidebarVersionsForActive(true);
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
    repairAllPitchedBars(state, { fillGapsWithRests: true });
    state.metadata.title = res.track.title;
    viewingVersion = null;
    sidebarTrackVersionsCache.delete(res.track.id);
    const snap = serializeState(state);
    setActiveCloudTrack(
      {
        id: res.track.id,
        title: res.track.title,
        tags: res.track.tags,
        latestVersion: res.track.latestVersion,
        updatedAt: res.track.updatedAt,
      },
      snap
    );
    resetChangeObserver(snap);
    audioEngine.syncAllChannelStrips();
    audioEngine.syncAllLaneReverbs();
    audioEngine.syncMasterFX();
    updateLibraryButtonUI();
    closeTrackLibraryModal();
    modalOnChange?.();
    void refreshTrackList(true);
    void loadSidebarVersionsForActive(true);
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
    repairAllPitchedBars(state, { fillGapsWithRests: true });
    state.metadata.title = res.track.title;
    viewingVersion = null;
    sidebarTrackVersionsCache.delete(res.track.id);
    const snap = serializeState(state);
    setActiveCloudTrack(
      {
        id: res.track.id,
        title: res.track.title,
        tags: res.track.tags,
        latestVersion: res.track.latestVersion,
        updatedAt: res.track.updatedAt,
      },
      snap
    );
    resetChangeObserver(snap);
    audioEngine.syncAllChannelStrips();
    audioEngine.syncAllLaneReverbs();
    audioEngine.syncMasterFX();
    updateLibraryButtonUI();
    closeTrackLibraryModal();
    modalOnChange?.();
    void refreshTrackList(true);
    void loadSidebarVersionsForActive(true);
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
      patchCloudBaselineTitle(updated.title);
      updateActiveCloudTrackMeta({
        id: updated.id,
        title: updated.title,
        tags: updated.tags,
        latestVersion: updated.latestVersion,
        updatedAt: updated.updatedAt,
      });
      updateLibraryButtonUI();
      populateSaveFormFields();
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
    sidebarTrackVersionsCache.delete(id);
    if (expandedSidebarHistoryId === id) expandedSidebarHistoryId = null;
    if (active && active.id === id) {
      viewingVersion = null;
      sidebarVersions = [];
      sidebarVersionsTrackId = null;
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
  if (willOpen) {
    void refreshTrackList(true);
    void loadSidebarVersionsForActive();
  }
}

export function openTrackLibraryModal(focusSave = false, tab: LibraryTab = 'tracks'): void {
  const modal = document.getElementById('library-modal');
  if (!modal) return;
  editingId = null;
  confirmingDeleteId = null;
  activeTab = tab;
  syncModalTabs();
  populateSaveFormFields();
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
  openSaveReviewModal({
    mode: active ? 'update' : 'create',
    title: state.metadata.title?.trim() || active?.title || 'Untitled Composition',
    tags: active?.tags ?? [],
    note,
  });
}

function startNewEmptyTrack(onChange: () => void, closeModal = false): void {
  resetToEmptySheet(true);
  clearSelection();
  clearSelectedBarRange();
  viewingVersion = null;
  sidebarVersions = [];
  sidebarVersionsTrackId = null;
  const sbNote = document.getElementById('sidebar-save-note') as HTMLInputElement | null;
  if (sbNote) sbNote.value = '';
  const snap = serializeState(state);
  setActiveCloudTrack(null, snap);
  resetChangeObserver(snap);
  audioEngine.syncAllChannelStrips();
  audioEngine.syncAllLaneReverbs();
  audioEngine.syncMasterFX();
  updateLibraryButtonUI();
  if (closeModal) closeTrackLibraryModal();
  onChange();
  showToast('Created a new empty 4-bar sheet (not yet saved to cloud).');
}

export function bindTrackLibraryEvents(onChange: () => void): void {
  modalOnChange = onChange;
  setViewingVersionGetter(() => viewingVersion);
  bindChangeReviewEvents({
    onConfirmSave: executeConfirmedSave,
    onOpenSaveReview: () => {
      const active = getActiveCloudTrack();
      handleRequestSave(active ? 'update' : 'create');
    },
  });
  modalOnChange = onChange;

  // Restore saved tracks sidebar open/closed preference
  const sidebar = document.getElementById('tracks-sidebar');
  if (sidebar && readSidebarPref()) {
    sidebar.classList.remove('hidden');
    sidebar.classList.add('flex');
  }

  updateLibraryButtonUI();
  void refreshTrackList(true);
  void loadSidebarVersionsForActive(true);

  document.getElementById('btn-tracks-sidebar')?.addEventListener('click', toggleTracksSidebar);
  document.getElementById('btn-close-sidebar')?.addEventListener('click', toggleTracksSidebar);
  document.getElementById('tracks-sidebar-reopen')?.addEventListener('click', toggleTracksSidebar);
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

  // Save actions (Modal) — always show pre-save diff review first
  document.getElementById('btn-lib-save-new')?.addEventListener('click', () => handleRequestSave('create'));
  document.getElementById('btn-lib-update-current')?.addEventListener('click', () => handleRequestSave('update'));
  document.getElementById('lib-save-title')?.addEventListener('keydown', (e) => {
    if (e.key === 'Enter') {
      e.preventDefault();
      handleRequestSave(getActiveCloudTrack() ? 'update' : 'create');
    }
  });

  // Version Compare bar (History tab)
  document.getElementById('btn-lib-compare')?.addEventListener('click', () => void handleRunVersionCompare());
  document.getElementById('btn-lib-compare-close')?.addEventListener('click', () => {
    comparePanelVisible = false;
    syncHistoryCompareBar();
  });

  // Save / History / New actions (Sidebar)
  document.getElementById('btn-sidebar-save')?.addEventListener('click', () => {
    const sbNote = document.getElementById('sidebar-save-note') as HTMLInputElement | null;
    const note = sbNote?.value.trim() ?? '';
    void quickSaveActiveTrack(onChange, note);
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
  document.getElementById('sidebar-version-select')?.addEventListener('change', (e) => {
    const active = getActiveCloudTrack();
    const sel = e.target as HTMLSelectElement;
    if (!active || !sel.value) return;
    void handlePreviewVersion(active.id, sel.value);
  });
  document.getElementById('btn-sidebar-latest')?.addEventListener('click', () => {
    const active = getActiveCloudTrack();
    if (!active) return;
    const latest =
      sidebarVersionsTrackId === active.id
        ? sidebarVersions.find((v) => v.version === active.latestVersion) ?? sidebarVersions[0]
        : null;
    if (latest) void handlePreviewVersion(active.id, latest.id);
    else void handleOpenTrack(active.id, false);
  });
  document.getElementById('btn-sidebar-new')?.addEventListener('click', () => {
    startNewEmptyTrack(onChange);
  });
  document.getElementById('btn-sidebar-refresh')?.addEventListener('click', () => {
    sidebarTrackVersionsCache.clear();
    void refreshTrackList(true);
    void loadSidebarVersionsForActive(true);
  });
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
    startNewEmptyTrack(onChange, true);
  });

  document.getElementById('btn-menu-open-library')?.addEventListener('click', () => {
    closeFileMenu();
    openTrackLibraryModal(false, 'tracks');
  });
  document.getElementById('btn-menu-save-cloud')?.addEventListener('click', () => {
    closeFileMenu();
    void quickSaveActiveTrack(onChange);
  });
}
