import './styles/main.css';

import { audioEngine } from './audio/engine';
import { markCloudTrackDirty } from './core/cloudTracks';
import { KEYBOARD_NOTE_MAP } from './core/constants';
import { getBarStartTick, getTimeSigStepCount, getBarTimeSig } from './core/meter';
import {
  clearSelection,
  getPointerTool,
  getSelectedNotes,
  pruneSelection,
  selectedNoteIds,
  setPointerTool,
  setSelection,
  type PointerTool,
} from './core/selection';
import {
  addBars,
  addExtraTrack,
  applyEuclideanDrumRow,
  buildFullSongArrangement,
  changeProjectKey,
  clearBar,
  clearRhythmBar,
  copyBar,
  copyNotes,
  cutNotes,
  deleteBarAt,
  deleteNotesByIds,
  duplicateBarRange,
  duplicateNotes,
  generateBar4Fill,
  getPitchedTrackById,
  getTotalBars,
  harmonizeSelectedNotes,
  hasNoteClipboard,
  humanizeTrackNotes,
  insertBarAt,
  legatoTrackNotes,
  loadBlueprintIntoState,
  moveSelectedNotes,
  pasteBar,
  pasteNotes,
  persistToLocalStorage,
  quantizeTrackNotes,
  redo,
  removeLastBars,
  removeSectionAtBar,
  restoreFromLocalStorage,
  scaleSelectedRhythm,
  scaleSnapTrackNotes,
  setLoopRange,
  setNoteAccidental,
  setNoteDuration,
  setNoteOrnament,
  setNoteVoice,
  setSectionAtBar,
  shiftTrackOctave,
  state,
  toggleEnharmonicSpelling,
  toggleNoteArticulation,
  toggleNoteDot,
  toggleNoteSlur,
  toggleNoteTie,
  toggleNoteTriplet,
  transposeProject,
  undo,
} from './core/state';
import type { AccidentalType, AppMode, ArticulationType, DrumKitId, OrnamentType } from './core/types';
import { bindMixerAddTrackButton, renderMixerView, updateMixerMeters } from './renderers/mixer';
import { renderPianoRoll, updatePianoRollPlayhead } from './renderers/pianoRoll';
import {
  bindScoreInteractions,
  getShowNoteNames,
  renderScoreSVG,
  toggleNoteNames,
  updateScorePlayhead,
} from './renderers/scoreSvg';
import { bindSoundLabEvents, getMiniPianoBaseMidi, highlightMiniPianoKey, syncSoundLabUI } from './renderers/soundLab';
import { bindDrumSynthBar, highlightPlayingStep, renderStepGrid, syncDrumSynthBar } from './renderers/stepGrid';
import { drawPeakMeter, drawSoundLabMeters } from './renderers/visualizers';
import { initCustomSelects } from './ui/customSelect';
import { bindBottomDrawerResize } from './ui/drawerResize';
import { bindGuideUI, closeHelpModal, isHelpModalOpen, markGuideStep } from './ui/guide';
import {
  bindInspectorEvents,
  populateGroupedKeyOptions,
  renderChordTrack,
  renderInspector,
  renderLaneHeaders,
  renderSectionStrip,
  renderStudyButtons,
} from './ui/inspector';
import { showToast } from './ui/toast';
import {
  bindTrackLibraryEvents,
  closeTrackLibraryModal,
  isTrackLibraryOpen,
  quickSaveActiveTrack,
  updateLibraryButtonUI,
} from './ui/trackLibrary';
import {
  bindTransportEvents,
  closeFileMenu,
  closeMetaModal,
  closeMeterModal,
  isFileMenuOpen,
  updatePlayButtonUI,
  updateTempoFeelUI,
  updateTimeSigButtonUI,
  updateUndoButtons,
} from './ui/transport';

function syncModeView(mode: AppMode): void {
  state.mode = mode;
  document.querySelectorAll<HTMLButtonElement>('.mode-tab').forEach((b) => {
    const active = b.dataset.mode === mode;
    b.className = `mode-tab px-3.5 py-1.5 text-[12.5px] font-semibold rounded-[3px] cursor-pointer ${
      active ? 'bg-[#E8E4DA] text-[#141517]' : 'text-[#A6A196] hover:text-[#E8E4DA]'
    }`;
  });
  document.getElementById('stage-score')?.classList.toggle('hidden', mode === 'soundlab' || mode === 'mixer');
  const sl = document.getElementById('stage-soundlab');
  sl?.classList.toggle('hidden', mode !== 'soundlab');
  sl?.classList.toggle('flex', mode === 'soundlab');
  const mx = document.getElementById('stage-mixer');
  mx?.classList.toggle('hidden', mode !== 'mixer');
  mx?.classList.toggle('flex', mode === 'mixer');
  document.getElementById('decompose-bar')?.classList.toggle('hidden', mode !== 'decompose');
  if (mode === 'soundlab') syncSoundLabUI();
  if (mode === 'mixer') renderMixerView({ onChange: renderAll, onJumpToSoundLab: jumpToSoundLab });
  if (mode === 'decompose') renderStudyButtons();
}

function jumpToSoundLab(trackKey: string): void {
  state.soundLabLane = trackKey;
  syncModeView('soundlab');
}

function syncNoteNamesButton(): void {
  const btn = document.getElementById('btn-note-names');
  if (!btn) return;
  btn.classList.toggle('active', getShowNoteNames());
}

function syncEntryToolbarUI(): void {
  document.querySelectorAll<HTMLButtonElement>('.dur-btn').forEach((x) => {
    x.classList.toggle('active', Number(x.dataset.dur) === state.drawDuration);
  });
  document.getElementById('btn-entry-dot')?.classList.toggle('active', state.entryDotted);
  document.getElementById('btn-entry-triplet')?.classList.toggle('active', state.entryTriplet);
  document.getElementById('btn-entry-rest')?.classList.toggle('active', state.entryRest);
  document.getElementById('btn-count-in')?.classList.toggle('active', state.countIn);

  const cpBtn = document.getElementById('btn-concert-pitch');
  if (cpBtn) {
    cpBtn.classList.toggle('active', state.concertPitch);
    cpBtn.textContent = state.concertPitch ? 'Concert' : 'Transp.';
  }

  document.querySelectorAll<HTMLButtonElement>('.acc-btn').forEach((b) => {
    b.classList.toggle('active', b.dataset.acc === state.entryAccidental);
  });
  document.querySelectorAll<HTMLButtonElement>('.art-btn').forEach((b) => {
    b.classList.toggle('active', b.dataset.art === state.entryArticulation);
  });
  document.querySelectorAll<HTMLButtonElement>('.voice-btn').forEach((b) => {
    b.classList.toggle('active', Number(b.dataset.voice) === state.entryVoice);
  });
}

function syncToolButtons(): void {
  const cur = getPointerTool();
  document.querySelectorAll<HTMLButtonElement>('.tool-btn').forEach((b) => {
    const active = b.dataset.tool === cur;
    b.className = `tool-btn px-2.5 py-1 text-[12px] font-semibold rounded-[3px] cursor-pointer ${
      active ? 'bg-[#E8E4DA] text-[#141517]' : 'text-[#A6A196] hover:text-[#E8E4DA]'
    }`;
  });
}

function syncArrangementUI(): void {
  const total = getTotalBars(state);
  const count = document.getElementById('arr-bar-count');
  if (count) count.textContent = `${total} Bar${total === 1 ? '' : 's'}`;
  const loopBtn = document.getElementById('btn-loop-toggle');
  if (loopBtn) {
    loopBtn.classList.toggle('active', state.loopEnabled);
    loopBtn.textContent = `Loop: ${state.loopEnabled ? 'ON' : 'OFF'}`;
  }
  const ls = document.getElementById('input-loop-start') as HTMLInputElement | null;
  const le = document.getElementById('input-loop-end') as HTMLInputElement | null;
  if (ls) { ls.max = String(total); ls.value = String(state.loopStartBar + 1); }
  if (le) { le.max = String(total); le.value = String(state.loopEndBar + 1); }
}

function syncSelectionUI(): void {
  const count = selectedNoteIds.size;
  const hasSel = count > 0;
  document.getElementById('score-info-strip')?.classList.toggle('hidden', hasSel);
  document.getElementById('selection-bar')?.classList.toggle('hidden', !hasSel);
  const lbl = document.getElementById('selection-count-label');
  if (lbl) lbl.textContent = `${count} note${count === 1 ? '' : 's'} selected`;
  const prSel = document.getElementById('pr-selection-controls');
  prSel?.classList.toggle('hidden', !hasSel);
  prSel?.classList.toggle('flex', hasSel);
  const prC = document.getElementById('pr-selection-count');
  if (prC) prC.textContent = `${count} sel`;
}

function selectAllActiveNotes(): void {
  const targetId = state.drawerTab === 'pr' ? state.activePrLane : 'melody';
  const track = getPitchedTrackById(targetId);
  if (!track.notes.length) {
    showToast(`No notes in ${track.name} yet.`);
    return;
  }
  setSelection(track.notes.map((n) => n.id));
  renderAll();
  showToast(`Selected ${track.notes.length} ${track.name} notes.`);
}

function runSelectionAction(action: string, fine = false): void {
  if (!selectedNoteIds.size) return;
  if (action === 'clear') { clearSelection(); renderAll(); return; }
  if (action === 'delete') {
    const removed = deleteNotesByIds(selectedNoteIds);
    clearSelection();
    if (removed > 0) { markGuideStep('edit'); renderAll(); showToast(`Deleted ${removed} note${removed === 1 ? '' : 's'}.`); }
    return;
  }
  if (action === 'copy') {
    const n = copyNotes(selectedNoteIds);
    showToast(`Copied ${n} note${n === 1 ? '' : 's'}.`);
    return;
  }
  if (action === 'cut') {
    const n = cutNotes(selectedNoteIds);
    clearSelection();
    renderAll();
    showToast(`Cut ${n} note${n === 1 ? '' : 's'}.`);
    return;
  }
  if (action === 'dup') {
    const newIds = duplicateNotes(selectedNoteIds);
    setSelection(newIds);
    renderAll();
    showToast(`Duplicated ${newIds.length} note${newIds.length === 1 ? '' : 's'}.`);
    return;
  }
  if (action === 'harm3') {
    const newIds = harmonizeSelectedNotes(selectedNoteIds, 2);
    renderAll();
    showToast(`Harmonized +3rd (${newIds.length} notes).`);
    return;
  }
  if (action === 'rhy2') {
    scaleSelectedRhythm(selectedNoteIds, 2);
    renderAll();
    showToast('Doubled rhythm (augmentation).');
    return;
  }
  if (action === 'rhyHalf') {
    scaleSelectedRhythm(selectedNoteIds, 0.5);
    renderAll();
    showToast('Halved rhythm (diminution).');
    return;
  }
  if (action === 'up' || action === 'down') {
    const dir = action === 'up' ? 1 : -1;
    moveSelectedNotes(selectedNoteIds, fine ? { deltaSemitones: dir } : { deltaScaleSteps: dir });
    const first = getSelectedNotes().find((i) => i.role !== 'rhythm' && !i.note.isRest);
    if (first) audioEngine.auditionNote(first.trackId, first.note.pitchMidi, 0.24, 0.78);
  } else if (action === 'left') {
    moveSelectedNotes(selectedNoteIds, { deltaTicks: fine ? -60 : -240 });
  } else if (action === 'right') {
    moveSelectedNotes(selectedNoteIds, { deltaTicks: fine ? 60 : 240 });
  }
  markGuideStep('edit');
  renderAll();
}

function renderAll(): void {
  pruneSelection();
  const bpmInp = document.getElementById('input-bpm') as HTMLInputElement | null;
  if (bpmInp) bpmInp.value = String(state.bpm);
  updateTempoFeelUI();
  updateTimeSigButtonUI();
  const keySel = document.getElementById('select-key') as HTMLSelectElement | null;
  if (keySel) keySel.value = state.keyMode;
  const swingInp = document.getElementById('input-swing') as HTMLInputElement | null;
  if (swingInp) swingInp.value = String(state.swing);
  const swingDrawer = document.getElementById('val-swing-drawer');
  if (swingDrawer) swingDrawer.textContent = `${state.swing}%`;

  syncArrangementUI();
  syncEntryToolbarUI();
  syncToolButtons();
  syncNoteNamesButton();
  syncSelectionUI();
  renderStudyButtons();
  renderSectionStrip(renderAll);
  renderChordTrack(renderAll);
  renderLaneHeaders(renderAll);
  renderScoreSVG();
  renderInspector(renderAll);
  renderStepGrid(renderAll);
  syncDrumSynthBar();
  renderPianoRoll(renderAll);
  syncSoundLabUI();
  if (state.mode === 'mixer') {
    renderMixerView({ onChange: renderAll, onJumpToSoundLab: jumpToSoundLab });
  }
  updateUndoButtons();
  persistToLocalStorage();
  if (hasBootstrapped) {
    markCloudTrackDirty();
    updateLibraryButtonUI();
  }
}

let hasBootstrapped = false;

function bindGlobalControls(): void {
  // Populate grouped full key selector (all 12 keys x Major, Minor, Harmonic/Melodic Minor, Modes, Pentatonic, Blues)
  const keySel = document.getElementById('select-key') as HTMLSelectElement | null;
  if (keySel) populateGroupedKeyOptions(keySel, false);

  document.querySelectorAll<HTMLButtonElement>('.mode-tab').forEach((btn) =>
    btn.addEventListener('click', () => syncModeView(btn.dataset.mode as AppMode))
  );

  // Arrangement toolbar
  document.getElementById('btn-add-1bar')?.addEventListener('click', () => {
    const added = addBars(1);
    renderAll();
    showToast(added ? `Extended song to ${state.totalBars} bars!` : 'Max 64 bars reached.');
  });
  document.getElementById('btn-add-4bars')?.addEventListener('click', () => {
    const added = addBars(4);
    renderAll();
    showToast(added ? `Added ${added} bars (now ${state.totalBars} bars).` : 'Max 64 bars reached.');
  });
  document.getElementById('btn-insert-bar')?.addEventListener('click', () => {
    if (insertBarAt(state.selectedChordBar)) {
      renderAll();
      showToast(`Inserted bar at Bar ${state.selectedChordBar + 1}.`);
    } else showToast('Max 64 bars reached.', true);
  });
  document.getElementById('btn-del-bar')?.addEventListener('click', () => {
    if (deleteBarAt(state.selectedChordBar)) {
      renderAll();
      showToast(`Deleted bar (now ${state.totalBars} bars).`);
    } else showToast('Cannot delete the only bar.', true);
  });
  document.getElementById('btn-clear-bar')?.addEventListener('click', () => {
    clearBar(state.selectedChordBar);
    renderAll();
    showToast(`Cleared all notes in Bar ${state.selectedChordBar + 1}.`);
  });
  document.getElementById('btn-dup-4bars')?.addEventListener('click', () => {
    const total = getTotalBars(state);
    const start = Math.max(0, total - 4);
    const added = duplicateBarRange(start, total - 1);
    renderAll();
    showToast(added ? `Duplicated ${added} bars (now ${state.totalBars} bars).` : 'Max 64 bars reached.');
  });
  document.getElementById('btn-remove-bar')?.addEventListener('click', () => {
    const rm = removeLastBars(1);
    renderAll();
    if (rm) showToast(`Removed last bar (now ${state.totalBars} bars).`);
  });
  document.getElementById('btn-build-song')?.addEventListener('click', () => {
    buildFullSongArrangement();
    renderAll();
    showToast('Built a 16-bar Intro / Verse / Chorus / Bridge song!');
  });
  document.getElementById('btn-loop-toggle')?.addEventListener('click', () => {
    setLoopRange(state.loopStartBar, state.loopEndBar, !state.loopEnabled);
    renderAll();
    showToast(state.loopEnabled ? `Looping Bars ${state.loopStartBar + 1}–${state.loopEndBar + 1}` : 'Looping full song.');
  });
  document.getElementById('input-loop-start')?.addEventListener('change', (e) => {
    const v = Math.max(1, Number((e.target as HTMLInputElement).value) || 1) - 1;
    setLoopRange(v, Math.max(v, state.loopEndBar), state.loopEnabled);
    renderAll();
  });
  document.getElementById('input-loop-end')?.addEventListener('change', (e) => {
    const v = Math.max(1, Number((e.target as HTMLInputElement).value) || getTotalBars()) - 1;
    setLoopRange(Math.min(state.loopStartBar, v), v, state.loopEnabled);
    renderAll();
  });
  document.getElementById('select-section-tag')?.addEventListener('change', (e) => {
    const sel = e.target as HTMLSelectElement;
    if (!sel.value) return;
    if (sel.value === '__clear__') {
      removeSectionAtBar(state.selectedChordBar);
      showToast(`Removed tag from Bar ${state.selectedChordBar + 1}.`);
    } else {
      const [name, color] = sel.value.split('|');
      setSectionAtBar(state.selectedChordBar, name, color);
      showToast(`Tagged Bar ${state.selectedChordBar + 1} as "${name}".`);
    }
    sel.value = '';
    renderAll();
  });
  document.getElementById('btn-score-zoom-out')?.addEventListener('click', () => {
    state.scoreZoom = Math.max(110, state.scoreZoom - 24);
    renderAll();
  });
  document.getElementById('btn-score-zoom-in')?.addEventListener('click', () => {
    state.scoreZoom = Math.min(280, state.scoreZoom + 24);
    renderAll();
  });
  document.getElementById('btn-score-add-track')?.addEventListener('click', () => {
    const t = addExtraTrack('violin');
    if (!t) { showToast('Maximum 6 extra layers reached.', true); return; }
    audioEngine.syncAllChannelStrips();
    renderAll();
    showToast(`Added "${t.name}" (${t.sub})!`);
  });

  // Tool, Key, Concert/Transposing Controls
  document.querySelectorAll<HTMLButtonElement>('.tool-btn').forEach((btn) =>
    btn.addEventListener('click', () => { setPointerTool(btn.dataset.tool as PointerTool); syncToolButtons(); })
  );
  document.getElementById('btn-select-all')?.addEventListener('click', selectAllActiveNotes);
  document.querySelectorAll<HTMLButtonElement>('.sel-act-btn').forEach((btn) =>
    btn.addEventListener('click', (e) => { if (btn.dataset.selAct) runSelectionAction(btn.dataset.selAct, e.shiftKey || e.ctrlKey || e.metaKey); })
  );
  document.getElementById('select-key')?.addEventListener('change', (e) => {
    if (changeProjectKey((e.target as HTMLSelectElement).value)) {
      renderAll();
      showToast(`Changed key to ${state.keyMode}!`);
    }
  });
  document.getElementById('btn-transpose-up')?.addEventListener('click', () => { transposeProject(1); renderAll(); });
  document.getElementById('btn-transpose-down')?.addEventListener('click', () => { transposeProject(-1); renderAll(); });
  document.getElementById('btn-concert-pitch')?.addEventListener('click', () => {
    state.concertPitch = !state.concertPitch;
    renderAll();
    showToast(state.concertPitch ? 'Viewing Concert Pitch.' : 'Viewing Transposing Score.');
  });

  // Durations, Dot, Triplet, Rest
  document.querySelectorAll<HTMLButtonElement>('.dur-btn').forEach((b) =>
    b.addEventListener('click', () => {
      const dur = Number(b.dataset.dur);
      state.drawDuration = dur;
      if (selectedNoteIds.size > 0) setNoteDuration(selectedNoteIds, dur, state.entryDotted, state.entryTriplet);
      renderAll();
    })
  );
  document.getElementById('btn-entry-dot')?.addEventListener('click', () => {
    if (selectedNoteIds.size > 0) { toggleNoteDot(selectedNoteIds); renderAll(); }
    else { state.entryDotted = !state.entryDotted; syncEntryToolbarUI(); }
  });
  document.getElementById('btn-entry-triplet')?.addEventListener('click', () => {
    if (selectedNoteIds.size > 0) { toggleNoteTriplet(selectedNoteIds); renderAll(); }
    else { state.entryTriplet = !state.entryTriplet; syncEntryToolbarUI(); }
  });
  document.getElementById('btn-entry-rest')?.addEventListener('click', () => {
    state.entryRest = !state.entryRest;
    syncEntryToolbarUI();
    showToast(state.entryRest ? 'Rest entry ON — click staff to place rests.' : 'Rest entry OFF.');
  });

  // Accidentals & Enharmonic Respelling
  document.querySelectorAll<HTMLButtonElement>('.acc-btn').forEach((b) =>
    b.addEventListener('click', () => {
      const acc = b.dataset.acc as AccidentalType;
      state.entryAccidental = acc;
      if (selectedNoteIds.size > 0) {
        setNoteAccidental(selectedNoteIds, acc);
        renderAll();
        showToast(`Applied accidental: ${acc === 'auto' ? 'key auto' : acc}`);
      } else {
        syncEntryToolbarUI();
      }
    })
  );
  document.getElementById('btn-enharmonic')?.addEventListener('click', () => {
    if (selectedNoteIds.size > 0) {
      toggleEnharmonicSpelling(selectedNoteIds);
      renderAll();
      showToast('Respelled enharmonically (♯↔♭).');
    } else {
      showToast('Select notes to toggle enharmonic spelling.');
    }
  });

  // Articulations, Ornaments, Ties, Slurs, Voices, Count-in
  document.querySelectorAll<HTMLButtonElement>('.art-btn').forEach((b) =>
    b.addEventListener('click', () => {
      const art = b.dataset.art as ArticulationType;
      if (selectedNoteIds.size > 0) {
        toggleNoteArticulation(selectedNoteIds, art);
        renderAll();
      } else {
        state.entryArticulation = state.entryArticulation === art ? null : art;
        syncEntryToolbarUI();
      }
    })
  );
  document.querySelectorAll<HTMLButtonElement>('.orn-btn').forEach((b) =>
    b.addEventListener('click', () => {
      const orn = b.dataset.orn as OrnamentType;
      if (selectedNoteIds.size > 0) {
        setNoteOrnament(selectedNoteIds, orn);
        renderAll();
      } else {
        showToast('Select a note to add an ornament.');
      }
    })
  );
  document.getElementById('btn-toggle-tie')?.addEventListener('click', () => {
    if (selectedNoteIds.size > 0) { toggleNoteTie(selectedNoteIds); renderAll(); showToast('Toggled tie.'); }
    else showToast('Select notes to tie.');
  });
  document.getElementById('btn-toggle-slur')?.addEventListener('click', () => {
    if (selectedNoteIds.size > 0) { toggleNoteSlur(selectedNoteIds); renderAll(); showToast('Toggled slur.'); }
    else showToast('Select 1+ notes to slur.');
  });
  document.querySelectorAll<HTMLButtonElement>('.voice-btn').forEach((b) =>
    b.addEventListener('click', () => {
      const v = Number(b.dataset.voice) as 1 | 2;
      state.entryVoice = v;
      if (selectedNoteIds.size > 0) setNoteVoice(selectedNoteIds, v);
      renderAll();
    })
  );
  document.getElementById('btn-count-in')?.addEventListener('click', () => {
    state.countIn = !state.countIn;
    syncEntryToolbarUI();
    showToast(state.countIn ? '1-bar recording count-in ON.' : 'Count-in OFF.');
  });

  document.getElementById('btn-note-names')?.addEventListener('click', () => { toggleNoteNames(); syncNoteNamesButton(); });
  document.getElementById('btn-mentor-overlay')?.addEventListener('click', (e) => {
    state.mentorOverlay = !state.mentorOverlay;
    (e.currentTarget as HTMLButtonElement).classList.toggle('active', state.mentorOverlay);
    renderScoreSVG();
  });

  // Bottom Drawer Tabs
  const tabGrid = document.getElementById('drawer-tab-grid');
  const tabPr = document.getElementById('drawer-tab-pr');
  const setDrawerTab = (tab: 'grid' | 'pr') => {
    state.drawerTab = tab;
    const isGrid = tab === 'grid';
    document.getElementById('panel-grid')?.classList.toggle('hidden', !isGrid);
    document.getElementById('panel-pr')?.classList.toggle('hidden', isGrid);
    document.getElementById('bar-tabs')?.classList.toggle('hidden', !isGrid);
    document.getElementById('grid-extra-controls')?.classList.toggle('hidden', !isGrid);
    document.getElementById('euc-bar')?.classList.add('hidden');
    document.getElementById('drumsynth-bar')?.classList.add('hidden');
    document.getElementById('pr-lane-tabs')?.classList.toggle('hidden', isGrid);
    document.getElementById('pr-lane-tabs')?.classList.toggle('flex', !isGrid);
    document.getElementById('pr-extra-controls')?.classList.toggle('hidden', isGrid);
    document.getElementById('pr-extra-controls')?.classList.toggle('flex', !isGrid);
    if (tabGrid) tabGrid.className = `px-3.5 py-1.5 text-[12px] font-semibold rounded-[3px] cursor-pointer ${isGrid ? 'bg-[#E8E4DA] text-[#141517]' : 'text-[#A6A196] hover:text-[#E8E4DA]'}`;
    if (tabPr) tabPr.className = `px-3.5 py-1.5 text-[12px] font-semibold rounded-[3px] cursor-pointer ${!isGrid ? 'bg-[#E8E4DA] text-[#141517]' : 'text-[#A6A196] hover:text-[#E8E4DA]'}`;
    if (!isGrid) renderPianoRoll(renderAll);
    syncSelectionUI();
  };
  tabGrid?.addEventListener('click', () => setDrawerTab('grid'));
  tabPr?.addEventListener('click', () => setDrawerTab('pr'));

  // Drum Kit, Euclidean, Copy/Paste, Fill, Clear
  document.getElementById('select-drum-kit')?.addEventListener('change', (e) => {
    state.drumKit = (e.target as HTMLSelectElement).value as DrumKitId;
    renderAll();
    showToast(`Drum kit: ${state.drumKit.toUpperCase()}`);
  });
  document.getElementById('btn-toggle-euc')?.addEventListener('click', () => {
    document.getElementById('euc-bar')?.classList.toggle('hidden');
  });
  document.getElementById('btn-euc-apply')?.addEventListener('click', () => {
    const midi = Number((document.getElementById('euc-drum') as HTMLSelectElement).value);
    const hits = Number((document.getElementById('euc-hits') as HTMLInputElement).value);
    const steps = Number((document.getElementById('euc-steps') as HTMLInputElement).value);
    const rot = Number((document.getElementById('euc-rot') as HTMLInputElement).value);
    const placed = applyEuclideanDrumRow(midi, hits, steps, rot, state.activeBar);
    renderAll();
    showToast(`Applied Euclidean (${hits}/${steps}) → ${placed} hits per bar!`);
  });
  document.getElementById('btn-copy-bar')?.addEventListener('click', () => {
    const b = Math.max(0, state.activeBar);
    copyBar(b);
    showToast(`Copied Bar ${b + 1} (chords + notes + drums).`);
  });
  document.getElementById('btn-paste-bar')?.addEventListener('click', () => {
    const b = Math.max(0, state.activeBar);
    if (pasteBar(b)) { renderAll(); showToast(`Pasted into Bar ${b + 1}!`); }
    else showToast('Copy a bar first.', true);
  });
  document.getElementById('btn-gen-fill')?.addEventListener('click', () => {
    generateBar4Fill(state.activeBar >= 0 ? state.activeBar : getTotalBars() - 1);
    markGuideStep('edit');
    renderAll();
    showToast(`Added drum fill in Bar ${state.activeBar + 1}!`);
  });
  document.getElementById('btn-clear-drum-bar')?.addEventListener('click', () => {
    clearRhythmBar(state.activeBar);
    renderAll();
    showToast(state.activeBar < 0 ? 'Cleared all drums.' : `Cleared drums in Bar ${state.activeBar + 1}.`);
  });

  // Piano Roll Pro Controls
  document.getElementById('pr-snap')?.addEventListener('change', (e) => {
    state.prSnapTicks = Number((e.target as HTMLSelectElement).value) || 120;
    renderPianoRoll(renderAll);
  });
  document.getElementById('btn-pr-quantize')?.addEventListener('click', () => {
    const n = quantizeTrackNotes(state.activePrLane, state.prSnapTicks, selectedNoteIds.size ? selectedNoteIds : undefined);
    renderAll();
    showToast(`Quantized ${n} note${n === 1 ? '' : 's'}!`);
  });
  document.getElementById('btn-pr-humanize')?.addEventListener('click', () => {
    const n = humanizeTrackNotes(state.activePrLane, selectedNoteIds.size ? selectedNoteIds : undefined);
    renderAll();
    showToast(`Humanized velocity on ${n} note${n === 1 ? '' : 's'}.`);
  });
  document.getElementById('btn-pr-legato')?.addEventListener('click', () => {
    const n = legatoTrackNotes(state.activePrLane, selectedNoteIds.size ? selectedNoteIds : undefined);
    renderAll();
    showToast(`Applied legato across ${n} note${n === 1 ? '' : 's'}.`);
  });
  document.getElementById('btn-pr-scalesnap')?.addEventListener('click', () => {
    const n = scaleSnapTrackNotes(state.activePrLane, selectedNoteIds.size ? selectedNoteIds : undefined);
    renderAll();
    showToast(n ? `Snapped ${n} out-of-key note${n === 1 ? '' : 's'} into ${state.keyMode}.` : `Already locked to ${state.keyMode}!`);
  });
  document.getElementById('btn-pr-oct-down')?.addEventListener('click', () => {
    shiftTrackOctave(state.activePrLane, -1, selectedNoteIds.size ? selectedNoteIds : undefined);
    renderAll();
  });
  document.getElementById('btn-pr-oct-up')?.addEventListener('click', () => {
    shiftTrackOctave(state.activePrLane, 1, selectedNoteIds.size ? selectedNoteIds : undefined);
    renderAll();
  });
  document.getElementById('btn-pr-zoom-out')?.addEventListener('click', () => {
    state.prZoom = Math.max(160, state.prZoom - 40);
    renderPianoRoll(renderAll);
  });
  document.getElementById('btn-pr-zoom-in')?.addEventListener('click', () => {
    state.prZoom = Math.min(420, state.prZoom + 40);
    renderPianoRoll(renderAll);
  });

  // Global Shortcuts & Musical Typing / Live Recording
  window.addEventListener('keydown', (e) => {
    const targetEl = e.target as HTMLElement | null;
    const tag = targetEl?.tagName;
    if (tag === 'INPUT' || tag === 'SELECT' || tag === 'TEXTAREA') return;
    if (targetEl?.closest('.cs-wrap, .cs-menu')) return;

    if (e.code === 'Escape') {
      if (isHelpModalOpen()) { closeHelpModal(); return; }
      if (isTrackLibraryOpen()) { closeTrackLibraryModal(); return; }
      closeMeterModal();
      closeMetaModal();
      if (isFileMenuOpen()) { closeFileMenu(); return; }
      if (selectedNoteIds.size > 0) { clearSelection(); renderAll(); return; }
      if (audioEngine.isPlaying) { audioEngine.stop(); updatePlayButtonUI(false); }
      return;
    }
    if (e.code === 'Space') {
      if (isHelpModalOpen()) return;
      e.preventDefault();
      updatePlayButtonUI(audioEngine.toggle());
      return;
    }

    const mod = e.ctrlKey || e.metaKey;
    if (mod && e.key.toLowerCase() === 's') {
      e.preventDefault();
      void quickSaveActiveTrack(renderAll);
      return;
    }
    if (mod && e.key.toLowerCase() === 'a' && state.mode !== 'soundlab') {
      e.preventDefault(); selectAllActiveNotes(); return;
    }
    if (mod && e.key.toLowerCase() === 'z' && !e.shiftKey) {
      e.preventDefault();
      if (undo()) { audioEngine.syncAllChannelStrips(); audioEngine.syncMasterFX(); renderAll(); showToast('Undid last change.'); }
      return;
    }
    if (mod && (e.key.toLowerCase() === 'y' || (e.key.toLowerCase() === 'z' && e.shiftKey))) {
      e.preventDefault();
      if (redo()) { audioEngine.syncAllChannelStrips(); audioEngine.syncMasterFX(); renderAll(); showToast('Redid change.'); }
      return;
    }
    if (mod && e.key.toLowerCase() === 'c' && selectedNoteIds.size > 0) {
      e.preventDefault(); runSelectionAction('copy'); return;
    }
    if (mod && e.key.toLowerCase() === 'x' && selectedNoteIds.size > 0) {
      e.preventDefault(); runSelectionAction('cut'); return;
    }
    if (mod && e.key.toLowerCase() === 'v' && hasNoteClipboard()) {
      e.preventDefault();
      const targetTick = getBarStartTick(state.selectedChordBar, state);
      const created = pasteNotes(targetTick, state.drawerTab === 'pr' ? state.activePrLane : undefined);
      setSelection(created);
      renderAll();
      showToast(`Pasted ${created.length} note${created.length === 1 ? '' : 's'} at Bar ${state.selectedChordBar + 1}.`);
      return;
    }
    if (mod && e.key.toLowerCase() === 'd' && selectedNoteIds.size > 0) {
      e.preventDefault(); runSelectionAction('dup'); return;
    }

    if (selectedNoteIds.size > 0 && state.mode !== 'soundlab') {
      if (e.code === 'Delete' || e.code === 'Backspace') { e.preventDefault(); runSelectionAction('delete'); return; }
      if (e.code === 'ArrowUp') { e.preventDefault(); runSelectionAction('up', e.shiftKey || mod); return; }
      if (e.code === 'ArrowDown') { e.preventDefault(); runSelectionAction('down', e.shiftKey || mod); return; }
      if (e.code === 'ArrowLeft') { e.preventDefault(); runSelectionAction('left', e.shiftKey); return; }
      if (e.code === 'ArrowRight') { e.preventDefault(); runSelectionAction('right', e.shiftKey); return; }
    }

    // Notation shortcuts when not in Sound Lab
    if (!mod && !e.altKey && state.mode !== 'soundlab') {
      const durMap: Record<string, number> = { '1': 1920, '2': 960, '3': 480, '4': 240, '5': 120, '6': 60 };
      if (durMap[e.key]) {
        state.drawDuration = durMap[e.key];
        if (selectedNoteIds.size > 0) setNoteDuration(selectedNoteIds, state.drawDuration, state.entryDotted, state.entryTriplet);
        renderAll();
        return;
      }
      if (e.key === '.') {
        if (selectedNoteIds.size > 0) toggleNoteDot(selectedNoteIds);
        else state.entryDotted = !state.entryDotted;
        renderAll(); return;
      }
      if (e.key === '=') {
        if (selectedNoteIds.size > 0) setNoteAccidental(selectedNoteIds, '#');
        else state.entryAccidental = '#';
        renderAll(); return;
      }
      if (e.key === '-') {
        if (selectedNoteIds.size > 0) setNoteAccidental(selectedNoteIds, 'b');
        else state.entryAccidental = 'b';
        renderAll(); return;
      }
      if (e.key.toLowerCase() === 'n') {
        if (selectedNoteIds.size > 0) setNoteAccidental(selectedNoteIds, 'n');
        else state.entryAccidental = 'n';
        renderAll(); return;
      }
      if (e.key.toLowerCase() === 'r') {
        state.entryRest = !state.entryRest; syncEntryToolbarUI(); return;
      }
      if (e.key.toLowerCase() === 'i' && selectedNoteIds.size > 0) {
        toggleNoteTie(selectedNoteIds); renderAll(); return;
      }
      if (e.key.toLowerCase() === 't' && !e.repeat && !state.recording) {
        if (selectedNoteIds.size > 0) toggleNoteTriplet(selectedNoteIds);
        else state.entryTriplet = !state.entryTriplet;
        renderAll(); return;
      }
      if (e.key === '[') {
        state.selectedChordBar = Math.max(0, state.selectedChordBar - 1);
        if (state.activeBar >= 0) state.activeBar = state.selectedChordBar;
        renderAll(); return;
      }
      if (e.key === ']') {
        state.selectedChordBar = Math.min(getTotalBars(state) - 1, state.selectedChordBar + 1);
        if (state.activeBar >= 0) state.activeBar = state.selectedChordBar;
        renderAll(); return;
      }
      if (e.shiftKey && e.key.toLowerCase() === 's' && selectedNoteIds.size > 0) {
        toggleNoteSlur(selectedNoteIds); renderAll(); return;
      }
    }

    if (!e.repeat && !mod && !e.altKey) {
      const midi = KEYBOARD_NOTE_MAP[e.key.toLowerCase()];
      if (midi !== undefined) {
        const lane = state.mode === 'soundlab' ? state.soundLabLane : state.drawerTab === 'pr' ? state.activePrLane : 'melody';
        const pitched = getMiniPianoBaseMidi(lane) + (midi - 60);
        audioEngine.auditionNote(lane, pitched, 0.45, 0.8);
        highlightMiniPianoKey(pitched, true);
        if (state.recording && audioEngine.isPlaying) {
          if (audioEngine.recordLiveNote(lane, pitched, 0.85)) renderAll();
        }
      }
    }
  });

  window.addEventListener('keyup', (e) => {
    const midi = KEYBOARD_NOTE_MAP[e.key.toLowerCase()];
    if (midi !== undefined) {
      const lane = state.mode === 'soundlab' ? state.soundLabLane : state.drawerTab === 'pr' ? state.activePrLane : 'melody';
      highlightMiniPianoKey(getMiniPianoBaseMidi(lane) + (midi - 60), false);
    }
  });
}

function animLoop(): void {
  window.requestAnimationFrame(animLoop);
  if (audioEngine.isPlaying) {
    const info = audioEngine.getPlayheadInfo();
    updateScorePlayhead(info.progress01, true);
    updatePianoRollPlayhead(info.progress01, state.drawerTab === 'pr');

    const lcdPos = document.getElementById('lcd-pos');
    if (lcdPos) lcdPos.textContent = `${info.bar}:${info.beat}.${info.sub}`;
    const barIdx = Math.max(0, info.bar - 1);
    const barSteps = getTimeSigStepCount(getBarTimeSig(barIdx, state));
    const localTick = Math.max(0, info.tick - getBarStartTick(barIdx, state));
    highlightPlayingStep(Math.floor(localTick / 120) % barSteps);
  }
  drawPeakMeter();
  if (state.mode === 'soundlab') drawSoundLabMeters();
  if (state.mode === 'mixer') updateMixerMeters();
}

// Bootstrap
if (!restoreFromLocalStorage()) {
  loadBlueprintIntoState('bright', false);
}

bindTransportEvents(renderAll);
bindScoreInteractions(renderAll);
bindInspectorEvents(renderAll);
bindSoundLabEvents({ onSynthChange: () => { persistToLocalStorage(); markCloudTrackDirty(); updateLibraryButtonUI(); }, onInstrumentChange: renderAll });
bindDrumSynthBar(() => { persistToLocalStorage(); markCloudTrackDirty(); updateLibraryButtonUI(); });
bindMixerAddTrackButton(renderAll);
bindBottomDrawerResize();
bindTrackLibraryEvents(renderAll);
bindGuideUI({
  onPlayToggle: () => updatePlayButtonUI(audioEngine.toggle()),
  onResetStarter: () => {
    loadBlueprintIntoState('bright', true);
    clearSelection();
    renderAll();
    showToast('Loaded the starter pop song!');
  },
});
bindGlobalControls();
initCustomSelects();
renderAll();
hasBootstrapped = true;
animLoop();
