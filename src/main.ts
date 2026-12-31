import './styles/main.css';

import { audioEngine } from './audio/engine';
import { recordObservedChange, resetChangeObserver } from './core/changeLog';
import {
  getActiveCloudTrack,
  isCloudTrackDirty,
  setCloudBaselineSnapshot,
  syncCloudTrackDirty,
} from './core/cloudTracks';
import { getBarStartTick, getBarTimeSig, getTimeSigStepCount } from './core/meter';
import { clearSelection, pruneBarSelection, pruneSelection } from './core/selection';
import {
  getTotalBars,
  loadBlueprintIntoState,
  persistToLocalStorage,
  restoreFromLocalStorage,
  serializeState,
  state,
} from './core/state';
import { bindMixerAddTrackButton, renderMixerView, updateMixerMeters } from './renderers/mixer';
import { renderPianoRoll, updatePianoRollPlayhead } from './renderers/pianoRoll';
import { bindScoreInteractions, renderScoreSVG, syncScorePointerCursor, updateScorePlayhead } from './renderers/scoreSvg';
import { registerTimelineModalCallbacks, renderScoreTrackActions, syncScoreSystemsShell } from './renderers/scoreTimeline';
import { bindSoundLabEvents, syncSoundLabUI } from './renderers/soundLab';
import { bindDrumSynthBar, highlightPlayingStep, renderStepGrid, syncDrumSynthBar } from './renderers/stepGrid';
import { drawPeakMeter, drawSoundLabMeters } from './renderers/visualizers';
import { mountAppShell } from './templates/mountShell';
import { initCustomSelects } from './ui/customSelect';
import { bindBottomDrawerResize } from './ui/drawerResize';
import { bindGlobalControls } from './ui/globalControls';
import { bindGuideUI } from './ui/guide';
import {
  bindInspectorEvents,
  renderChordTrack,
  renderInspector,
  renderLaneHeaders,
  renderSectionStrip,
  renderStudyButtons,
} from './ui/inspector';
import { bindKeyboardAndZoomShortcuts } from './ui/shortcuts';
import { showToast } from './ui/toast';
import {
  jumpToSoundLab,
  syncArrangementUI,
  syncBarSelectionUI,
  syncEntryToolbarUI,
  syncMuteSoloUI,
  syncNoteNamesButton,
  syncSelectionUI,
  syncSigChangesStrip,
  syncToolButtons,
  syncZoomUI,
} from './ui/toolbarSync';
import { bindTrackLibraryEvents, updateLibraryButtonUI } from './ui/trackLibrary';
import {
  bindTransportEvents,
  openKeyModal,
  openMeterModal,
  refreshPlayButtonLabel,
  updatePlayButtonUI,
  updateTempoFeelUI,
  updateTimeSigButtonUI,
  updateUndoButtons,
} from './ui/transport';

let hasBootstrapped = false;
let pendingChangeLabel: string | undefined;

export function renderAll(): void {
  pruneSelection();
  pruneBarSelection(getTotalBars(state));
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
  syncZoomUI();
  syncEntryToolbarUI();
  syncToolButtons();
  syncNoteNamesButton();
  syncSelectionUI();
  syncBarSelectionUI();
  syncMuteSoloUI();
  syncSigChangesStrip(renderAll);
  refreshPlayButtonLabel();
  audioEngine.syncPlaybackRange();
  renderStudyButtons();
  syncScoreSystemsShell(renderAll);
  renderSectionStrip(renderAll);
  renderChordTrack(renderAll);
  renderLaneHeaders(renderAll);
  renderScoreSVG();
  syncScorePointerCursor();
  renderScoreTrackActions(renderAll);
  renderInspector(renderAll);
  renderStepGrid(renderAll);
  syncDrumSynthBar();
  renderPianoRoll(renderAll);
  syncSoundLabUI();
  if (state.mode === 'mixer') {
    renderMixerView({
      onChange: renderAll,
      onJumpToSoundLab: (trackKey) => jumpToSoundLab(trackKey, renderAll),
    });
  }
  updateUndoButtons();
  persistToLocalStorage();
  if (hasBootstrapped) {
    const snap = serializeState(state);
    recordObservedChange(snap, pendingChangeLabel);
    pendingChangeLabel = undefined;
    syncCloudTrackDirty(snap);
    updateLibraryButtonUI();
  }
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
mountAppShell();
if (!restoreFromLocalStorage()) {
  loadBlueprintIntoState('bright', false);
}

registerTimelineModalCallbacks({ openKeyModal, openMeterModal });
bindTransportEvents(renderAll);
bindScoreInteractions(renderAll);
bindInspectorEvents(renderAll);
bindSoundLabEvents({
  onSynthChange: () => {
    persistToLocalStorage();
    const snap = serializeState(state);
    recordObservedChange(snap, 'Synth tweak');
    syncCloudTrackDirty(snap);
    updateLibraryButtonUI();
  },
  onInstrumentChange: renderAll,
});
bindDrumSynthBar(() => {
  persistToLocalStorage();
  const snap = serializeState(state);
  recordObservedChange(snap, 'Drum tweak');
  syncCloudTrackDirty(snap);
  updateLibraryButtonUI();
});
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
bindGlobalControls(renderAll);
bindKeyboardAndZoomShortcuts({
  onChange: renderAll,
  setPendingChangeLabel: (label) => { pendingChangeLabel = label; },
});
initCustomSelects();
renderAll();
const initialSnap = serializeState(state);
resetChangeObserver(initialSnap);
if (!getActiveCloudTrack() || !isCloudTrackDirty()) {
  setCloudBaselineSnapshot(initialSnap);
  updateLibraryButtonUI();
}
hasBootstrapped = true;
animLoop();
