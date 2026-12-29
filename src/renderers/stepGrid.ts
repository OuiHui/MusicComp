import { audioEngine } from '../audio/engine';
import { DRUM_KITS, DRUM_ROWS, STEP_TICKS } from '../core/constants';
import {
  formatTimeSig,
  getBarStartTick,
  getBarTimeSig,
  getStepGroupSizes,
  getTimeSigStepCount,
} from '../core/meter';
import { addBars, addCoreTrack, getDrumPadConfig, getTotalBars, isCoreTrackRemoved, removeLastBars, saveSnapshot, setDrumPadConfig, state } from '../core/state';
import { markTrackAddedForAnim } from './scoreDraw';
import { showToast } from '../ui/toast';
import { uid } from '../core/theory';
import { markGuideStep } from '../ui/guide';

const DRUM_HINTS: Record<string, string> = {
  crash: 'crs',
  ride: 'rde',
  hat: 'chh',
  openhat: 'ohh',
  shaker: 'shk',
  cowbell: 'cwb',
  clap: 'clp',
  perc: 'rim',
  hightom: 'htm',
  snare: 'snr',
  lowtom: 'ltm',
  kick: 'kck',
};

let selectedPadMidi = 36;

export function syncDrumSynthBar(): void {
  const padSel = document.getElementById('ds-pad') as HTMLSelectElement | null;
  if (padSel && !padSel.options.length) {
    padSel.innerHTML = DRUM_ROWS.map((r) => `<option value="${r.midi}">${r.label}</option>`).join('');
  }
  if (padSel) padSel.value = String(selectedPadMidi);
  const cfg = getDrumPadConfig(selectedPadMidi, state);
  const set = (id: string, val: number, lid: string, txt: string) => {
    const inp = document.getElementById(id) as HTMLInputElement | null;
    const lbl = document.getElementById(lid);
    if (inp) inp.value = String(val);
    if (lbl) lbl.textContent = txt;
  };
  set('ds-pitch', cfg.pitch, 'val-ds-pitch', `${cfg.pitch > 0 ? '+' : ''}${cfg.pitch}st`);
  set('ds-decay', cfg.decay, 'val-ds-decay', `${cfg.decay.toFixed(1)}x`);
  set('ds-tone', cfg.tone, 'val-ds-tone', `${cfg.tone.toFixed(1)}x`);
  set('ds-drive', cfg.drive, 'val-ds-drive', `${Math.round(cfg.drive)}%`);
  set('ds-gain', cfg.gain, 'val-ds-gain', `${Math.round(cfg.gain * 100)}%`);
}

export function bindDrumSynthBar(onPersist: () => void): void {
  document.getElementById('btn-toggle-drumsynth')?.addEventListener('click', () => {
    const bar = document.getElementById('drumsynth-bar');
    if (!bar) return;
    bar.classList.toggle('hidden');
    if (!bar.classList.contains('hidden')) syncDrumSynthBar();
  });
  document.getElementById('ds-pad')?.addEventListener('change', (e) => {
    selectedPadMidi = Number((e.target as HTMLSelectElement).value) || 36;
    syncDrumSynthBar();
  });
  const bind = (id: string, key: 'pitch' | 'decay' | 'tone' | 'drive' | 'gain') => {
    document.getElementById(id)?.addEventListener('input', (e) => {
      setDrumPadConfig(selectedPadMidi, { [key]: Number((e.target as HTMLInputElement).value) }, state);
      syncDrumSynthBar();
      onPersist();
    });
  };
  bind('ds-pitch', 'pitch');
  bind('ds-decay', 'decay');
  bind('ds-tone', 'tone');
  bind('ds-drive', 'drive');
  bind('ds-gain', 'gain');
  document.getElementById('btn-ds-test')?.addEventListener('click', () => {
    audioEngine.ensureInit();
    audioEngine.triggerTrackNote(state.tracks.rhythm, selectedPadMidi, audioEngine.audioContext!.currentTime, 0.25, 0.9);
  });
  document.getElementById('btn-ds-reset')?.addEventListener('click', () => {
    setDrumPadConfig(selectedPadMidi, { pitch: 0, decay: 1.0, tone: 1.0, drive: 0, gain: 1.0 }, state);
    syncDrumSynthBar();
    onPersist();
  });
}

let lastDrawnStep = -1;

export function syncBarTabButtons(onChange?: () => void): void {
  const container = document.getElementById('bar-tabs');
  if (!container) return;
  const total = getTotalBars(state);
  const isAll = state.activeBar === -1;
  const curBar = Math.max(0, Math.min(total - 1, state.activeBar));

  let html = '';
  if (total <= 8) {
    for (let b = 0; b < total; b++) {
      html += `<button data-bar="${b}" class="bar-tab hw-btn py-1 px-2.5 min-w-[30px] text-[12px]${!isAll && state.activeBar === b ? ' active' : ''}">${b + 1}</button>`;
    }
  } else {
    html = `
      <button data-bar-nav="-1" class="hw-btn py-1 px-2.5 text-[12px]" title="Previous bar">◀</button>
      <span class="font-mono-tech text-[11.5px] text-[#E8E4DA] px-1.5">${isAll ? 'ALL' : `Bar ${curBar + 1}/${total}`}</span>
      <button data-bar-nav="1" class="hw-btn py-1 px-2.5 text-[12px]" title="Next bar">▶</button>
    `;
  }
  html += `<button data-bar="-1" class="bar-tab hw-btn py-1 px-3 text-[12px]${isAll ? ' active' : ''}" title="Edit all ${total} bars together">All ${total}</button>`;
  html += `<span class="w-[1px] h-5 bg-[#2C2F35] mx-0.5"></span>`;
  html += `<button data-bar-resize="-1" class="hw-btn py-1 px-2 min-w-[28px] text-[13px]" title="Remove last bar" ${total <= 1 ? 'disabled' : ''}>−</button>`;
  html += `<button data-bar-resize="1" class="hw-btn py-1 px-2 min-w-[28px] text-[13px] text-[#9FE4CB] border-[#4FA88B]/50" title="Add 1 bar" ${total >= 64 ? 'disabled' : ''}>+</button>`;
  container.innerHTML = html;

  container.querySelectorAll<HTMLButtonElement>('.bar-tab').forEach((b) =>
    b.addEventListener('click', () => {
      state.activeBar = Number(b.dataset.bar);
      if (state.activeBar >= 0) state.selectedChordBar = state.activeBar;
      if (onChange) onChange();
    })
  );
  container.querySelectorAll<HTMLButtonElement>('[data-bar-nav]').forEach((b) =>
    b.addEventListener('click', () => {
      const d = Number(b.dataset.barNav);
      state.activeBar = ((isAll ? 0 : curBar) + d + total) % total;
      state.selectedChordBar = state.activeBar;
      if (onChange) onChange();
    })
  );
  container.querySelectorAll<HTMLButtonElement>('[data-bar-resize]').forEach((b) =>
    b.addEventListener('click', () => {
      const delta = Number(b.dataset.barResize);
      if (delta > 0) addBars(1);
      else removeLastBars(1);
      if (onChange) onChange();
    })
  );

  const kitSel = document.getElementById('select-drum-kit') as HTMLSelectElement | null;
  if (kitSel) {
    if (!kitSel.options.length) {
      kitSel.innerHTML = DRUM_KITS.map((k) => `<option value="${k.id}">${k.label}</option>`).join('');
    }
    kitSel.value = state.drumKit;
  }
}

export function renderStepGrid(onChange: () => void): void {
  syncBarTabButtons(onChange);
  const container = document.getElementById('step-sequencer');
  if (!container) return;

  if (isCoreTrackRemoved('rhythm', state)) {
    container.innerHTML = `
      <div class="h-full min-h-[120px] flex flex-col items-center justify-center gap-2.5 text-center py-6 anim-system-enter">
        <span class="text-[12.5px] text-[#A6A196]">No drum line in this project right now.</span>
        <button id="btn-grid-add-drums" type="button" class="hw-btn primary-active px-4 py-1.5 text-[12.5px]">+ Add Drum Line</button>
      </div>`;
    container.querySelector('#btn-grid-add-drums')?.addEventListener('click', () => {
      if (addCoreTrack('rhythm')) {
        markTrackAddedForAnim('rhythm');
        onChange();
        showToast('Added Drums line!');
      }
    });
    return;
  }

  const totalBars = getTotalBars(state);
  const allBarIndices = Array.from({ length: totalBars }, (_, i) => i);
  const isAllMode = state.activeBar === -1;
  const displayBar = state.activeBar >= 0 ? Math.min(totalBars - 1, state.activeBar) : 0;
  const barTs = getBarTimeSig(displayBar, state);
  const stepsInBar = getTimeSigStepCount(barTs);
  const groups = getStepGroupSizes(barTs);
  const barStart = getBarStartTick(displayBar, state);
  const colTemplate = `112px ${groups.map((sz) => `${sz}fr`).join(' ')}`;

  let stepCursor = 0;
  const headerGroups = groups
    .map((sz) => {
      const nums = Array.from({ length: sz }, (_, i) => {
        const n = stepCursor + i + 1;
        return `<span class="${i === 0 ? 'text-[#E59B38] font-semibold' : ''}">${n}</span>`;
      }).join('');
      stepCursor += sz;
      return `<div class="grid gap-1 text-center" style="grid-template-columns: repeat(${sz}, minmax(0, 1fr))">${nums}</div>`;
    })
    .join('');

  let html = `<div class="grid gap-2 items-center text-[10px] font-mono-tech text-[#9A958B]" style="grid-template-columns: ${colTemplate}">
    <div>${isAllMode ? `ALL ${totalBars} BARS` : `BAR ${displayBar + 1} (${formatTimeSig(barTs)})`}</div>
    ${headerGroups}
  </div>`;

  DRUM_ROWS.forEach((row) => {
    const hint = DRUM_HINTS[row.id] ?? '';
    let sIdx = 0;
    const rowGroups = groups
      .map((sz) => {
        const pads = Array.from({ length: sz }, (_, off) => {
          const s = sIdx + off;
          let cls = '';
          let velPct = 0;
          let showGhost = false;

          if (isAllMode) {
            const hits = allBarIndices
              .map((b) => state.tracks.rhythm.notes.find((n) => n.pitchMidi === row.midi && n.startTick === getBarStartTick(b, state) + s * STEP_TICKS))
              .filter(Boolean);
            if (hits.length === totalBars) {
              const avgVel = hits.reduce((sum, h) => sum + h!.velocity, 0) / hits.length;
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

          return `
            <div data-dmidi="${row.midi}" data-dstep="${s}" class="step-pad ${cls}" style="height:26px" title="${cls ? `Click remove · Drag up/down vel (${velPct}%) · Right-click ghost` : `Click to add ${row.label.toLowerCase()}`}">
              <div class="led-pip"></div>
              <div class="vel-bar" style="height:${velPct}%"></div>
              ${showGhost ? '<div class="ghost-mark" style="font-size:7.5px">g</div>' : ''}
            </div>
          `;
        }).join('');
        sIdx += sz;
        return `<div class="grid gap-1" style="grid-template-columns: repeat(${sz}, minmax(0, 1fr))">${pads}</div>`;
      })
      .join('');

    html += `<div class="grid gap-2 items-center" style="grid-template-columns: ${colTemplate}">
      <button type="button" data-preview-drum="${row.midi}" class="text-left px-2 py-1 rounded-[3px] hover:bg-[#1B1E24] transition cursor-pointer flex items-baseline justify-between gap-1" title="Click to preview ${row.label.toLowerCase()}">
        <span class="font-mono-tech text-[10.5px] font-semibold tracking-wider text-[#E8E4DA]">${row.label}</span>
        <span class="text-[9.5px] text-[#7D7870]">${hint}</span>
      </button>
      ${rowGroups}
    </div>`;
  });

  container.innerHTML = html;

  container.querySelectorAll<HTMLButtonElement>('[data-preview-drum]').forEach((btn) => {
    btn.addEventListener('click', () => {
      selectedPadMidi = Number(btn.dataset.previewDrum);
      syncDrumSynthBar();
      audioEngine.ensureInit();
      audioEngine.triggerTrackNote(state.tracks.rhythm, selectedPadMidi, audioEngine.audioContext!.currentTime, 0.2, 0.88);
    });
  });

  container.querySelectorAll<HTMLDivElement>('.step-pad').forEach((pad) => {
    const midi = Number(pad.dataset.dmidi);
    const step = Number(pad.dataset.dstep);
    const targetBars = isAllMode
      ? allBarIndices.filter((b) => step < getTimeSigStepCount(getBarTimeSig(b, state)))
      : [displayBar];

    pad.addEventListener('contextmenu', (e) => {
      e.preventDefault();
      audioEngine.ensureInit();
      saveSnapshot();
      targetBars.forEach((b) => {
        const tick = getBarStartTick(b, state) + step * STEP_TICKS;
        const idx = state.tracks.rhythm.notes.findIndex((n) => n.pitchMidi === midi && n.startTick === tick);
        if (idx >= 0) {
          const cur = state.tracks.rhythm.notes[idx];
          cur.isGhostNote = !cur.isGhostNote;
          cur.velocity = cur.isGhostNote ? 0.28 : 0.85;
        } else {
          state.tracks.rhythm.notes.push({ id: uid(), pitchMidi: midi, startTick: tick, durationTicks: STEP_TICKS, velocity: 0.28, isGhostNote: true });
        }
      });
      audioEngine.triggerTrackNote(state.tracks.rhythm, midi, audioEngine.audioContext!.currentTime, 0.15, 0.28);
      markGuideStep('edit');
      onChange();
    });

    pad.addEventListener('mousedown', (e) => {
      if (e.button !== 0 || step >= stepsInBar) return;
      audioEngine.ensureInit();
      const startY = e.clientY;
      const existing = state.tracks.rhythm.notes.find(
        (n) => n.pitchMidi === midi && n.startTick === getBarStartTick(targetBars[0] ?? displayBar, state) + step * STEP_TICKS
      );
      const startVel = existing ? existing.velocity : 0.86;
      let dragged = false;
      let saved = false;

      const onMove = (me: MouseEvent) => {
        if (!existing) return;
        const dy = startY - me.clientY;
        if (Math.abs(dy) > 4 && !dragged) {
          dragged = true;
          if (!saved) { saveSnapshot(); saved = true; }
        }
        if (dragged) {
          const newVel = Math.max(0.15, Math.min(1.0, startVel + dy * 0.008));
          targetBars.forEach((b) => {
            const n = state.tracks.rhythm.notes.find((x) => x.pitchMidi === midi && x.startTick === getBarStartTick(b, state) + step * STEP_TICKS);
            if (n) { n.velocity = +newVel.toFixed(2); n.isGhostNote = newVel < 0.35; }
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
          const allActive = isAllMode && targetBars.every((b) => state.tracks.rhythm.notes.some((n) => n.pitchMidi === midi && n.startTick === getBarStartTick(b, state) + step * STEP_TICKS));
          const shouldRemove = isAllMode ? allActive : Boolean(existing);

          targetBars.forEach((b) => {
            const tick = getBarStartTick(b, state) + step * STEP_TICKS;
            const idx = state.tracks.rhythm.notes.findIndex((n) => n.pitchMidi === midi && n.startTick === tick);
            if (shouldRemove) {
              if (idx >= 0) state.tracks.rhythm.notes.splice(idx, 1);
            } else if (idx < 0) {
              state.tracks.rhythm.notes.push({ id: uid(), pitchMidi: midi, startTick: tick, durationTicks: STEP_TICKS, velocity: 0.86, isGhostNote: false });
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
