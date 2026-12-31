import { formatRelativeTime } from '../core/cloudTracks';
import { diffProjects } from '../core/projectDiff';
import { serializeState, state } from '../core/state';
import type { SerializedProject } from '../core/types';
import { mountInteractiveDiff } from './diffView';
import { escapeHtml, fetchVersionProjectCached, handleCloudError, libUi } from './trackLibraryStore';

export interface TrackHistoryActions {
  onRestoreVersion: (trackId: string, versionId: string) => Promise<void>;
  onCopyVersion: (trackId: string, versionId: string) => Promise<void>;
  onRetry?: () => void;
}

export function syncHistoryCompareBar(): void {
  const bar = document.getElementById('lib-history-compare-bar');
  const fromSel = document.getElementById('lib-cmp-from') as HTMLSelectElement | null;
  const toSel = document.getElementById('lib-cmp-to') as HTMLSelectElement | null;
  const hideBtn = document.getElementById('btn-lib-compare-close');
  const panel = document.getElementById('lib-history-compare-panel');
  if (!bar || !fromSel || !toSel) return;

  if (!libUi.historyTrack || libUi.cachedVersions.length === 0) {
    bar.classList.add('hidden');
    panel?.classList.add('hidden');
    return;
  }

  bar.classList.remove('hidden');
  const prevFrom = fromSel.value;
  const prevTo = toSel.value;
  const asc = [...libUi.cachedVersions].sort((a, b) => a.version - b.version);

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

  if (hideBtn) hideBtn.classList.toggle('hidden', !libUi.comparePanelVisible);
  if (panel) panel.classList.toggle('hidden', !libUi.comparePanelVisible);
}

export async function handleRunVersionCompare(onRetry?: () => void): Promise<void> {
  if (!libUi.historyTrack) return;
  const fromSel = document.getElementById('lib-cmp-from') as HTMLSelectElement | null;
  const toSel = document.getElementById('lib-cmp-to') as HTMLSelectElement | null;
  const panel = document.getElementById('lib-history-compare-panel');
  const hideBtn = document.getElementById('btn-lib-compare-close');
  if (!fromSel?.value || !toSel?.value || !panel) return;

  libUi.comparePanelVisible = true;
  panel.classList.remove('hidden');
  hideBtn?.classList.remove('hidden');
  panel.innerHTML = `<div class="py-4 text-center text-[11px] text-[#8C8880]">Computing version diff…</div>`;

  try {
    const fromVer = libUi.cachedVersions.find((v) => v.id === fromSel.value);
    const toIsDraft = toSel.value === '__draft__';
    const toVer = toIsDraft ? null : libUi.cachedVersions.find((v) => v.id === toSel.value);
    const fromProj = await fetchVersionProjectCached(libUi.historyTrack.id, fromSel.value);
    const toProj = toIsDraft
      ? (JSON.parse(serializeState(state)) as SerializedProject)
      : await fetchVersionProjectCached(libUi.historyTrack.id, toSel.value);

    const diff = diffProjects(fromProj, toProj);
    mountInteractiveDiff(panel, diff, {
      showFilters: !diff.isEmpty,
      fromLabel: fromVer ? `v${fromVer.version}` : 'From',
      toLabel: toIsDraft ? 'Current Draft' : toVer ? `v${toVer.version}` : 'To',
    });
  } catch (err) {
    panel.innerHTML = `<div class="py-3 text-center text-[11px] text-[#F2B3A4]">Could not compare versions.</div>`;
    handleCloudError(err, 'Could not compare versions.', onRetry);
  }
}

export async function toggleHistoryVersionDiff(
  trackId: string,
  versionId: string,
  actions: TrackHistoryActions
): Promise<void> {
  if (libUi.expandedHistoryDiffId === versionId) {
    libUi.expandedHistoryDiffId = null;
    renderHistoryList(actions);
    return;
  }
  libUi.expandedHistoryDiffId = versionId;
  const ver = libUi.cachedVersions.find((v) => v.id === versionId);
  if (!ver) return;

  const idx = libUi.cachedVersions.findIndex((v) => v.id === versionId);
  const prevVer = idx >= 0 && idx + 1 < libUi.cachedVersions.length ? libUi.cachedVersions[idx + 1] : null;
  const cacheKey = `${trackId}:${prevVer?.id ?? 'initial'}->${versionId}`;

  if (!libUi.versionDiffCache.has(cacheKey)) {
    libUi.loadingHistoryDiffId = versionId;
    renderHistoryList(actions);
    try {
      const currProj = await fetchVersionProjectCached(trackId, versionId);
      const prevProj = prevVer ? await fetchVersionProjectCached(trackId, prevVer.id) : null;
      const diff = diffProjects(prevProj, currProj);
      libUi.versionDiffCache.set(cacheKey, diff);
    } catch (err) {
      libUi.expandedHistoryDiffId = null;
      handleCloudError(err, 'Could not load version diff.', actions.onRetry);
    } finally {
      libUi.loadingHistoryDiffId = null;
    }
  }
  renderHistoryList(actions);
}

export function renderHistoryList(actions: TrackHistoryActions): void {
  const titleEl = document.getElementById('lib-history-track-title');
  const listEl = document.getElementById('lib-history-list');
  if (!listEl) return;

  syncHistoryCompareBar();

  if (!libUi.historyTrack) {
    if (titleEl) titleEl.textContent = 'Select a track to inspect its saved versions';
    listEl.innerHTML = `<div class="py-8 text-center text-[12px] text-[#8C8880]">Open a track or click <strong>History</strong> on any track in the list.</div>`;
    return;
  }

  if (titleEl) {
    titleEl.textContent = `${libUi.historyTrack.title} · ${libUi.cachedVersions.length} version${libUi.cachedVersions.length === 1 ? '' : 's'}`;
  }

  if (!libUi.cachedVersions.length) {
    listEl.innerHTML = `<div class="py-8 text-center text-[12px] text-[#8C8880]">No saved versions found yet.</div>`;
    return;
  }

  const latestVer = libUi.cachedVersions[0]?.version ?? 0;
  const trackId = libUi.historyTrack.id;

  listEl.innerHTML = libUi.cachedVersions
    .map((ver, idx) => {
      const isLatest = ver.version === latestVer;
      const prevVer = idx + 1 < libUi.cachedVersions.length ? libUi.cachedVersions[idx + 1] : null;
      const isExpanded = libUi.expandedHistoryDiffId === ver.id;
      const isLoading = libUi.loadingHistoryDiffId === ver.id;
      const rel = formatRelativeTime(ver.createdAt);
      const abs = Number.isNaN(Date.parse(ver.createdAt)) ? '' : new Date(ver.createdAt).toLocaleString();
      const diffCacheKey = `${trackId}:${prevVer?.id ?? 'initial'}->${ver.id}`;
      const cachedDiff = libUi.versionDiffCache.get(diffCacheKey);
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
      void toggleHistoryVersionDiff(trackId, vid, actions);
    });
    row.querySelector<HTMLButtonElement>('[data-vact="restore"]')?.addEventListener('click', () => {
      void actions.onRestoreVersion(trackId, vid);
    });
    row.querySelector<HTMLButtonElement>('[data-vact="copy"]')?.addEventListener('click', () => {
      void actions.onCopyVersion(trackId, vid);
    });

    if (libUi.expandedHistoryDiffId === vid && libUi.loadingHistoryDiffId !== vid) {
      const idx = libUi.cachedVersions.findIndex((v) => v.id === vid);
      const ver = libUi.cachedVersions[idx];
      const prevVer = idx >= 0 && idx + 1 < libUi.cachedVersions.length ? libUi.cachedVersions[idx + 1] : null;
      const diff = libUi.versionDiffCache.get(`${trackId}:${prevVer?.id ?? 'initial'}->${vid}`);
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
