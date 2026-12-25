import './styles/main.css';

import { audioEngine } from './audio/engine';
import { KEYBOARD_NOTE_MAP } from './core/constants';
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
  changeProjectKey,
  clearRhythmBar,
  deleteNotesByIds,
  generateBar4Fill,
  loadBlueprintIntoState,
  moveSelectedNotes,
  persistToLocalStorage,
  redo,
  restoreFromLocalStorage,
  state,
  transposeProject,
  undo,
} from './core/state';
import type { AppMode, PitchedRole } from './core/types';
import { renderPianoRoll, updatePianoRollPlayhead } from './renderers/pianoRoll';
import {
  bindScoreInteractions,
  getShowNoteNames,
  renderScoreSVG,
  toggleNoteNames,
  updateScorePlayhead,
} from './renderers/scoreSvg';
import { bindSoundLabEvents, highlightMiniPianoKey, syncSoundLabUI } from './renderers/soundLab';
import { highlightPlayingStep, renderStepGrid } from './renderers/stepGrid';
import { drawPeakMeter, drawSoundLabMeters } from './renderers/visualizers';
import { bindGuideUI, closeHelpModal, isHelpModalOpen, markGuideStep } from './ui/guide';
import { bindInspectorEvents, renderChordTrack, renderInspector, renderLaneHeaders, renderStudyButtons } from './ui/inspector';
import { showToast } from './ui/toast';
import {
  bindTransportEvents,
  closeFileMenu,
  updatePlayButtonUI,
  updateTempoFeelUI,
  updateUndoButtons,
} from './ui/transport';

function syncNoteNamesButton(): void {
  const btn = document.getElementById('btn-note-names');
  if (!btn) return;
  const on = getShowNoteNames();
  btn.classList.toggle('active', on);
  btn.textContent = `Labels: ${on ? 'ON' : 'OFF'}`;
}

function syncToolButtons(): void {
  const cur = getPointerTool();
  document.querySelectorAll<HTMLButtonElement>('.tool-btn').forEach((b) => {
    const active = b.dataset.tool === cur;
    b.className = `tool-btn px-2 py-0.5 text-[10.5px] font-semibold rounded-[2px] cursor-pointer ${
      active ? 'bg-[#E8E4DA] text-[#141517]' : 'text-[#A6A196] hover:text-[#E8E4DA]'
    }`;
  });
}

function syncSelectionUI(): void {
  const count = selectedNoteIds.size;
  const hasSel = count > 0;

  document.getElementById('score-info-strip')?.classList.toggle('hidden', hasSel);
  const selBar = document.getElementById('selection-bar');
  selBar?.classList.toggle('hidden', !hasSel);
  const countLbl = document.getElementById('selection-count-label');
  if (countLbl) countLbl.textContent = `${count} note${count === 1 ? '' : 's'} selected`;

  document.getElementById('pr-hint-text')?.classList.toggle('hidden', hasSel);
  const prSel = document.getElementById('pr-selection-controls');
  prSel?.classList.toggle('hidden', !hasSel);
  prSel?.classList.toggle('flex', hasSel);
  const prCount = document.getElementById('pr-selection-count');
  if (prCount) prCount.textContent = `${count} selected`;
}

function previewFirstSelectedPitched(): void {
  const firstPitched = getSelectedNotes().find((item) => item.role !== 'rhythm');
  if (firstPitched && firstPitched.role !== 'rhythm') {
    audioEngine.auditionNote(firstPitched.role, firstPitched.note.pitchMidi, 0.25, 0.78);
  }
}

function selectAllActiveNotes(): void {
  const lane: PitchedRole =
    state.drawerTab === 'pr'
      ? state.activePrLane
      : state.tracks.melody.notes.length
        ? 'melody'
        : state.tracks.harmony.notes.length
          ? 'harmony'
          : 'bass';
  const notes = state.tracks[lane].notes;
  if (!notes.length) {
    showToast(`No notes in ${lane} yet — click empty space to add some!`);
    return;
  }
  setSelection(notes.map((n) => n.id));
  renderAll();
  const label = lane.charAt(0).toUpperCase() + lane.slice(1);
  showToast(`Selected all ${notes.length} ${label} notes — drag them or use ↑ ↓ ← →.`);
}

function runSelectionAction(action: string, fine = false): void {
  if (!selectedNoteIds.size) return;
  if (action === 'clear') {
    clearSelection();
    renderAll();
    return;
  }
  if (action === 'delete') {
    const removed = deleteNotesByIds(selectedNoteIds);
    clearSelection();
    if (removed > 0) {
      markGuideStep('edit');
      renderAll();
      showToast(`Deleted ${removed} note${removed === 1 ? '' : 's'} (Ctrl+Z to undo).`);
    }
    return;
  }
  if (action === 'up') {
    moveSelectedNotes(selectedNoteIds, fine ? { deltaSemitones: 1 } : { deltaScaleSteps: 1 });
    previewFirstSelectedPitched();
    markGuideStep('edit');
    renderAll();
    return;
  }
  if (action === 'down') {
    moveSelectedNotes(selectedNoteIds, fine ? { deltaSemitones: -1 } : { deltaScaleSteps: -1 });
    previewFirstSelectedPitched();
    markGuideStep('edit');
    renderAll();
    return;
  }
  if (action === 'left') {
    moveSelectedNotes(selectedNoteIds, { deltaTicks: fine ? -120 : -240 });
    markGuideStep('edit');
    renderAll();
    return;
  }
  if (action === 'right') {
    moveSelectedNotes(selectedNoteIds, { deltaTicks: fine ? 120 : 240 });
    markGuideStep('edit');
    renderAll();
  }
}

function renderAll(): void {
  pruneSelection();

  const bpmInp = document.getElementById('input-bpm') as HTMLInputElement | null;
  if (bpmInp) bpmInp.value = String(state.bpm);
  updateTempoFeelUI();

  const keySel = document.getElementById('select-key') as HTMLSelectElement | null;
  if (keySel) keySel.value = state.keyMode;

  const swingInp = document.getElementById('input-swing') as HTMLInputElement | null;
  if (swingInp) swingInp.value = String(state.swing);

  const swingDrawer = document.getElementById('val-swing-drawer');
  if (swingDrawer) swingDrawer.textContent = `${state.swing}%`;

  const swingLcd = document.getElementById('lcd-swing');
  if (swingLcd) swingLcd.textContent = `${state.swing}%`;

  syncToolButtons();
  syncNoteNamesButton();
  syncSelectionUI();
  renderStudyButtons();
  renderChordTrack(renderAll);
  renderLaneHeaders();
  renderScoreSVG();
  renderInspector(renderAll);
  renderStepGrid(renderAll);
  renderPianoRoll(renderAll);
  syncSoundLabUI();
  updateUndoButtons();
  persistToLocalStorage();
}

function bindGlobalControls(): void {
  // Mode Switcher (Compose / Sounds / Learn)
  document.querySelectorAll<HTMLButtonElement>('.mode-tab').forEach((btn) =>
    btn.addEventListener('click', () => {
      state.mode = btn.dataset.mode as AppMode;
      document.querySelectorAll<HTMLButtonElement>('.mode-tab').forEach((b) => {
        const active = b.dataset.mode === state.mode;
        b.className = `mode-tab px-3 py-1 text-[11px] font-semibold rounded-[2px] cursor-pointer ${
          active ? 'bg-[#E8E4DA] text-[#141517]' : 'text-[#A6A196] hover:text-[#E8E4DA]'
        }`;
      });
      document.getElementById('stage-score')?.classList.toggle('hidden', state.mode === 'soundlab');
      const sl = document.getElementById('stage-soundlab');
      sl?.classList.toggle('hidden', state.mode !== 'soundlab');
      sl?.classList.toggle('flex', state.mode === 'soundlab');
      document.getElementById('decompose-bar')?.classList.toggle('hidden', state.mode !== 'decompose');
      if (state.mode === 'soundlab') syncSoundLabUI();
      if (state.mode === 'decompose') renderStudyButtons();
    })
  );

  // Pointer Tool Switch (Draw vs Select)
  document.querySelectorAll<HTMLButtonElement>('.tool-btn').forEach((btn) =>
    btn.addEventListener('click', () => {
      setPointerTool(btn.dataset.tool as PointerTool);
      syncToolButtons();
      showToast(
        getPointerTool() === 'select'
          ? 'Select tool: drag a box across notes to pick multiple.'
          : 'Draw tool: click empty space to add, or drag notes to move.'
      );
    })
  );

  document.getElementById('btn-select-all')?.addEventListener('click', selectAllActiveNotes);

  // Selection Action Bar & Piano Roll Selection Controls
  document.querySelectorAll<HTMLButtonElement>('.sel-act-btn').forEach((btn) =>
    btn.addEventListener('click', (e) => {
      const act = btn.dataset.selAct;
      if (act) runSelectionAction(act, e.shiftKey);
    })
  );

  // Score Sub-Toolbar
  document.getElementById('select-key')?.addEventListener('change', (e) => {
    const nextKey = (e.target as HTMLSelectElement).value;
    if (changeProjectKey(nextKey)) {
      renderAll();
      showToast(`Changed key to ${state.keyMode} — chords & notes updated live! (Ctrl+Z to undo)`);
    }
  });

  document.getElementById('btn-transpose-up')?.addEventListener('click', () => {
    transposeProject(1);
    renderAll();
    showToast('Moved all notes higher by 1 step.');
  });

  document.getElementById('btn-transpose-down')?.addEventListener('click', () => {
    transposeProject(-1);
    renderAll();
    showToast('Moved all notes lower by 1 step.');
  });

  document.querySelectorAll<HTMLButtonElement>('.dur-btn').forEach((b) =>
    b.addEventListener('click', () => {
      state.drawDuration = Number(b.dataset.dur);
      document.querySelectorAll<HTMLButtonElement>('.dur-btn').forEach((x) =>
        x.classList.toggle('active', Number(x.dataset.dur) === state.drawDuration)
      );
    })
  );

  document.getElementById('btn-note-names')?.addEventListener('click', () => {
    toggleNoteNames();
    syncNoteNamesButton();
  });

  document.getElementById('btn-mentor-overlay')?.addEventListener('click', (e) => {
    state.mentorOverlay = !state.mentorOverlay;
    const btn = e.currentTarget as HTMLButtonElement;
    btn.classList.toggle('active', state.mentorOverlay);
    btn.textContent = `Color Hints: ${state.mentorOverlay ? 'ON' : 'OFF'}`;
    renderScoreSVG();
  });

  // Bottom Drawer Tabs (Drum Beats / Piano Roll)
  const tabGrid = document.getElementById('drawer-tab-grid');
  const tabPr = document.getElementById('drawer-tab-pr');
  const setDrawerTab = (tab: 'grid' | 'pr') => {
    state.drawerTab = tab;
    const isGrid = tab === 'grid';
    document.getElementById('panel-grid')?.classList.toggle('hidden', !isGrid);
    document.getElementById('panel-pr')?.classList.toggle('hidden', isGrid);
    document.getElementById('bar-tabs')?.classList.toggle('hidden', !isGrid);
    document.getElementById('grid-extra-controls')?.classList.toggle('hidden', !isGrid);

    document.getElementById('pr-lane-tabs')?.classList.toggle('hidden', isGrid);
    document.getElementById('pr-lane-tabs')?.classList.toggle('flex', !isGrid);
    document.getElementById('pr-extra-controls')?.classList.toggle('hidden', isGrid);
    document.getElementById('pr-extra-controls')?.classList.toggle('flex', !isGrid);

    if (tabGrid) {
      tabGrid.className = `px-2.5 py-0.5 text-[10.5px] font-semibold rounded-[2px] cursor-pointer ${
        isGrid ? 'bg-[#E8E4DA] text-[#141517]' : 'text-[#A6A196] hover:text-[#E8E4DA]'
      }`;
    }
    if (tabPr) {
      tabPr.className = `px-2.5 py-0.5 text-[10.5px] font-semibold rounded-[2px] cursor-pointer ${
        !isGrid ? 'bg-[#E8E4DA] text-[#141517]' : 'text-[#A6A196] hover:text-[#E8E4DA]'
      }`;
    }
    if (!isGrid) renderPianoRoll(renderAll);
    syncSelectionUI();
  };

  tabGrid?.addEventListener('click', () => setDrawerTab('grid'));
  tabPr?.addEventListener('click', () => setDrawerTab('pr'));

  // Bar Scope Tabs (Drum Beats)
  document.querySelectorAll<HTMLButtonElement>('.bar-tab').forEach((b) =>
    b.addEventListener('click', () => {
      state.activeBar = Number(b.dataset.bar);
      if (state.activeBar >= 0) state.selectedChordBar = state.activeBar;
      renderAll();
    })
  );

  // Track Selector Tabs (Piano Roll)
  document.querySelectorAll<HTMLButtonElement>('.pr-lane-btn').forEach((b) =>
    b.addEventListener('click', () => {
      state.activePrLane = b.dataset.prLane as PitchedRole;
      renderPianoRoll(renderAll);
    })
  );

  // Drum Fill & Clear Bar
  document.getElementById('btn-gen-fill')?.addEventListener('click', () => {
    generateBar4Fill();
    markGuideStep('edit');
    renderAll();
    showToast('Added a drum fill at the end of Bar 4!');
  });

  document.getElementById('btn-clear-drum-bar')?.addEventListener('click', () => {
    const label = state.activeBar < 0 ? 'all 4 bars' : `Bar ${state.activeBar + 1}`;
    clearRhythmBar(state.activeBar);
    renderAll();
    showToast(`Cleared drums in ${label} (click Undo to bring them back).`);
  });

  // Global Keyboard Shortcuts & Musical Typing
  window.addEventListener('keydown', (e) => {
    const tag = (e.target as HTMLElement | null)?.tagName;
    if (tag === 'INPUT' || tag === 'SELECT' || tag === 'TEXTAREA') return;

    if (e.code === 'Escape') {
      if (isHelpModalOpen()) {
        closeHelpModal();
        return;
      }
      const fileMenu = document.getElementById('file-menu');
      if (fileMenu && !fileMenu.classList.contains('hidden')) {
        closeFileMenu();
        return;
      }
      if (selectedNoteIds.size > 0) {
        clearSelection();
        renderAll();
        return;
      }
      if (audioEngine.isPlaying) {
        audioEngine.stop();
        updatePlayButtonUI(false);
      }
      return;
    }

    if (e.code === 'Space') {
      if (isHelpModalOpen()) return;
      e.preventDefault();
      updatePlayButtonUI(audioEngine.toggle());
      return;
    }
    if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'a') {
      if (state.mode !== 'soundlab') {
        e.preventDefault();
        selectAllActiveNotes();
      }
      return;
    }
    if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'z' && !e.shiftKey) {
      e.preventDefault();
      if (undo()) {
        renderAll();
        showToast('Undid last change.');
      }
      return;
    }
    if (
      (e.ctrlKey || e.metaKey) &&
      (e.key.toLowerCase() === 'y' || (e.key.toLowerCase() === 'z' && e.shiftKey))
    ) {
      e.preventDefault();
      if (redo()) {
        renderAll();
        showToast('Redid change.');
      }
      return;
    }

    // Selected-note nudge & delete shortcuts
    if (selectedNoteIds.size > 0 && state.mode !== 'soundlab') {
      if (e.code === 'Delete' || e.code === 'Backspace') {
        e.preventDefault();
        runSelectionAction('delete');
        return;
      }
      if (e.code === 'ArrowUp') {
        e.preventDefault();
        runSelectionAction('up', e.shiftKey);
        return;
      }
      if (e.code === 'ArrowDown') {
        e.preventDefault();
        runSelectionAction('down', e.shiftKey);
        return;
      }
      if (e.code === 'ArrowLeft') {
        e.preventDefault();
        runSelectionAction('left', e.shiftKey);
        return;
      }
      if (e.code === 'ArrowRight') {
        e.preventDefault();
        runSelectionAction('right', e.shiftKey);
        return;
      }
    }

    // Musical typing audition (ignore key repeat)
    if (!e.repeat && !e.ctrlKey && !e.metaKey && !e.altKey) {
      const midi = KEYBOARD_NOTE_MAP[e.key.toLowerCase()];
      if (midi !== undefined) {
        const lane = state.mode === 'soundlab' ? state.soundLabLane : state.drawerTab === 'pr' ? state.activePrLane : 'melody';
        const pitched = lane === 'bass' ? midi - 24 : midi;
        audioEngine.auditionNote(lane, pitched, 0.45, 0.8);
        highlightMiniPianoKey(pitched, true);
      }
    }
  });

  window.addEventListener('keyup', (e) => {
    const midi = KEYBOARD_NOTE_MAP[e.key.toLowerCase()];
    if (midi !== undefined) {
      const lane = state.mode === 'soundlab' ? state.soundLabLane : state.drawerTab === 'pr' ? state.activePrLane : 'melody';
      const pitched = lane === 'bass' ? midi - 24 : midi;
      highlightMiniPianoKey(pitched, false);
    }
  });
}

function animLoop(): void {
  window.requestAnimationFrame(animLoop);

  if (audioEngine.isPlaying) {
    const prog = audioEngine.getPlayheadProgress();
    updateScorePlayhead(prog, true);
    updatePianoRollPlayhead(prog, state.drawerTab === 'pr');

    const step64 = Math.floor(prog * 64);
    const bar = Math.floor(step64 / 16) + 1;
    const beat = Math.floor((step64 % 16) / 4) + 1;
    const sub = (step64 % 4) + 1;
    const lcdPos = document.getElementById('lcd-pos');
    if (lcdPos) lcdPos.textContent = `${bar}:${beat}.${sub}`;
    highlightPlayingStep(step64 % 16);
  }

  drawPeakMeter();
  if (state.mode === 'soundlab') {
    drawSoundLabMeters();
  }
}

// Bootstrap
const restored = restoreFromLocalStorage();
if (!restored) {
  loadBlueprintIntoState('bright', false);
}

bindTransportEvents(renderAll);
bindScoreInteractions(renderAll);
bindInspectorEvents(renderAll);
bindSoundLabEvents(persistToLocalStorage);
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
renderAll();
animLoop();
