import { audioEngine } from '../audio/engine';
import { downloadJSON, downloadMIDI, validateProjectJSON } from '../core/io';
import { applySerializedProject, loadBlueprintIntoState, redo, saveSnapshot, state, undo } from '../core/state';
import { updatePianoRollPlayhead } from '../renderers/pianoRoll';
import { updateScorePlayhead } from '../renderers/scoreSvg';
import { highlightPlayingStep } from '../renderers/stepGrid';
import { markGuideStep } from './guide';
import { showToast } from './toast';

export function getTempoFeelLabel(bpm: number): string {
  if (bpm < 78) return 'Slow';
  if (bpm < 98) return 'Relaxed';
  if (bpm < 118) return 'Upbeat';
  if (bpm < 138) return 'Lively';
  return 'Fast';
}

export function updateTempoFeelUI(): void {
  const feel = document.getElementById('lcd-tempo-feel');
  if (feel) feel.textContent = getTempoFeelLabel(state.bpm);
}

export function updatePlayButtonUI(playing: boolean): void {
  const btn = document.getElementById('btn-play');
  const iconPlay = document.getElementById('icon-play');
  const iconStop = document.getElementById('icon-stop');
  const label = document.getElementById('label-play');
  const lcdPos = document.getElementById('lcd-pos');

  btn?.classList.toggle('primary-active', playing);
  btn?.classList.toggle('play-ready', !playing);
  iconPlay?.classList.toggle('hidden', playing);
  iconStop?.classList.toggle('hidden', !playing);
  if (label) label.textContent = playing ? 'Stop' : 'Play';
  if (playing) {
    markGuideStep('play');
  } else {
    if (lcdPos) lcdPos.textContent = '1:1.1';
    updateScorePlayhead(0, false);
    updatePianoRollPlayhead(0, false);
    highlightPlayingStep(-1);
  }
}

export function updateUndoButtons(): void {
  const undoBtn = document.getElementById('btn-undo') as HTMLButtonElement | null;
  const redoBtn = document.getElementById('btn-redo') as HTMLButtonElement | null;
  if (undoBtn) undoBtn.disabled = state.history.length === 0;
  if (redoBtn) redoBtn.disabled = state.future.length === 0;
}

export function closeFileMenu(): void {
  document.getElementById('file-menu')?.classList.add('hidden');
  document.getElementById('btn-file-menu')?.setAttribute('aria-expanded', 'false');
}

export function bindTransportEvents(onChange: () => void): void {
  document.getElementById('btn-play')?.addEventListener('click', () => {
    updatePlayButtonUI(audioEngine.toggle());
  });

  document.getElementById('btn-metro')?.addEventListener('click', (e) => {
    state.metronome = !state.metronome;
    (e.currentTarget as HTMLButtonElement).classList.toggle('active', state.metronome);
    showToast(state.metronome ? 'Metronome tick turned ON.' : 'Metronome tick turned OFF.');
  });

  const applyBpm = (next: number) => {
    state.bpm = Math.max(60, Math.min(180, next));
    const inp = document.getElementById('input-bpm') as HTMLInputElement | null;
    if (inp) inp.value = String(state.bpm);
    updateTempoFeelUI();
    onChange();
  };

  document.getElementById('input-bpm')?.addEventListener('change', (e) => {
    const inp = e.target as HTMLInputElement;
    applyBpm(Number(inp.value) || 108);
  });

  document.getElementById('btn-bpm-down')?.addEventListener('click', (e) => {
    applyBpm(state.bpm - (e.shiftKey ? 10 : 2));
  });

  document.getElementById('btn-bpm-up')?.addEventListener('click', (e) => {
    applyBpm(state.bpm + (e.shiftKey ? 10 : 2));
  });

  document.getElementById('input-swing')?.addEventListener('input', (e) => {
    state.swing = Number((e.target as HTMLInputElement).value);
    const d = document.getElementById('val-swing-drawer');
    const lcd = document.getElementById('lcd-swing');
    if (d) d.textContent = `${state.swing}%`;
    if (lcd) lcd.textContent = `${state.swing}%`;
  });

  document.getElementById('input-master-vol')?.addEventListener('input', (e) => {
    audioEngine.setMasterVolume(Number((e.target as HTMLInputElement).value));
  });

  document.getElementById('btn-timing')?.addEventListener('click', () => {
    state.timingMode = state.timingMode === 'expressive' ? 'zero-delay' : 'expressive';
    const lbl = document.getElementById('label-timing');
    const dot = document.getElementById('dot-timing');
    if (lbl) lbl.textContent = state.timingMode === 'expressive' ? 'Human Feel' : 'Exact Grid';
    if (dot) dot.style.backgroundColor = state.timingMode === 'expressive' ? '#4FA88B' : '#5A9BD4';
  });

  document.getElementById('btn-undo')?.addEventListener('click', () => {
    if (undo()) {
      onChange();
      showToast('Undid last change.');
    }
  });
  document.getElementById('btn-redo')?.addEventListener('click', () => {
    if (redo()) {
      onChange();
      showToast('Redid change.');
    }
  });

  // Save / Load dropdown menu
  const menuBtn = document.getElementById('btn-file-menu');
  const menu = document.getElementById('file-menu');
  menuBtn?.addEventListener('click', (e) => {
    e.stopPropagation();
    if (!menu) return;
    const willOpen = menu.classList.contains('hidden');
    menu.classList.toggle('hidden', !willOpen);
    menuBtn.setAttribute('aria-expanded', String(willOpen));
  });
  document.addEventListener('click', (e) => {
    if (!menu || menu.classList.contains('hidden')) return;
    const target = e.target as Node;
    if (!menu.contains(target) && !menuBtn?.contains(target)) {
      closeFileMenu();
    }
  });

  document.getElementById('btn-export-midi')?.addEventListener('click', () => {
    downloadMIDI(state);
    closeFileMenu();
    showToast(`Downloaded MIDI: cadencelab-${state.activeBlueprint}.mid`);
  });

  document.getElementById('btn-export-json')?.addEventListener('click', () => {
    downloadJSON(state);
    closeFileMenu();
    showToast(`Saved project: cadencelab-${state.activeBlueprint}.json`);
  });

  const fileInput = document.getElementById('input-import-json') as HTMLInputElement | null;
  document.getElementById('btn-import-json')?.addEventListener('click', () => {
    closeFileMenu();
    fileInput?.click();
  });
  fileInput?.addEventListener('change', async () => {
    const file = fileInput.files?.[0];
    if (!file) return;
    try {
      const text = await file.text();
      const validated = validateProjectJSON(text);
      saveSnapshot();
      applySerializedProject(validated);
      audioEngine.syncAllLaneReverbs();
      onChange();
      showToast(`Opened project: ${file.name}`);
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Could not open that file.', true);
    } finally {
      fileInput.value = '';
    }
  });

  document.getElementById('btn-menu-reset')?.addEventListener('click', () => {
    loadBlueprintIntoState('bright', true);
    closeFileMenu();
    onChange();
    showToast('Reset to the starter pop song (Undo restores your previous notes).');
  });
}
