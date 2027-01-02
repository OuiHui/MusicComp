import { audioEngine } from '../audio/engine';
import { resetChangeObserver } from '../core/changeLog';
import {
  CloudApiError,
  copyTrackFromVersion,
  createCloudTrack,
  deleteCloudTrack,
  formatRelativeTime,
  getActiveCloudTrack,
  getCloudBaselineSnapshot,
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
  setCloudBaselineSnapshot,
  updateActiveCloudTrackMeta,
  updateCloudTrack,
  type TrackSortOrder,
} from '../core/cloudTracks';
import { parseProjectSnapshot } from '../core/projectDiff';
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
  hasPendingDiscardableChanges,
  openSaveReviewModal,
  setViewingVersionGetter,
  updateLiveChangesUI,
  type SaveReviewPayload,
} from './changeReview';
import { showToast } from './toast';
import {
  handleRunVersionCompare,
  renderHistoryList,
  syncHistoryCompareBar,
  toggleHistoryVersionDiff,
  type TrackHistoryActions,
} from './trackHistoryTab';
import {
  escapeHtml,
  handleCloudError,
  isSidebarOpen,
  libUi,
  readSidebarPref,
  saveSidebarPref,
  setStatusBanner,
  type LibraryTab,
} from './trackLibraryStore';
import {
  doesDraftMatchSidebarQuery,
  loadSidebarVersionsForActive,
  renderSidebarList,
  syncSidebarVersionSelect,
  updateSidebarActiveHeader,
  type TrackSidebarActions,
} from './trackSidebar';
import { closeFileMenu } from './transport';

let searchDebounceTimer: number | undefined;
let sidebarDebounceTimer: number | undefined;

const retryRefresh = () => {
  void refreshTrackList();
};

const sidebarActions: TrackSidebarActions = {
  onOpenTrack: handleOpenTrack,
  onOpenHistory: openHistoryForTrack,
  onDuplicateTrack: handleDuplicateTrack,
  onPreviewVersion: handlePreviewVersion,
};

const historyActions: TrackHistoryActions = {
  onRestoreVersion: handleRestoreVersion,
  onCopyVersion: handleCopyVersion,
  onRetry: retryRefresh,
};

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
    else if (active && libUi.viewingVersion !== null) dot.className = 'w-2 h-2 rounded-full bg-[#5A9BD4] shrink-0';
    else if (active) dot.className = 'w-2 h-2 rounded-full bg-[#4FA88B] shrink-0';
    else dot.className = 'w-2 h-2 rounded-full bg-[#5B606A] shrink-0';
  }
  if (nameLbl) {
    if (active) {
      const short = active.title.length > 16 ? `${active.title.slice(0, 15)}…` : active.title;
      const shownVer = libUi.viewingVersion ?? active.latestVersion;
      nameLbl.textContent = `${short} · v${shownVer}`;
    } else {
      nameLbl.textContent = 'Library';
    }
  }
  if (unsavedBadge) unsavedBadge.classList.toggle('hidden', !dirty);
  if (btn) {
    const isViewingOld = Boolean(active) && libUi.viewingVersion !== null && !dirty;
    btn.classList.toggle('lib-btn-dirty', dirty);
    btn.classList.toggle('lib-btn-viewing', isViewingOld);
    btn.classList.toggle('lib-btn-synced', Boolean(active) && !dirty && libUi.viewingVersion === null);
    if (!active && dirty) {
      btn.title = 'Unsaved changes — press Ctrl+S or click to save as v1 in MongoDB';
    } else if (!active) {
      btn.title = 'Cloud Track Library (MongoDB) — Save & open composed tracks';
    } else if (dirty) {
      const shownVer = libUi.viewingVersion ?? active.latestVersion;
      btn.title = `"${active.title}" (from v${shownVer}) has unsaved changes — Ctrl+S saves as new version v${active.latestVersion + 1}`;
    } else if (libUi.viewingVersion !== null) {
      btn.title = `Viewing previous version v${libUi.viewingVersion} of "${active.title}" (latest is v${active.latestVersion}) — Save creates v${active.latestVersion + 1}`;
    } else {
      btn.title = `Saved in MongoDB: "${active.title}" (v${active.latestVersion}) · Next save creates v${active.latestVersion + 1}`;
    }
  }

  const menuSaveBtn = document.getElementById('btn-menu-save-cloud') as HTMLButtonElement | null;
  const menuTitle = document.getElementById('menu-save-title');
  const menuDesc = document.getElementById('menu-save-desc');
  const menuBadge = document.getElementById('menu-save-badge');
  const canQuickSave = !active || dirty || libUi.viewingVersion !== null;
  if (menuSaveBtn) {
    menuSaveBtn.disabled = libUi.isBusy || !canQuickSave;
  }
  if (menuTitle) {
    menuTitle.textContent = active
      ? `Save New Version v${active.latestVersion + 1} (Ctrl+S)`
      : 'Save New Track · v1 (Ctrl+S)';
  }
  if (menuDesc) {
    menuDesc.textContent = active
      ? !canQuickSave
        ? `No unsaved changes since v${active.latestVersion}`
        : `Creates v${active.latestVersion + 1} · keeps v${active.latestVersion} preserved in History`
      : 'Creates a new track (v1) in MongoDB';
  }
  if (menuBadge) menuBadge.classList.toggle('hidden', !dirty);

  const canCycle = libUi.cachedTracks.length >= 2;
  if (prevBtn) prevBtn.disabled = !canCycle || libUi.isBusy;
  if (nextBtn) nextBtn.disabled = !canCycle || libUi.isBusy;

  const sidebarOpen = isSidebarOpen();
  const sideBtn = document.getElementById('btn-tracks-sidebar');
  if (sideBtn) {
    sideBtn.classList.toggle('active', sidebarOpen);
    sideBtn.setAttribute('aria-expanded', String(sidebarOpen));
  }
  document.getElementById('btn-close-sidebar')?.setAttribute('aria-expanded', String(sidebarOpen));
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
  const isViewingOld = libUi.viewingVersion !== null && !dirty;

  const draftRow = document.querySelector<HTMLElement>('.sb-draft-item');
  const shouldHaveDraft = !activeId && doesDraftMatchSidebarQuery();
  if (draftRow && !shouldHaveDraft) {
    renderSidebarList(sidebarActions, retryRefresh);
  } else if (!draftRow && shouldHaveDraft && document.getElementById('sidebar-track-list')) {
    renderSidebarList(sidebarActions, retryRefresh);
  } else if (draftRow) {
    draftRow.classList.toggle('border-[#E5A23A]/75', dirty);
    draftRow.classList.toggle('bg-[#231D12]', dirty);
    draftRow.classList.toggle('border-[#5A9BD4]/70', !dirty);
    draftRow.classList.toggle('bg-[#14202C]', !dirty);
    const titleEl = draftRow.querySelector<HTMLElement>('.sb-draft-title');
    if (titleEl) titleEl.textContent = (state.metadata.title || '').trim() || 'Untitled Composition';
    const metaEl = draftRow.querySelector<HTMLElement>('.sb-draft-meta');
    if (metaEl) metaEl.textContent = `${state.keyMode} · ${state.bpm} · ${state.totalBars}b`;
    const pillEl = draftRow.querySelector<HTMLElement>('.sb-draft-pill');
    if (pillEl) {
      if (dirty) {
        pillEl.className = 'sb-draft-pill save-state-pill !py-0 !px-1.5 !text-[9px] is-dirty';
        pillEl.innerHTML = '<span class="w-1.5 h-1.5 rounded-full unsaved-dot"></span>Unsaved';
      } else {
        pillEl.className = 'sb-draft-pill save-state-pill !py-0 !px-1.5 !text-[9px] is-viewing';
        pillEl.textContent = 'New';
      }
    }
  }

  document.querySelectorAll<HTMLElement>('.sb-track-item').forEach((row) => {
    const isActive = Boolean(activeId && row.dataset.id === activeId);
    row.classList.toggle('border-[#E5A23A]/75', isActive && dirty);
    row.classList.toggle('bg-[#231D12]', isActive && dirty);
    row.classList.toggle('border-[#5A9BD4]/70', isActive && isViewingOld);
    row.classList.toggle('bg-[#14202C]', isActive && isViewingOld);
    row.classList.toggle('border-[#4FA88B]/70', isActive && !dirty && !isViewingOld);
    row.classList.toggle('bg-[#15221E]', isActive && !dirty && !isViewingOld);
    row.classList.toggle('border-[#262930]', !isActive);
    row.classList.toggle('bg-[#141517]', !isActive);
    row.classList.toggle('hover:border-[#454A55]', !isActive);
    row.classList.toggle('hover:bg-[#191C21]', !isActive);
    const stateTag = row.querySelector<HTMLElement>('.sb-active-pill');
    if (stateTag) {
      if (!isActive) {
        stateTag.remove();
      } else if (dirty) {
        stateTag.className = 'sb-active-pill save-state-pill !py-0 !px-1.5 !text-[9px] is-dirty';
        stateTag.innerHTML = '<span class="w-1.5 h-1.5 rounded-full unsaved-dot"></span>Unsaved';
      } else if (libUi.viewingVersion !== null) {
        stateTag.className = 'sb-active-pill save-state-pill !py-0 !px-1.5 !text-[9px] is-viewing';
        stateTag.textContent = `Viewing v${libUi.viewingVersion}`;
      } else {
        stateTag.className = 'sb-active-pill save-state-pill !py-0 !px-1.5 !text-[9px] is-saved';
        stateTag.textContent = 'Saved';
      }
    }
  });

  document.querySelectorAll<HTMLElement>('.lib-track-row').forEach((row) => {
    const isActive = Boolean(activeId && row.dataset.id === activeId);
    if (row.dataset.id === libUi.editingId) return;
    row.classList.toggle('border-[#E5A23A]/75', isActive && dirty);
    row.classList.toggle('bg-[#211B11]', isActive && dirty);
    row.classList.toggle('border-[#5A9BD4]/65', isActive && isViewingOld);
    row.classList.toggle('bg-[#14202C]', isActive && isViewingOld);
    row.classList.toggle('border-[#4FA88B]/60', isActive && !dirty && !isViewingOld);
    row.classList.toggle('bg-[#151D1A]', isActive && !dirty && !isViewingOld);
    row.classList.toggle('border-[#2C2F35]', !isActive);
    row.classList.toggle('bg-[#141517]', !isActive);
    const stateTag = row.querySelector<HTMLElement>('.lib-active-pill');
    if (stateTag) {
      if (!isActive) {
        stateTag.remove();
      } else if (dirty) {
        stateTag.className = 'lib-active-pill save-state-pill shrink-0 is-dirty';
        stateTag.innerHTML = '<span class="w-1.5 h-1.5 rounded-full unsaved-dot"></span>Unsaved';
      } else if (libUi.viewingVersion !== null) {
        stateTag.className = 'lib-active-pill save-state-pill shrink-0 is-viewing';
        stateTag.textContent = `Viewing v${libUi.viewingVersion}`;
      } else {
        stateTag.className = 'lib-active-pill save-state-pill shrink-0 is-saved';
        stateTag.textContent = 'Saved';
      }
    }
  });
}

function syncModalTabs(): void {
  const tracksBtn = document.getElementById('lib-tab-tracks');
  const histBtn = document.getElementById('lib-tab-history');
  const tracksPanel = document.getElementById('lib-panel-tracks');
  const histPanel = document.getElementById('lib-panel-history');
  const isTracks = libUi.activeTab === 'tracks';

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

function hasModalFormMetaChanges(): boolean {
  const active = getActiveCloudTrack();
  const modal = document.getElementById('library-modal');
  if (!active || !modal || modal.classList.contains('hidden')) return false;
  const titleInp = document.getElementById('lib-save-title') as HTMLInputElement | null;
  const tagsInp = document.getElementById('lib-save-tags') as HTMLInputElement | null;
  const nextTitle = (titleInp?.value ?? '').trim();
  const nextTags = parseTagsInput(tagsInp?.value ?? '').join(',');
  const prevTags = (active.tags ?? []).join(',');
  return (nextTitle.length > 0 && nextTitle !== active.title) || nextTags !== prevTags;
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

  if (titleInp && (!isModalVisible || document.activeElement !== titleInp) && !titleInp.value.trim()) {
    titleInp.value = active?.title || state.metadata.title || 'Untitled Composition';
  }
  if (tagsInp && (!isModalVisible || document.activeElement !== tagsInp) && !tagsInp.value.trim() && active?.tags?.length) {
    tagsInp.value = active.tags.join(', ');
  }
  if (updateBtn) {
    const canSaveCurrent = Boolean(active) && (dirty || libUi.viewingVersion !== null || hasModalFormMetaChanges());
    updateBtn.classList.toggle('hidden', !active);
    updateBtn.disabled = libUi.isBusy || !canSaveCurrent;
    if (active) {
      updateBtn.textContent = `Save v${active.latestVersion + 1}`;
      updateBtn.title = canSaveCurrent
        ? `Save new version v${active.latestVersion + 1} (keeps v1–v${active.latestVersion} in History)`
        : 'No unsaved changes to save';
      updateBtn.classList.toggle('save-btn-dirty', dirty);
      updateBtn.classList.toggle('primary-active', canSaveCurrent && !dirty);
    }
  }
  if (saveNewBtn) {
    saveNewBtn.disabled = libUi.isBusy;
    saveNewBtn.textContent = active ? 'Save Copy' : 'Save v1';
    saveNewBtn.title = active
      ? 'Save as a separate new track in MongoDB'
      : 'Save as a new track (v1) in MongoDB';
    saveNewBtn.classList.toggle('primary-active', !active && !dirty);
    saveNewBtn.classList.toggle('save-btn-dirty', !active && dirty);
  }
  if (activeLbl) {
    if (active && dirty) {
      const shownVer = libUi.viewingVersion ?? active.latestVersion;
      activeLbl.className = 'save-state-pill is-dirty';
      activeLbl.innerHTML = `<span class="w-1.5 h-1.5 rounded-full unsaved-dot"></span>Unsaved · v${shownVer}`;
    } else if (active && libUi.viewingVersion !== null) {
      activeLbl.className = 'save-state-pill is-viewing';
      activeLbl.textContent = `Viewing v${libUi.viewingVersion}`;
    } else if (active) {
      activeLbl.className = 'save-state-pill is-saved';
      activeLbl.textContent = `Saved · v${active.latestVersion}`;
    } else if (dirty) {
      activeLbl.className = 'save-state-pill is-dirty';
      activeLbl.innerHTML = '<span class="w-1.5 h-1.5 rounded-full unsaved-dot"></span>Unsaved';
    } else {
      activeLbl.className = 'save-state-pill is-untracked';
      activeLbl.textContent = 'Not saved';
    }
  }
  if (!dirty) libUi.confirmingDiscard = false;
  syncDiscardButtonUI();
}

function syncDiscardButtonUI(): void {
  const active = getActiveCloudTrack();
  const canDiscard = hasPendingDiscardableChanges();
  if (!canDiscard) libUi.confirmingDiscard = false;
  const discardBtn = document.getElementById('btn-lib-discard') as HTMLButtonElement | null;
  const confirmWrap = document.getElementById('lib-discard-confirm');
  const yesBtn = document.getElementById('btn-lib-discard-yes') as HTMLButtonElement | null;
  if (discardBtn) {
    discardBtn.classList.toggle('hidden', !canDiscard || libUi.confirmingDiscard);
    discardBtn.disabled = libUi.isBusy || !canDiscard;
    discardBtn.setAttribute('aria-disabled', String(libUi.isBusy || !canDiscard));
    discardBtn.classList.toggle('text-[#F2B3A4]', canDiscard);
    discardBtn.classList.toggle('border-[#5C2A21]/80', canDiscard);
    discardBtn.classList.toggle('hover:border-[#E05A3A]/70', canDiscard);
    discardBtn.classList.toggle('hover:bg-[#341B16]', canDiscard);
    if (active) {
      const shownVer = libUi.viewingVersion ?? active.latestVersion;
      discardBtn.textContent = `Revert to v${shownVer}`;
      discardBtn.title = canDiscard
        ? `Undo all unsaved changes and revert to v${shownVer} (Ctrl+Z restores them)`
        : 'No unsaved changes to revert';
    } else {
      discardBtn.textContent = 'Discard Changes';
      discardBtn.title = canDiscard
        ? 'Undo all unsaved changes back to the last clean state (Ctrl+Z restores them)'
        : 'No unsaved changes to discard';
    }
  }
  if (confirmWrap) {
    confirmWrap.classList.toggle('hidden', !canDiscard || !libUi.confirmingDiscard);
  }
  if (yesBtn) yesBtn.disabled = libUi.isBusy || !canDiscard;
}

function populateSaveFormFields(): void {
  const active = getActiveCloudTrack();
  const titleInp = document.getElementById('lib-save-title') as HTMLInputElement | null;
  const tagsInp = document.getElementById('lib-save-tags') as HTMLInputElement | null;
  if (titleInp) titleInp.value = active?.title || state.metadata.title || 'Untitled Composition';
  if (tagsInp) tagsInp.value = (active?.tags ?? []).join(', ');
  syncSaveFormFromState();
}

function applyLoadedTrackProject(
  track: { id: string; title: string; tags: string[]; latestVersion: number; updatedAt: string },
  project: SerializedProject,
  viewingVer: number | null
): void {
  saveSnapshot();
  applySerializedProject(project);
  repairAllPitchedBars(state, { fillGapsWithRests: true });
  state.metadata.title = track.title;
  libUi.viewingVersion = viewingVer;
  const snap = serializeState(state);
  setActiveCloudTrack(track, snap);
  resetChangeObserver(snap);
  audioEngine.syncAllChannelStrips();
  audioEngine.syncAllLaneReverbs();
  audioEngine.syncMasterFX();
  updateLibraryButtonUI();
}

async function handlePreviewVersion(trackId: string, versionId: string): Promise<void> {
  if (libUi.isBusy || !versionId) return;
  libUi.isBusy = true;
  syncSidebarVersionSelect();
  try {
    const { version, project } = await getTrackVersion(trackId, versionId);
    const trackMeta =
      libUi.cachedTracks.find((t) => t.id === trackId) ??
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
      libUi.sidebarTrackVersionsCache.set(trackId, fetched.versions);
    }

    const nextView = version.version === resolvedTrack.latestVersion ? null : version.version;
    applyLoadedTrackProject(
      {
        id: resolvedTrack.id,
        title: resolvedTrack.title,
        tags: resolvedTrack.tags,
        latestVersion: resolvedTrack.latestVersion,
        updatedAt: resolvedTrack.updatedAt,
      },
      project,
      nextView
    );
    libUi.versionProjectCache.set(`${resolvedTrack.id}:${version.id}`, project);
    renderTrackList();
    libUi.modalOnChange?.();
    if (libUi.sidebarVersionsTrackId !== resolvedTrack.id) {
      void loadSidebarVersionsForActive(true);
    }
    showToast(
      libUi.viewingVersion !== null
        ? `Viewing v${libUi.viewingVersion} of "${resolvedTrack.title}" (Save creates new v${resolvedTrack.latestVersion + 1}).`
        : `Returned to latest v${resolvedTrack.latestVersion} of "${resolvedTrack.title}".`
    );
  } catch (err) {
    handleCloudError(err, 'Could not load version.', retryRefresh);
  } finally {
    libUi.isBusy = false;
    syncSidebarVersionSelect();
    updateLibraryButtonUI();
  }
}

function renderTrackList(): void {
  renderSidebarList(sidebarActions, retryRefresh);
  const listEl = document.getElementById('lib-track-list');
  if (!listEl) return;

  if (!libUi.cachedTracks.length) {
    listEl.innerHTML = `<div class="py-8 text-center text-[12px] text-[#8C8880]">${
      libUi.currentQuery.trim()
        ? 'No saved tracks match your search.'
        : 'No tracks saved yet. Name your composition above and click Save as New.'
    }</div>`;
    return;
  }

  const activeId = getActiveCloudTrack()?.id ?? null;
  const dirty = isCloudTrackDirty();
  listEl.innerHTML = libUi.cachedTracks
    .map((tr) => {
      const isActive = tr.id === activeId;
      const isEditing = tr.id === libUi.editingId;
      const isConfirmingDel = tr.id === libUi.confirmingDeleteId;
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
              ? 'border-[#E5A23A]/65 bg-[#1E1A12]'
              : libUi.viewingVersion !== null
                ? 'border-[#5A9BD4]/60 bg-[#141E28]'
                : 'border-[#4FA88B]/55 bg-[#151D1A]'
            : 'border-[#2C2F35] bg-[#141517]'
        } hover:border-[#454A55] flex flex-col sm:flex-row sm:items-center justify-between gap-2" data-id="${escapeHtml(tr.id)}">
          <div class="min-w-0 flex-1">
            <div class="flex items-center gap-2 min-w-0">
              <span class="font-medium text-[13px] text-[#E8E4DA] truncate">${escapeHtml(tr.title)}</span>
              <span class="px-1.5 py-0.5 rounded text-[9.5px] font-mono-tech bg-[#23262C] text-[#A6A196] shrink-0" title="${tr.versionCount} saved version${tr.versionCount === 1 ? '' : 's'}">v${tr.latestVersion}</span>
              ${
                isActive
                  ? dirty
                    ? '<span class="lib-active-pill save-state-pill is-dirty shrink-0"><span class="w-1.5 h-1.5 rounded-full unsaved-dot"></span>Unsaved</span>'
                    : libUi.viewingVersion !== null
                      ? `<span class="lib-active-pill save-state-pill is-viewing shrink-0">Viewing v${libUi.viewingVersion}</span>`
                      : '<span class="lib-active-pill save-state-pill is-saved shrink-0">Saved</span>'
                  : ''
              }
            </div>
            <div class="flex flex-wrap items-center gap-x-2.5 gap-y-0.5 mt-0.5 text-[11px] font-mono-tech text-[#9A958B]">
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
                : libUi.expandedRowMenuId === tr.id
                  ? `
                    <button type="button" class="hw-btn !min-h-[26px] !py-0.5 !px-2 text-[11px]" data-act="rename" title="Rename or edit tags">Rename</button>
                    <button type="button" class="hw-btn !min-h-[26px] !py-0.5 !px-2 text-[11px]" data-act="duplicate" title="Save a copy">Copy</button>
                    <button type="button" class="hw-btn !min-h-[26px] !py-0.5 !px-2 text-[11px] text-[#E89B88]" data-act="delete" title="Delete from MongoDB">Del</button>
                    <button type="button" class="hw-btn !min-h-[26px] !py-0.5 !px-2 text-[11px] text-[#9A958B]" data-act="more-toggle" title="Hide actions" aria-label="Hide actions">✕</button>
                  `
                  : `
                    ${isActive ? '' : '<button type="button" class="hw-btn border-[#5A9BD4]/50 text-[#C8E1F8] !min-h-[26px] !py-0.5 !px-2.5 text-[11px]" data-act="open">Open</button>'}
                    <button type="button" class="hw-btn !min-h-[26px] !py-0.5 !px-2 text-[11px]" data-act="history" title="View saved version history">History</button>
                    <button type="button" class="hw-btn !min-h-[26px] !py-0.5 !px-2 text-[12px] text-[#A6A196]" data-act="more-toggle" title="Rename, copy, or delete" aria-label="More track actions">⋯</button>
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
        else if (act === 'more-toggle') {
          libUi.expandedRowMenuId = libUi.expandedRowMenuId === id ? null : id;
          libUi.confirmingDeleteId = null;
          renderTrackList();
        } else if (act === 'rename') {
          libUi.editingId = id;
          libUi.expandedRowMenuId = null;
          libUi.confirmingDeleteId = null;
          renderTrackList();
          const newInp = document.querySelector<HTMLInputElement>(`.lib-track-row[data-id="${id}"] .lib-rename-input`);
          newInp?.focus();
        } else if (act === 'rename-cancel') {
          libUi.editingId = null;
          renderTrackList();
        } else if (act === 'rename-save') {
          const tInp = row.querySelector<HTMLInputElement>('.lib-rename-input');
          const gInp = row.querySelector<HTMLInputElement>('.lib-rename-tags');
          void handleRenameTrack(id, tInp?.value ?? '', parseTagsInput(gInp?.value ?? ''));
        } else if (act === 'duplicate') {
          libUi.expandedRowMenuId = null;
          void handleDuplicateTrack(id);
        } else if (act === 'delete') {
          libUi.confirmingDeleteId = id;
          libUi.expandedRowMenuId = null;
          libUi.editingId = null;
          renderTrackList();
        } else if (act === 'delete-cancel') {
          libUi.confirmingDeleteId = null;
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
        libUi.editingId = null;
        renderTrackList();
      }
    });
  });
}

export async function refreshTrackList(silent = false): Promise<void> {
  if (!silent) setStatusBanner('loading', 'Connecting to MongoDB…', retryRefresh);
  try {
    libUi.cachedTracks = await listCloudTracks(libUi.currentQuery, libUi.currentSort);
    libUi.sidebarError = null;
    if (!silent) {
      setStatusBanner(
        'ok',
        `Connected to MongoDB · ${libUi.cachedTracks.length} track${libUi.cachedTracks.length === 1 ? '' : 's'}${libUi.currentQuery.trim() ? ' matched' : ''}`
      );
    }
    renderTrackList();
    updateLibraryButtonUI();
  } catch (err) {
    libUi.sidebarError = err instanceof Error ? err.message : 'Could not load tracks.';
    renderTrackList();
    if (!silent) {
      if (err instanceof CloudApiError && (err.code === 'MONGO_NOT_CONFIGURED' || err.code === 'API_NOT_FOUND' || err.code === 'NETWORK_ERROR')) {
        setStatusBanner('unconfigured', err.message, retryRefresh);
      } else {
        setStatusBanner('error', err instanceof Error ? err.message : 'Could not load tracks.', retryRefresh);
      }
    }
    updateLibraryButtonUI();
  }
}

async function openHistoryForTrack(trackId: string, expandVersionId?: string): Promise<void> {
  libUi.activeTab = 'history';
  libUi.comparePanelVisible = false;
  if (!expandVersionId) libUi.expandedHistoryDiffId = null;
  document.getElementById('library-modal')?.classList.remove('hidden');
  syncModalTabs();
  const listEl = document.getElementById('lib-history-list');
  if (listEl) listEl.innerHTML = `<div class="py-8 text-center text-[12px] text-[#8C8880]">Loading version history…</div>`;

  try {
    const res = await listTrackVersions(trackId);
    libUi.historyTrack = res.track;
    libUi.cachedVersions = res.versions;
    renderHistoryList(historyActions);
    if (expandVersionId) {
      await toggleHistoryVersionDiff(trackId, expandVersionId, historyActions);
    }
  } catch (err) {
    handleCloudError(err, 'Could not load version history.', retryRefresh);
    renderHistoryList(historyActions);
  }
}

async function executeConfirmedSave(payload: SaveReviewPayload): Promise<void> {
  if (libUi.isBusy) return;
  const active = getActiveCloudTrack();
  const { mode, title, tags, note } = payload;

  libUi.isBusy = true;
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
    libUi.viewingVersion = null;
    libUi.sidebarTrackVersionsCache.delete(saved.id);
    updateLibraryButtonUI();
    populateSaveFormFields();
    libUi.modalOnChange?.();
    await refreshTrackList();
    void loadSidebarVersionsForActive(true);
    if (libUi.activeTab === 'history' && libUi.historyTrack?.id === saved.id) {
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
    handleCloudError(err, 'Could not save track.', retryRefresh);
    throw err;
  } finally {
    libUi.isBusy = false;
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
  if (libUi.isBusy) return;
  libUi.isBusy = true;
  try {
    const { track, project } = await getCloudTrack(id);
    applyLoadedTrackProject(
      {
        id: track.id,
        title: track.title,
        tags: track.tags,
        latestVersion: track.latestVersion,
        updatedAt: track.updatedAt,
      },
      project,
      null
    );
    if (closeModal) closeTrackLibraryModal();
    renderTrackList();
    libUi.modalOnChange?.();
    void loadSidebarVersionsForActive(true);
    showToast(`Opened "${track.title}" (v${track.latestVersion}, ${state.totalBars} bars).`);
  } catch (err) {
    handleCloudError(err, 'Could not open track.', retryRefresh);
  } finally {
    libUi.isBusy = false;
    updateLibraryButtonUI();
  }
}

async function handleCycleTrack(delta: number): Promise<void> {
  if (libUi.cachedTracks.length < 2 || libUi.isBusy) return;
  const activeId = getActiveCloudTrack()?.id ?? null;
  const idx = activeId ? libUi.cachedTracks.findIndex((t) => t.id === activeId) : -1;
  const nextIdx = (idx + delta + libUi.cachedTracks.length) % libUi.cachedTracks.length;
  const target = libUi.cachedTracks[nextIdx];
  if (target) await handleOpenTrack(target.id, false);
}

async function handleRestoreVersion(trackId: string, versionId: string): Promise<void> {
  if (libUi.isBusy) return;
  libUi.isBusy = true;
  try {
    const res = await restoreTrackVersion(trackId, versionId);
    libUi.sidebarTrackVersionsCache.delete(res.track.id);
    applyLoadedTrackProject(
      {
        id: res.track.id,
        title: res.track.title,
        tags: res.track.tags,
        latestVersion: res.track.latestVersion,
        updatedAt: res.track.updatedAt,
      },
      res.project,
      null
    );
    closeTrackLibraryModal();
    libUi.modalOnChange?.();
    void refreshTrackList(true);
    void loadSidebarVersionsForActive(true);
    showToast(`Restored v${res.restoredFromVersion} as v${res.track.latestVersion} of "${res.track.title}".`);
  } catch (err) {
    handleCloudError(err, 'Could not restore version.', retryRefresh);
  } finally {
    libUi.isBusy = false;
  }
}

async function handleCopyVersion(trackId: string, versionId: string): Promise<void> {
  if (libUi.isBusy) return;
  libUi.isBusy = true;
  try {
    const res = await copyTrackFromVersion(trackId, versionId);
    libUi.sidebarTrackVersionsCache.delete(res.track.id);
    applyLoadedTrackProject(
      {
        id: res.track.id,
        title: res.track.title,
        tags: res.track.tags,
        latestVersion: res.track.latestVersion,
        updatedAt: res.track.updatedAt,
      },
      res.project,
      null
    );
    closeTrackLibraryModal();
    libUi.modalOnChange?.();
    void refreshTrackList(true);
    void loadSidebarVersionsForActive(true);
    showToast(`Created copy "${res.track.title}"!`);
  } catch (err) {
    handleCloudError(err, 'Could not copy version.', retryRefresh);
  } finally {
    libUi.isBusy = false;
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
    libUi.editingId = null;
    await refreshTrackList();
    showToast(`Renamed to "${updated.title}".`);
  } catch (err) {
    handleCloudError(err, 'Could not rename track.', retryRefresh);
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
    handleCloudError(err, 'Could not copy track.', retryRefresh);
  }
}

async function handleDeleteTrack(id: string): Promise<void> {
  try {
    await deleteCloudTrack(id);
    const active = getActiveCloudTrack();
    libUi.sidebarTrackVersionsCache.delete(id);
    if (libUi.expandedSidebarHistoryId === id) libUi.expandedSidebarHistoryId = null;
    if (active && active.id === id) {
      libUi.viewingVersion = null;
      libUi.sidebarVersions = [];
      libUi.sidebarVersionsTrackId = null;
      setActiveCloudTrack(null);
      updateLibraryButtonUI();
      syncSaveFormFromState();
    }
    if (libUi.historyTrack?.id === id) {
      libUi.historyTrack = null;
      libUi.cachedVersions = [];
    }
    libUi.confirmingDeleteId = null;
    await refreshTrackList();
    showToast('Deleted track and its version history.');
  } catch (err) {
    handleCloudError(err, 'Could not delete track.', retryRefresh);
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

export async function discardUnsavedChanges(): Promise<void> {
  if (libUi.isBusy) return;
  if (!hasPendingDiscardableChanges()) {
    libUi.confirmingDiscard = false;
    syncDiscardButtonUI();
    return;
  }
  const active = getActiveCloudTrack();
  const baseline = getCloudBaselineSnapshot();
  libUi.confirmingDiscard = false;

  if (baseline !== null) {
    const parsed = parseProjectSnapshot(baseline);
    if (!parsed) {
      showToast('Could not read the previous saved state.', true);
      syncDiscardButtonUI();
      return;
    }
    saveSnapshot();
    applySerializedProject(parsed);
    repairAllPitchedBars(state, { fillGapsWithRests: true });
    clearSelection();
    clearSelectedBarRange();
    const libNote = document.getElementById('lib-save-note') as HTMLInputElement | null;
    if (libNote) libNote.value = '';
    const sbNote = document.getElementById('sidebar-save-note') as HTMLInputElement | null;
    if (sbNote) sbNote.value = '';
    const nextSnap = serializeState(state);
    setCloudBaselineSnapshot(nextSnap);
    resetChangeObserver(nextSnap);
    audioEngine.syncAllChannelStrips();
    audioEngine.syncAllLaneReverbs();
    audioEngine.syncMasterFX();
    updateLibraryButtonUI();
    populateSaveFormFields();
    renderTrackList();
    libUi.modalOnChange?.();
    if (active) {
      const shownVer = libUi.viewingVersion ?? active.latestVersion;
      showToast(`Reverted "${active.title}" to v${shownVer}. (Ctrl+Z to undo)`);
    } else {
      showToast('Discarded all unsaved changes. (Ctrl+Z to undo)');
    }
    return;
  }

  if (active) {
    libUi.isBusy = true;
    syncSaveFormFromState();
    try {
      const { track, project } = await getCloudTrack(active.id);
      clearSelection();
      clearSelectedBarRange();
      const libNote = document.getElementById('lib-save-note') as HTMLInputElement | null;
      if (libNote) libNote.value = '';
      const sbNote = document.getElementById('sidebar-save-note') as HTMLInputElement | null;
      if (sbNote) sbNote.value = '';
      applyLoadedTrackProject(
        {
          id: track.id,
          title: track.title,
          tags: track.tags,
          latestVersion: track.latestVersion,
          updatedAt: track.updatedAt,
        },
        project,
        null
      );
      populateSaveFormFields();
      renderTrackList();
      libUi.modalOnChange?.();
      showToast(`Reverted "${track.title}" to saved v${track.latestVersion}. (Ctrl+Z to undo)`);
    } catch (err) {
      handleCloudError(err, 'Could not reload saved version.', retryRefresh);
    } finally {
      libUi.isBusy = false;
      syncSaveFormFromState();
      updateLibraryButtonUI();
    }
    return;
  }

  showToast('No saved baseline available to revert to.', true);
  syncDiscardButtonUI();
}

export function openTrackLibraryModal(focusSave = false, tab: LibraryTab = 'tracks'): void {
  const modal = document.getElementById('library-modal');
  if (!modal) return;
  libUi.editingId = null;
  libUi.confirmingDeleteId = null;
  libUi.expandedRowMenuId = null;
  libUi.confirmingDiscard = false;
  libUi.activeTab = tab;
  syncModalTabs();
  populateSaveFormFields();
  modal.classList.remove('hidden');
  if (tab === 'history') {
    const active = getActiveCloudTrack();
    if (active) void openHistoryForTrack(active.id);
    else renderHistoryList(historyActions);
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
  libUi.editingId = null;
  libUi.confirmingDeleteId = null;
  libUi.expandedRowMenuId = null;
  libUi.confirmingDiscard = false;
  syncDiscardButtonUI();
}

export async function quickSaveActiveTrack(onChange: () => void, note = ''): Promise<void> {
  libUi.modalOnChange = onChange;
  const active = getActiveCloudTrack();
  if (active && !isCloudTrackDirty() && libUi.viewingVersion === null) {
    showToast(`No unsaved changes since v${active.latestVersion}.`);
    return;
  }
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
  libUi.viewingVersion = null;
  libUi.sidebarVersions = [];
  libUi.sidebarVersionsTrackId = null;
  libUi.expandedSidebarHistoryId = null;
  libUi.sidebarQuery = '';
  const sbNote = document.getElementById('sidebar-save-note') as HTMLInputElement | null;
  if (sbNote) sbNote.value = '';
  const sbSearch = document.getElementById('sidebar-search') as HTMLInputElement | null;
  if (sbSearch) sbSearch.value = '';
  const libTitle = document.getElementById('lib-save-title') as HTMLInputElement | null;
  if (libTitle) libTitle.value = '';
  const libTags = document.getElementById('lib-save-tags') as HTMLInputElement | null;
  if (libTags) libTags.value = '';
  const libNote = document.getElementById('lib-save-note') as HTMLInputElement | null;
  if (libNote) libNote.value = '';
  const snap = serializeState(state);
  setActiveCloudTrack(null, snap);
  resetChangeObserver(snap);
  audioEngine.syncAllChannelStrips();
  audioEngine.syncAllLaneReverbs();
  audioEngine.syncMasterFX();

  const sidebar = document.getElementById('tracks-sidebar');
  const wasClosed = Boolean(sidebar && sidebar.classList.contains('hidden'));
  if (sidebar && wasClosed) {
    sidebar.classList.remove('hidden');
    sidebar.classList.add('flex');
    saveSidebarPref(true);
  }

  updateLibraryButtonUI();
  renderTrackList();
  const listEl = document.getElementById('sidebar-track-list');
  if (listEl) listEl.scrollTop = 0;
  if (wasClosed) void refreshTrackList(true);
  if (closeModal) closeTrackLibraryModal();
  onChange();
  showToast('Created a new empty 4-bar track on the left bar.');
}

export function bindTrackLibraryEvents(onChange: () => void): void {
  libUi.modalOnChange = onChange;
  setViewingVersionGetter(() => libUi.viewingVersion);
  bindChangeReviewEvents({
    onConfirmSave: executeConfirmedSave,
    onOpenSaveReview: () => {
      const active = getActiveCloudTrack();
      handleRequestSave(active ? 'update' : 'create');
    },
    onDiscardChanges: discardUnsavedChanges,
  });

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

  document.getElementById('lib-tab-tracks')?.addEventListener('click', () => {
    libUi.activeTab = 'tracks';
    syncModalTabs();
    void refreshTrackList();
  });
  document.getElementById('lib-tab-history')?.addEventListener('click', () => {
    const active = getActiveCloudTrack();
    if (active) void openHistoryForTrack(active.id);
    else {
      libUi.activeTab = 'history';
      syncModalTabs();
      renderHistoryList(historyActions);
    }
  });

  document.getElementById('btn-lib-save-new')?.addEventListener('click', () => handleRequestSave('create'));
  document.getElementById('btn-lib-update-current')?.addEventListener('click', () => handleRequestSave('update'));
  document.getElementById('btn-lib-discard')?.addEventListener('click', () => {
    if (!hasPendingDiscardableChanges()) {
      libUi.confirmingDiscard = false;
      syncDiscardButtonUI();
      return;
    }
    libUi.confirmingDiscard = true;
    syncDiscardButtonUI();
  });
  document.getElementById('btn-lib-discard-no')?.addEventListener('click', () => {
    libUi.confirmingDiscard = false;
    syncDiscardButtonUI();
  });
  document.getElementById('btn-lib-discard-yes')?.addEventListener('click', () => {
    if (!hasPendingDiscardableChanges()) {
      libUi.confirmingDiscard = false;
      syncDiscardButtonUI();
      return;
    }
    void discardUnsavedChanges();
  });
  document.getElementById('lib-save-title')?.addEventListener('input', syncSaveFormFromState);
  document.getElementById('lib-save-tags')?.addEventListener('input', syncSaveFormFromState);
  document.getElementById('lib-save-title')?.addEventListener('keydown', (e) => {
    if (e.key === 'Enter') {
      e.preventDefault();
      const targetId = getActiveCloudTrack() ? 'btn-lib-update-current' : 'btn-lib-save-new';
      (document.getElementById(targetId) as HTMLButtonElement | null)?.click();
    }
  });

  document.getElementById('btn-lib-compare')?.addEventListener('click', () => void handleRunVersionCompare(retryRefresh));
  document.getElementById('btn-lib-compare-close')?.addEventListener('click', () => {
    libUi.comparePanelVisible = false;
    syncHistoryCompareBar();
  });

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
      libUi.sidebarVersionsTrackId === active.id
        ? libUi.sidebarVersions.find((v) => v.version === active.latestVersion) ?? libUi.sidebarVersions[0]
        : null;
    if (latest) void handlePreviewVersion(active.id, latest.id);
    else void handleOpenTrack(active.id, false);
  });
  document.getElementById('btn-sidebar-new')?.addEventListener('click', () => startNewEmptyTrack(onChange));
  document.getElementById('btn-sidebar-refresh')?.addEventListener('click', () => {
    libUi.sidebarTrackVersionsCache.clear();
    void refreshTrackList(true);
    void loadSidebarVersionsForActive(true);
  });
  document.getElementById('sidebar-search')?.addEventListener('input', (e) => {
    libUi.sidebarQuery = (e.target as HTMLInputElement).value;
    window.clearTimeout(sidebarDebounceTimer);
    sidebarDebounceTimer = window.setTimeout(() => renderSidebarList(sidebarActions, retryRefresh), 120);
  });

  document.getElementById('lib-search')?.addEventListener('input', (e) => {
    libUi.currentQuery = (e.target as HTMLInputElement).value;
    window.clearTimeout(searchDebounceTimer);
    searchDebounceTimer = window.setTimeout(() => void refreshTrackList(), 220);
  });

  document.getElementById('lib-sort')?.addEventListener('change', (e) => {
    libUi.currentSort = (e.target as HTMLSelectElement).value as TrackSortOrder;
    void refreshTrackList();
  });

  document.getElementById('btn-lib-new-song')?.addEventListener('click', () => startNewEmptyTrack(onChange, true));

  document.getElementById('btn-menu-open-library')?.addEventListener('click', () => {
    closeFileMenu();
    openTrackLibraryModal(false, 'tracks');
  });
  document.getElementById('btn-menu-save-cloud')?.addEventListener('click', () => {
    closeFileMenu();
    void quickSaveActiveTrack(onChange);
  });
}
