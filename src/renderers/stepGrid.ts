import { audioEngine } from '../audio/engine';
import { BAR_TICKS, DRUM_ROWS, STEP_TICKS } from '../core/constants';
import { saveSnapshot, state } from '../core/state';
import { uid } from '../core/theory';
import { markGuideStep } from '../ui/guide';

const DRUM_HINTS: Record<string, string> = {
  hat: 'tick',
  perc: 'wood',
  snare: 'hit',
  kick: 'boom',
};

let lastDrawnStep = -1;

export function syncBarTabButtons(): void {
  document.querySelectorAll<HTMLButtonElement>('.bar-tab').forEach((b) => {
    b.classList.toggle('active', Number(b.dataset.bar) === state.activeBar);
  });
}

export function renderStepGrid(onChange: () => void): void {
  syncBarTabButtons();
  const container = document.getElementById('step-sequencer');
  if (!container) return;

  const isAllMode = state.activeBar === -1;
  const displayBar = state.activeBar >= 0 ? state.activeBar : 0;
  const barStart = displayBar * BAR_TICKS;

  let html = `<div class="grid grid-cols-[88px_repeat(4,1fr)] gap-2 items-center text-[9.5px] font-mono-tech text-[#9A958B]">
    <div>${isAllMode ? 'ALL 4 BARS' : `BAR ${displayBar + 1}`}</div>
    ${[0, 1, 2, 3]
      .map(
        (g) => `
      <div class="grid grid-cols-4 gap-1 text-center">
        ${[1, 2, 3, 4]
          .map((n) => `<span class="${n === 1 ? 'text-[#E59B38] font-semibold' : ''}">${g * 4 + n}</span>`)
          .join('')}
      </div>`
      )
      .join('')}
  </div>`;

  DRUM_ROWS.forEach((row) => {
    const hint = DRUM_HINTS[row.id] ?? '';
    html += `<div class="grid grid-cols-[88px_repeat(4,1fr)] gap-2 items-center">
      <button type="button" data-preview-drum="${row.midi}" class="text-left px-1.5 py-0.5 rounded-[3px] hover:bg-[#1B1E24] transition cursor-pointer flex items-baseline justify-between gap-1" title="Click to hear ${row.label.toLowerCase()} sound">
        <span class="font-mono-tech text-[10px] font-semibold tracking-wider text-[#E8E4DA]">${row.label}</span>
        <span class="text-[9px] text-[#8C8880]">${hint}</span>
      </button>
      ${[0, 1, 2, 3]
        .map(
          (g) => `
        <div class="grid grid-cols-4 gap-1">
          ${[0, 1, 2, 3]
            .map((offset) => {
              const s = g * 4 + offset;
              let cls = '';
              let velPct = 0;
              let showGhost = false;

              if (isAllMode) {
                const hits = [0, 1, 2, 3]
                  .map((b) => state.tracks.rhythm.notes.find((n) => n.pitchMidi === row.midi && n.startTick === b * BAR_TICKS + s * STEP_TICKS))
                  .filter(Boolean);
                if (hits.length === 4) {
                  const avgVel = hits.reduce((sum, h) => sum + h!.velocity, 0) / 4;
                  const allGhost = hits.every((h) => h!.isGhostNote);
                  cls = allGhost ? 'is-ghost' : 'is-active';
                  velPct = Math.round(avgVel * 100);
                  showGhost = allGhost;
                } else if (hits.length > 0) {
                  const avgVel = hits.reduce((sum, h) => sum + h!.velocity, 0) / hits.length;
                  cls = 'is-mixed';
                  velPct = Math.round(avgVel * 100);
                }
              } else {
                const tick = barStart + s * STEP_TICKS;
                const note = state.tracks.rhythm.notes.find((n) => n.pitchMidi === row.midi && n.startTick === tick);
                if (note) {
                  cls = note.isGhostNote ? 'is-ghost' : 'is-active';
                  velPct = Math.round(note.velocity * 100);
                  showGhost = Boolean(note.isGhostNote);
                }
              }

              const tip =
                isAllMode && cls === 'is-mixed'
                  ? 'Different across bars — click to match all 4 bars'
                  : cls
                    ? `Click to remove · Drag up/down for volume (${velPct}%) · Right-click for quiet hit`
                    : `Click to add ${row.label.toLowerCase()} on step ${s + 1}`;

              return `
                <div data-dmidi="${row.midi}" data-dstep="${s}" class="step-pad ${cls}" title="${tip}">
                  <div class="led-pip"></div>
                  <div class="vel-bar" style="height:${velPct}%"></div>
                  ${showGhost ? '<div class="ghost-mark">(soft)</div>' : ''}
                </div>
              `;
            })
            .join('')}
        </div>`
        )
        .join('')}
    </div>`;
  });

  container.innerHTML = html;

  // Click drum label to preview sound
  container.querySelectorAll<HTMLButtonElement>('[data-preview-drum]').forEach((btn) => {
    btn.addEventListener('click', () => {
      audioEngine.ensureInit();
      const midi = Number(btn.dataset.previewDrum);
      audioEngine.triggerTrackNote(state.tracks.rhythm, midi, audioEngine.audioContext!.currentTime, 0.2, 0.88);
    });
  });

  // Bind click, non-compounding vertical-drag velocity, and right-click ghost notes
  container.querySelectorAll<HTMLDivElement>('.step-pad').forEach((pad) => {
    const midi = Number(pad.dataset.dmidi);
    const step = Number(pad.dataset.dstep);
    const targetBars = state.activeBar === -1 ? [0, 1, 2, 3] : [state.activeBar];

    pad.addEventListener('contextmenu', (e) => {
      e.preventDefault();
      audioEngine.ensureInit();
      saveSnapshot();
      targetBars.forEach((b) => {
        const tick = b * BAR_TICKS + step * STEP_TICKS;
        const idx = state.tracks.rhythm.notes.findIndex((n) => n.pitchMidi === midi && n.startTick === tick);
        if (idx >= 0) {
          const cur = state.tracks.rhythm.notes[idx];
          cur.isGhostNote = !cur.isGhostNote;
          cur.velocity = cur.isGhostNote ? 0.28 : 0.85;
        } else {
          state.tracks.rhythm.notes.push({
            id: uid(),
            pitchMidi: midi,
            startTick: tick,
            durationTicks: STEP_TICKS,
            velocity: 0.28,
            isGhostNote: true,
          });
        }
      });
      audioEngine.triggerTrackNote(state.tracks.rhythm, midi, audioEngine.audioContext!.currentTime, 0.15, 0.28);
      markGuideStep('edit');
      onChange();
    });

    pad.addEventListener('mousedown', (e) => {
      if (e.button !== 0) return;
      audioEngine.ensureInit();

      const startY = e.clientY;
      const existing = state.tracks.rhythm.notes.find(
        (n) => n.pitchMidi === midi && n.startTick === targetBars[0] * BAR_TICKS + step * STEP_TICKS
      );
      const startVel = existing ? existing.velocity : 0.86;
      let dragged = false;
      let snapshotSaved = false;

      const onMove = (me: MouseEvent) => {
        if (!existing) return;
        const dy = startY - me.clientY;
        if (Math.abs(dy) > 4 && !dragged) {
          dragged = true;
          if (!snapshotSaved) {
            saveSnapshot();
            snapshotSaved = true;
          }
        }
        if (dragged) {
          const newVel = Math.max(0.15, Math.min(1.0, startVel + dy * 0.008));
          targetBars.forEach((b) => {
            const n = state.tracks.rhythm.notes.find(
              (x) => x.pitchMidi === midi && x.startTick === b * BAR_TICKS + step * STEP_TICKS
            );
            if (n) {
              n.velocity = +newVel.toFixed(2);
              n.isGhostNote = newVel < 0.35;
            }
          });
          const barEl = pad.querySelector<HTMLDivElement>('.vel-bar');
          if (barEl) barEl.style.height = `${Math.round(newVel * 100)}%`;
        }
      };

      const onUp = () => {
        window.removeEventListener('mousemove', onMove);
        window.removeEventListener('mouseup', onUp);
        if (!dragged) {
          saveSnapshot();
          const allActive =
            isAllMode &&
            targetBars.every((b) =>
              state.tracks.rhythm.notes.some((n) => n.pitchMidi === midi && n.startTick === b * BAR_TICKS + step * STEP_TICKS)
            );
          const shouldRemove = isAllMode ? allActive : Boolean(existing);

          targetBars.forEach((b) => {
            const tick = b * BAR_TICKS + step * STEP_TICKS;
            const idx = state.tracks.rhythm.notes.findIndex((n) => n.pitchMidi === midi && n.startTick === tick);
            if (shouldRemove) {
              if (idx >= 0) state.tracks.rhythm.notes.splice(idx, 1);
            } else if (idx < 0) {
              state.tracks.rhythm.notes.push({
                id: uid(),
                pitchMidi: midi,
                startTick: tick,
                durationTicks: STEP_TICKS,
                velocity: 0.86,
                isGhostNote: false,
              });
            }
          });
          if (!shouldRemove) {
            audioEngine.triggerTrackNote(state.tracks.rhythm, midi, audioEngine.audioContext!.currentTime, 0.18, 0.86);
          }
        }
        markGuideStep('edit');
        onChange();
      };

      window.addEventListener('mousemove', onMove);
      window.addEventListener('mouseup', onUp);
    });
  });
}

export function highlightPlayingStep(stepInBar: number): void {
  if (stepInBar === lastDrawnStep) return;
  lastDrawnStep = stepInBar;
  document.querySelectorAll<HTMLDivElement>('.step-pad').forEach((p) => {
    p.classList.toggle('is-playing', Number(p.dataset.dstep) === stepInBar);
  });
}
