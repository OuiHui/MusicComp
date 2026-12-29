import { audioEngine } from '../audio/engine';
import { CLEF_OPTIONS, SCALES, getTrackColor } from '../core/constants';
import { buildInstrumentSelectOptions, formatRangeLabel, getOutOfRangeNotes } from '../core/instruments';
import {
  formatKeyShort,
  formatTimeSig,
  getBarKeyMode,
  getBarLayoutWidthPx,
  getBarTimeSig,
  isKeyChangeBar,
  isTimeSigChangeBar,
} from '../core/meter';
import {
  clearSelectedBarRange,
  getBarSelectionAnchor,
  getSelectedBarRange,
  isBarSelected,
  setSelectedBarRange,
} from '../core/selection';
import {
  clearBarRange,
  copyBarRange,
  deleteBarAt,
  deleteBarRange,
  duplicateBarRangeAt,
  fitTrackNotesToRange,
  getAllTracks,
  getChordsForBar,
  getLoopRange,
  getPitchedTrackById,
  getPrimaryChordForBar,
  getTotalBars,
  getTrackClef,
  getTrackInstrument,
  getTrackKey,
  hasBarClipboard,
  insertBarAt,
  moveBarRange,
  pasteBarRange,
  removeExtraTrack,
  removeSectionAtBar,
  renameTrack,
  setLoopRange,
  setTrackClef,
  setTrackInstrument,
  state,
} from '../core/state';
import { buildChordPitches, computeRoman, formatChordSymbol } from '../core/theory';
import type { ClefType } from '../core/types';
import { showToast } from '../ui/toast';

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

function getBarWidthPx(bar: number): number {
  const baseBarW = Math.max(110, Math.min(280, state.scoreZoom || 204));
  return getBarLayoutWidthPx(bar, baseBarW, state);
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
    { id: 'loop', text: `Loop ${label}` },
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
      } else if (act === 'loop') {
        setLoopRange(sel.start, sel.end, true);
        onChange();
        showToast(`Looping ${label}.`);
      } else if (act === 'clear') {
        clearBarRange(sel.start, sel.end);
        onChange();
        showToast(`Cleared notes in ${label}.`);
      } else if (act === 'delete') {
        const removed = deleteBarRange(sel.start, sel.end);
        if (removed > 0) {
          const nextBar = Math.max(0, Math.min(getTotalBars(state) - 1, sel.start));
          setSelectedBarRange(nextBar, nextBar, nextBar);
          state.selectedChordBar = nextBar;
          onChange();
          showToast(`Deleted ${removed} bar${removed === 1 ? '' : 's'}.`);
        }
      }
    });
  });
}

// =========================================================================
// DROP INDICATOR FOR BAR REORDERING
// =========================================================================
function getDropIndicator(): HTMLDivElement | null {
  const tl = document.getElementById('score-timeline');
  if (!tl) return null;
  let el = document.getElementById('bar-drop-indicator') as HTMLDivElement | null;
  if (!el) {
    tl.style.position = 'relative';
    el = document.createElement('div');
    el.id = 'bar-drop-indicator';
    el.className = 'bar-drop-indicator hidden';
    tl.appendChild(el);
  }
  return el;
}

function hideDropIndicator(): void {
  document.getElementById('bar-drop-indicator')?.classList.add('hidden');
}

function computeBarGapFromClientX(clientX: number, stripEl: HTMLElement): { gap: number; lineLeftPx: number } {
  const cells = Array.from(stripEl.querySelectorAll<HTMLElement>('[data-sec-bar]'));
  const tl = document.getElementById('score-timeline');
  const tlLeft = tl ? tl.getBoundingClientRect().left : 0;
  if (!cells.length) return { gap: 0, lineLeftPx: 88 };

  for (let i = 0; i < cells.length; i++) {
    const r = cells[i].getBoundingClientRect();
    const mid = r.left + r.width / 2;
    if (clientX < mid) {
      return { gap: i, lineLeftPx: r.left - tlLeft };
    }
  }
  const lastR = cells[cells.length - 1].getBoundingClientRect();
  return { gap: cells.length, lineLeftPx: lastR.right - tlLeft };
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
// SECTION / BAR RULER STRIP (DRAG SELECT + DRAG REORDER + INSERT + BADGES)
// =========================================================================
export function renderSectionStrip(onChange: () => void): void {
  const el = document.getElementById('section-strip');
  if (!el) return;
  const totalBars = getTotalBars(state);
  const lr = getLoopRange(state);
  let totalW = 0;

  el.innerHTML = Array.from({ length: totalBars })
    .map((_, b) => {
      const barW = getBarWidthPx(b);
      totalW += barW;
      const sec = state.sections.find((s) => s.bar === b);
      const sel = isBarSelected(b);
      const kChange = b > 0 && isKeyChangeBar(b, state);
      const tsChange = b > 0 && isTimeSigChangeBar(b, state);
      const loopTop = state.loopEnabled && b >= lr.startBar && b <= lr.endBar ? 'border-t-2 border-t-[#4FA88B]' : '';
      const isLast = b === totalBars - 1;

      const kBadge = kChange
        ? `<button type="button" data-open-key="${b}" class="sig-pill-key" title="Key changes to ${getBarKeyMode(b, state)} at Bar ${b + 1} (click to edit)">${formatKeyShort(getBarKeyMode(b, state))}</button>`
        : '';
      const tsBadge = tsChange
        ? `<button type="button" data-open-meter="${b}" class="sig-pill-meter" title="Time signature changes to ${formatTimeSig(getBarTimeSig(b, state))} at Bar ${b + 1} (click to edit)">${formatTimeSig(getBarTimeSig(b, state))}</button>`
        : '';

      const insLeft = `<button type="button" data-ins-bar="${b}" class="bar-ins-handle is-left" title="Insert bar before Bar ${b + 1}">+</button>`;
      const insRight = isLast
        ? `<button type="button" data-ins-bar="${totalBars}" class="bar-ins-handle is-right" title="Add bar after Bar ${totalBars}">+</button>`
        : '';

      const delBtn = totalBars > 1
        ? `<button type="button" data-del-bar-btn="${b}" class="bar-del-btn" title="Delete Bar ${b + 1}">×</button>`
        : '';

      return `<div data-sec-bar="${b}" style="width:${barW}px" class="sec-bar-cell shrink-0 h-full px-1 flex items-center justify-between gap-0.5 border-r border-[#25282F] relative group ${loopTop} ${sel ? 'is-bar-selected' : ''}" title="Drag to select range · Grab ⋮⋮ (or selected bar) to move · Right-click for bar options">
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
  el.style.width = `${totalW}px`;

  // Wire insert between bars
  el.querySelectorAll<HTMLButtonElement>('[data-ins-bar]').forEach((btn) =>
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

  // Wire delete bar button
  el.querySelectorAll<HTMLButtonElement>('[data-del-bar-btn]').forEach((btn) =>
    btn.addEventListener('click', (e) => {
      e.stopPropagation();
      const b = Number(btn.dataset.delBarBtn);
      if (deleteBarAt(b)) {
        const nextBar = Math.max(0, Math.min(getTotalBars(state) - 1, b));
        setSelectedBarRange(nextBar, nextBar, nextBar);
        state.selectedChordBar = nextBar;
        onChange();
        showToast(`Deleted Bar ${b + 1}.`);
      }
    })
  );

  // Wire section tag select & remove
  el.querySelectorAll<HTMLButtonElement>('[data-sel-sec]').forEach((btn) =>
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
  el.querySelectorAll<HTMLButtonElement>('[data-del-sec]').forEach((btn) =>
    btn.addEventListener('click', (e) => {
      e.stopPropagation();
      removeSectionAtBar(Number(btn.dataset.delSec));
      onChange();
    })
  );

  // Wire clickable key & meter change badges
  el.querySelectorAll<HTMLButtonElement>('[data-open-key]').forEach((btn) =>
    btn.addEventListener('click', (e) => {
      e.stopPropagation();
      const b = Number(btn.dataset.openKey);
      state.selectedChordBar = b;
      modalCallbacks.openKeyModal(b);
    })
  );
  el.querySelectorAll<HTMLButtonElement>('[data-open-meter]').forEach((btn) =>
    btn.addEventListener('click', (e) => {
      e.stopPropagation();
      const b = Number(btn.dataset.openMeter);
      state.selectedChordBar = b;
      modalCallbacks.openMeterModal(b);
    })
  );

  // Wire pointer drag-select, drag-reorder, and right-click context menu
  el.querySelectorAll<HTMLElement>('[data-sec-bar]').forEach((cell) => {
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

      // Mode A: Drag to REORDER bar or selected section
      if ((isGrip || alreadySel) && !e.shiftKey) {
        const range = alreadySel ? (getSelectedBarRange() ?? { start: bar, end: bar }) : { start: bar, end: bar };
        if (!alreadySel) {
          setSelectedBarRange(bar, bar, bar);
          state.selectedChordBar = bar;
          applyLiveBarSelectionClasses(bar, bar);
        }
        let dragging = false;
        let currentGap = range.start;
        const indicator = getDropIndicator();

        const onMove = (me: MouseEvent) => {
          if (!dragging && Math.abs(me.clientX - startX) > 4) {
            dragging = true;
            document.body.classList.add('is-dragging-bars');
            for (let k = range.start; k <= range.end; k++) {
              el.querySelector(`[data-sec-bar="${k}"]`)?.classList.add('is-bar-dragging');
            }
          }
          if (!dragging) return;
          const res = computeBarGapFromClientX(me.clientX, el);
          currentGap = res.gap;
          if (indicator) {
            indicator.style.left = `${res.lineLeftPx}px`;
            indicator.classList.remove('hidden');
          }
        };

        const onUp = () => {
          window.removeEventListener('mousemove', onMove);
          window.removeEventListener('mouseup', onUp);
          hideDropIndicator();
          document.body.classList.remove('is-dragging-bars');
          el.querySelectorAll('.is-bar-dragging').forEach((n) => n.classList.remove('is-bar-dragging'));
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
            // Simple click on already-selected bar: toggle off if it's the only selected bar, otherwise narrow to it
            if (range.start === bar && range.end === bar) {
              clearSelectedBarRange();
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

      // Mode B: Drag to SELECT a section/range of bars
      const anchor = e.shiftKey ? (getBarSelectionAnchor() ?? state.selectedChordBar) : bar;
      setSelectedBarRange(anchor, bar, anchor);
      state.selectedChordBar = bar;
      if (state.activeBar >= 0) state.activeBar = bar;
      applyLiveBarSelectionClasses(anchor, bar);

      const onMove = (me: MouseEvent) => {
        const hoverCell = document.elementFromPoint(me.clientX, me.clientY)?.closest<HTMLElement>('[data-sec-bar]');
        if (!hoverCell) {
          // Allow dragging slightly vertically outside ruler to still pick nearest X bar
          const cells = Array.from(el.querySelectorAll<HTMLElement>('[data-sec-bar]'));
          const hit = cells.find((c) => {
            const r = c.getBoundingClientRect();
            return me.clientX >= r.left && me.clientX <= r.right;
          });
          if (!hit) return;
          const hb = Number(hit.dataset.secBar);
          setSelectedBarRange(anchor, hb, anchor);
          applyLiveBarSelectionClasses(anchor, hb);
          return;
        }
        const hb = Number(hoverCell.dataset.secBar);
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
// CHORD TRACK (SHIFT+SELECT, DRAG SELECT, KEY/METER BADGES, CONTEXT MENU)
// =========================================================================
export function renderChordTrack(onChange: () => void): void {
  const el = document.getElementById('chord-track');
  const meterHdr = document.getElementById('chord-header-meter');
  if (meterHdr) meterHdr.textContent = formatTimeSig(getBarTimeSig(state.selectedChordBar, state));
  if (!el) return;
  const totalBars = getTotalBars(state);
  let totalW = 0;

  el.innerHTML = Array.from({ length: totalBars })
    .map((_, b) => {
      const barW = getBarWidthPx(b);
      totalW += barW;
      const barChords = getChordsForBar(b);
      const sel = b === state.selectedChordBar;
      const inRange = isBarSelected(b);
      const barKey = getBarKeyMode(b, state);
      const kChange = b > 0 && isKeyChangeBar(b, state);
      const tsChange = b > 0 && isTimeSigChangeBar(b, state);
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
      const chips = barChords
        .map((c) => {
          const isCur = sel && (state.selectedChordId === c.id || (!state.selectedChordId && c === barChords[0]));
          return `<button type="button" data-cid="${c.id}" data-cbar="${b}" class="chord-chip px-1 rounded-[2px] cursor-pointer ${isCur ? 'bg-[#32363E]' : 'hover:bg-white/5'}">
            <span class="font-editorial font-semibold text-[13px] text-[#E8E4DA]">${formatChordSymbol(c)}</span>
            <span class="font-mono-tech text-[9px] text-[#5A9BD4] ml-0.5">${computeRoman(c, barKey)}</span>
          </button>`;
        })
        .join('');
      return `
        <div data-cbar="${b}" style="width:${barW}px; ${borderAccent}" class="chord-cell shrink-0 text-left px-1.5 py-0.5 transition cursor-pointer flex flex-col justify-between ${inRange ? 'is-bar-selected' : ''} ${sel ? 'bg-[#25282E] shadow-[inset_0_-2px_0_#E05A3A]' : 'bg-[#1B1D20] hover:bg-[#22252A]'}" title="Click to edit Bar ${b + 1} · Shift+Click or drag to select bars · Right-click for bar menu">
          <div class="flex flex-wrap items-baseline gap-1 overflow-hidden">${chips}</div>
          <div class="flex items-center justify-between gap-1 text-[8.5px] text-[#A6A196]">
            <span>${sel ? `Editing Bar ${b + 1}` : `Bar ${b + 1}`}</span>
            <span class="flex items-center gap-0.5">${kBadge}${tsBadge}</span>
          </div>
        </div>`;
    })
    .join('');
  el.style.width = `${totalW}px`;

  el.querySelectorAll<HTMLButtonElement>('[data-c-key]').forEach((btn) =>
    btn.addEventListener('click', (e) => {
      e.stopPropagation();
      const b = Number(btn.dataset.cKey);
      state.selectedChordBar = b;
      modalCallbacks.openKeyModal(b);
    })
  );
  el.querySelectorAll<HTMLButtonElement>('[data-c-meter]').forEach((btn) =>
    btn.addEventListener('click', (e) => {
      e.stopPropagation();
      const b = Number(btn.dataset.cMeter);
      state.selectedChordBar = b;
      modalCallbacks.openMeterModal(b);
    })
  );

  el.querySelectorAll<HTMLElement>('.chord-cell').forEach((cell) => {
    const bar = Number(cell.dataset.cbar);

    cell.addEventListener('contextmenu', (e) => {
      e.preventDefault();
      openBarContextMenu(bar, e.clientX, e.clientY, onChange);
    });

    cell.addEventListener('mousedown', (e) => {
      if (e.button !== 0) return;
      const target = e.target as HTMLElement;
      if (target.closest('[data-c-key], [data-c-meter]')) return;
      const chip = target.closest<HTMLButtonElement>('.chord-chip');

      if (e.shiftKey) {
        e.preventDefault();
        const anchor = getBarSelectionAnchor() ?? state.selectedChordBar;
        setSelectedBarRange(anchor, bar, anchor);
        state.selectedChordBar = bar;
        state.selectedChordId = chip?.dataset.cid ?? getPrimaryChordForBar(bar)?.id;
        onChange();
        return;
      }

      const startX = e.clientX;
      let sweepActive = false;
      const onMove = (me: MouseEvent) => {
        if (!sweepActive && Math.abs(me.clientX - startX) > 10) {
          sweepActive = true;
          setSelectedBarRange(bar, bar, bar);
        }
        if (!sweepActive) return;
        const cells = Array.from(el.querySelectorAll<HTMLElement>('.chord-cell'));
        const hit = cells.find((c) => {
          const r = c.getBoundingClientRect();
          return me.clientX >= r.left && me.clientX <= r.right;
        });
        if (!hit) return;
        const hb = Number(hit.dataset.cbar);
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
        const isOnlySelected = Boolean(curSel && curSel.start === bar && curSel.end === bar);
        if (isOnlySelected && !chip) {
          clearSelectedBarRange();
          onChange();
          return;
        }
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

export function renderLaneHeaders(onChange?: () => void): void {
  const el = document.getElementById('lane-headers');
  if (!el) return;
  const preferFlats = (SCALES[state.keyMode] ?? SCALES['C Major']).preferFlats;
  const tracks = getAllTracks(state);

  el.innerHTML = tracks
    .map((t) => {
      const key = getTrackKey(t);
      const isRhythm = t.role === 'rhythm';
      const isExtra = !isRhythm && key !== 'melody' && key !== 'harmony' && key !== 'bass';
      const accent = getTrackColor(t);

      let middleHtml = `<div class="text-[11px] text-[#A6A196] mt-0.5">${t.sub}</div>`;
      if (!isRhythm) {
        const inst = getTrackInstrument(key);
        const clef = getTrackClef(t);
        const rangeStr = formatRangeLabel(inst, preferFlats);
        const outCount = getOutOfRangeNotes(t.notes.filter((n) => !n.isRest), inst).length;
        const badge = outCount
          ? `<button type="button" data-fit-lane="${key}" class="text-[9.5px] font-mono-tech font-semibold text-[#FFB4A2] bg-[#4A221A] border border-[#E05A3A]/70 rounded-[3px] px-1.5 py-0.5 leading-none cursor-pointer" title="${outCount} out of ${inst.name} range (${rangeStr})">⚠ ${outCount}</button>`
          : '';
        middleHtml = `
          <div class="mt-0.5 flex flex-col gap-1">
            <select data-lane-inst="${key}" class="lane-inst-select" aria-label="${t.name} instrument">${buildInstrumentSelectOptions({ selectedId: inst.id })}</select>
            <div class="flex items-center justify-between gap-1">
              <select data-lane-clef="${key}" class="bg-[#141517] border border-[#30343C] rounded-[3px] text-[10px] text-[#D8D4CA] px-1 py-0.5 outline-none cursor-pointer" title="Clef">
                ${CLEF_OPTIONS.map((co) => `<option value="${co.id}"${co.id === clef ? ' selected' : ''}>${co.short}</option>`).join('')}
              </select>
              <span class="font-mono-tech text-[9.5px] ${outCount ? 'text-[#E05A3A]' : 'text-[#8C8880]'}">${rangeStr}</span>${badge}
            </div>
          </div>`;
      }

      return `
      <div class="h-[104px] px-2 py-1.5 flex flex-col justify-between border-l-[3px]" style="border-left-color:${accent}">
        <div class="min-w-0">
          <div class="flex items-center justify-between gap-1">
            <button data-preview-lane="${key}" data-rename-lane="${key}" class="text-left text-[11.5px] font-bold tracking-wider text-[#E8E4DA] hover:text-white cursor-pointer flex items-center gap-1 truncate" title="Click to preview · Double-click to rename">
              <span class="truncate">${t.name}</span><span class="text-[10px] opacity-60">♪</span>
            </button>
            <div class="flex gap-1 shrink-0">
              <button data-m="${key}" class="w-6 h-6 text-[10.5px] font-mono-tech font-bold border rounded-[3px] cursor-pointer ${t.muted ? 'bg-[#E05A3A] text-white border-[#B44126]' : 'bg-[#141517] text-[#A6A196] border-[#3B3F47]'}">M</button>
              <button data-s="${key}" class="w-6 h-6 text-[10.5px] font-mono-tech font-bold border rounded-[3px] cursor-pointer ${t.solo ? 'bg-[#E5A23A] text-[#141517] border-[#B87D22]' : 'bg-[#141517] text-[#A6A196] border-[#3B3F47]'}">S</button>
              ${isExtra ? `<button data-rm-track="${key}" class="w-6 h-6 text-[12px] border rounded-[3px] bg-[#2B1715] border-[#6E2D24] text-[#FFB4A2] cursor-pointer" title="Delete layer">×</button>` : ''}
            </div>
          </div>
          ${middleHtml}
        </div>
        <div class="flex items-center gap-1.5">
          <input data-v="${key}" type="range" min="0" max="1" step="0.02" value="${t.volume}" class="hw-slider w-full" />
          <span class="font-mono-tech text-[10.5px] text-[#A6A196] w-[26px] text-right">${Math.round(t.volume * 100)}</span>
        </div>
      </div>`;
    })
    .join('');

  const findTrack = (key: string) => getAllTracks(state).find((t) => getTrackKey(t) === key);

  el.querySelectorAll<HTMLSelectElement>('[data-lane-inst]').forEach((sel) =>
    sel.addEventListener('change', () => {
      const key = sel.dataset.laneInst!;
      const inst = setTrackInstrument(key, sel.value, true);
      audioEngine.syncChannelStrip(key);
      showToast(`${key.toUpperCase()} → ${inst.name} (${formatRangeLabel(inst, preferFlats)})`);
      if (onChange) onChange(); else renderLaneHeaders();
      auditionTrackSample(key);
    })
  );
  el.querySelectorAll<HTMLSelectElement>('[data-lane-clef]').forEach((sel) =>
    sel.addEventListener('change', () => { setTrackClef(sel.dataset.laneClef!, sel.value as ClefType); if (onChange) onChange(); })
  );
  el.querySelectorAll<HTMLButtonElement>('[data-fit-lane]').forEach((btn) =>
    btn.addEventListener('click', () => {
      const moved = fitTrackNotesToRange(btn.dataset.fitLane!, true);
      if (moved > 0) showToast(`Fitted ${moved} note${moved === 1 ? '' : 's'} into range.`);
      if (onChange) onChange();
    })
  );
  el.querySelectorAll<HTMLButtonElement>('[data-rm-track]').forEach((btn) =>
    btn.addEventListener('click', () => {
      if (removeExtraTrack(btn.dataset.rmTrack!)) { audioEngine.syncAllChannelStrips(); if (onChange) onChange(); showToast('Removed layer.'); }
    })
  );
  el.querySelectorAll<HTMLButtonElement>('[data-preview-lane]').forEach((b) => {
    b.addEventListener('click', () => auditionTrackSample(b.dataset.previewLane!));
    b.addEventListener('dblclick', (e) => {
      e.stopPropagation();
      const key = b.dataset.renameLane!;
      const next = window.prompt('Rename track:', findTrack(key)?.name ?? key);
      if (next?.trim()) { renameTrack(key, next); if (onChange) onChange(); }
    });
  });
  el.querySelectorAll<HTMLButtonElement>('[data-m]').forEach((b) =>
    b.addEventListener('click', () => { const t = findTrack(b.dataset.m!); if (t) { t.muted = !t.muted; renderLaneHeaders(onChange); } })
  );
  el.querySelectorAll<HTMLButtonElement>('[data-s]').forEach((b) =>
    b.addEventListener('click', () => { const t = findTrack(b.dataset.s!); if (t) { t.solo = !t.solo; renderLaneHeaders(onChange); } })
  );
  el.querySelectorAll<HTMLInputElement>('[data-v]').forEach((inp) =>
    inp.addEventListener('input', () => {
      const key = inp.dataset.v!, t = findTrack(key);
      if (!t) return;
      t.volume = Number(inp.value);
      if (inp.nextElementSibling) inp.nextElementSibling.textContent = String(Math.round(t.volume * 100));
      audioEngine.syncChannelStrip(key);
    })
  );
}
