import {
  CloudApiError,
  getTrackVersion,
  type CloudTrackSummary,
  type CloudTrackVersionSummary,
  type TrackSortOrder,
} from '../core/cloudTracks';
import type { ProjectDiff } from '../core/projectDiff';
import type { SerializedProject } from '../core/types';
import { showToast } from './toast';

export type LibraryTab = 'tracks' | 'history';

const SIDEBAR_OPEN_KEY = 'cadencelab_tracks_sidebar_open_v1';

export const libUi = {
  cachedTracks: [] as CloudTrackSummary[],
  cachedVersions: [] as CloudTrackVersionSummary[],
  historyTrack: null as CloudTrackSummary | null,
  sidebarVersions: [] as CloudTrackVersionSummary[],
  sidebarVersionsTrackId: null as string | null,
  viewingVersion: null as number | null,
  expandedSidebarHistoryId: null as string | null,
  loadingSidebarHistoryId: null as string | null,
  sidebarTrackVersionsCache: new Map<string, CloudTrackVersionSummary[]>(),
  versionProjectCache: new Map<string, SerializedProject>(),
  versionDiffCache: new Map<string, ProjectDiff>(),
  expandedHistoryDiffId: null as string | null,
  loadingHistoryDiffId: null as string | null,
  comparePanelVisible: false,
  activeTab: 'tracks' as LibraryTab,
  currentQuery: '',
  sidebarQuery: '',
  sidebarError: null as string | null,
  currentSort: 'updated' as TrackSortOrder,
  editingId: null as string | null,
  confirmingDeleteId: null as string | null,
  expandedRowMenuId: null as string | null,
  confirmingDiscard: false,
  isBusy: false,
  modalOnChange: null as (() => void) | null,
};

export function escapeHtml(text: string): string {
  return text
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

export function isSidebarOpen(): boolean {
  const el = document.getElementById('tracks-sidebar');
  return Boolean(el && !el.classList.contains('hidden'));
}

export function readSidebarPref(): boolean {
  try {
    return localStorage.getItem(SIDEBAR_OPEN_KEY) === '1';
  } catch {
    return false;
  }
}

export function saveSidebarPref(open: boolean): void {
  try {
    localStorage.setItem(SIDEBAR_OPEN_KEY, open ? '1' : '0');
  } catch {
    // ignore storage errors
  }
}

export function setStatusBanner(
  kind: 'loading' | 'ok' | 'error' | 'unconfigured',
  message: string,
  onRetry?: () => void
): void {
  const inlineEl = document.getElementById('lib-status-inline');
  if (inlineEl) {
    if (kind === 'ok') {
      inlineEl.className = 'text-[11.5px] text-[#A6A196] mt-0.5 flex items-center gap-1.5';
      inlineEl.innerHTML = `<span class="w-1.5 h-1.5 rounded-full bg-[#4FA88B] shrink-0"></span><span>${escapeHtml(message)}</span>`;
    } else if (kind === 'loading') {
      inlineEl.className = 'text-[11.5px] text-[#8C8880] mt-0.5 flex items-center gap-1.5';
      inlineEl.innerHTML = `<span class="w-1.5 h-1.5 rounded-full bg-[#5B606A] shrink-0"></span><span>${escapeHtml(message)}</span>`;
    } else {
      inlineEl.className = 'text-[11.5px] text-[#A6A196] mt-0.5 flex items-center gap-1.5';
      inlineEl.innerHTML = '<span>Save, switch, and restore tracks in MongoDB.</span>';
    }
  }

  const el = document.getElementById('lib-status-banner');
  if (!el) return;
  if (kind === 'ok' || kind === 'loading') {
    el.classList.add('hidden');
    return;
  }
  const styles: Record<'error' | 'unconfigured', string> = {
    error: 'bg-[#261715] border-[#5C2A21] text-[#F2B3A4]',
    unconfigured: 'bg-[#241E14] border-[#594422] text-[#EED097]',
  };
  el.className = `flex items-center justify-between gap-2 px-3 py-2 rounded-[4px] border text-[11.5px] ${styles[kind]}`;
  el.innerHTML = `<span class="min-w-0">${escapeHtml(message)}</span><button type="button" id="btn-lib-retry" class="hw-btn !min-h-[24px] !py-0.5 !px-2 text-[11px] shrink-0">Retry</button>`;
  if (onRetry) {
    el.querySelector('#btn-lib-retry')?.addEventListener('click', onRetry);
  }
}

export function handleCloudError(err: unknown, fallback: string, onRetry?: () => void): void {
  if (err instanceof CloudApiError) {
    if (err.code === 'MONGO_NOT_CONFIGURED' || err.code === 'API_NOT_FOUND' || err.code === 'NETWORK_ERROR') {
      setStatusBanner('unconfigured', err.message, onRetry);
    } else {
      setStatusBanner('error', err.message, onRetry);
    }
    showToast(err.message, true);
    return;
  }
  const msg = err instanceof Error ? err.message : fallback;
  setStatusBanner('error', msg, onRetry);
  showToast(msg, true);
}

export async function fetchVersionProjectCached(trackId: string, versionId: string): Promise<SerializedProject> {
  const key = `${trackId}:${versionId}`;
  const hit = libUi.versionProjectCache.get(key);
  if (hit) return hit;
  const { project } = await getTrackVersion(trackId, versionId);
  libUi.versionProjectCache.set(key, project);
  return project;
}
