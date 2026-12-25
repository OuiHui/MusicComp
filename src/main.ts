import './styles/main.css';

import { audioEngine } from './audio/engine';
import { KEYBOARD_NOTE_MAP } from './core/constants';
import {
  generateBar4Fill,
  loadBlueprintIntoState,
  persistToLocalStorage,
  redo,
  restoreFromLocalStorage,
  saveSnapshot,
  state,
  transposeProject,
  undo,
} from './core/state';
import type { AppMode, PitchedRole } from './core/types';
import { renderPianoRoll, updatePianoRollPlayhead } from './renderers/pianoRoll';
import { bindScoreInteractions, renderScoreSVG, updateScorePlayhead } from './renderers/scoreSvg';
import { bindSoundLabEvents, syncSoundLabUI } from './renderers/soundLab';
import { highlightPlayingStep, renderStepGrid } from './renderers/stepGrid';
import { drawPeakMeter, drawSoundLabMeters } from './renderers/visualizers';
import { bindInspectorEvents, renderChordTrack, renderInspector, renderLaneHeaders, renderStudyButtons } from './ui/inspector';
import { showToast } from './ui/toast';
import { bindTransportEvents, updatePlayButtonUI, updateUndoButtons } from './ui/transport';

function renderAll(): void {
  const bpmInp = document.getElementById('input-bpm') as HTMLInputElement | null;
  if (bpmInp) bpmInp.value = String(state.bpm);

  const keySel = document.getElementById('select-key') as HTMLSelectElement | null;
  if (keySel) keySel.value = state.keyMode;

  const swingInp = document.getElementById('input-swing') as HTMLInputElement | null;
  if (swingInp) swingInp.value = String(state.swing);

  const swingDrawer = document.getElementById('val-swing-drawer');
  if (swingDrawer) swingDrawer.textContent = `${state.swing}%`;

  const swingLcd = document.getElementById('lcd-swing');
  if (swingLcd) swingLcd.textContent = `${state.swing}%`;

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
  // Mode Switcher
  document.querySelectorAll<HTMLButtonElement>('.mode-tab').forEach((btn) =>
    btn.addEventListener('click', () => {
      state.mode = btn.dataset.mode as AppMode;
      document.querySelectorAll<HTMLButtonElement>('.mode-tab').forEach((b) => {
        const active = b.dataset.mode === state.mode;
        b.className = `mode-tab px-2.5 py-1 text-[11px] font-semibold tracking-wide rounded-[1px] cursor-pointer ${
          active ? 'bg-[#191816] text-[#FCFBF7]' : 'text-[#5C5850] hover:text-[#191816]'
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

  // Score Sub-Toolbar
  document.getElementById('select-key')?.addEventListener('change', (e) => {
    saveSnapshot();
    state.keyMode = (e.target as HTMLSelectElement).value;
    renderAll();
    showToast(`Key set to ${state.keyMode}. Use ↑/↓ to transpose notes.`);
  });

  document.getElementById('btn-transpose-up')?.addEventListener('click', () => {
    transposeProject(1);
    renderAll();
    showToast('Transposed all pitched notes +1 semitone.');
  });

  document.getElementById('btn-transpose-down')?.addEventListener('click', () => {
    transposeProject(-1);
    renderAll();
    showToast('Transposed all pitched notes −1 semitone.');
  });

  document.querySelectorAll<HTMLButtonElement>('.dur-btn').forEach((b) =>
    b.addEventListener('click', () => {
      state.drawDuration = Number(b.dataset.dur);
      document.querySelectorAll<HTMLButtonElement>('.dur-btn').forEach((x) =>
        x.classList.toggle('active', Number(x.dataset.dur) === state.drawDuration)
      );
    })
  );

  document.getElementById('btn-mentor-overlay')?.addEventListener('click', (e) => {
    state.mentorOverlay = !state.mentorOverlay;
    const btn = e.currentTarget as HTMLButtonElement;
    btn.classList.toggle('active', state.mentorOverlay);
    btn.textContent = `MENTOR OVERLAY: ${state.mentorOverlay ? 'ON' : 'OFF'}`;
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

    document.getElementById('pr-lane-tabs')?.classList.toggle('hidden', isGrid);
    document.getElementById('pr-lane-tabs')?.classList.toggle('flex', !isGrid);
    document.getElementById('pr-extra-controls')?.classList.toggle('hidden', isGrid);
    document.getElementById('pr-extra-controls')?.classList.toggle('flex', !isGrid);

    if (tabGrid) {
      tabGrid.className = `px-2.5 py-0.5 text-[10px] font-semibold tracking-wider rounded-[1px] cursor-pointer ${
        isGrid ? 'bg-[#191816] text-[#FCFBF7]' : 'text-[#5C5850] hover:text-[#191816]'
      }`;
    }
    if (tabPr) {
      tabPr.className = `px-2.5 py-0.5 text-[10px] font-semibold tracking-wider rounded-[1px] cursor-pointer ${
        !isGrid ? 'bg-[#191816] text-[#FCFBF7]' : 'text-[#5C5850] hover:text-[#191816]'
      }`;
    }
    if (!isGrid) renderPianoRoll(renderAll);
  };

  tabGrid?.addEventListener('click', () => setDrawerTab('grid'));
  tabPr?.addEventListener('click', () => setDrawerTab('pr'));

  // Bar Scope Tabs (Step Grid)
  document.querySelectorAll<HTMLButtonElement>('.bar-tab').forEach((b) =>
    b.addEventListener('click', () => {
      state.activeBar = Number(b.dataset.bar);
      if (state.activeBar >= 0) state.selectedChordBar = state.activeBar;
      renderAll();
    })
  );

  // Lane Scope Tabs (Piano Roll)
  document.querySelectorAll<HTMLButtonElement>('.pr-lane-btn').forEach((b) =>
    b.addEventListener('click', () => {
      state.activePrLane = b.dataset.prLane as PitchedRole;
      renderPianoRoll(renderAll);
    })
  );

  // Bar-4 Drum Fill
  document.getElementById('btn-gen-fill')?.addEventListener('click', () => {
    generateBar4Fill();
    renderAll();
    showToast('Generated Bar-4 snare/perc turnaround fill.');
  });

  // Global Keyboard Shortcuts & Musical Typing
  window.addEventListener('keydown', (e) => {
    const tag = (e.target as HTMLElement | null)?.tagName;
    if (tag === 'INPUT' || tag === 'SELECT' || tag === 'TEXTAREA') return;

    if (e.code === 'Space') {
      e.preventDefault();
      updatePlayButtonUI(audioEngine.toggle());
      return;
    }
    if (e.code === 'Escape' && audioEngine.isPlaying) {
      audioEngine.stop();
      updatePlayButtonUI(false);
      return;
    }
    if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'z' && !e.shiftKey) {
      e.preventDefault();
      if (undo()) {
        renderAll();
        showToast('Undid last edit.');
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
        showToast('Redid edit.');
      }
      return;
    }

    // Musical typing audition (ignore key repeat)
    if (!e.repeat && !e.ctrlKey && !e.metaKey && !e.altKey) {
      const midi = KEYBOARD_NOTE_MAP[e.key.toLowerCase()];
      if (midi !== undefined) {
        const lane = state.mode === 'soundlab' ? state.soundLabLane : state.drawerTab === 'pr' ? state.activePrLane : 'melody';
        const pitched = lane === 'bass' ? midi - 24 : midi;
        audioEngine.auditionNote(lane, pitched, 0.45, 0.8);
      }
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
bindGlobalControls();
renderAll();
animLoop();
