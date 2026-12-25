import { audioEngine } from '../audio/engine';
import { SCALES, STEP_TICKS, TOTAL_STEPS, TOTAL_TICKS } from '../core/constants';
import { saveSnapshot, state } from '../core/state';
import { isPitchInKey, midiToName, uid } from '../core/theory';
import type { PitchedRole } from '../core/types';

const MIN_MIDI = 36; // C2
const MAX_MIDI = 84; // C6
const KEY_COL_W = 44;
const ROW_H = 14;

const LANE_COLORS: Record<PitchedRole, string> = {
  melody: '#5A9BD4',
  harmony: '#E5A23A',
  bass: '#4FA88B',
};

const LANE_GHOST_COLORS: Record<PitchedRole, string> = {
  melody: 'rgba(90, 155, 212, 0.22)',
  harmony: 'rgba(229, 162, 58, 0.20)',
  bass: 'rgba(79, 168, 139, 0.22)',
};

export function syncPrLaneButtons(): void {
  document.querySelectorAll<HTMLButtonElement>('.pr-lane-btn').forEach((btn) => {
    btn.classList.toggle('active', btn.dataset.prLane === state.activePrLane);
  });
}

export function renderPianoRoll(onChange: () => void): void {
  syncPrLaneButtons();
  const container = document.getElementById('pianoroll-container');
  if (!container) return;

  const scale = SCALES[state.keyMode] ?? SCALES['C Major'];
  const activeLane = state.activePrLane;
  const rows: number[] = [];
  for (let m = MAX_MIDI; m >= MIN_MIDI; m--) rows.push(m);

  // Header ruler showing Bar numbers
  let html = `<div class="sticky top-0 z-10 flex border-b border-[#3B3F47] bg-[#101113] h-[18px] text-[9px] font-mono-tech text-[#9A958B]">
    <div style="width:${KEY_COL_W}px" class="shrink-0 border-r border-[#3B3F47] flex items-center justify-center font-semibold">NOTE</div>
    <div class="flex-1 grid grid-cols-4 divide-x divide-[#3B3F47]">
      ${[1, 2, 3, 4].map((b) => `<div class="px-1.5 flex items-center">BAR ${b}</div>`).join('')}
    </div>
  </div>`;

  // Rows
  rows.forEach((midi) => {
    const isBlack = [1, 3, 6, 8, 10].includes(midi % 12);
    const inKey = isPitchInKey(midi, state.keyMode);
    const isC = midi % 12 === 0;
    const rowBg = inKey ? (isBlack ? '#1A1D21' : '#1E2126') : '#131518';
    const keyBg = isBlack ? 'bg-[#121417] text-[#7D7870]' : isC ? 'bg-[#25282E] text-[#E8E4DA] font-semibold' : 'bg-[#1B1D20] text-[#D8D4CA]';

    html += `<div class="flex border-b ${isC ? 'border-b-[#3B3F47]' : 'border-b-[#25282E]'} relative" style="height:${ROW_H}px">
      <div data-key-midi="${midi}" style="width:${KEY_COL_W}px" class="pr-key shrink-0 font-mono-tech text-[9px] px-1 flex items-center justify-end border-r border-[#3B3F47] cursor-pointer hover:bg-[#2C3038] ${keyBg}">${midiToName(midi, scale.preferFlats)}</div>
      <div class="pr-row-lane relative flex-1" data-pr-midi="${midi}" style="background:${rowBg}">
        <div class="grid h-full" style="grid-template-columns: repeat(${TOTAL_STEPS}, minmax(0, 1fr))">
          ${Array.from({ length: TOTAL_STEPS })
            .map((_, slot) => {
              const borderClass =
                slot % 16 === 15
                  ? 'border-r-[#494E58]'
                  : slot % 4 === 3
                    ? 'border-r-[#32363E]'
                    : 'border-r-[#23262B]';
              return `<div data-prs="${slot}" class="border-r ${borderClass} h-full hover:bg-white/5"></div>`;
            })
            .join('')}
        </div>`;

    // Ghost notes from inactive lanes
    (['harmony', 'bass', 'melody'] as PitchedRole[]).forEach((role) => {
      if (role === activeLane) return;
      state.tracks[role].notes
        .filter((n) => n.pitchMidi === midi)
        .forEach((n) => {
          const leftPct = (n.startTick / TOTAL_TICKS) * 100;
          const widthPct = Math.max(100 / TOTAL_STEPS, (n.durationTicks / TOTAL_TICKS) * 100);
          html += `<div class="absolute top-[2px] bottom-[2px] rounded-[1px] pointer-events-none" style="left:${leftPct}%; width:${widthPct}%; background:${LANE_GHOST_COLORS[role]};"></div>`;
        });
    });

    // Active lane notes (clickable to remove, right-edge draggable to resize)
    state.tracks[activeLane].notes
      .filter((n) => n.pitchMidi === midi)
      .forEach((n) => {
        const leftPct = (n.startTick / TOTAL_TICKS) * 100;
        const widthPct = Math.max(100 / TOTAL_STEPS, (n.durationTicks / TOTAL_TICKS) * 100);
        html += `<div data-note-id="${n.id}" class="pr-note" style="left:${leftPct}%; width:${widthPct}%; background:${LANE_COLORS[activeLane]};" title="${midiToName(midi, scale.preferFlats)} · ${Math.round(n.durationTicks / 120)}/16">
          <div class="pr-note-resize" data-resize-id="${n.id}"></div>
        </div>`;
      });

    html += `</div></div>`;
  });

  // Live moving playhead line
  html += `<div id="pr-playhead" class="pointer-events-none absolute top-0 bottom-0 w-[1.5px] bg-[#E05A3A] opacity-0" style="left:${KEY_COL_W}px;"></div>`;

  container.innerHTML = html;

  // Clicking a piano key column auditions that note on the active lane
  container.querySelectorAll<HTMLDivElement>('.pr-key').forEach((keyEl) => {
    keyEl.addEventListener('click', () => {
      const midi = Number(keyEl.dataset.keyMidi);
      audioEngine.auditionNote(state.activePrLane, midi, 0.4, 0.8);
    });
  });

  // Clicking empty grid lane adds a note
  container.querySelectorAll<HTMLDivElement>('.pr-row-lane').forEach((laneEl) => {
    laneEl.addEventListener('click', (e) => {
      const target = e.target as HTMLElement;
      if (target.closest('.pr-note')) return;
      const midi = Number(laneEl.dataset.prMidi);
      const rect = laneEl.getBoundingClientRect();
      const relX = Math.max(0, Math.min(1, (e.clientX - rect.left) / rect.width));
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
      onChange();
    });
  });

  // Note deletion & duration resize drag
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
          if (saved) onChange();
        };

        window.addEventListener('mousemove', onMove);
        window.addEventListener('mouseup', onUp);
      });
    }

    noteEl.addEventListener('click', (e) => {
      e.stopPropagation();
      const target = e.target as HTMLElement;
      if (target.classList.contains('pr-note-resize')) return;
      saveSnapshot();
      const idx = state.tracks[activeLane].notes.findIndex((n) => n.id === noteId);
      if (idx >= 0) state.tracks[activeLane].notes.splice(idx, 1);
      onChange();
    });
  });

  // Auto-scroll to middle C4 area on initial render if at top
  const panel = document.getElementById('panel-pr');
  if (panel && panel.scrollTop === 0) {
    const targetMidi = activeLane === 'bass' ? 48 : 66;
    const rowIdx = MAX_MIDI - targetMidi;
    panel.scrollTop = Math.max(0, rowIdx * ROW_H - 60);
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
