import { audioEngine } from '../audio/engine';
import { CLEF_OPTIONS, SCALES, getTrackColor } from '../core/constants';
import { buildInstrumentSelectOptions, formatRangeLabel, getOutOfRangeNotes } from '../core/instruments';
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
  setSelection,
  setSelectionSource,
} from '../core/selection';
import {
  addCoreTrack,
  addExtraTrack,
  clearBarRange,
  copyBarRange,
  copyNotes,
  copyTrackBarRange,
  deleteBarAt,
  deleteBarRange,
  duplicateBarRangeAt,
  fitTrackNotesToRange,
  getAllTracks,
  getChordsForBar,
  getNoteClipboardCount,
  getPitchedTrackById,
  getPrimaryChordForBar,
  getRemovedCoreTracks,
  getTotalBars,
  getTrackBarClipboardInfo,
  getTrackClef,
  getTrackCustomName,
  getTrackDisplayName,
  getTrackInstrument,
  getTrackInstrumentLabel,
  getTrackKey,
  getTrackSubLabel,
  hasActiveChordTrack,
  hasBarClipboard,
  hasNoteClipboard,
  insertBarAt,
  moveBarRange,
  moveTrackInOrder,
  pasteBarRange,
  pasteNotes,
  pasteTrackBarRange,
  removeChordById,
  removeCoreTrack,
  removeExtraTrack,
  removeSectionAtBar,
  renameTrack,
  setTrackClef,
  setTrackInstrument,
  state,
} from '../core/state';
import { getBarStartTick } from '../core/meter';
import { buildChordPitches, computeRoman, formatChordSymbol } from '../core/theory';
import type { ClefType, CoreRemovableTrackKey } from '../core/types';
import { showToast } from '../ui/toast';
import {
  ROW_STRIDE,
  SCORE_LEFT,
  computeAnimationDiff,
  getNewlyAddedBarStart,
  getNewlyAddedSysStart,
  getNewlyAddedTrackKeys,
  getScoreSystems,
  getScoreZoomScale,
  getShowChordSymbols,
  markTrackAddedForAnim,
  renderScoreSVG,
  setShowChordSymbols,
  type ScoreSystem,
} from './scoreDraw';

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

function escHtml(text: string): string {
  return text.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
}

const pendingTrackRemovals = new Set<string>();
let pendingBarRemoval = false;
let draggedLaneKey: string | null = null;

export function animateAndRemoveTrack(key: string, onChange: () => void): void {
  if (key === 'melody' || pendingTrackRemovals.has(key)) return;
  pendingTrackRemovals.add(key);

  const reduced = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
  const targets = document.querySelectorAll<HTMLElement | SVGElement>(
    `[data-lane-row="${key}"], .score-staff-group[data-staff-key="${key}"], .mixer-strip[data-strip-key="${key}"]`
  );
  targets.forEach((el) => {
    el.classList.add(el instanceof SVGElement ? 'anim-staff-exit' : 'anim-lane-exit');
  });

  const finish = () => {
    pendingTrackRemovals.delete(key);
    let ok = false;
    let label = key;
    if (key === 'harmony' || key === 'bass' || key === 'rhythm') {
      label = getTrackDisplayName(state.tracks[key], state);
      ok = removeCoreTrack(key);
    } else {
      const existing = state.extraTracks.find((t) => t.id === key);
      label = existing ? getTrackDisplayName(existing, state) : 'track';
      ok = removeExtraTrack(key);
    }
    if (ok) {
      audioEngine.syncAllChannelStrips();
      onChange();
      showToast(`Removed ${label}. You can add it back anytime below the score.`);
    }
  };

  if (reduced || !targets.length) finish();
  else window.setTimeout(finish, 170);
}

export function animateAndRemoveBar(barIdx: number, onChange: () => void): void {
  if (pendingBarRemoval || getTotalBars(state) <= 1) return;
  pendingBarRemoval = true;

  const reduced = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
  const systems = getScoreSystems();
  const sys = systems.find((s) => barIdx >= s.startBar && barIdx <= s.endBar);
  const isSoleBarInLastSys = Boolean(sys && systems.length > 1 && sys.startBar === sys.endBar && sys.sysIdx === systems.length - 1);

  if (isSoleBarInLastSys && sys) {
    document.querySelector(`.score-system[data-sys-idx="${sys.sysIdx}"]`)?.classList.add('anim-system-exit');
  } else {
    document.querySelectorAll(`[data-sec-bar="${barIdx}"], .chord-cell[data-cbar="${barIdx}"]`).forEach((el) => {
      el.classList.add('anim-bar-exit');
    });
  }

  const finish = () => {
    pendingBarRemoval = false;
    if (deleteBarAt(barIdx)) {
      const nextBar = Math.max(0, Math.min(getTotalBars(state) - 1, barIdx));
      setSelectedBarRange(nextBar, nextBar, nextBar);
      state.selectedChordBar = nextBar;
      onChange();
      showToast(`Deleted Bar ${barIdx + 1}.`);
    }
  };

  if (reduced) finish();
  else window.setTimeout(finish, 155);
}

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

function auditionTrackSample(trackKey: string): void {
  audioEngine.ensureInit();
  const ctx = audioEngine.audioContext;
  if (!ctx) return;
  if (trackKey === 'rhythm') {
    audioEngine.triggerTrackNote(state.tracks.rhythm, 36, ctx.currentTime, 0.2, 0.88);
    audioEngine.triggerTrackNote(state.tracks.rhythm, 38, ctx.currentTime + 0.16, 0.18, 0.78);
    return;
  }
  const track = getPitchedTrackById(trackKey);
  const chord = getPrimaryChordForBar(state.selectedChordBar);
  if (trackKey === 'harmony' && chord) {
    buildChordPitches(chord, 3).forEach((p, idx) => audioEngine.triggerTrackNote(track, p, ctx.currentTime + idx * 0.02, 0.7, 0.72));
    return;
  }
  const inst = getTrackInstrument(trackKey);
  const sample = track.notes.find((n) => !n.isRest);
  const pitch = sample ? sample.pitchMidi : Math.round((inst.range.sweetMinMidi + inst.range.sweetMaxMidi) / 2);
  audioEngine.auditionNote(trackKey, pitch, 0.45, 0.84);
}

// =========================================================================
// MULTI-SYSTEM SHELL (REBUILT ON RENDER)
// =========================================================================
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

// =========================================================================
// FLOATING BAR CONTEXT MENU
// =========================================================================
let activeBarMenu: HTMLDivElement | null = null;

export function closeBarContextMenu(): void {
  if (activeBarMenu) {
    activeBarMenu.remove();
    activeBarMenu = null;
  }
}

document.addEventListener('pointerdown', (e) => {
  if (activeBarMenu && !activeBarMenu.contains(e.target as Node)) closeBarContextMenu();
});
window.addEventListener('keydown', (e) => {
  if (e.key === 'Escape') closeBarContextMenu();
});

function openBarContextMenu(bar: number, clientX: number, clientY: number, onChange: () => void): void {
  closeBarContextMenu();
  const total = getTotalBars(state);
  if (!isBarSelected(bar)) {
    setSelectedBarRange(bar, bar, bar);
    state.selectedChordBar = bar;
  }
  const sel = getSelectedBarRange() ?? { start: bar, end: bar };
  const count = sel.end - sel.start + 1;
  const label = count === 1 ? `Bar ${sel.start + 1}` : `Bars ${sel.start + 1}–${sel.end + 1}`;
  const canDelete = total - count >= 1 && total > 1;
  const canMoveLeft = sel.start > 0;
  const canMoveRight = sel.end < total - 1;

  const menu = document.createElement('div');
  menu.className = 'bar-ctx-menu';
  menu.setAttribute('role', 'menu');
  const items: Array<{ id: string; text: string; hint?: string; danger?: boolean; disabled?: boolean } | 'sep'> = [
    { id: 'deselect', text: `Deselect ${label}`, hint: 'Esc' },
    'sep',
    { id: 'ins-before', text: `Insert bar before ${sel.start + 1}` },
    { id: 'ins-after', text: `Insert bar after ${sel.end + 1}` },
    'sep',
    { id: 'move-left', text: `Move ${label} left`, hint: '←', disabled: !canMoveLeft },
    { id: 'move-right', text: `Move ${label} right`, hint: '→', disabled: !canMoveRight },
    { id: 'dup', text: `Duplicate ${label} here`, disabled: total + count > 64 },
    'sep',
    { id: 'copy', text: `Copy ${label}` },
    { id: 'paste', text: `Paste at Bar ${bar + 1}`, disabled: !hasBarClipboard() },
    'sep',
    { id: 'key', text: `Change key at Bar ${bar + 1}…` },
    { id: 'meter', text: `Change time sig at Bar ${bar + 1}…` },
    'sep',
    { id: 'clear', text: `Clear notes in ${label}` },
    { id: 'delete', text: `Delete ${label}`, danger: true, disabled: !canDelete },
  ];

  menu.innerHTML = `<div class="bar-ctx-title">${label}</div>` + items.map((it) => {
    if (it === 'sep') return `<div class="bar-ctx-sep"></div>`;
    return `<button type="button" role="menuitem" data-bar-act="${it.id}" ${it.disabled ? 'disabled' : ''} class="bar-ctx-item ${it.danger ? 'is-danger' : ''}">
      <span>${it.text}</span>${it.hint ? `<span class="opacity-60 font-mono-tech text-[10px]">${it.hint}</span>` : ''}
    </button>`;
  }).join('');

  document.body.appendChild(menu);
  const mw = menu.offsetWidth || 210;
  const mh = menu.offsetHeight || 320;
  const left = Math.min(window.innerWidth - mw - 8, Math.max(8, clientX));
  const top = Math.min(window.innerHeight - mh - 8, Math.max(8, clientY));
  menu.style.left = `${left}px`;
  menu.style.top = `${top}px`;
  activeBarMenu = menu;

  menu.querySelectorAll<HTMLButtonElement>('[data-bar-act]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const act = btn.dataset.barAct!;
      closeBarContextMenu();
      if (act === 'deselect') {
        clearSelectedBarRange();
        setActiveScoreTrackKey(null);
        onChange();
      } else if (act === 'ins-before') {
        if (insertBarAt(sel.start)) {
          setSelectedBarRange(sel.start, sel.start, sel.start);
          state.selectedChordBar = sel.start;
          onChange();
          showToast(`Inserted bar at Bar ${sel.start + 1}.`);
        }
      } else if (act === 'ins-after') {
        const at = sel.end + 1;
        if (insertBarAt(at)) {
          setSelectedBarRange(at, at, at);
          state.selectedChordBar = at;
          onChange();
          showToast(`Inserted bar at Bar ${at + 1}.`);
        }
      } else if (act === 'move-left') {
        const moved = moveBarRange(sel.start, sel.end, sel.start - 1);
        if (moved) {
          setSelectedBarRange(moved.newStart, moved.newEnd, moved.newStart);
          state.selectedChordBar = moved.newStart;
          onChange();
          showToast(`Moved ${label} left.`);
        }
      } else if (act === 'move-right') {
        const moved = moveBarRange(sel.start, sel.end, sel.end + 2);
        if (moved) {
          setSelectedBarRange(moved.newStart, moved.newEnd, moved.newStart);
          state.selectedChordBar = moved.newStart;
          onChange();
          showToast(`Moved ${label} right.`);
        }
      } else if (act === 'dup') {
        const res = duplicateBarRangeAt(sel.start, sel.end, sel.end + 1);
        if (res) {
          setSelectedBarRange(res.newStart, res.newEnd, res.newStart);
          state.selectedChordBar = res.newStart;
          onChange();
          showToast(`Duplicated ${label} to Bars ${res.newStart + 1}–${res.newEnd + 1}.`);
        }
      } else if (act === 'copy') {
        const n = copyBarRange(sel.start, sel.end);
        showToast(`Copied ${n} bar${n === 1 ? '' : 's'}.`);
      } else if (act === 'paste') {
        if (pasteBarRange(bar)) { onChange(); showToast(`Pasted bars starting at Bar ${bar + 1}.`); }
      } else if (act === 'key') {
        state.selectedChordBar = bar;
        modalCallbacks.openKeyModal(bar);
      } else if (act === 'meter') {
        state.selectedChordBar = bar;
        modalCallbacks.openMeterModal(bar);
      } else if (act === 'clear') {
        clearBarRange(sel.start, sel.end);
        onChange();
        showToast(`Cleared notes in ${label}.`);
      } else if (act === 'delete') {
        if (count === 1) {
          animateAndRemoveBar(sel.start, onChange);
        } else {
          const removed = deleteBarRange(sel.start, sel.end);
          if (removed > 0) {
            const nextBar = Math.max(0, Math.min(getTotalBars(state) - 1, sel.start));
            setSelectedBarRange(nextBar, nextBar, nextBar);
            state.selectedChordBar = nextBar;
            onChange();
            showToast(`Deleted ${removed} bar${removed === 1 ? '' : 's'}.`);
          }
        }
      }
    });
  });
}

// =========================================================================
// DROP INDICATOR FOR CROSS-SYSTEM BAR REORDERING
// =========================================================================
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

  // Find system vertically closest to pointer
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

// =========================================================================
// SECTION / BAR RULER STRIPS (ACROSS ALL WRAPPED SYSTEMS)
// =========================================================================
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
        const sec = state.sections.find((s) => s.bar === b);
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
      openBarContextMenu(bar, e.clientX, e.clientY, onChange);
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

// =========================================================================
// CHORD TRACKS (ACROSS ALL WRAPPED SYSTEMS)
// =========================================================================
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
      openBarContextMenu(bar, e.clientX, e.clientY, onChange);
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

// =========================================================================
// TRACK HEADERS (FULL ON LINE 1, COMPACT SYNCED ON WRAPPED LINES)
// =========================================================================
export function renderLaneHeaders(onChange?: () => void): void {
  const preferFlats = (SCALES[state.keyMode] ?? SCALES['C Major']).preferFlats;
  const tracks = getAllTracks(state);
  const systems = getScoreSystems();
  const s = getScoreZoomScale();
  const rowH = `${(ROW_STRIDE * s).toFixed(2)}px`;
  const isCompactZoom = s < 0.96;
  const addedKeys = getNewlyAddedTrackKeys();

  systems.forEach((sys) => {
    const el = document.querySelector<HTMLElement>(`.lane-headers-list[data-sys-headers="${sys.sysIdx}"]`);
    if (!el) return;
    const isPrimary = sys.sysIdx === 0;

    el.innerHTML = tracks
      .map((t) => {
        const key = getTrackKey(t);
        const isActiveTarget = getActiveScoreTrackKey() === key;
        const activeCls = isActiveTarget ? ' is-lane-active' : '';
        const isRhythm = t.role === 'rhythm';
        const isRemovable = key !== 'melody';
        const accent = getTrackColor(t);
        const animCls = addedKeys.has(key) ? ' anim-lane-enter' : '';
        const customName = getTrackCustomName(t);
        const displayName = getTrackDisplayName(t, state);
        const subLabel = getTrackSubLabel(t, state);
        const safeDisplay = escHtml(displayName);
        const safeCustom = escHtml(customName);
        const safeSub = escHtml(subLabel);
        const rmTitle = `Remove ${safeDisplay}`;

        if (!isPrimary) {
          const clef = getTrackClef(t);
          const padCls = s < 0.8 ? 'py-1' : 'py-2';
          return `
          <div data-lane-row="${key}" class="px-2 ${padCls} flex flex-col justify-between border-l-[3px] overflow-hidden${animCls}${activeCls}" style="height:${rowH}; border-left-color:${accent}">
            <div class="min-w-0">
              <div class="flex items-center justify-between gap-1">
                <div class="flex items-center gap-0.5 min-w-0 flex-1">
                  <span class="lane-drag-grip" data-drag-lane="${key}" title="Drag to reorder row">⋮⋮</span>
                  <button data-preview-lane="${key}" class="text-left text-[11px] font-bold text-[#E8E4DA] hover:text-white cursor-pointer truncate" title="Click to preview ${safeDisplay}">${safeDisplay}</button>
                </div>
                <div class="flex gap-1 shrink-0">
                  <button data-m="${key}" class="w-5 h-5 text-[9.5px] font-mono-tech font-bold border rounded-[3px] cursor-pointer ${t.muted ? 'bg-[#E05A3A] text-white border-[#B44126]' : 'bg-[#141517] text-[#A6A196] border-[#3B3F47]'}">M</button>
                  <button data-s="${key}" class="w-5 h-5 text-[9.5px] font-mono-tech font-bold border rounded-[3px] cursor-pointer ${t.solo ? 'bg-[#E5A23A] text-[#141517] border-[#B87D22]' : 'bg-[#141517] text-[#A6A196] border-[#3B3F47]'}">S</button>
                </div>
              </div>
              ${safeSub && s >= 0.72 ? `<div class="text-[10px] text-[#8C8880] truncate mt-0.5 pl-3.5">${safeSub}</div>` : ''}
            </div>
            <div class="flex items-center justify-between text-[9.5px] font-mono-tech text-[#6F7480] uppercase">
              <span>${clef}</span>
              <span>${Math.round(t.volume * 100)}%</span>
            </div>
          </div>`;
        }

        if (isCompactZoom) {
          const rmBtn = isRemovable ? `<button data-rm-track="${key}" class="w-4 h-4 text-[10px] leading-none border rounded-[3px] bg-[#2B1715] border-[#6E2D24] text-[#FFB4A2] hover:bg-[#3F1E1A] cursor-pointer" title="${rmTitle}">×</button>` : '';
          if (isRhythm) {
            return `
            <div data-lane-row="${key}" class="px-2 py-1 flex flex-col justify-between border-l-[3px] overflow-hidden${animCls}${activeCls}" style="height:${rowH}; border-left-color:${accent}">
              <div class="flex items-center justify-between gap-1 min-w-0">
                <div class="flex items-center gap-0.5 min-w-0 flex-1">
                  <span class="lane-drag-grip" data-drag-lane="${key}" title="Drag to reorder row">⋮⋮</span>
                  <button data-preview-lane="${key}" class="text-left text-[10.5px] font-bold text-[#E8E4DA] hover:text-white cursor-pointer truncate">${safeDisplay}</button>
                </div>
                <div class="flex items-center gap-0.5 shrink-0">
                  <button data-m="${key}" class="w-4 h-4 text-[9px] font-mono-tech font-bold border rounded-[3px] cursor-pointer ${t.muted ? 'bg-[#E05A3A] text-white border-[#B44126]' : 'bg-[#141517] text-[#A6A196] border-[#3B3F47]'}">M</button>
                  <button data-s="${key}" class="w-4 h-4 text-[9px] font-mono-tech font-bold border rounded-[3px] cursor-pointer ${t.solo ? 'bg-[#E5A23A] text-[#141517] border-[#B87D22]' : 'bg-[#141517] text-[#A6A196] border-[#3B3F47]'}">S</button>
                  ${rmBtn}
                </div>
              </div>
              <div class="flex items-center gap-1">
                <input data-v="${key}" type="range" min="0" max="1" step="0.02" value="${t.volume}" class="hw-slider w-full" />
                <span class="font-mono-tech text-[9.5px] text-[#A6A196] w-[22px] text-right">${Math.round(t.volume * 100)}</span>
              </div>
            </div>`;
          }
          const inst = getTrackInstrument(key);
          const clef = getTrackClef(t);
          return `
          <div data-lane-row="${key}" class="px-2 py-1 flex flex-col justify-between border-l-[3px] overflow-hidden${animCls}${activeCls}" style="height:${rowH}; border-left-color:${accent}">
            <div class="flex items-center justify-between gap-1 min-w-0">
              <div class="flex items-center gap-0.5 min-w-0 flex-1">
                <span class="lane-drag-grip" data-drag-lane="${key}" title="Drag to reorder row">⋮⋮</span>
                <select data-lane-inst="${key}" data-cs-search="true" data-cs-search-placeholder="Search instruments…" data-cs-empty="No matching instruments" class="lane-inst-select font-semibold min-w-0" aria-label="${safeDisplay} instrument">${buildInstrumentSelectOptions({ selectedId: inst.id })}</select>
              </div>
              <div class="flex items-center gap-0.5 shrink-0">
                <button data-m="${key}" class="w-4 h-4 text-[9px] font-mono-tech font-bold border rounded-[3px] cursor-pointer ${t.muted ? 'bg-[#E05A3A] text-white border-[#B44126]' : 'bg-[#141517] text-[#A6A196] border-[#3B3F47]'}">M</button>
                <button data-s="${key}" class="w-4 h-4 text-[9px] font-mono-tech font-bold border rounded-[3px] cursor-pointer ${t.solo ? 'bg-[#E5A23A] text-[#141517] border-[#B87D22]' : 'bg-[#141517] text-[#A6A196] border-[#3B3F47]'}">S</button>
                ${rmBtn}
              </div>
            </div>
            <div class="flex items-center gap-1">
              <select data-lane-clef="${key}" class="bg-[#141517] border border-[#30343C] rounded-[3px] text-[9.5px] text-[#D8D4CA] px-0.5 py-0 outline-none cursor-pointer shrink-0" title="Clef">
                ${CLEF_OPTIONS.map((co) => `<option value="${co.id}"${co.id === clef ? ' selected' : ''}>${co.short}</option>`).join('')}
              </select>
              <input data-v="${key}" type="range" min="0" max="1" step="0.02" value="${t.volume}" class="hw-slider w-full" />
              <span class="font-mono-tech text-[9.5px] text-[#A6A196] w-[22px] text-right">${Math.round(t.volume * 100)}</span>
            </div>
          </div>`;
        }

        const ctrlBtnRow = `
          <div class="flex items-center justify-between gap-1">
            <div class="flex items-center gap-0.5 min-w-0">
              <span class="lane-drag-grip" data-drag-lane="${key}" title="Drag to reorder row">⋮⋮</span>
              <button data-preview-lane="${key}" type="button" class="h-5 px-1.5 text-[10px] border rounded-[3px] bg-[#141517] border-[#30343C] text-[#A6A196] hover:text-white cursor-pointer" title="Preview ${safeDisplay}">♪</button>
              <button data-rename-lane="${key}" type="button" class="h-5 px-1.5 text-[9.5px] border rounded-[3px] bg-[#141517] border-[#30343C] text-[#8C8880] hover:text-[#E8E4DA] cursor-pointer truncate" title="${customName ? 'Edit or clear custom name' : 'Give this line an optional name'}">${customName ? '✎' : '+ Name'}</button>
            </div>
            <div class="flex gap-1 shrink-0">
              <button data-m="${key}" class="w-5 h-5 text-[9.5px] font-mono-tech font-bold border rounded-[3px] cursor-pointer ${t.muted ? 'bg-[#E05A3A] text-white border-[#B44126]' : 'bg-[#141517] text-[#A6A196] border-[#3B3F47]'}">M</button>
              <button data-s="${key}" class="w-5 h-5 text-[9.5px] font-mono-tech font-bold border rounded-[3px] cursor-pointer ${t.solo ? 'bg-[#E5A23A] text-[#141517] border-[#B87D22]' : 'bg-[#141517] text-[#A6A196] border-[#3B3F47]'}">S</button>
              ${isRemovable ? `<button data-rm-track="${key}" class="w-5 h-5 text-[11px] border rounded-[3px] bg-[#2B1715] border-[#6E2D24] text-[#FFB4A2] hover:bg-[#3F1E1A] cursor-pointer" title="${rmTitle}">×</button>` : ''}
            </div>
          </div>`;

        let headerTopHtml = '';
        if (isRhythm) {
          headerTopHtml = customName
            ? `<div class="flex items-center justify-between gap-1">
                <div class="flex items-center gap-0.5 min-w-0 flex-1">
                  <span class="lane-drag-grip" data-drag-lane="${key}" title="Drag to reorder row">⋮⋮</span>
                  <button data-preview-lane="${key}" data-rename-lane="${key}" class="text-left text-[11.5px] font-bold text-[#E8E4DA] hover:text-white cursor-pointer truncate flex-1" title="Click to preview · Double-click to edit/clear name">${safeCustom}</button>
                </div>
                <div class="flex gap-1 shrink-0">
                  <button data-rename-lane="${key}" type="button" class="w-5 h-5 text-[9.5px] border rounded-[3px] bg-[#141517] border-[#30343C] text-[#8C8880] hover:text-[#E8E4DA] cursor-pointer" title="Edit or clear custom name">✎</button>
                  <button data-m="${key}" class="w-5 h-5 text-[9.5px] font-mono-tech font-bold border rounded-[3px] cursor-pointer ${t.muted ? 'bg-[#E05A3A] text-white border-[#B44126]' : 'bg-[#141517] text-[#A6A196] border-[#3B3F47]'}">M</button>
                  <button data-s="${key}" class="w-5 h-5 text-[9.5px] font-mono-tech font-bold border rounded-[3px] cursor-pointer ${t.solo ? 'bg-[#E5A23A] text-[#141517] border-[#B87D22]' : 'bg-[#141517] text-[#A6A196] border-[#3B3F47]'}">S</button>
                  ${isRemovable ? `<button data-rm-track="${key}" class="w-5 h-5 text-[11px] border rounded-[3px] bg-[#2B1715] border-[#6E2D24] text-[#FFB4A2] hover:bg-[#3F1E1A] cursor-pointer" title="${rmTitle}">×</button>` : ''}
                </div>
              </div>
              <div class="text-[10.5px] text-[#9A958B] truncate pl-3.5">${escHtml(getTrackInstrumentLabel(t, state))}</div>`
            : `<div class="text-[11.5px] font-bold text-[#E8E4DA] truncate leading-tight py-0.5">${safeDisplay}</div>
              <div class="text-[10px] font-mono-tech text-[#6F7480] uppercase">Percussion</div>
              ${ctrlBtnRow}`;
        } else {
          const inst = getTrackInstrument(key);
          const clef = getTrackClef(t);
          const rangeStr = formatRangeLabel(inst, preferFlats);
          const outCount = getOutOfRangeNotes(t.notes.filter((n) => !n.isRest), inst).length;
          const badge = outCount
            ? `<button type="button" data-fit-lane="${key}" class="text-[9.5px] font-mono-tech font-semibold text-[#FFB4A2] bg-[#4A221A] border border-[#E05A3A]/70 rounded-[3px] px-1.5 py-0.5 leading-none cursor-pointer" title="${outCount} out of ${escHtml(inst.name)} range (${rangeStr})">⚠ ${outCount}</button>`
            : '';
          const instAndRangeHtml = `
            <select data-lane-inst="${key}" data-cs-search="true" data-cs-search-placeholder="Search instruments…" data-cs-empty="No matching instruments" class="lane-inst-select${customName ? '' : ' font-semibold'}" aria-label="${safeDisplay} instrument">${buildInstrumentSelectOptions({ selectedId: inst.id })}</select>
            <div class="flex items-center justify-between gap-1">
              <select data-lane-clef="${key}" class="bg-[#141517] border border-[#30343C] rounded-[3px] text-[10px] text-[#D8D4CA] px-1 py-0.5 outline-none cursor-pointer" title="Clef">
                ${CLEF_OPTIONS.map((co) => `<option value="${co.id}"${co.id === clef ? ' selected' : ''}>${co.short}</option>`).join('')}
              </select>
              <span class="font-mono-tech text-[9.5px] ${outCount ? 'text-[#E05A3A]' : 'text-[#8C8880]'}">${rangeStr}</span>${badge}
            </div>`;
          headerTopHtml = customName
            ? `<div class="flex items-center justify-between gap-1">
                <div class="flex items-center gap-0.5 min-w-0 flex-1">
                  <span class="lane-drag-grip" data-drag-lane="${key}" title="Drag to reorder row">⋮⋮</span>
                  <button data-preview-lane="${key}" data-rename-lane="${key}" class="text-left text-[11.5px] font-bold text-[#E8E4DA] hover:text-white cursor-pointer flex items-center gap-1 truncate min-w-0" title="Click to preview · Double-click to edit/clear name">
                    <span class="truncate">${safeCustom}</span><span class="text-[10px] opacity-60">♪</span>
                  </button>
                </div>
                <div class="flex gap-1 shrink-0">
                  <button data-rename-lane="${key}" type="button" class="w-5 h-5 text-[9.5px] border rounded-[3px] bg-[#141517] border-[#30343C] text-[#8C8880] hover:text-[#E8E4DA] cursor-pointer" title="Edit or clear custom name">✎</button>
                  <button data-m="${key}" class="w-5 h-5 text-[9.5px] font-mono-tech font-bold border rounded-[3px] cursor-pointer ${t.muted ? 'bg-[#E05A3A] text-white border-[#B44126]' : 'bg-[#141517] text-[#A6A196] border-[#3B3F47]'}">M</button>
                  <button data-s="${key}" class="w-5 h-5 text-[9.5px] font-mono-tech font-bold border rounded-[3px] cursor-pointer ${t.solo ? 'bg-[#E5A23A] text-[#141517] border-[#B87D22]' : 'bg-[#141517] text-[#A6A196] border-[#3B3F47]'}">S</button>
                  ${isRemovable ? `<button data-rm-track="${key}" class="w-5 h-5 text-[11px] border rounded-[3px] bg-[#2B1715] border-[#6E2D24] text-[#FFB4A2] hover:bg-[#3F1E1A] cursor-pointer" title="${rmTitle}">×</button>` : ''}
                </div>
              </div>
              ${instAndRangeHtml}`
            : `${instAndRangeHtml}${ctrlBtnRow}`;
        }

        return `
        <div data-lane-row="${key}" class="px-2 py-1.5 flex flex-col justify-between border-l-[3px] overflow-hidden${animCls}${activeCls}" style="height:${rowH}; border-left-color:${accent}">
          <div class="min-w-0 flex flex-col gap-1">
            ${headerTopHtml}
          </div>
          <div class="flex items-center gap-1.5">
            <input data-v="${key}" type="range" min="0" max="1" step="0.02" value="${t.volume}" class="hw-slider w-full" />
            <span class="font-mono-tech text-[10.5px] text-[#A6A196] w-[26px] text-right">${Math.round(t.volume * 100)}</span>
          </div>
        </div>`;
      })
      .join('');
  });

  const root = document.getElementById('score-systems');
  if (!root) return;
  const findTrack = (key: string) => getAllTracks(state).find((t) => getTrackKey(t) === key);

  root.querySelectorAll<HTMLSelectElement>('[data-lane-inst]').forEach((sel) =>
    sel.addEventListener('change', () => {
      const key = sel.dataset.laneInst!;
      const prevClef = getTrackClef(getPitchedTrackById(key));
      const inst = setTrackInstrument(key, sel.value, true);
      audioEngine.syncChannelStrip(key);
      const t = findTrack(key);
      const custom = t ? getTrackCustomName(t) : '';
      const clefInfo = CLEF_OPTIONS.find((c) => c.id === inst.clef)?.short ?? inst.clef;
      const clefSuffix = inst.clef !== prevClef ? ` · ${clefInfo} clef` : '';
      showToast(`${custom ? `${custom} → ` : ''}${inst.name} (${formatRangeLabel(inst, preferFlats)})${clefSuffix}`);
      if (onChange) onChange(); else renderLaneHeaders();
      auditionTrackSample(key);
    })
  );

  // Clicking a lane header targets it for Ctrl+V paste; right-clicking opens track copy/paste menu
  root.querySelectorAll<HTMLElement>('[data-lane-row]').forEach((row) => {
    const key = row.dataset.laneRow!;
    row.addEventListener('click', (e) => {
      const target = e.target as HTMLElement;
      if (target.closest('button, select, input, .lane-drag-grip, .cs-wrap, .cs-menu')) return;
      setActiveScoreTrackKey(key);
      root.querySelectorAll<HTMLElement>('[data-lane-row]').forEach((r) => {
        r.classList.toggle('is-lane-active', r.dataset.laneRow === key);
      });
      renderScoreSVG();
    });
    row.addEventListener('contextmenu', (e) => {
      const target = e.target as HTMLElement;
      if (target.closest('input')) return;
      e.preventDefault();
      closeBarContextMenu();
      const tr = findTrack(key);
      if (!tr) return;
      setActiveScoreTrackKey(key);
      root.querySelectorAll<HTMLElement>('[data-lane-row]').forEach((r) => {
        r.classList.toggle('is-lane-active', r.dataset.laneRow === key);
      });
      renderScoreSVG();
      const trackName = getTrackDisplayName(tr, state);
      const isRhythm = tr.role === 'rhythm';
      const selBar = getSelectedBarRange();
      const startBar = selBar ? selBar.start : state.selectedChordBar;
      const endBar = selBar ? selBar.end : state.selectedChordBar;
      const rangeLbl = startBar === endBar ? `Bar ${startBar + 1}` : `Bars ${startBar + 1}–${endBar + 1}`;
      const tbClip = getTrackBarClipboardInfo();

      const menu = document.createElement('div');
      menu.className = 'bar-ctx-menu';
      const items: Array<{ id: string; text: string; disabled?: boolean } | 'sep'> = [
        { id: 'copy-range', text: `Copy ${trackName} ${rangeLbl}` },
        { id: 'copy-all', text: `Copy All Notes (${tr.notes.length})`, disabled: tr.notes.length === 0 },
        'sep',
        {
          id: 'paste-bars',
          text: tbClip ? `Paste ${tbClip.sourceTrackName} (${tbClip.barCount}b) at Bar ${startBar + 1}` : 'Paste Measures (empty)',
          disabled: !tbClip || tbClip.isRhythm !== isRhythm,
        },
        {
          id: 'paste-notes',
          text: hasNoteClipboard() ? `Paste ${getNoteClipboardCount()} Note(s) at Bar ${startBar + 1}` : 'Paste Notes (empty)',
          disabled: !hasNoteClipboard(),
        },
      ];
      menu.innerHTML = `<div class="bar-ctx-title">${escHtml(trackName)}</div>` + items.map((it) => {
        if (it === 'sep') return `<div class="bar-ctx-sep"></div>`;
        return `<button type="button" data-lane-act="${it.id}" ${it.disabled ? 'disabled' : ''} class="bar-ctx-item"><span>${escHtml(it.text)}</span></button>`;
      }).join('');
      document.body.appendChild(menu);
      menu.style.left = `${Math.min(window.innerWidth - (menu.offsetWidth || 230) - 8, Math.max(8, e.clientX))}px`;
      menu.style.top = `${Math.min(window.innerHeight - (menu.offsetHeight || 190) - 8, Math.max(8, e.clientY))}px`;
      activeBarMenu = menu;
      menu.querySelectorAll<HTMLButtonElement>('[data-lane-act]').forEach((btn) => {
        btn.addEventListener('click', () => {
          const act = btn.dataset.laneAct!;
          closeBarContextMenu();
          if (act === 'copy-range') {
            const n = copyTrackBarRange(key, startBar, endBar);
            showToast(`Copied ${trackName} ${rangeLbl} (${n} note${n === 1 ? '' : 's'}) — paste onto any instrument.`);
          } else if (act === 'copy-all') {
            const n = copyNotes(new Set(tr.notes.map((n2) => n2.id)));
            showToast(`Copied ${n} note${n === 1 ? '' : 's'} from ${trackName} — click any instrument and press Ctrl+V.`);
          } else if (act === 'paste-bars') {
            const res = pasteTrackBarRange(key, startBar);
            if (res.blockedReason) { showToast(res.blockedReason, true); return; }
            if (onChange) onChange();
            showToast(`Pasted ${res.pastedNotes} note${res.pastedNotes === 1 ? '' : 's'} into ${trackName} from Bar ${startBar + 1}.`);
          } else if (act === 'paste-notes') {
            const created = pasteNotes(getBarStartTick(startBar, state), key, state, { scoreMode: true });
            if (!created.length) { showToast(`Could not paste those notes into ${trackName}.`, true); return; }
            setSelectionSource('score');
            setSelection(created);
            if (onChange) onChange();
            showToast(`Pasted ${created.length} note${created.length === 1 ? '' : 's'} into ${trackName} from Bar ${startBar + 1}.`);
          }
        });
      });
    });
  });
  root.querySelectorAll<HTMLSelectElement>('[data-lane-clef]').forEach((sel) =>
    sel.addEventListener('change', () => { setTrackClef(sel.dataset.laneClef!, sel.value as ClefType); if (onChange) onChange(); })
  );
  root.querySelectorAll<HTMLButtonElement>('[data-fit-lane]').forEach((btn) =>
    btn.addEventListener('click', () => {
      const moved = fitTrackNotesToRange(btn.dataset.fitLane!, true);
      if (moved > 0) showToast(`Fitted ${moved} note${moved === 1 ? '' : 's'} into range.`);
      if (onChange) onChange();
    })
  );
  root.querySelectorAll<HTMLButtonElement>('[data-rm-track]').forEach((btn) =>
    btn.addEventListener('click', () => {
      animateAndRemoveTrack(btn.dataset.rmTrack!, () => {
        if (onChange) onChange();
      });
    })
  );
  const startInlineTrackRename = (key: string, rowEl: HTMLElement | null) => {
    const tr = findTrack(key);
    if (!tr || !rowEl) return;
    if (rowEl.querySelector('.lane-inline-name-input')) return;
    const body = rowEl.firstElementChild as HTMLElement | null;
    if (!body) return;

    const current = getTrackCustomName(tr);
    const placeholder = getTrackInstrumentLabel(tr, state);
    const inp = document.createElement('input');
    inp.type = 'text';
    inp.maxLength = 24;
    inp.value = current;
    inp.placeholder = placeholder;
    inp.className = 'lane-inline-name-input';
    inp.setAttribute('aria-label', 'Optional line name');

    const hint = document.createElement('div');
    hint.className = 'text-[9.5px] text-[#8C8880] leading-tight mt-0.5';
    hint.textContent = 'Enter to save · blank uses instrument · Esc cancels';

    const wrap = document.createElement('div');
    wrap.className = 'flex flex-col gap-0.5 py-0.5';
    wrap.appendChild(inp);
    wrap.appendChild(hint);

    const prevNodes = Array.from(body.childNodes);
    body.replaceChildren(wrap);

    let done = false;
    const finish = (save: boolean) => {
      if (done) return;
      done = true;
      if (save) {
        renameTrack(key, inp.value);
        if (onChange) onChange(); else renderLaneHeaders();
      } else {
        body.replaceChildren(...prevNodes);
      }
    };

    inp.addEventListener('pointerdown', (e) => e.stopPropagation());
    inp.addEventListener('click', (e) => e.stopPropagation());
    inp.addEventListener('keydown', (e) => {
      e.stopPropagation();
      if (e.key === 'Enter') { e.preventDefault(); finish(true); }
      else if (e.key === 'Escape') { e.preventDefault(); finish(false); }
    });
    inp.addEventListener('blur', () => finish(true));

    requestAnimationFrame(() => { inp.focus(); inp.select(); });
  };

  root.querySelectorAll<HTMLButtonElement>('[data-preview-lane]').forEach((b) => {
    b.addEventListener('click', () => auditionTrackSample(b.dataset.previewLane!));
    if (b.dataset.renameLane) {
      b.addEventListener('dblclick', (e) => {
        e.stopPropagation();
        startInlineTrackRename(b.dataset.renameLane!, b.closest<HTMLElement>('[data-lane-row]'));
      });
    }
  });
  root.querySelectorAll<HTMLButtonElement>('[data-rename-lane]:not([data-preview-lane])').forEach((b) => {
    b.addEventListener('click', (e) => {
      e.stopPropagation();
      startInlineTrackRename(b.dataset.renameLane!, b.closest<HTMLElement>('[data-lane-row]'));
    });
  });

  // Drag-and-drop row reordering
  const clearDropClasses = () => {
    root.querySelectorAll<HTMLElement>('[data-lane-row]').forEach((r) => {
      r.classList.remove('is-lane-drop-before', 'is-lane-drop-after', 'is-lane-dragging');
      r.draggable = false;
    });
  };
  root.querySelectorAll<HTMLElement>('[data-drag-lane]').forEach((grip) => {
    grip.addEventListener('pointerdown', (e) => {
      e.stopPropagation();
      const row = grip.closest<HTMLElement>('[data-lane-row]');
      if (row) row.draggable = true;
    });
    grip.addEventListener('pointerup', () => {
      const row = grip.closest<HTMLElement>('[data-lane-row]');
      if (row && !draggedLaneKey) row.draggable = false;
    });
  });
  root.querySelectorAll<HTMLElement>('[data-lane-row]').forEach((row) => {
    const key = row.dataset.laneRow!;
    row.addEventListener('dragstart', (e) => {
      draggedLaneKey = key;
      row.classList.add('is-lane-dragging');
      if (e.dataTransfer) {
        e.dataTransfer.effectAllowed = 'move';
        e.dataTransfer.setData('text/plain', key);
      }
    });
    row.addEventListener('dragover', (e) => {
      if (!draggedLaneKey || draggedLaneKey === key) return;
      e.preventDefault();
      if (e.dataTransfer) e.dataTransfer.dropEffect = 'move';
      const rect = row.getBoundingClientRect();
      const before = e.clientY < rect.top + rect.height / 2;
      row.classList.toggle('is-lane-drop-before', before);
      row.classList.toggle('is-lane-drop-after', !before);
    });
    row.addEventListener('dragleave', () => {
      row.classList.remove('is-lane-drop-before', 'is-lane-drop-after');
    });
    row.addEventListener('drop', (e) => {
      e.preventDefault();
      const from = draggedLaneKey;
      const rect = row.getBoundingClientRect();
      const pos: 'before' | 'after' = e.clientY < rect.top + rect.height / 2 ? 'before' : 'after';
      draggedLaneKey = null;
      clearDropClasses();
      if (from && from !== key && moveTrackInOrder(from, key, pos)) {
        if (onChange) onChange(); else renderLaneHeaders();
      }
    });
    row.addEventListener('dragend', () => {
      draggedLaneKey = null;
      clearDropClasses();
    });
  });
  root.querySelectorAll<HTMLButtonElement>('[data-m]').forEach((b) =>
    b.addEventListener('click', () => { const t = findTrack(b.dataset.m!); if (t) { t.muted = !t.muted; if (onChange) onChange(); else renderLaneHeaders(onChange); } })
  );
  root.querySelectorAll<HTMLButtonElement>('[data-s]').forEach((b) =>
    b.addEventListener('click', () => { const t = findTrack(b.dataset.s!); if (t) { t.solo = !t.solo; if (onChange) onChange(); else renderLaneHeaders(onChange); } })
  );
  root.querySelectorAll<HTMLInputElement>('[data-v]').forEach((inp) =>
    inp.addEventListener('input', () => {
      const key = inp.dataset.v!, t = findTrack(key);
      if (!t) return;
      t.volume = Number(inp.value);
      if (inp.nextElementSibling) inp.nextElementSibling.textContent = String(Math.round(t.volume * 100));
      audioEngine.syncChannelStrip(key);
    })
  );
}
