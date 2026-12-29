import { audioEngine } from '../audio/engine';
import { midiInput } from '../audio/midiInput';
import { setActiveCloudTrack } from '../core/cloudTracks';
import { TIME_SIGNATURE_PRESETS } from '../core/constants';
import {
  downloadJSON,
  downloadMIDI,
  downloadMusicXml,
  downloadScoreSVG,
  downloadStemWAV,
  downloadWAV,
  parseMidiBytes,
  parseMusicXml,
  validateProjectJSON,
} from '../core/io';
import { formatKeyShort, formatTimeSig, getBarKeyMode, getBarTimeSig, normalizeTimeSig } from '../core/meter';
import { getSelectedBarRange } from '../core/selection';
import {
  applySerializedProject,
  changeProjectKey,
  getAllTracks,
  getTotalBars,
  getTrackKey,
  loadBlueprintIntoState,
  redo,
  repairAllPitchedBars,
  saveSnapshot,
  setKeySignatureChange,
  setTimeSignature,
  state,
  undo,
} from '../core/state';
import { populateGroupedKeyOptions } from './inspector';
import { updatePianoRollPlayhead } from '../renderers/pianoRoll';
import { openPrintableScore } from '../renderers/printScore';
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

export function updateTimeSigButtonUI(): void {
  const btn = document.getElementById('btn-time-sig');
  if (btn) btn.textContent = formatTimeSig(getBarTimeSig(state.selectedChordBar, state));
  const keyBtn = document.getElementById('btn-key-modal');
  if (keyBtn) {
    const bar = state.selectedChordBar;
    const barKey = getBarKeyMode(bar, state);
    const hasDiff = barKey !== state.keyMode;
    keyBtn.textContent = hasDiff || bar > 0 ? `Bar ${bar + 1}: ${formatKeyShort(barKey)}` : 'Change…';
    keyBtn.classList.toggle('bg-[#332714]', hasDiff);
  }
}

export function refreshPlayButtonLabel(playing = audioEngine.isPlaying): void {
  const btn = document.getElementById('btn-play');
  const label = document.getElementById('label-play');
  const sel = getSelectedBarRange();
  const rangeTxt = sel
    ? sel.start === sel.end
      ? `${sel.start + 1}`
      : `${sel.start + 1}–${sel.end + 1}`
    : '';
  if (label) {
    label.textContent = playing
      ? (rangeTxt ? `Stop ${rangeTxt}` : 'Stop')
      : (rangeTxt ? `Play ${rangeTxt}` : 'Play');
  }
  if (btn) {
    btn.title = rangeTxt
      ? `${playing ? 'Stop' : 'Play'} selected bar${sel!.start === sel!.end ? '' : 's'} ${rangeTxt} (Spacebar · Esc or click selected bar to deselect)`
      : 'Play or stop (Spacebar)';
  }
}

export function updatePlayButtonUI(playing: boolean): void {
  const btn = document.getElementById('btn-play');
  const iconPlay = document.getElementById('icon-play');
  const iconStop = document.getElementById('icon-stop');
  const lcdPos = document.getElementById('lcd-pos');

  btn?.classList.toggle('primary-active', playing);
  btn?.classList.toggle('play-ready', !playing);
  iconPlay?.classList.toggle('hidden', playing);
  iconStop?.classList.toggle('hidden', !playing);
  refreshPlayButtonLabel(playing);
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

export function isFileMenuOpen(): boolean {
  return Boolean(document.getElementById('file-menu')?.classList.contains('is-open'));
}

export function openFileMenu(): void {
  const menu = document.getElementById('file-menu');
  const menuBtn = document.getElementById('btn-file-menu');
  if (!menu) return;
  window.dispatchEvent(new CustomEvent('cadence:close-menus', { detail: { source: 'file-menu' } }));
  menu.classList.add('is-open');
  menu.setAttribute('aria-hidden', 'false');
  menuBtn?.setAttribute('aria-expanded', 'true');
}

export function closeFileMenu(): void {
  const menu = document.getElementById('file-menu');
  const menuBtn = document.getElementById('btn-file-menu');
  menu?.classList.remove('is-open');
  menu?.setAttribute('aria-hidden', 'true');
  menuBtn?.setAttribute('aria-expanded', 'false');
}

let meterModalTargetBar: number | null = null;
let keyModalTargetBar: number | null = null;
let transportOnChange: () => void = () => {};

function renderMeterChangesList(): void {
  const el = document.getElementById('meter-changes-list');
  if (!el) return;
  const total = getTotalBars(state);
  const entries = Object.entries(state.timeSigChanges ?? {})
    .map(([k, v]) => ({ bar: Number(k), ts: v }))
    .filter((e) => e.bar > 0 && e.bar < total)
    .sort((a, b) => a.bar - b.bar);
  if (!entries.length) {
    el.classList.add('hidden');
    el.innerHTML = '';
    return;
  }
  el.classList.remove('hidden');
  el.innerHTML = `<span class="micro-label mb-0.5">Time Signature Changes</span>` + entries.map((e) =>
    `<div class="flex items-center justify-between gap-2 bg-[#141517] border border-[#2C2F35] rounded px-2 py-1">
      <button type="button" data-jump-meter="${e.bar}" class="text-left text-[#9ED1FF] font-mono-tech cursor-pointer hover:underline">Bar ${e.bar + 1}: ${formatTimeSig(e.ts)}</button>
      <button type="button" data-clear-meter="${e.bar}" class="text-[#A6A196] hover:text-white cursor-pointer">×</button>
    </div>`
  ).join('');
  el.querySelectorAll<HTMLButtonElement>('[data-jump-meter]').forEach((b) =>
    b.addEventListener('click', () => {
      state.selectedChordBar = Number(b.dataset.jumpMeter);
      openMeterModal(state.selectedChordBar);
      transportOnChange();
    })
  );
  el.querySelectorAll<HTMLButtonElement>('[data-clear-meter]').forEach((b) =>
    b.addEventListener('click', () => {
      const bar = Number(b.dataset.clearMeter);
      const prevTs = getBarTimeSig(bar - 1, state);
      setTimeSignature(prevTs, bar);
      renderMeterChangesList();
      transportOnChange();
      showToast(`Removed time signature change at Bar ${bar + 1}.`);
    })
  );
}

function renderKeyChangesList(): void {
  const el = document.getElementById('key-changes-list');
  if (!el) return;
  const total = getTotalBars(state);
  const entries = Object.entries(state.keyChanges ?? {})
    .map(([k, v]) => ({ bar: Number(k), key: v }))
    .filter((e) => e.bar > 0 && e.bar < total)
    .sort((a, b) => a.bar - b.bar);
  if (!entries.length) {
    el.classList.add('hidden');
    el.innerHTML = '';
    return;
  }
  el.classList.remove('hidden');
  el.innerHTML = `<span class="micro-label mb-0.5">Key Signature Changes</span>` + entries.map((e) =>
    `<div class="flex items-center justify-between gap-2 bg-[#141517] border border-[#2C2F35] rounded px-2 py-1">
      <button type="button" data-jump-key="${e.bar}" class="text-left text-[#FFD17A] font-mono-tech cursor-pointer hover:underline">Bar ${e.bar + 1}: ${e.key}</button>
      <button type="button" data-clear-key="${e.bar}" class="text-[#A6A196] hover:text-white cursor-pointer">×</button>
    </div>`
  ).join('');
  el.querySelectorAll<HTMLButtonElement>('[data-jump-key]').forEach((b) =>
    b.addEventListener('click', () => {
      state.selectedChordBar = Number(b.dataset.jumpKey);
      openKeyModal(state.selectedChordBar);
      transportOnChange();
    })
  );
  el.querySelectorAll<HTMLButtonElement>('[data-clear-key]').forEach((b) =>
    b.addEventListener('click', () => {
      const bar = Number(b.dataset.clearKey);
      setKeySignatureChange(bar, null);
      renderKeyChangesList();
      transportOnChange();
      showToast(`Removed key change at Bar ${bar + 1}.`);
    })
  );
}

export function openMeterModal(barIdx?: number): void {
  const modal = document.getElementById('meter-modal');
  if (!modal) return;
  const b = Math.max(0, Math.min(getTotalBars(state) - 1, barIdx ?? state.selectedChordBar));
  meterModalTargetBar = b;
  const targetLbl = document.getElementById('meter-target-bar');
  if (targetLbl) targetLbl.textContent = String(b + 1);
  const cur = getBarTimeSig(b, state);
  const numInp = document.getElementById('meter-custom-num') as HTMLInputElement | null;
  const denSel = document.getElementById('meter-custom-den') as HTMLSelectElement | null;
  if (numInp) numInp.value = String(cur.numerator);
  if (denSel) denSel.value = String(cur.denominator);
  modal.querySelectorAll<HTMLButtonElement>('[data-ts]').forEach((btn) => {
    btn.classList.toggle('active', btn.dataset.ts === formatTimeSig(cur));
  });
  renderMeterChangesList();
  modal.classList.remove('hidden');
}

export function closeMeterModal(): void {
  meterModalTargetBar = null;
  document.getElementById('meter-modal')?.classList.add('hidden');
}

export function openKeyModal(barIdx?: number): void {
  const modal = document.getElementById('key-modal');
  if (!modal) return;
  const b = Math.max(0, Math.min(getTotalBars(state) - 1, barIdx ?? state.selectedChordBar));
  keyModalTargetBar = b;
  const targetLbl = document.getElementById('key-target-bar');
  if (targetLbl) targetLbl.textContent = String(b + 1);
  const trLbl = document.getElementById('key-transpose-bar');
  if (trLbl) trLbl.textContent = String(b + 1);
  const sel = document.getElementById('key-modal-select') as HTMLSelectElement | null;
  if (sel) {
    if (!sel.options.length) populateGroupedKeyOptions(sel, false);
    sel.value = getBarKeyMode(b, state);
  }
  const clearBtn = document.getElementById('btn-key-clear-bar');
  if (clearBtn) clearBtn.classList.toggle('hidden', !(b > 0 && state.keyChanges?.[b]));
  renderKeyChangesList();
  modal.classList.remove('hidden');
}

export function closeKeyModal(): void {
  keyModalTargetBar = null;
  document.getElementById('key-modal')?.classList.add('hidden');
}

export function openMetaModal(): void {
  const modal = document.getElementById('meta-modal');
  if (!modal) return;
  (document.getElementById('meta-title') as HTMLInputElement).value = state.metadata.title;
  (document.getElementById('meta-subtitle') as HTMLInputElement).value = state.metadata.subtitle;
  (document.getElementById('meta-composer') as HTMLInputElement).value = state.metadata.composer;
  (document.getElementById('meta-copyright') as HTMLInputElement).value = state.metadata.copyright;
  modal.classList.remove('hidden');
}

export function closeMetaModal(): void {
  document.getElementById('meta-modal')?.classList.add('hidden');
}

let tapTimes: number[] = [];

export function bindTransportEvents(onChange: () => void): void {
  transportOnChange = onChange;
  document.getElementById('btn-play')?.addEventListener('click', () => {
    updatePlayButtonUI(audioEngine.toggle());
  });

  document.getElementById('btn-rec')?.addEventListener('click', (e) => {
    state.recording = !state.recording;
    (e.currentTarget as HTMLButtonElement).classList.toggle('rec-armed', state.recording);
    showToast(
      state.recording
        ? 'Record ARMED — press Play and play A–K or MIDI keyboard!'
        : 'Record disarmed.'
    );
  });

  document.getElementById('btn-metro')?.addEventListener('click', (e) => {
    state.metronome = !state.metronome;
    (e.currentTarget as HTMLButtonElement).classList.toggle('active', state.metronome);
    showToast(state.metronome ? 'Metronome ON' : 'Metronome OFF');
  });

  // Time Signature button + chord header meter click + modal
  document.getElementById('btn-time-sig')?.addEventListener('click', () => openMeterModal());
  document.getElementById('chord-header-meter')?.addEventListener('click', () => openMeterModal());
  document.getElementById('btn-close-meter')?.addEventListener('click', closeMeterModal);
  document.getElementById('meter-modal')?.addEventListener('click', (e) => {
    if (e.target === e.currentTarget) closeMeterModal();
  });

  // Key Signature Change button + modal
  document.getElementById('btn-key-modal')?.addEventListener('click', () => openKeyModal());
  document.getElementById('btn-close-key')?.addEventListener('click', closeKeyModal);
  document.getElementById('key-modal')?.addEventListener('click', (e) => {
    if (e.target === e.currentTarget) closeKeyModal();
  });
  document.getElementById('btn-key-apply-global')?.addEventListener('click', () => {
    const sel = document.getElementById('key-modal-select') as HTMLSelectElement | null;
    if (!sel?.value) return;
    if (changeProjectKey(sel.value)) {
      closeKeyModal();
      onChange();
      showToast(`Changed whole song key to ${sel.value}.`);
    } else closeKeyModal();
  });
  document.getElementById('btn-key-apply-bar')?.addEventListener('click', () => {
    const sel = document.getElementById('key-modal-select') as HTMLSelectElement | null;
    if (!sel?.value) return;
    const bar = keyModalTargetBar ?? state.selectedChordBar;
    const doTranspose = Boolean((document.getElementById('key-modal-transpose') as HTMLInputElement | null)?.checked);
    setKeySignatureChange(bar, sel.value, state, { transpose: doTranspose });
    closeKeyModal();
    onChange();
    showToast(bar <= 0 ? `Starting key set to ${sel.value}.` : `Key change to ${sel.value} from Bar ${bar + 1}${doTranspose ? ' (transposed)' : ''}.`);
  });
  document.getElementById('btn-key-clear-bar')?.addEventListener('click', () => {
    const bar = keyModalTargetBar ?? state.selectedChordBar;
    setKeySignatureChange(bar, null);
    closeKeyModal();
    onChange();
    showToast(`Cleared key change at Bar ${bar + 1}.`);
  });

  const presetsEl = document.getElementById('meter-presets');
  if (presetsEl) {
    presetsEl.innerHTML = TIME_SIGNATURE_PRESETS.map(
      (ts) => `<button type="button" data-ts="${ts.numerator}/${ts.denominator}" class="hw-btn py-1.5 font-mono-tech font-semibold text-[12px]">${ts.numerator}/${ts.denominator}</button>`
    ).join('');
    presetsEl.querySelectorAll<HTMLButtonElement>('[data-ts]').forEach((b) =>
      b.addEventListener('click', () => {
        const [n, d] = b.dataset.ts!.split('/').map(Number);
        (document.getElementById('meter-custom-num') as HTMLInputElement).value = String(n);
        (document.getElementById('meter-custom-den') as HTMLSelectElement).value = String(d);
        presetsEl.querySelectorAll<HTMLButtonElement>('[data-ts]').forEach((other) => other.classList.toggle('active', other === b));
      })
    );
  }

  document.getElementById('btn-meter-apply-global')?.addEventListener('click', () => {
    const num = Number((document.getElementById('meter-custom-num') as HTMLInputElement).value);
    const den = Number((document.getElementById('meter-custom-den') as HTMLSelectElement).value);
    const ts = normalizeTimeSig({ numerator: num, denominator: den as 2 | 4 | 8 | 16 });
    setTimeSignature(ts, 0);
    closeMeterModal();
    onChange();
    showToast(`All bars set to ${formatTimeSig(ts)}.`);
  });

  document.getElementById('btn-meter-apply-bar')?.addEventListener('click', () => {
    const num = Number((document.getElementById('meter-custom-num') as HTMLInputElement).value);
    const den = Number((document.getElementById('meter-custom-den') as HTMLSelectElement).value);
    const ts = normalizeTimeSig({ numerator: num, denominator: den as 2 | 4 | 8 | 16 });
    const bar = meterModalTargetBar ?? state.selectedChordBar;
    setTimeSignature(ts, bar);
    closeMeterModal();
    onChange();
    showToast(`Changed meter to ${formatTimeSig(ts)} from Bar ${bar + 1}.`);
  });

  // Score Metadata modal
  document.getElementById('btn-score-meta')?.addEventListener('click', openMetaModal);
  document.getElementById('btn-close-meta')?.addEventListener('click', closeMetaModal);
  document.getElementById('meta-modal')?.addEventListener('click', (e) => {
    if (e.target === e.currentTarget) closeMetaModal();
  });
  document.getElementById('btn-save-meta')?.addEventListener('click', () => {
    saveSnapshot();
    state.metadata = {
      title: (document.getElementById('meta-title') as HTMLInputElement).value.trim() || 'Untitled Composition',
      subtitle: (document.getElementById('meta-subtitle') as HTMLInputElement).value.trim(),
      composer: (document.getElementById('meta-composer') as HTMLInputElement).value.trim(),
      copyright: (document.getElementById('meta-copyright') as HTMLInputElement).value.trim(),
    };
    closeMetaModal();
    onChange();
    showToast('Saved score details.');
  });

  // Web MIDI Keyboard connect
  document.getElementById('btn-midi-connect')?.addEventListener('click', async (e) => {
    const btn = e.currentTarget as HTMLButtonElement;
    const ok = await midiInput.connect(
      (midiNote, vel) => {
        const lane = state.mode === 'soundlab' ? state.soundLabLane : state.drawerTab === 'pr' ? state.activePrLane : 'melody';
        audioEngine.auditionNote(lane, midiNote, 0.5, vel);
        if (state.recording && audioEngine.isPlaying) {
          if (audioEngine.recordLiveNote(lane, midiNote, vel)) onChange();
        }
      },
      (msg) => showToast(msg)
    );
    btn.classList.toggle('active', ok);
  });

  // BPM + Tap Tempo
  const applyBpm = (next: number) => {
    state.bpm = Math.max(40, Math.min(240, next));
    const inp = document.getElementById('input-bpm') as HTMLInputElement | null;
    if (inp) inp.value = String(state.bpm);
    audioEngine.syncMasterFX();
    updateTempoFeelUI();
    onChange();
  };

  document.getElementById('input-bpm')?.addEventListener('change', (e) => {
    applyBpm(Number((e.target as HTMLInputElement).value) || 108);
  });
  document.getElementById('btn-bpm-down')?.addEventListener('click', (e) => applyBpm(state.bpm - (e.shiftKey ? 10 : 2)));
  document.getElementById('btn-bpm-up')?.addEventListener('click', (e) => applyBpm(state.bpm + (e.shiftKey ? 10 : 2)));
  document.getElementById('btn-tap-tempo')?.addEventListener('click', () => {
    const now = performance.now();
    if (tapTimes.length && now - tapTimes[tapTimes.length - 1] > 2200) tapTimes = [];
    tapTimes.push(now);
    if (tapTimes.length >= 2) {
      const recent = tapTimes.slice(-5);
      const avgMs = (recent[recent.length - 1] - recent[0]) / (recent.length - 1);
      applyBpm(Math.round(60000 / Math.max(250, avgMs)));
    }
  });

  document.getElementById('input-swing')?.addEventListener('input', (e) => {
    state.swing = Number((e.target as HTMLInputElement).value);
    const d = document.getElementById('val-swing-drawer');
    if (d) d.textContent = `${state.swing}%`;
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
    if (undo()) { audioEngine.syncAllChannelStrips(); audioEngine.syncMasterFX(); onChange(); showToast('Undid last change.'); }
  });
  document.getElementById('btn-redo')?.addEventListener('click', () => {
    if (redo()) { audioEngine.syncAllChannelStrips(); audioEngine.syncMasterFX(); onChange(); showToast('Redid change.'); }
  });

  const menuBtn = document.getElementById('btn-file-menu');
  const menu = document.getElementById('file-menu');
  menuBtn?.addEventListener('click', (e) => {
    e.stopPropagation();
    if (!menu) return;
    if (isFileMenuOpen()) closeFileMenu();
    else openFileMenu();
  });
  menuBtn?.addEventListener('keydown', (e) => {
    if (!menu) return;
    if (e.key === 'ArrowDown') {
      e.preventDefault();
      if (!isFileMenuOpen()) openFileMenu();
      menu.querySelector<HTMLButtonElement>('.dropdown-item')?.focus();
    }
  });
  menu?.addEventListener('keydown', (e) => {
    const items = Array.from(menu.querySelectorAll<HTMLButtonElement>('.dropdown-item'));
    if (!items.length) return;
    const idx = items.indexOf(document.activeElement as HTMLButtonElement);
    if (e.key === 'ArrowDown') {
      e.preventDefault();
      items[(idx + 1) % items.length]?.focus();
    } else if (e.key === 'ArrowUp') {
      e.preventDefault();
      items[(idx - 1 + items.length) % items.length]?.focus();
    } else if (e.key === 'Escape') {
      e.preventDefault();
      closeFileMenu();
      menuBtn?.focus();
    }
  });
  document.addEventListener('pointerdown', (e) => {
    if (!isFileMenuOpen() || !menu) return;
    if (!menu.contains(e.target as Node) && !menuBtn?.contains(e.target as Node)) closeFileMenu();
  });
  window.addEventListener('cadence:close-menus', (e) => {
    const detail = (e as CustomEvent<{ source?: string }>).detail;
    if (detail?.source !== 'file-menu') closeFileMenu();
  });

  document.getElementById('btn-export-wav')?.addEventListener('click', async () => {
    closeFileMenu();
    showToast(`Rendering ${state.totalBars}-bar WAV mixdown…`);
    try {
      await downloadWAV(state);
      showToast('Exported WAV mixdown!');
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'WAV export failed.', true);
    }
  });

  document.getElementById('btn-export-stems')?.addEventListener('click', async () => {
    closeFileMenu();
    const tracks = getAllTracks(state);
    const anySolo = tracks.some((t) => t.solo);
    const audible = tracks.filter((t) => (anySolo ? t.solo : !t.muted));
    if (!audible.length) { showToast('No unmuted tracks to export.', true); return; }
    showToast(`Rendering ${audible.length} WAV stem(s)…`);
    try {
      for (const tr of audible) {
        await downloadStemWAV(state, getTrackKey(tr));
      }
      showToast(`Exported ${audible.length} WAV stem(s)!`);
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Stem export failed.', true);
    }
  });

  document.getElementById('btn-export-midi')?.addEventListener('click', () => {
    downloadMIDI(state);
    closeFileMenu();
    showToast(`Downloaded MIDI (${state.totalBars} bars, meters/keys/tempos/lyrics).`);
  });

  document.getElementById('btn-export-musicxml')?.addEventListener('click', () => {
    downloadMusicXml(state);
    closeFileMenu();
    showToast('Exported MusicXML (.musicxml)!');
  });

  document.getElementById('btn-print-score')?.addEventListener('click', () => {
    closeFileMenu();
    openPrintableScore(state);
  });

  document.getElementById('btn-export-svg')?.addEventListener('click', () => {
    downloadScoreSVG(state);
    closeFileMenu();
    showToast('Downloaded SVG score.');
  });

  document.getElementById('btn-export-json')?.addEventListener('click', () => {
    downloadJSON(state);
    closeFileMenu();
    showToast('Saved full project backup (.json).');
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
      const lower = file.name.toLowerCase();
      let validated;
      if (lower.endsWith('.mid') || lower.endsWith('.midi')) {
        const buf = new Uint8Array(await file.arrayBuffer());
        validated = parseMidiBytes(buf);
      } else if (lower.endsWith('.musicxml') || lower.endsWith('.xml')) {
        validated = parseMusicXml(await file.text());
      } else {
        validated = validateProjectJSON(await file.text());
      }
      saveSnapshot();
      applySerializedProject(validated);
      repairAllPitchedBars(state, { fillGapsWithRests: true });
      setActiveCloudTrack(null);
      audioEngine.syncAllLaneReverbs();
      onChange();
      showToast(`Imported ${file.name} (${state.totalBars} bars).`);
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Could not import that file.', true);
    } finally {
      fileInput.value = '';
    }
  });

  document.getElementById('btn-menu-reset')?.addEventListener('click', () => {
    loadBlueprintIntoState('bright', true);
    closeFileMenu();
    onChange();
    showToast('Reset to starter 4-bar song (Undo restores).');
  });
}
