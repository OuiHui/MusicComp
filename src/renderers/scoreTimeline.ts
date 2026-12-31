import { audioEngine } from '../audio/engine';
import {
  formatKeyShort,
  formatTimeSig,
  getBarKeyMode,
  getBarTimeSig,
  isKeyChangeBar,
  isTimeSigChangeBar,
} from '../core/meter';
import {
  clearSelectedBarRange,
  getActiveScoreTrackKey,
  getBarSelectionAnchor,
  getSelectedBarRange,
  isBarSelected,
  setActiveScoreTrackKey,
  setSelectedBarRange,
} from '../core/selection';
import {
  addCoreTrack,
  addExtraTrack,
  getChordsForBar,
  getPrimaryChordForBar,
  getRemovedCoreTracks,
  getTotalBars,
  getTrackDisplayName,
  hasActiveChordTrack,
  insertBarAt,
  moveBarRange,
  removeChordById,
  removeSectionAtBar,
  state,
} from '../core/state';
import { computeRoman, formatChordSymbol } from '../core/theory';
import type { CoreRemovableTrackKey } from '../core/types';
import { showToast } from '../ui/toast';
import {
  animateAndRemoveBar,
  animateAndRemoveTrack,
  closeBarContextMenu,
  escHtml,
  openBarContextMenu,
} from './scoreBarMenu';
import {
  SCORE_LEFT,
  computeAnimationDiff,
  getNewlyAddedBarStart,
  getNewlyAddedSysStart,
  getScoreSystems,
  getScoreZoomScale,
  getShowChordSymbols,
  markTrackAddedForAnim,
  setShowChordSymbols,
  type ScoreSystem,
} from './scoreDraw';
import { renderLaneHeaders } from './scoreLaneHeaders';

export { animateAndRemoveBar, animateAndRemoveTrack, closeBarContextMenu, renderLaneHeaders };

export interface TimelineModalCallbacks {
  openKeyModal: (bar: number) => void;
  openMeterModal: (bar: number) => void;
}

let modalCallbacks: TimelineModalCallbacks = {
  openKeyModal: () => {},
  openMeterModal: () => {},
};

export function registerTimelineModalCallbacks(cbs: TimelineModalCallbacks): void {
  modalCallbacks = cbs;
}

const CORE_TRACK_META: Record<CoreRemovableTrackKey, { color: string }> = {
  harmony: { color: '#E5A23A' },
  bass: { color: '#4FA88B' },
  rhythm: { color: '#E8E4DA' },
};

function getSectionRangeForBar(secBar: number): { start: number; end: number } {
  const total = getTotalBars(state);
  const sorted = [...state.sections].sort((a, b) => a.bar - b.bar);
  const idx = sorted.findIndex((s) => s.bar === secBar);
  if (idx < 0) return { start: secBar, end: secBar };
  const nextSec = sorted[idx + 1];
  return {
    start: secBar,
    end: nextSec ? Math.max(secBar, nextSec.bar - 1) : total - 1,
  };
}

export function syncScoreSystemsShell(onChange?: () => void): ScoreSystem[] {
  const container = document.getElementById('score-systems');
  const systems = getScoreSystems();
  if (!container) return systems;

  computeAnimationDiff();
  const newSysStart = getNewlyAddedSysStart();

  const showChords = getShowChordSymbols();
  const s = getScoreZoomScale();
  const scaledLeftW = (SCORE_LEFT * s).toFixed(2);
  const hasChords = state.chords.length > 0;
  const chordRowH = hasChords ? 'h-[46px]' : 'h-[28px]';
  const chordTrackActive = hasActiveChordTrack(state);
  const chordSub = !hasChords
    ? 'Optional · click bar to add'
    : chordTrackActive
    ? 'Drives Harmony &amp; Bass'
    : 'Guide only · no chord track';
  const chordHeaderTitle = chordTrackActive
    ? 'Optional lead-sheet chord symbols that also drive the Harmony and Bass tracks.'
    : 'Optional lead-sheet chord symbols. They do not play audio until a Harmony or Bass track is added.';

  container.innerHTML = systems
    .map((sys) => {
      const si = sys.sysIdx;
      const barLabel = sys.startBar === sys.endBar ? `Bar ${sys.startBar + 1}` : `Bars ${sys.startBar + 1}–${sys.endBar + 1}`;
      const sysAnim = newSysStart >= 0 && si >= newSysStart ? ' anim-system-enter' : '';
      const meterTxt = formatTimeSig(getBarTimeSig(sys.startBar, state));
      const scaledViewW = (sys.viewW * s).toFixed(2);
      const scaledViewH = (sys.viewH * s).toFixed(2);
      const chordHeaderHtml = showChords
        ? `<div class="${chordRowH} px-2 border-b border-[#2C2F35] flex items-center justify-between gap-1 group/chd" title="${chordHeaderTitle}">
              <div class="flex flex-col justify-center min-w-0">
                <span class="micro-label text-[#E8E4DA] leading-tight">Chord Symbols</span>
                ${hasChords ? `<span class="text-[10px] ${chordTrackActive ? 'text-[#A6A196]' : 'text-[#8C8880] italic'} leading-tight truncate">${chordSub}</span>` : ''}
              </div>
              <button type="button" data-hide-chord-row class="w-5 h-5 shrink-0 inline-flex items-center justify-center rounded-[3px] text-[12px] text-[#8C8880] hover:text-[#E8E4DA] hover:bg-white/10 cursor-pointer" title="Hide chord symbols row (toggle back with Chords button above)">×</button>
            </div>`
        : '';
      const meterInRuler = showChords
        ? `<div class="shrink-0" style="width:${scaledLeftW}px"></div>`
        : `<button type="button" class="chord-header-meter shrink-0 border-r border-[#2C2F35] flex items-center justify-center font-mono-tech text-[10px] font-semibold text-[#7CC4FA] cursor-pointer hover:bg-[#23262C]" style="width:${scaledLeftW}px" data-sys-meter="${sys.startBar}" title="Click to change Time Signature">${meterTxt}</button>`;
      const chordTimelineHtml = showChords
        ? `<div class="flex ${chordRowH} border-b border-[#3B3F47] bg-[#1B1D20]">
              <div class="chord-header-meter shrink-0 border-r border-[#2C2F35] flex items-center justify-center font-mono-tech text-[10px] font-semibold text-[#7CC4FA] cursor-pointer hover:bg-[#23262C]" style="width:${scaledLeftW}px" data-sys-meter="${sys.startBar}" title="Click to change Time Signature">${meterTxt}</div>
              <div class="chord-track flex divide-x divide-[#2C2F35]" data-sys-chord="${si}"></div>
            </div>`
        : '';
      return `
        <div class="score-system flex border border-[#3B3F47] bg-[#17191C] rounded-[3px] min-w-full w-fit overflow-hidden${sysAnim}" data-sys-idx="${si}">
          <div class="score-sys-headers w-[184px] shrink-0 bg-[#1B1D20] border-r border-[#3B3F47] flex flex-col">
            <div class="h-[22px] px-2 border-b border-[#2C2F35] flex items-center justify-between text-[10px] font-mono-tech text-[#8C8880] uppercase">
              <span>${barLabel}</span>
              ${systems.length > 1 ? `<span class="text-[#5A9BD4]/85">Line ${si + 1}</span>` : ''}
            </div>
            ${chordHeaderHtml}
            <div class="lane-headers-list flex flex-col divide-y divide-[#2C2F35]" data-sys-headers="${si}" style="padding-top:${(4 * s).toFixed(2)}px"></div>
          </div>
          <div class="score-sys-timeline relative flex flex-col flex-1 min-w-0 bg-[#17191C] overflow-hidden" data-sys-timeline="${si}">
            <div class="flex h-[22px] border-b border-[#2C2F35] bg-[#121417]">
              ${meterInRuler}
              <div class="section-strip flex" data-sys-sec="${si}"></div>
            </div>
            ${chordTimelineHtml}
            <div class="relative bg-[#17191C]">
              <svg class="score-system-svg block cursor-crosshair" data-sys-idx="${si}" viewBox="0 0 ${sys.viewW} ${sys.viewH}" style="width:${scaledViewW}px;height:${scaledViewH}px"></svg>
            </div>
          </div>
        </div>`;
    })
    .join('');

  container.querySelectorAll<HTMLElement>('.chord-header-meter').forEach((el) => {
    el.addEventListener('click', () => {
      const b = Number(el.dataset.sysMeter) || 0;
      state.selectedChordBar = b;
      modalCallbacks.openMeterModal(b);
    });
  });

  container.querySelectorAll<HTMLButtonElement>('[data-hide-chord-row]').forEach((btn) => {
    btn.addEventListener('click', (e) => {
      e.stopPropagation();
      setShowChordSymbols(false);
      if (onChange) onChange();
      showToast('Chord symbols row hidden — click "Chords" above to show it again.');
    });
  });

  return systems;
}

export function renderScoreTrackActions(onChange: () => void): void {
  const el = document.getElementById('score-track-actions');
  if (!el) return;
  const removed = getRemovedCoreTracks(state);

  const restoreBtns = removed
    .map((key) => {
      const meta = CORE_TRACK_META[key];
      const label = escHtml(getTrackDisplayName(state.tracks[key], state));
      return `<button type="button" data-restore-core="${key}" class="hw-btn anim-chip-enter px-3 py-1.5 text-[12px] font-semibold" style="border-color:${meta.color}88; color:${meta.color}" title="Add back ${label}">
        <span class="w-2 h-2 rounded-full" style="background:${meta.color}"></span>
        <span>Add ${label}</span>
      </button>`;
    })
    .join('');

  el.innerHTML = `
    <button id="btn-score-add-track" type="button" class="hw-btn px-3 py-1.5 text-[12px] font-semibold text-[#7CC4FA] border-[#5A9BD4]/50" title="Add another instrument line">+ Add Track</button>
    ${restoreBtns}
  `;

  el.querySelector('#btn-score-add-track')?.addEventListener('click', () => {
    const t = addExtraTrack('violin');
    if (!t) return;
    if (t.id) markTrackAddedForAnim(t.id);
    audioEngine.syncAllChannelStrips();
    onChange();
    showToast(`Added ${getTrackDisplayName(t, state)}!`);
  });

  el.querySelectorAll<HTMLButtonElement>('[data-restore-core]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const key = btn.dataset.restoreCore as CoreRemovableTrackKey;
      if (addCoreTrack(key)) {
        markTrackAddedForAnim(key);
        audioEngine.syncAllChannelStrips();
        onChange();
        showToast(`Added ${getTrackDisplayName(state.tracks[key], state)}!`);
      }
    });
  });
}

function showDropIndicatorAt(sysIdx: number, lineLeftPx: number): void {
  document.querySelectorAll('.bar-drop-indicator').forEach((el) => el.remove());
  const tl = document.querySelector<HTMLElement>(`.score-sys-timeline[data-sys-timeline="${sysIdx}"]`);
  if (!tl) return;
  const el = document.createElement('div');
  el.className = 'bar-drop-indicator';
  el.style.left = `${lineLeftPx}px`;
  tl.appendChild(el);
}

function hideDropIndicator(): void {
  document.querySelectorAll('.bar-drop-indicator').forEach((el) => el.remove());
}

function computeBarGapFromPoint(clientX: number, clientY: number): { gap: number; sysIdx: number; lineLeftPx: number } {
  const sysTimelines = Array.from(document.querySelectorAll<HTMLElement>('.score-sys-timeline'));
  if (!sysTimelines.length) return { gap: 0, sysIdx: 0, lineLeftPx: 88 };

  let targetTl = sysTimelines[0];
  let bestDist = Infinity;
  for (const tl of sysTimelines) {
    const r = tl.getBoundingClientRect();
    const dist = clientY >= r.top && clientY <= r.bottom ? 0 : Math.min(Math.abs(clientY - r.top), Math.abs(clientY - r.bottom));
    if (dist < bestDist) {
      bestDist = dist;
      targetTl = tl;
    }
  }
  const sysIdx = Number(targetTl.dataset.sysTimeline) || 0;
  const tlLeft = targetTl.getBoundingClientRect().left;
  const cells = Array.from(targetTl.querySelectorAll<HTMLElement>('[data-sec-bar]'));
  if (!cells.length) return { gap: 0, sysIdx, lineLeftPx: 88 };

  for (const cell of cells) {
    const r = cell.getBoundingClientRect();
    if (clientX < r.left + r.width / 2) {
      return { gap: Number(cell.dataset.secBar), sysIdx, lineLeftPx: r.left - tlLeft };
    }
  }
  const lastCell = cells[cells.length - 1];
  const lastR = lastCell.getBoundingClientRect();
  return { gap: Number(lastCell.dataset.secBar) + 1, sysIdx, lineLeftPx: lastR.right - tlLeft };
}

function findBarFromPoint(clientX: number, clientY: number, selector: string): number | null {
  const hit = document.elementFromPoint(clientX, clientY)?.closest<HTMLElement>(selector);
  if (hit) {
    const v = Number(hit.dataset.secBar ?? hit.dataset.cbar);
    if (Number.isFinite(v)) return v;
  }
  const sysTimelines = Array.from(document.querySelectorAll<HTMLElement>('.score-sys-timeline'));
  for (const tl of sysTimelines) {
    const r = tl.getBoundingClientRect();
    if (clientY >= r.top - 16 && clientY <= r.bottom + 16) {
      const cells = Array.from(tl.querySelectorAll<HTMLElement>(selector));
      const matched = cells.find((c) => {
        const cr = c.getBoundingClientRect();
        return clientX >= cr.left && clientX <= cr.right;
      });
      if (matched) return Number(matched.dataset.secBar ?? matched.dataset.cbar);
    }
  }
  return null;
}

function applyLiveBarSelectionClasses(start: number, end: number): void {
  const s = Math.min(start, end);
  const e = Math.max(start, end);
  document.querySelectorAll<HTMLElement>('[data-sec-bar]').forEach((cell) => {
    const b = Number(cell.dataset.secBar);
    cell.classList.toggle('is-bar-selected', b >= s && b <= e);
  });
  document.querySelectorAll<HTMLElement>('.chord-cell').forEach((cell) => {
    const b = Number(cell.dataset.cbar);
    cell.classList.toggle('is-bar-selected', b >= s && b <= e);
  });
}

export function renderSectionStrip(onChange: () => void): void {
  const systems = getScoreSystems();
  const s = getScoreZoomScale();
  const totalBars = getTotalBars(state);
  const newBarStart = getNewlyAddedBarStart();

  systems.forEach((sys) => {
    const el = document.querySelector<HTMLElement>(`.section-strip[data-sys-sec="${sys.sysIdx}"]`);
    if (!el) return;
    el.innerHTML = sys.bars
      .map((bg) => {
        const b = bg.bar;
        const barW = (bg.w * s).toFixed(2);
        const sec = state.sections.find((secItem) => secItem.bar === b);
        const sel = isBarSelected(b);
        const kChange = b > 0 && isKeyChangeBar(b, state);
        const tsChange = b > 0 && isTimeSigChangeBar(b, state);
        const isLast = b === totalBars - 1;
        const addAnim = newBarStart >= 0 && b >= newBarStart ? ' anim-bar-enter' : '';

        const kBadge = kChange
          ? `<button type="button" data-open-key="${b}" class="sig-pill-key" title="Key changes to ${getBarKeyMode(b, state)} at Bar ${b + 1} (click to edit)">${formatKeyShort(getBarKeyMode(b, state))}</button>`
          : '';
        const tsBadge = tsChange
          ? `<button type="button" data-open-meter="${b}" class="sig-pill-meter" title="Time signature changes to ${formatTimeSig(getBarTimeSig(b, state))} at Bar ${b + 1} (click to edit)">${formatTimeSig(getBarTimeSig(b, state))}</button>`
          : '';

        const insLeft = `<button type="button" data-ins-bar="${b}" class="bar-ins-handle is-left" title="Insert bar before Bar ${b + 1}">+</button>`;
        const insRight = isLast || b === sys.endBar
          ? `<button type="button" data-ins-bar="${b + 1}" class="bar-ins-handle is-right" title="Add bar after Bar ${b + 1}">+</button>`
          : '';
        const delBtn = totalBars > 1
          ? `<button type="button" data-del-bar-btn="${b}" class="bar-del-btn" title="Delete Bar ${b + 1}">×</button>`
          : '';

        return `<div data-sec-bar="${b}" style="width:${barW}px" class="sec-bar-cell shrink-0 h-full px-1 flex items-center justify-between gap-0.5 border-r border-[#25282F] relative group ${sel ? 'is-bar-selected' : ''}${addAnim}" title="Drag to select range · Grab ⋮⋮ (or selected bar) to move · Right-click for bar options">
          ${insLeft}
          <div class="flex items-center gap-1 min-w-0 overflow-hidden">
            <span data-drag-grip="${b}" class="bar-drag-grip" title="Drag to reorder Bar ${b + 1}${sel ? ' (or selected section)' : ''}">⋮⋮</span>
            ${
              sec
                ? `<span class="inline-flex items-center rounded-[3px] text-[10px] font-semibold text-[#0E1012] overflow-hidden shrink-0" style="background:${sec.color}">
                    <button type="button" data-sel-sec="${b}" class="px-1.5 py-0.5 cursor-pointer hover:brightness-110" title="Click to select ${sec.name} section">${sec.name}</button>
                    <button type="button" data-del-sec="${b}" class="pr-1 pl-0.5 py-0.5 opacity-65 hover:opacity-100 cursor-pointer" title="Remove ${sec.name} tag">×</button>
                  </span>`
                : `<span class="text-[10px] font-mono-tech text-[#787D87]">${b + 1}</span>`
            }
            ${kBadge}${tsBadge}
          </div>
          ${delBtn}
          ${insRight}
        </div>`;
      })
      .join('');
    el.style.width = `${(sys.scoreW * s).toFixed(2)}px`;
  });

  const root = document.getElementById('score-systems');
  if (!root) return;

  root.querySelectorAll<HTMLButtonElement>('[data-ins-bar]').forEach((btn) =>
    btn.addEventListener('click', (e) => {
      e.stopPropagation();
      const at = Number(btn.dataset.insBar);
      if (insertBarAt(at)) {
        setSelectedBarRange(at, at, at);
        state.selectedChordBar = at;
        onChange();
        showToast(`Inserted bar at Bar ${at + 1}.`);
      } else {
        showToast('Max 64 bars reached.', true);
      }
    })
  );

  root.querySelectorAll<HTMLButtonElement>('[data-del-bar-btn]').forEach((btn) =>
    btn.addEventListener('click', (e) => {
      e.stopPropagation();
      animateAndRemoveBar(Number(btn.dataset.delBarBtn), onChange);
    })
  );

  root.querySelectorAll<HTMLButtonElement>('[data-sel-sec]').forEach((btn) =>
    btn.addEventListener('click', (e) => {
      e.stopPropagation();
      const b = Number(btn.dataset.selSec);
      const r = getSectionRangeForBar(b);
      setSelectedBarRange(r.start, r.end, r.start);
      state.selectedChordBar = r.start;
      onChange();
      showToast(`Selected Bars ${r.start + 1}–${r.end + 1}. Drag to move or right-click for actions.`);
    })
  );

  root.querySelectorAll<HTMLButtonElement>('[data-del-sec]').forEach((btn) =>
    btn.addEventListener('click', (e) => {
      e.stopPropagation();
      removeSectionAtBar(Number(btn.dataset.delSec));
      onChange();
    })
  );

  root.querySelectorAll<HTMLButtonElement>('[data-open-key]').forEach((btn) =>
    btn.addEventListener('click', (e) => {
      e.stopPropagation();
      const b = Number(btn.dataset.openKey);
      state.selectedChordBar = b;
      modalCallbacks.openKeyModal(b);
    })
  );

  root.querySelectorAll<HTMLButtonElement>('[data-open-meter]').forEach((btn) =>
    btn.addEventListener('click', (e) => {
      e.stopPropagation();
      const b = Number(btn.dataset.openMeter);
      state.selectedChordBar = b;
      modalCallbacks.openMeterModal(b);
    })
  );

  root.querySelectorAll<HTMLElement>('[data-sec-bar]').forEach((cell) => {
    const bar = Number(cell.dataset.secBar);

    cell.addEventListener('contextmenu', (e) => {
      e.preventDefault();
      openBarContextMenu(bar, e.clientX, e.clientY, onChange, modalCallbacks);
    });

    cell.addEventListener('mousedown', (e) => {
      if (e.button !== 0) return;
      const target = e.target as HTMLElement;
      if (target.closest('button')) return;
      e.preventDefault();

      const isGrip = Boolean(target.closest('[data-drag-grip]'));
      const alreadySel = isBarSelected(bar);
      const startX = e.clientX;
      const startY = e.clientY;

      if ((isGrip || alreadySel) && !e.shiftKey) {
        const range = alreadySel ? (getSelectedBarRange() ?? { start: bar, end: bar }) : { start: bar, end: bar };
        if (!alreadySel) {
          setSelectedBarRange(bar, bar, bar);
          state.selectedChordBar = bar;
          applyLiveBarSelectionClasses(bar, bar);
        }
        let dragging = false;
        let currentGap = range.start;

        const onMove = (me: MouseEvent) => {
          if (!dragging && Math.hypot(me.clientX - startX, me.clientY - startY) > 4) {
            dragging = true;
            document.body.classList.add('is-dragging-bars');
            for (let k = range.start; k <= range.end; k++) {
              root.querySelector(`[data-sec-bar="${k}"]`)?.classList.add('is-bar-dragging');
            }
          }
          if (!dragging) return;
          const res = computeBarGapFromPoint(me.clientX, me.clientY);
          currentGap = res.gap;
          showDropIndicatorAt(res.sysIdx, res.lineLeftPx);
        };

        const onUp = () => {
          window.removeEventListener('mousemove', onMove);
          window.removeEventListener('mouseup', onUp);
          hideDropIndicator();
          document.body.classList.remove('is-dragging-bars');
          root.querySelectorAll('.is-bar-dragging').forEach((n) => n.classList.remove('is-bar-dragging'));
          if (dragging) {
            const moved = moveBarRange(range.start, range.end, currentGap);
            if (moved) {
              setSelectedBarRange(moved.newStart, moved.newEnd, moved.newStart);
              state.selectedChordBar = moved.newStart;
              if (state.activeBar >= 0) state.activeBar = moved.newStart;
              const label = range.start === range.end ? `Bar ${range.start + 1}` : `Bars ${range.start + 1}–${range.end + 1}`;
              showToast(`Moved ${label} to Bar ${moved.newStart + 1}.`);
            }
            onChange();
          } else {
            if (range.start === bar && range.end === bar) {
              clearSelectedBarRange();
              setActiveScoreTrackKey(null);
            } else {
              setSelectedBarRange(bar, bar, bar);
              state.selectedChordBar = bar;
              if (state.activeBar >= 0) state.activeBar = bar;
            }
            onChange();
          }
        };
        window.addEventListener('mousemove', onMove);
        window.addEventListener('mouseup', onUp);
        return;
      }

      const anchor = e.shiftKey ? (getBarSelectionAnchor() ?? state.selectedChordBar) : bar;
      setActiveScoreTrackKey(null);
      setSelectedBarRange(anchor, bar, anchor);
      state.selectedChordBar = bar;
      if (state.activeBar >= 0) state.activeBar = bar;
      applyLiveBarSelectionClasses(anchor, bar);

      const onMove = (me: MouseEvent) => {
        const hb = findBarFromPoint(me.clientX, me.clientY, '[data-sec-bar]');
        if (hb === null) return;
        setSelectedBarRange(anchor, hb, anchor);
        applyLiveBarSelectionClasses(anchor, hb);
      };

      const onUp = () => {
        window.removeEventListener('mousemove', onMove);
        window.removeEventListener('mouseup', onUp);
        onChange();
      };
      window.addEventListener('mousemove', onMove);
      window.addEventListener('mouseup', onUp);
    });
  });
}

export function renderChordTrack(onChange: () => void): void {
  if (!getShowChordSymbols()) return;
  const systems = getScoreSystems();
  const s = getScoreZoomScale();
  const newBarStart = getNewlyAddedBarStart();

  const hasAnyChords = state.chords.length > 0;
  const chordTrackActive = hasActiveChordTrack(state);

  systems.forEach((sys) => {
    const el = document.querySelector<HTMLElement>(`.chord-track[data-sys-chord="${sys.sysIdx}"]`);
    if (!el) return;

    el.innerHTML = sys.bars
      .map((bg) => {
        const b = bg.bar;
        const barW = (bg.w * s).toFixed(2);
        const barChords = getChordsForBar(b);
        const sel = b === state.selectedChordBar;
        const inRange = isBarSelected(b);
        const barKey = getBarKeyMode(b, state);
        const kChange = b > 0 && isKeyChangeBar(b, state);
        const tsChange = b > 0 && isTimeSigChangeBar(b, state);
        const addAnim = newBarStart >= 0 && b >= newBarStart ? ' anim-bar-enter' : '';
        const kBadge = kChange
          ? `<button type="button" data-c-key="${b}" class="text-[8.5px] font-mono-tech font-semibold text-[#FFD17A] bg-[#F0A943]/15 px-1 rounded-[2px] cursor-pointer hover:bg-[#F0A943]/30" title="Edit key change at Bar ${b + 1}">${formatKeyShort(barKey)}</button>`
          : '';
        const tsBadge = tsChange
          ? `<button type="button" data-c-meter="${b}" class="text-[8.5px] font-mono-tech font-semibold text-[#7CC4FA] bg-[#5A9BD4]/15 px-1 rounded-[2px] cursor-pointer hover:bg-[#5A9BD4]/30" title="Edit meter change at Bar ${b + 1}">${formatTimeSig(getBarTimeSig(b, state))}</button>`
          : '';
        const borderAccent = kChange
          ? 'box-shadow: inset 2px 0 0 #F0A943;'
          : tsChange
          ? 'box-shadow: inset 2px 0 0 #5A9BD4;'
          : '';
        const chips = barChords.length
          ? barChords
              .map((c) => {
                const isCur = sel && (state.selectedChordId === c.id || (!state.selectedChordId && c === barChords[0]));
                return `<span class="inline-flex items-center rounded-[2px] group/chip ${isCur ? 'bg-[#32363E]' : 'hover:bg-white/5'}">
                  <button type="button" data-cid="${c.id}" data-cbar="${b}" class="chord-chip px-1 cursor-pointer">
                    <span class="font-editorial font-semibold text-[13px] ${chordTrackActive ? 'text-[#E8E4DA]' : 'text-[#C8C3B8]'}">${formatChordSymbol(c)}</span>
                    <span class="font-mono-tech text-[9px] text-[#5A9BD4] ml-0.5">${computeRoman(c, barKey)}</span>
                  </button>
                  <button type="button" data-rm-cid="${c.id}" class="pr-1 pl-0.5 text-[10px] leading-none text-[#8C8880] hover:text-[#FFB4A2] opacity-0 group-hover/chip:opacity-100 focus:opacity-100 transition cursor-pointer" title="Remove ${formatChordSymbol(c)} from Bar ${b + 1}">×</button>
                </span>`;
              })
              .join('')
          : `<span class="text-[9.5px] font-mono-tech text-[#6F7480] opacity-0 group-hover/cell:opacity-100 transition">+ Chord</span>`;
        const footer = hasAnyChords
          ? `<div class="flex items-center justify-between gap-1 text-[8.5px] text-[#A6A196]">
              <span>${sel ? `Bar ${b + 1} selected` : `Bar ${b + 1}`}</span>
              <span class="flex items-center gap-0.5">${kBadge}${tsBadge}</span>
            </div>`
          : '';
        return `
          <div data-cbar="${b}" style="width:${barW}px; ${borderAccent}" class="chord-cell group/cell shrink-0 text-left px-1.5 py-0.5 transition cursor-pointer flex flex-col ${hasAnyChords ? 'justify-between' : 'justify-center'} ${inRange ? 'is-bar-selected' : ''} ${sel ? 'bg-[#25282E] shadow-[inset_0_-2px_0_#E05A3A]' : 'bg-[#1B1D20] hover:bg-[#22252A]'}${addAnim}" title="${barChords.length ? `Edit Bar ${b + 1} chord symbol` : `Bar ${b + 1} (no chord symbol) · Click to select or add`} · Shift+Click or drag to select bars · Right-click for bar menu">
            <div class="flex flex-wrap items-baseline gap-1 overflow-hidden">${chips}</div>
            ${footer}
          </div>`;
      })
      .join('');
    el.style.width = `${(sys.scoreW * s).toFixed(2)}px`;
  });

  const root = document.getElementById('score-systems');
  if (!root) return;

  root.querySelectorAll<HTMLButtonElement>('[data-rm-cid]').forEach((btn) =>
    btn.addEventListener('click', (e) => {
      e.stopPropagation();
      const cid = btn.dataset.rmCid!;
      if (removeChordById(cid)) {
        if (state.selectedChordId === cid) state.selectedChordId = undefined;
        onChange();
        showToast('Removed chord symbol.');
      }
    })
  );

  root.querySelectorAll<HTMLButtonElement>('[data-c-key]').forEach((btn) =>
    btn.addEventListener('click', (e) => {
      e.stopPropagation();
      const b = Number(btn.dataset.cKey);
      state.selectedChordBar = b;
      modalCallbacks.openKeyModal(b);
    })
  );
  root.querySelectorAll<HTMLButtonElement>('[data-c-meter]').forEach((btn) =>
    btn.addEventListener('click', (e) => {
      e.stopPropagation();
      const b = Number(btn.dataset.cMeter);
      state.selectedChordBar = b;
      modalCallbacks.openMeterModal(b);
    })
  );

  root.querySelectorAll<HTMLElement>('.chord-cell').forEach((cell) => {
    const bar = Number(cell.dataset.cbar);

    cell.addEventListener('contextmenu', (e) => {
      e.preventDefault();
      openBarContextMenu(bar, e.clientX, e.clientY, onChange, modalCallbacks);
    });

    cell.addEventListener('mousedown', (e) => {
      if (e.button !== 0) return;
      const target = e.target as HTMLElement;
      if (target.closest('[data-c-key], [data-c-meter], [data-rm-cid]')) return;
      const chip = target.closest<HTMLButtonElement>('.chord-chip');

      if (e.shiftKey) {
        e.preventDefault();
        const anchor = getBarSelectionAnchor() ?? state.selectedChordBar;
        setActiveScoreTrackKey(null);
        setSelectedBarRange(anchor, bar, anchor);
        state.selectedChordBar = bar;
        state.selectedChordId = chip?.dataset.cid ?? getPrimaryChordForBar(bar)?.id;
        onChange();
        return;
      }

      const startX = e.clientX;
      const startY = e.clientY;
      let sweepActive = false;
      const onMove = (me: MouseEvent) => {
        if (!sweepActive && Math.hypot(me.clientX - startX, me.clientY - startY) > 10) {
          sweepActive = true;
          setActiveScoreTrackKey(null);
          setSelectedBarRange(bar, bar, bar);
        }
        if (!sweepActive) return;
        const hb = findBarFromPoint(me.clientX, me.clientY, '.chord-cell');
        if (hb === null) return;
        setSelectedBarRange(bar, hb, bar);
        applyLiveBarSelectionClasses(bar, hb);
      };
      const onUp = () => {
        window.removeEventListener('mousemove', onMove);
        window.removeEventListener('mouseup', onUp);
        if (sweepActive) {
          onChange();
          return;
        }
        const curSel = getSelectedBarRange();
        const isOnlySelected = Boolean(curSel && curSel.start === bar && curSel.end === bar && !getActiveScoreTrackKey());
        if (isOnlySelected && !chip) {
          clearSelectedBarRange();
          setActiveScoreTrackKey(null);
          onChange();
          return;
        }
        setActiveScoreTrackKey(null);
        state.selectedChordBar = bar;
        state.selectedChordId = chip?.dataset.cid ?? getPrimaryChordForBar(bar)?.id;
        if (state.activeBar >= 0) state.activeBar = bar;
        setSelectedBarRange(bar, bar, bar);
        onChange();
      };
      window.addEventListener('mousemove', onMove);
      window.addEventListener('mouseup', onUp);
    });
  });
}
