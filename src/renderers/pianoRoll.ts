import { audioEngine } from '../audio/engine';
import { SCALES, STEP_TICKS, TOTAL_STEPS, TOTAL_TICKS } from '../core/constants';
import {
  clearSelection,
  getPointerTool,
  isNoteSelected,
  pruneSelection,
  selectedNoteIds,
  setSelection,
  toggleSelection,
} from '../core/selection';
import { deleteNotesByIds, saveSnapshot, state } from '../core/state';
import { isPitchInKey, midiToName, uid } from '../core/theory';
import type { NoteEvent, PitchedRole } from '../core/types';
import { markGuideStep } from '../ui/guide';

const MIN_MIDI = 36; // C2
const MAX_MIDI = 84; // C6
const KEY_COL_W = 54;
const ROW_H = 15;
const HEADER_H = 20;

const LANE_COLORS: Record<PitchedRole, string> = {
  melody: '#5A9BD4',
  harmony: '#E5A23A',
  bass: '#4FA88B',
};

const LANE_GHOST_COLORS: Record<PitchedRole, string> = {
  melody: 'rgba(90, 155, 212, 0.20)',
  harmony: 'rgba(229, 162, 58, 0.18)',
  bass: 'rgba(79, 168, 139, 0.20)',
};

let hasAutoScrolled = false;

export function syncPrLaneButtons(): void {
  document.querySelectorAll<HTMLButtonElement>('.pr-lane-btn').forEach((btn) => {
    btn.classList.toggle('active', btn.dataset.prLane === state.activePrLane);
  });
}

export function renderPianoRoll(onChange: () => void): void {
  syncPrLaneButtons();
  const container = document.getElementById('pianoroll-container');
  const panel = document.getElementById('panel-pr');
  if (!container) return;

  const prevScrollTop = panel ? panel.scrollTop : 0;
  const prevScrollLeft = panel ? panel.scrollLeft : 0;

  const scale = SCALES[state.keyMode] ?? SCALES['C Major'];
  const activeLane = state.activePrLane;
  const rows: number[] = [];
  for (let m = MAX_MIDI; m >= MIN_MIDI; m--) rows.push(m);

  let html = `<div class="sticky top-0 z-10 flex border-b border-[#3B3F47] bg-[#101113] h-[${HEADER_H}px] text-[9.5px] font-mono-tech text-[#A6A196]" style="height:${HEADER_H}px">
    <div style="width:${KEY_COL_W}px" class="shrink-0 border-r border-[#3B3F47] flex items-center justify-center font-semibold">PIANO</div>
    <div class="flex-1 grid grid-cols-4 divide-x divide-[#3B3F47]">
      ${[1, 2, 3, 4].map((b) => `<div class="px-2 flex items-center">Bar ${b}</div>`).join('')}
    </div>
  </div>`;

  rows.forEach((midi) => {
    const isBlack = [1, 3, 6, 8, 10].includes(midi % 12);
    const inKey = isPitchInKey(midi, state.keyMode);
    const isC = midi % 12 === 0;
    const noteLabel = midiToName(midi, scale.preferFlats);
    const rowBg = inKey ? (isBlack ? '#1C2026' : '#22262E') : '#121417';

    const keyHtml = isBlack
      ? `<div data-key-midi="${midi}" style="width:${KEY_COL_W}px" class="pr-key shrink-0 font-mono-tech text-[9px] flex items-center justify-between border-r border-[#3B3F47] bg-[#D8D3C8] cursor-pointer hover:brightness-110" title="Click to hear ${noteLabel}">
          <span class="h-full w-[66%] bg-[#191B20] text-[#F4F1E8] flex items-center justify-end pr-1 rounded-r-[2px]">${noteLabel}</span>
          <span class="w-[34%]"></span>
        </div>`
      : `<div data-key-midi="${midi}" style="width:${KEY_COL_W}px" class="pr-key shrink-0 font-mono-tech text-[9px] px-1.5 flex items-center justify-end border-r border-[#3B3F47] cursor-pointer ${
          isC ? 'bg-[#ECE7DC] text-[#141517] font-bold' : 'bg-[#D8D3C8] text-[#2B2E35] font-medium'
        } hover:brightness-105" title="Click to hear ${noteLabel}">${noteLabel}</div>`;

    html += `<div class="flex border-b ${isC ? 'border-b-[#464B57]' : 'border-b-[#25282E]'} relative" style="height:${ROW_H}px">
      ${keyHtml}
      <div class="pr-row-lane relative flex-1" data-pr-midi="${midi}" style="background:${rowBg}">
        <div class="grid h-full" style="grid-template-columns: repeat(${TOTAL_STEPS}, minmax(0, 1fr))">
          ${Array.from({ length: TOTAL_STEPS })
            .map((_, slot) => {
              const borderClass =
                slot % 16 === 15
                  ? 'border-r-[#4D5360]'
                  : slot % 4 === 3
                    ? 'border-r-[#343943]'
                    : 'border-r-[#24282F]';
              return `<div data-prs="${slot}" class="border-r ${borderClass} h-full hover:bg-white/5"></div>`;
            })
            .join('')}
        </div>`;

    (['harmony', 'bass', 'melody'] as PitchedRole[]).forEach((role) => {
      if (role === activeLane) return;
      state.tracks[role].notes
        .filter((n) => n.pitchMidi === midi)
        .forEach((n) => {
          const leftPct = (n.startTick / TOTAL_TICKS) * 100;
          const widthPct = Math.max(100 / TOTAL_STEPS, (n.durationTicks / TOTAL_TICKS) * 100);
          html += `<div class="absolute top-[2px] bottom-[2px] rounded-[2px] pointer-events-none" style="left:${leftPct}%; width:${widthPct}%; background:${LANE_GHOST_COLORS[role]};"></div>`;
        });
    });

    state.tracks[activeLane].notes
      .filter((n) => n.pitchMidi === midi)
      .forEach((n) => {
        const leftPct = (n.startTick / TOTAL_TICKS) * 100;
        const widthPct = Math.max(100 / TOTAL_STEPS, (n.durationTicks / TOTAL_TICKS) * 100);
        const selCls = isNoteSelected(n.id) ? 'is-selected' : '';
        const innerLabel = n.durationTicks >= 360 ? `<span class="pr-note-label">${noteLabel}</span>` : '<span></span>';
        html += `<div data-note-id="${n.id}" class="pr-note ${selCls}" style="left:${leftPct}%; width:${widthPct}%; background:${LANE_COLORS[activeLane]};" title="${noteLabel} — Drag to move · Shift-click to multi-select · Drag edge to resize · Double-click to delete">
          ${innerLabel}
          <div class="pr-note-resize" data-resize-id="${n.id}"></div>
        </div>`;
      });

    html += `</div></div>`;
  });

  // Live moving playhead line & marquee box
  html += `<div id="pr-marquee" class="pr-marquee hidden"></div>`;
  html += `<div id="pr-playhead" class="pointer-events-none absolute top-0 bottom-0 w-[1.5px] bg-[#E05A3A] opacity-0" style="left:${KEY_COL_W}px;"></div>`;

  container.innerHTML = html;

  // Click piano keys to audition
  container.querySelectorAll<HTMLDivElement>('.pr-key').forEach((keyEl) => {
    keyEl.addEventListener('click', () => {
      const midi = Number(keyEl.dataset.keyMidi);
      audioEngine.auditionNote(state.activePrLane, midi, 0.4, 0.8);
    });
  });

  // Bind note interactions: select, multi-select, drag-move, resize, double-click delete
  container.querySelectorAll<HTMLDivElement>('.pr-note').forEach((noteEl) => {
    const noteId = noteEl.dataset.noteId!;
    const resizeEl = noteEl.querySelector<HTMLDivElement>('.pr-note-resize');

    if (resizeEl) {
      resizeEl.addEventListener('mousedown', (e) => {
        e.stopPropagation();
        e.preventDefault();
        const note = state.tracks[activeLane].notes.find((n) => n.id === noteId);
        if (!note) return;
        const laneEl = noteEl.closest('.pr-row-lane');
        if (!laneEl) return;
        const laneWidth = laneEl.getBoundingClientRect().width;
        const startX = e.clientX;
        const startDur = note.durationTicks;
        let saved = false;

        const onMove = (me: MouseEvent) => {
          const dx = me.clientX - startX;
          if (Math.abs(dx) > 3 && !saved) {
            saveSnapshot();
            saved = true;
          }
          const deltaTicks = Math.round(((dx / laneWidth) * TOTAL_TICKS) / STEP_TICKS) * STEP_TICKS;
          const nextDur = Math.max(STEP_TICKS, Math.min(TOTAL_TICKS - note.startTick, startDur + deltaTicks));
          note.durationTicks = nextDur;
          noteEl.style.width = `${Math.max(100 / TOTAL_STEPS, (nextDur / TOTAL_TICKS) * 100)}%`;
        };

        const onUp = () => {
          window.removeEventListener('mousemove', onMove);
          window.removeEventListener('mouseup', onUp);
          if (saved) {
            markGuideStep('edit');
            onChange();
          }
        };

        window.addEventListener('mousemove', onMove);
        window.addEventListener('mouseup', onUp);
      });
    }

    noteEl.addEventListener('dblclick', (e) => {
      e.stopPropagation();
      e.preventDefault();
      deleteNotesByIds(new Set([noteId]));
      pruneSelection();
      markGuideStep('edit');
      onChange();
    });

    noteEl.addEventListener('mousedown', (e) => {
      if (e.button !== 0) return;
      const target = e.target as HTMLElement;
      if (target.classList.contains('pr-note-resize')) return;
      e.stopPropagation();
      e.preventDefault();
      audioEngine.ensureInit();

      const addMod = e.shiftKey || e.ctrlKey || e.metaKey;
      if (addMod) {
        toggleSelection(noteId);
      } else if (!isNoteSelected(noteId)) {
        setSelection([noteId]);
      }

      // Update visual selection state immediately without losing DOM nodes during drag
      container.querySelectorAll<HTMLDivElement>('.pr-note').forEach((el) => {
        el.classList.toggle('is-selected', isNoteSelected(el.dataset.noteId!));
      });

      const trackWidth = Math.max(100, container.scrollWidth - KEY_COL_W);
      const startX = e.clientX;
      const startY = e.clientY;
      const dragItems: Array<{
        note: NoteEvent;
        el: HTMLDivElement | null;
        origTick: number;
        origMidi: number;
      }> = state.tracks[activeLane].notes
        .filter((n) => selectedNoteIds.has(n.id))
        .map((n) => ({
          note: n,
          el: container.querySelector<HTMLDivElement>(`.pr-note[data-note-id="${n.id}"]`),
          origTick: n.startTick,
          origMidi: n.pitchMidi,
        }));

      const anchor = dragItems.find((d) => d.note.id === noteId);
      let dragged = false;
      let saved = false;
      let lastPreviewPitch = anchor ? anchor.origMidi : -1;

      const onMove = (me: MouseEvent) => {
        const dx = me.clientX - startX;
        const dy = me.clientY - startY;
        if (!dragged && Math.hypot(dx, dy) > 4) {
          dragged = true;
          if (!saved) {
            saveSnapshot();
            saved = true;
          }
        }
        if (!dragged) return;

        const deltaTicks = Math.round(((dx / trackWidth) * TOTAL_TICKS) / STEP_TICKS) * STEP_TICKS;
        const deltaMidi = -Math.round(dy / ROW_H);

        dragItems.forEach((d) => {
          const maxStart = Math.max(0, TOTAL_TICKS - STEP_TICKS);
          d.note.startTick = Math.max(0, Math.min(maxStart, d.origTick + deltaTicks));
          d.note.pitchMidi = Math.max(MIN_MIDI, Math.min(MAX_MIDI, d.origMidi + deltaMidi));
          if (d.el) {
            const actualDx = ((d.note.startTick - d.origTick) / TOTAL_TICKS) * trackWidth;
            const actualDy = -(d.note.pitchMidi - d.origMidi) * ROW_H;
            d.el.style.transform = `translate(${actualDx}px, ${actualDy}px)`;
          }
        });

        if (anchor && anchor.note.pitchMidi !== lastPreviewPitch) {
          lastPreviewPitch = anchor.note.pitchMidi;
          audioEngine.auditionNote(activeLane, lastPreviewPitch, 0.25, 0.78);
        }
      };

      const onUp = () => {
        window.removeEventListener('mousemove', onMove);
        window.removeEventListener('mouseup', onUp);
        if (dragged) {
          markGuideStep('edit');
        } else if (anchor && !addMod) {
          audioEngine.auditionNote(activeLane, anchor.note.pitchMidi, 0.3, 0.8);
        }
        onChange();
      };

      window.addEventListener('mousemove', onMove);
      window.addEventListener('mouseup', onUp);
    });
  });

  // Empty grid lane: drag marquee box to multi-select OR plain click to add note / deselect
  container.querySelectorAll<HTMLDivElement>('.pr-row-lane').forEach((laneEl) => {
    laneEl.addEventListener('mousedown', (e) => {
      if (e.button !== 0) return;
      const target = e.target as HTMLElement;
      if (target.closest('.pr-note')) return;
      e.preventDefault();
      audioEngine.ensureInit();

      const contRect = container.getBoundingClientRect();
      const startX = e.clientX - contRect.left;
      const startY = e.clientY - contRect.top;
      const addMod = e.shiftKey || e.ctrlKey || e.metaKey;
      const baseSelected = addMod ? new Set(selectedNoteIds) : new Set<string>();
      const marq = document.getElementById('pr-marquee');
      let boxDragging = false;

      const onMove = (me: MouseEvent) => {
        const curX = Math.max(KEY_COL_W, Math.min(contRect.width, me.clientX - contRect.left));
        const curY = Math.max(HEADER_H, Math.min(contRect.height, me.clientY - contRect.top));
        if (!boxDragging && Math.hypot(curX - startX, curY - startY) > 5) {
          boxDragging = true;
          if (marq) marq.classList.remove('hidden');
        }
        if (!boxDragging) return;

        const x1 = Math.min(startX, curX);
        const y1 = Math.min(startY, curY);
        const x2 = Math.max(startX, curX);
        const y2 = Math.max(startY, curY);

        if (marq) {
          marq.style.left = `${x1}px`;
          marq.style.top = `${y1}px`;
          marq.style.width = `${x2 - x1}px`;
          marq.style.height = `${y2 - y1}px`;
        }

        const trackW = Math.max(100, contRect.width - KEY_COL_W);
        const nextIds = new Set(baseSelected);
        state.tracks[activeLane].notes.forEach((n) => {
          const nx1 = KEY_COL_W + (n.startTick / TOTAL_TICKS) * trackW;
          const nx2 = nx1 + Math.max(trackW / TOTAL_STEPS, (n.durationTicks / TOTAL_TICKS) * trackW);
          const rowIdx = MAX_MIDI - n.pitchMidi;
          const ny1 = HEADER_H + rowIdx * ROW_H;
          const ny2 = ny1 + ROW_H;
          if (nx2 >= x1 && nx1 <= x2 && ny2 >= y1 && ny1 <= y2) {
            nextIds.add(n.id);
          }
        });
        setSelection(nextIds);
        container.querySelectorAll<HTMLDivElement>('.pr-note').forEach((el) => {
          el.classList.toggle('is-selected', isNoteSelected(el.dataset.noteId!));
        });
      };

      const onUp = () => {
        window.removeEventListener('mousemove', onMove);
        window.removeEventListener('mouseup', onUp);
        if (marq) marq.classList.add('hidden');

        if (boxDragging) {
          onChange();
          return;
        }

        if (getPointerTool() === 'select') {
          clearSelection();
          onChange();
          return;
        }

        if (selectedNoteIds.size > 0 && !addMod) {
          clearSelection();
          onChange();
          return;
        }

        const midi = Number(laneEl.dataset.prMidi);
        const laneRect = laneEl.getBoundingClientRect();
        const relX = Math.max(0, Math.min(1, (e.clientX - laneRect.left) / laneRect.width));
        const slot = Math.min(TOTAL_STEPS - 1, Math.floor(relX * TOTAL_STEPS));
        const tick = slot * STEP_TICKS;

        saveSnapshot();
        state.tracks[activeLane].notes.push({
          id: uid(),
          pitchMidi: midi,
          startTick: tick,
          durationTicks: Math.min(TOTAL_TICKS - tick, state.drawDuration),
          velocity: activeLane === 'harmony' ? 0.68 : 0.85,
        });
        audioEngine.auditionNote(activeLane, midi, 0.35, 0.8);
        markGuideStep('edit');
        onChange();
      };

      window.addEventListener('mousemove', onMove);
      window.addEventListener('mouseup', onUp);
    });
  });

  // Preserve scroll position on re-render; only auto-center on first display
  if (panel) {
    if (!hasAutoScrolled) {
      hasAutoScrolled = true;
      const targetMidi = activeLane === 'bass' ? 48 : 66;
      const rowIdx = MAX_MIDI - targetMidi;
      panel.scrollTop = Math.max(0, rowIdx * ROW_H - 60);
    } else {
      panel.scrollTop = prevScrollTop;
      panel.scrollLeft = prevScrollLeft;
    }
  }
}

export function updatePianoRollPlayhead(progress01: number, visible: boolean): void {
  const el = document.getElementById('pr-playhead');
  const container = document.getElementById('pianoroll-container');
  if (!el || !container) return;
  el.style.opacity = visible ? '1' : '0';
  const trackW = Math.max(0, container.scrollWidth - KEY_COL_W);
  el.style.left = `${KEY_COL_W + progress01 * trackW}px`;
}
