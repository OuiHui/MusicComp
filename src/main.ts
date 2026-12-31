import './styles/main.css';

import { audioEngine } from './audio/engine';
import { getLastChangeEntry, recordObservedChange, resetChangeObserver } from './core/changeLog';
import {
  getActiveCloudTrack,
  isCloudTrackDirty,
  setCloudBaselineSnapshot,
  syncCloudTrackDirty,
} from './core/cloudTracks';
import { KEYBOARD_NOTE_MAP } from './core/constants';
import {
  classifyDurationTicks,
  formatKeyShort,
  formatTimeSig,
  getAllSignatureChanges,
  getBarAtTick,
  getBarKeyMode,
  getBarStartTick,
  getBarTimeSig,
  getEffectiveEntryDuration,
  getTimeSigStepCount,
} from './core/meter';
import { getKeySigAlter, getScoreTranspositionOffset, spellMidiForKey } from './core/theory';
import {
  clearSelectedBarRange,
  clearSelection,
  getActiveScoreTrackKey,
  getEffectivePointerTool,
  getPointerTool,
  getSelectedBarRange,
  getSelectedNotes,
  getSelectionSource,
  isShiftDrawActive,
  pruneBarSelection,
  pruneSelection,
  selectedNoteIds,
  setActiveScoreTrackKey,
  setPointerTool,
  setSelectedBarRange,
  setSelection,
  setSelectionSource,
  setShiftDrawActive,
  type PointerTool,
} from './core/selection';
import {
  addBars,
  applyEuclideanDrumRow,
  applyScoreDurationMutation,
  buildFullSongArrangement,
  changeProjectKey,
  clearAllMutes,
  clearAllSolos,
  clearBarRange,
  clearRhythmBar,
  clearTrackBarRange,
  copyBar,
  copyBarRange,
  copyNotes,
  copyTrackBarRange,
  deleteBarRange,
  deleteNotesByIds,
  deleteNotesOnScore,
  duplicateBarRange,
  duplicateBarRangeAt,
  duplicateNotes,
  generateBar4Fill,
  getAdjacentNoteId,
  getAllTracks,
  getLastClipboardKind,
  getMuteSoloCounts,
  getNoteClipboardCount,
  getPitchedTrackById,
  getTotalBars,
  getTrackBarClipboardInfo,
  getTrackDisplayName,
  getTrackInstrument,
  getTrackKey,
  harmonizeSelectedNotes,
  hasBarClipboard,
  hasNoteClipboard,
  hasTrackBarClipboard,
  humanizeTrackNotes,
  insertBarAt,
  insertEventAfterNote,
  insertEventBeforeNote,
  legatoTrackNotes,
  loadBlueprintIntoState,
  moveBarRange,
  moveSelectedNotes,
  pasteBar,
  pasteBarRange,
  pasteNotes,
  pasteTrackBarRange,
  persistToLocalStorage,
  serializeState,
  quantizeTrackNotes,
  redo,
  removeSectionAtBar,
  restoreFromLocalStorage,
  scaleSelectedRhythm,
  scaleSnapTrackNotes,
  setKeySignatureChange,
  setNoteAccidental,
  setNoteDuration,
  setNoteOrnament,
  setNoteVoice,
  setSectionAtBar,
  setTimeSignature,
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
  DEFAULT_SCORE_ZOOM,
  MAX_SCORE_ZOOM,
  MIN_SCORE_ZOOM,
  SCORE_ZOOM_STEP,
  getScoreZoomScale,
  getShowChordSymbols,
  setShowChordSymbols,
} from './renderers/scoreDraw';
import {
  bindScoreInteractions,
  getShowNoteNames,
  renderScoreSVG,
  syncScorePointerCursor,
  toggleNoteNames,
  updateScorePlayhead,
} from './renderers/scoreSvg';
import {
  animateAndRemoveBar,
  registerTimelineModalCallbacks,
  renderScoreTrackActions,
  syncScoreSystemsShell,
} from './renderers/scoreTimeline';
import { bindSoundLabEvents, getMiniPianoBaseMidi, highlightMiniPianoKey, syncSoundLabUI } from './renderers/soundLab';
import { bindDrumSynthBar, highlightPlayingStep, renderStepGrid, syncDrumSynthBar } from './renderers/stepGrid';
import { drawPeakMeter, drawSoundLabMeters } from './renderers/visualizers';
import { initCustomSelects } from './ui/customSelect';
import { bindBottomDrawerResize } from './ui/drawerResize';
import { bindGuideUI, closeHelpModal, closeTemplatesModal, isHelpModalOpen, isTemplatesModalOpen, markGuideStep } from './ui/guide';
import {
  bindInspectorEvents,
  populateGroupedKeyOptions,
  renderChordTrack,
  renderInspector,
  renderLaneHeaders,
  renderSectionStrip,
  renderStudyButtons,
} from './ui/inspector';
import {
  closeChangesModal,
  closeSaveReviewModal,
  isChangesModalOpen,
  isSaveReviewModalOpen,
} from './ui/changeReview';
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
  closeKeyModal,
  closeMetaModal,
  closeMeterModal,
  isFileMenuOpen,
  openKeyModal,
  openMeterModal,
  refreshPlayButtonLabel,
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
  const chBtn = document.getElementById('btn-chord-row');
  if (chBtn) chBtn.classList.toggle('active', getShowChordSymbols());
  const btn = document.getElementById('btn-note-names');
  if (btn) btn.classList.toggle('active', getShowNoteNames());
  const hintBtn = document.getElementById('btn-mentor-overlay');
  if (hintBtn) hintBtn.classList.toggle('active', state.mentorOverlay);
  const legend = document.getElementById('score-legend');
  if (legend) {
    legend.innerHTML = state.mentorOverlay
      ? `<span class="text-[#7CC4FA] font-semibold">Melody Hints:</span>
         <span class="flex items-center gap-1"><span class="w-2.5 h-2.5 rounded-full bg-[#5A9BD4]"></span>In chord</span>
         <span class="flex items-center gap-1"><span class="w-2.5 h-2.5 rounded-full bg-[#E8E4DA]"></span>Passing</span>
         <span class="flex items-center gap-1"><span class="w-2.5 h-2.5 rounded-full border border-dashed border-[#E5A23A] bg-[#17191C]"></span>Tension</span>
         <span class="flex items-center gap-1"><span class="w-2.5 h-2.5 rounded-full border border-dashed border-[#E05A3A]"></span>Out of Range</span>`
      : `<span class="flex items-center gap-1"><span class="w-2.5 h-2.5 rounded-full bg-[#5A9BD4]"></span>Melody</span>
         <span class="flex items-center gap-1"><span class="w-2.5 h-2.5 rounded-full bg-[#E5A23A]"></span>Harmony</span>
         <span class="flex items-center gap-1"><span class="w-2.5 h-2.5 rounded-full bg-[#4FA88B]"></span>Bass</span>
         <span class="flex items-center gap-1"><span class="w-2.5 h-2.5 rounded-full bg-[#E8E4DA]"></span>Drums</span>`;
  }
}

const DURATION_LABELS: Record<number, string> = {
  1920: '1',
  960: '½',
  480: '¼',
  240: '⅛',
  120: '1/16',
  60: '1/32',
};

function getSelectedDurationState(): {
  baseTicks: number | null;
  dotted: boolean;
  triplet: boolean;
  label: string;
} {
  const sel = getSelectedNotes();
  if (!sel.length) {
    const base = DURATION_LABELS[state.drawDuration] ?? `${state.drawDuration}t`;
    return {
      baseTicks: state.drawDuration,
      dotted: state.entryDotted,
      triplet: state.entryTriplet,
      label: `${base}${state.entryDotted ? '.' : ''}${state.entryTriplet ? ' (3)' : ''}`,
    };
  }
  const first = classifyDurationTicks(sel[0].note.durationTicks);
  const firstTriplet = Boolean(sel[0].note.tuplet) || first.triplet;
  let sameBase = true;
  let sameDot = true;
  let sameTriplet = true;
  for (let i = 1; i < sel.length; i++) {
    const cls = classifyDurationTicks(sel[i].note.durationTicks);
    const isTrip = Boolean(sel[i].note.tuplet) || cls.triplet;
    if (cls.baseTicks !== first.baseTicks) sameBase = false;
    if (cls.dotted !== first.dotted) sameDot = false;
    if (isTrip !== firstTriplet) sameTriplet = false;
  }
  if (!sameBase || !sameDot || !sameTriplet) {
    return {
      baseTicks: sameBase ? first.baseTicks : null,
      dotted: sameDot ? first.dotted : false,
      triplet: sameTriplet ? firstTriplet : false,
      label: 'Mixed',
    };
  }
  const baseLbl = DURATION_LABELS[first.baseTicks] ?? `${sel[0].note.durationTicks}t`;
  return {
    baseTicks: first.baseTicks,
    dotted: first.dotted,
    triplet: firstTriplet,
    label: `${baseLbl}${first.dotted ? '.' : ''}${firstTriplet ? ' (3)' : ''}`,
  };
}

function applyDurationToSelection(mode: 'set' | 'dot' | 'triplet', baseTicks?: number): void {
  if (mode === 'set' && baseTicks !== undefined) {
    state.drawDuration = baseTicks;
  }
  if (selectedNoteIds.size === 0) {
    if (mode === 'dot') state.entryDotted = !state.entryDotted;
    else if (mode === 'triplet') state.entryTriplet = !state.entryTriplet;
    syncEntryToolbarUI();
    return;
  }

  if (getSelectionSource() === 'pr') {
    if (mode === 'set' && baseTicks !== undefined) {
      setNoteDuration(selectedNoteIds, baseTicks, false, false);
    } else if (mode === 'dot') {
      toggleNoteDot(selectedNoteIds);
    } else if (mode === 'triplet') {
      toggleNoteTriplet(selectedNoteIds);
    }
    markGuideStep('edit');
    renderAll();
    return;
  }

  const res = applyScoreDurationMutation(selectedNoteIds, mode, {
    baseTicks,
    dotted: false,
    triplet: false,
    overflow: 'fit',
  });
  if (res.changed > 0) markGuideStep('edit');
  if (res.overflowedBars.length) {
    showToast(`Not enough room in Bar ${res.overflowedBars.join(', ')} — shorten or delete an earlier note first.`);
  } else if (res.clampedBars.length && res.trimmedBars.length) {
    showToast(`Fitted length in Bar ${res.clampedBars.join(', ')} (trimmed bar end — Undo to revert).`);
  } else if (res.clampedBars.length) {
    showToast(`Clamped length to fit Bar ${res.clampedBars.join(', ')}.`);
  } else if (res.trimmedBars.length) {
    showToast(`Updated length in Bar ${res.trimmedBars.join(', ')} (trimmed bar end — Undo to revert).`);
  }
  renderAll();
}

const ACC_LABELS: Record<AccidentalType, string> = {
  auto: 'Auto',
  bb: '𝄫',
  b: '♭',
  n: '♮',
  '#': '♯',
  '##': '𝄪',
};

const ALTER_TO_ACC_TYPE: Record<number, AccidentalType> = {
  [-2]: 'bb',
  [-1]: 'b',
  [0]: 'n',
  [1]: '#',
  [2]: '##',
};

function getSelectedAccidentalState(): { acc: AccidentalType | null; label: string } {
  const pitched = getSelectedNotes().filter((item) => item.role !== 'rhythm' && !item.note.isRest);
  if (!pitched.length) {
    return { acc: state.entryAccidental, label: ACC_LABELS[state.entryAccidental] };
  }
  const resolved = pitched.map(({ trackId, note }) => {
    const barIdx = getBarAtTick(note.startTick, state);
    const barKey = getBarKeyMode(barIdx, state);
    const transOff = getScoreTranspositionOffset(getTrackInstrument(trackId), state.concertPitch);
    const sp = spellMidiForKey(note.pitchMidi + transOff, barKey, {
      explicitAccidental: note.accidental,
      preferredSpelling: note.preferredSpelling,
    });
    const inKeySig = sp.alter !== 0 && sp.alter === getKeySigAlter(sp.deg, barKey);
    return { acc: ALTER_TO_ACC_TYPE[sp.alter] ?? 'n', inKeySig, sp, barKey };
  });
  const firstAcc = resolved[0].acc;
  if (!resolved.every((r) => r.acc === firstAcc)) {
    return { acc: null, label: 'Mixed' };
  }
  const allInKeySig = resolved.every((r) => r.inKeySig);
  return {
    acc: firstAcc,
    label: allInKeySig ? `${ACC_LABELS[firstAcc]} (key sig)` : ACC_LABELS[firstAcc],
  };
}

function applyAccidentalToSelection(acc: AccidentalType): void {
  const pitched = getSelectedNotes().filter((item) => item.role !== 'rhythm' && !item.note.isRest);
  if (!pitched.length) {
    state.entryAccidental = acc;
    syncEntryToolbarUI();
    return;
  }

  const before = pitched.map(({ trackId, note }) => {
    const barIdx = getBarAtTick(note.startTick, state);
    const barKey = getBarKeyMode(barIdx, state);
    const transOff = getScoreTranspositionOffset(getTrackInstrument(trackId), state.concertPitch);
    const sp = spellMidiForKey(note.pitchMidi + transOff, barKey, {
      explicitAccidental: note.accidental,
      preferredSpelling: note.preferredSpelling,
    });
    return { note, oldMidi: note.pitchMidi, oldName: sp.name, barIdx, barKey, transOff };
  });

  setNoteAccidental(selectedNoteIds, acc);

  const changedItems: Array<{ oldName: string; newName: string }> = [];
  let inKeySigCount = 0;
  let sameBarRepeatCount = 0;

  before.forEach(({ note, oldMidi, oldName, barKey, transOff }) => {
    const sp = spellMidiForKey(note.pitchMidi + transOff, barKey, {
      explicitAccidental: note.accidental,
      preferredSpelling: note.preferredSpelling,
    });
    if (note.pitchMidi !== oldMidi) {
      changedItems.push({ oldName, newName: sp.name });
    } else if (acc !== 'auto' && sp.alter !== 0) {
      if (sp.alter === getKeySigAlter(sp.deg, barKey)) inKeySigCount++;
      else sameBarRepeatCount++;
    }
  });

  markGuideStep('edit');
  renderAll();

  if (changedItems.length === 1 && before.length === 1) {
    showToast(`Applied ${ACC_LABELS[acc]}: ${changedItems[0].oldName} → ${changedItems[0].newName}`);
  } else if (changedItems.length > 0) {
    showToast(`Applied ${ACC_LABELS[acc]} to ${changedItems.length} note${changedItems.length === 1 ? '' : 's'}.`);
  } else if (inKeySigCount > 0 && sameBarRepeatCount === 0) {
    const keyName = before[0].barKey;
    showToast(`Already ${ACC_LABELS[acc]} in ${keyName} key signature — no extra ${ACC_LABELS[acc]} symbol needed.`);
  } else if (sameBarRepeatCount > 0) {
    showToast(`Already ${ACC_LABELS[acc]} in Bar ${before[0].barIdx + 1} — accidental carries through the measure.`);
  } else {
    showToast(`Applied accidental: ${acc === 'auto' ? 'key auto' : ACC_LABELS[acc]}`);
  }
}

function syncEntryToolbarUI(): void {
  const durState = getSelectedDurationState();
  const accState = getSelectedAccidentalState();
  document.querySelectorAll<HTMLButtonElement>('.dur-btn').forEach((x) => {
    x.classList.toggle('active', durState.baseTicks !== null && Number(x.dataset.dur) === durState.baseTicks);
  });
  document.querySelectorAll<HTMLButtonElement>('.note-dur-btn').forEach((x) => {
    x.classList.toggle('active', durState.baseTicks !== null && Number(x.dataset.noteDur) === durState.baseTicks);
  });
  document.getElementById('btn-entry-dot')?.classList.toggle('active', durState.dotted);
  document.getElementById('btn-entry-triplet')?.classList.toggle('active', durState.triplet);
  document.getElementById('note-insp-dot')?.classList.toggle('active', durState.dotted);
  document.getElementById('note-insp-triplet')?.classList.toggle('active', durState.triplet);
  const durLbl = document.getElementById('note-insp-dur-label');
  if (durLbl) durLbl.textContent = selectedNoteIds.size > 0 ? durState.label : '—';
  const accLbl = document.getElementById('note-insp-acc-label');
  if (accLbl) accLbl.textContent = selectedNoteIds.size > 0 ? accState.label : '—';
  document.getElementById('btn-entry-rest')?.classList.toggle('active', state.entryRest);
  document.getElementById('btn-count-in')?.classList.toggle('active', state.countIn);

  const cpBtn = document.getElementById('btn-concert-pitch');
  if (cpBtn) {
    cpBtn.classList.toggle('active', state.concertPitch);
    cpBtn.textContent = state.concertPitch ? 'Concert' : 'Transp.';
  }

  document.querySelectorAll<HTMLButtonElement>('.acc-btn').forEach((b) => {
    b.classList.toggle('active', accState.acc !== null && b.dataset.acc === accState.acc);
  });
  document.querySelectorAll<HTMLButtonElement>('.note-acc-btn').forEach((b) => {
    b.classList.toggle('active', accState.acc !== null && b.dataset.noteAcc === accState.acc);
  });
  document.querySelectorAll<HTMLButtonElement>('.art-btn').forEach((b) => {
    b.classList.toggle('active', b.dataset.art === state.entryArticulation);
  });
  document.querySelectorAll<HTMLButtonElement>('.voice-btn').forEach((b) => {
    b.classList.toggle('active', Number(b.dataset.voice) === state.entryVoice);
  });
}

function syncToolButtons(): void {
  const cur = getEffectivePointerTool();
  document.querySelectorAll<HTMLButtonElement>('.tool-btn').forEach((b) => {
    const active = b.dataset.tool === cur;
    b.className = `tool-btn font-semibold rounded-[3px] cursor-pointer ${
      active ? 'bg-[#E8E4DA] text-[#141517]' : 'text-[#A6A196] hover:text-[#E8E4DA]'
    }`;
  });
}

function syncArrangementUI(): void {
  const total = getTotalBars(state);
  const count = document.getElementById('arr-bar-count');
  if (count) count.textContent = `${total} Bar${total === 1 ? '' : 's'}`;
}

function syncSelectionUI(): void {
  const count = selectedNoteIds.size;
  const hasSel = count > 0;
  document.getElementById('score-info-strip')?.classList.toggle('hidden', hasSel);
  document.getElementById('selection-bar')?.classList.toggle('hidden', !hasSel);
  const lbl = document.getElementById('selection-count-label');
  if (lbl) {
    const durState = hasSel ? getSelectedDurationState() : null;
    lbl.textContent = `${count} note${count === 1 ? '' : 's'} selected${durState ? ` · ${durState.label}` : ''}`;
  }
  const prSel = document.getElementById('pr-selection-controls');
  prSel?.classList.toggle('hidden', !hasSel);
  prSel?.classList.toggle('flex', hasSel);
  const prC = document.getElementById('pr-selection-count');
  if (prC) prC.textContent = `${count} sel`;
  const hasClip = hasNoteClipboard();
  const tbClip = getTrackBarClipboardInfo();
  const pasteBtn = document.querySelector<HTMLButtonElement>('[data-sel-act="paste"]');
  if (pasteBtn) {
    pasteBtn.disabled = !hasClip;
    pasteBtn.textContent = hasClip ? `Paste (${getNoteClipboardCount()})` : 'Paste';
  }
  const stripPasteBtn = document.getElementById('btn-paste-notes');
  if (stripPasteBtn) {
    const showTb = getLastClipboardKind() === 'track-bars' && Boolean(tbClip);
    stripPasteBtn.classList.toggle('hidden', (!hasClip && !showTb) || hasSel);
    stripPasteBtn.textContent = showTb && tbClip
      ? `Paste ${tbClip.sourceTrackName} (${tbClip.barCount}b)`
      : `Paste ${getNoteClipboardCount()}`;
  }
}

function pasteCopiedNotes(): void {
  if (getLastClipboardKind() === 'track-bars' && hasTrackBarClipboard()) {
    const targetTrackKey = getActiveScoreTrackKey() ?? 'melody';
    const targetBar = getSelectedBarRange()?.start ?? state.selectedChordBar;
    const res = pasteTrackBarRange(targetTrackKey, targetBar);
    if (res.blockedReason) {
      showToast(res.blockedReason, true);
      return;
    }
    const targetTrack = getAllTracks(state).find((t) => getTrackKey(t) === targetTrackKey);
    const destLabel = targetTrack ? getTrackDisplayName(targetTrack, state) : targetTrackKey;
    markGuideStep('edit');
    renderAll();
    showToast(`Pasted ${res.pastedNotes} note${res.pastedNotes === 1 ? '' : 's'} into ${destLabel} from Bar ${targetBar + 1}.`);
    return;
  }
  if (!hasNoteClipboard()) return;
  const fromPr = state.drawerTab === 'pr' && getSelectionSource() === 'pr';
  const targetTrackKey = fromPr ? state.activePrLane : (getActiveScoreTrackKey() ?? undefined);
  const targetTick = getBarStartTick(state.selectedChordBar, state);
  const created = pasteNotes(
    targetTick,
    targetTrackKey,
    state,
    { scoreMode: !fromPr }
  );
  if (!created.length) {
    showToast(targetTrackKey ? 'Could not paste those notes onto the selected instrument (or bar is full).' : 'No room left to paste notes from this bar.', true);
    return;
  }
  setSelectionSource(fromPr ? 'pr' : 'score');
  setSelection(created);
  markGuideStep('edit');
  renderAll();
  const destTrack = targetTrackKey ? getAllTracks(state).find((t) => getTrackKey(t) === targetTrackKey) : null;
  const destTxt = destTrack ? ` into ${getTrackDisplayName(destTrack, state)}` : '';
  showToast(`Pasted ${created.length} note${created.length === 1 ? '' : 's'}${destTxt} from Bar ${state.selectedChordBar + 1}.`);
}

function selectAllActiveNotes(): void {
  const existing = getSelectedNotes();
  const targetId = existing.length
    ? existing[0].trackId
    : state.drawerTab === 'pr'
    ? state.activePrLane
    : 'melody';
  const track = getPitchedTrackById(targetId);
  const trackLabel = getTrackDisplayName(track, state);
  if (!track.notes.length) {
    showToast(`No notes in ${trackLabel} yet.`);
    return;
  }
  setSelectionSource(existing.length ? getSelectionSource() : state.drawerTab === 'pr' ? 'pr' : 'score');
  setSelection(track.notes.map((n) => n.id));
  renderAll();
  showToast(`Selected ${track.notes.length} ${trackLabel} notes.`);
}

function runSelectionAction(action: string, fine = false): void {
  if (action === 'paste') { pasteCopiedNotes(); return; }
  if (!selectedNoteIds.size) return;
  if (action === 'clear') { clearSelection(); renderAll(); return; }
  const isPr = getSelectionSource() === 'pr';
  if (action === 'rest-before' || action === 'note-before' || action === 'rest-after' || action === 'note-after') {
    if (isPr) {
      showToast('In Piano Roll, drag notes right or click an empty beat directly.');
      return;
    }
    const isAfter = action === 'rest-after' || action === 'note-after';
    const isRest = action === 'rest-before' || action === 'rest-after';
    const selList = getSelectedNotes().filter((x) => x.role !== 'rhythm').sort((a, b) => a.note.startTick - b.note.startTick);
    if (!selList.length) {
      showToast(`Select a pitched note or rest to insert ${isAfter ? 'after' : 'before'}.`, true);
      return;
    }
    const anchor = isAfter ? selList[selList.length - 1] : selList[0];
    const dur = getEffectiveEntryDuration(state.drawDuration, state.entryDotted, state.entryTriplet);
    const fn = isAfter ? insertEventAfterNote : insertEventBeforeNote;
    const res = fn(anchor.note.id, {
      isRest,
      durationTicks: dur,
      pitchMidi: anchor.note.pitchMidi,
      tuplet: state.entryTriplet ? { actual: 3, normal: 2 } : null,
      overflow: 'fit',
    });
    if (res.overflowedBar !== null) {
      showToast(`Not enough room in Bar ${res.overflowedBar} to insert ${isAfter ? 'after' : 'before'} — shorten or delete a note first.`, true);
      return;
    }
    if (res.note) {
      setSelectionSource('score');
      setSelection([res.note.id]);
      if (!isRest && res.track) {
        audioEngine.ensureInit();
        audioEngine.triggerTrackNote(res.track, res.note.pitchMidi, audioEngine.audioContext!.currentTime, 0.3, 0.8);
      }
      markGuideStep('edit');
      renderAll();
      const posTxt = isAfter ? 'after' : 'before';
      const noteTxt = res.trimmed
        ? ' (trimmed bar end — Undo to revert)'
        : res.fitted
        ? ' (fitted to bar)'
        : '';
      showToast(
        isRest
          ? `Inserted rest ${posTxt}${noteTxt} — press 1–6 to resize.`
          : `Inserted note ${posTxt}${noteTxt} — use ↑/↓ for pitch, 1–6 for length.`
      );
    }
    return;
  }
  if (action === 'delete') {
    if (isPr) {
      const removed = deleteNotesByIds(selectedNoteIds);
      clearSelection();
      if (removed > 0) { markGuideStep('edit'); renderAll(); showToast(`Deleted ${removed} note${removed === 1 ? '' : 's'}.`); }
    } else {
      const res = deleteNotesOnScore(selectedNoteIds, state, { collapse: fine });
      clearSelection();
      if (res.deleted > 0 || res.rested > 0) {
        markGuideStep('edit');
        renderAll();
        if (res.rested > 0 && res.deleted === 0) showToast(`Replaced ${res.rested} note${res.rested === 1 ? '' : 's'} with explicit rest${res.rested === 1 ? '' : 's'} (Shift+Del removes gap).`);
        else showToast(`Deleted ${res.deleted + res.rested} item${res.deleted + res.rested === 1 ? '' : 's'}${res.reflowed > 0 ? ' and closed gap' : ''}.`);
      }
    }
    return;
  }
  if (action === 'copy') {
    const n = copyNotes(selectedNoteIds);
    syncSelectionUI();
    showToast(`Copied ${n} note${n === 1 ? '' : 's'} — Ctrl+V to paste.`);
    return;
  }
  if (action === 'cut') {
    const n = copyNotes(selectedNoteIds);
    if (isPr) deleteNotesByIds(selectedNoteIds);
    else deleteNotesOnScore(selectedNoteIds, state, { collapse: fine });
    clearSelection();
    renderAll();
    showToast(`Cut ${n} note${n === 1 ? '' : 's'} — Ctrl+V to paste.`);
    return;
  }
  if (action === 'dup') {
    const newIds = duplicateNotes(selectedNoteIds, state, { scoreMode: !isPr });
    if (newIds.length) {
      setSelectionSource(isPr ? 'pr' : 'score');
      setSelection(newIds);
      markGuideStep('edit');
      renderAll();
      showToast(`Duplicated ${newIds.length} note${newIds.length === 1 ? '' : 's'}.`);
    } else {
      showToast('No room left in song to duplicate.', true);
    }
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
  } else if (action === 'left' || action === 'right') {
    if (!isPr) {
      const selItems = getSelectedNotes();
      const drumIds = new Set(selItems.filter((i) => i.role === 'rhythm').map((i) => i.note.id));
      const pitchedItems = selItems.filter((i) => i.role !== 'rhythm').sort((a, b) => a.note.startTick - b.note.startTick);
      if (drumIds.size) moveSelectedNotes(drumIds, { deltaTicks: (action === 'left' ? -1 : 1) * (fine ? 60 : 240) });
      if (pitchedItems.length && !drumIds.size) {
        const dir: -1 | 1 = action === 'left' ? -1 : 1;
        const anchor = dir < 0 ? pitchedItems[0] : pitchedItems[pitchedItems.length - 1];
        const adj = getAdjacentNoteId(anchor.note.id, dir);
        if (adj) {
          setSelectionSource('score');
          setSelection([adj.noteId]);
          if (!adj.note.isRest) {
            audioEngine.ensureInit();
            audioEngine.triggerTrackNote(adj.track, adj.note.pitchMidi, audioEngine.audioContext!.currentTime, 0.22, 0.78);
          }
          renderAll();
        }
        return;
      }
    } else {
      moveSelectedNotes(selectedNoteIds, { deltaTicks: (action === 'left' ? -1 : 1) * (fine ? 60 : 240) });
    }
  }
  markGuideStep('edit');
  renderAll();
}

function syncMuteSoloUI(): void {
  const { mutedCount, soloCount } = getMuteSoloCounts(state);
  const unmuteText = mutedCount === 0 ? 'Unmute all' : mutedCount === 1 ? 'Unmute (1)' : `Unmute all (${mutedCount})`;
  const unsoloText = soloCount === 0 ? 'Unsolo all' : soloCount === 1 ? 'Unsolo (1)' : `Unsolo all (${soloCount})`;
  const muteActiveCls = ['!bg-[#5C1F18]', '!border-[#E05A3A]', '!text-[#FFD1C7]', 'font-semibold'];
  const soloActiveCls = ['!bg-[#523A12]', '!border-[#E5A23A]', '!text-[#FFE5A8]', 'font-semibold'];

  for (const id of ['btn-unmute-all', 'btn-mixer-unmute-all']) {
    const btn = document.getElementById(id) as HTMLButtonElement | null;
    if (!btn) continue;
    btn.disabled = mutedCount === 0;
    btn.textContent = unmuteText;
    muteActiveCls.forEach((c) => btn.classList.toggle(c, mutedCount > 0));
  }
  for (const id of ['btn-unsolo-all', 'btn-mixer-unsolo-all']) {
    const btn = document.getElementById(id) as HTMLButtonElement | null;
    if (!btn) continue;
    btn.disabled = soloCount === 0;
    btn.textContent = unsoloText;
    soloActiveCls.forEach((c) => btn.classList.toggle(c, soloCount > 0));
  }
}

function syncBarSelectionUI(): void {
  const range = getSelectedBarRange();
  const barEl = document.getElementById('bar-selection-bar');
  if (!barEl) return;
  const show = Boolean(range && selectedNoteIds.size === 0);
  barEl.classList.toggle('hidden', !show);
  if (show && range) {
    const lbl = document.getElementById('bar-selection-label');
    if (lbl) {
      const count = range.end - range.start + 1;
      const activeKey = getActiveScoreTrackKey();
      const activeTrack = activeKey ? getAllTracks(state).find((t) => getTrackKey(t) === activeKey) : null;
      const barTxt = count === 1
        ? `Bar ${range.start + 1}`
        : `Bars ${range.start + 1}–${range.end + 1} (${count} bars)`;
      lbl.textContent = activeTrack
        ? `${getTrackDisplayName(activeTrack, state)} · ${barTxt} selected`
        : `${barTxt} selected (all lines)`;
    }
  }
}

function syncSigChangesStrip(): void {
  const el = document.getElementById('sig-changes-strip');
  if (!el) return;
  const changes = getAllSignatureChanges(state);
  if (!changes.length) {
    el.classList.add('hidden');
    el.innerHTML = '';
    return;
  }
  el.classList.remove('hidden');
  el.innerHTML =
    `<span class="micro-label mr-0.5">Changes</span>` +
    changes
      .map((ch) => {
        const kChip = ch.keyChange
          ? `<span class="inline-flex items-center gap-1 bg-[#F0A943]/15 border border-[#F0A943]/55 rounded-[3px] px-1.5 py-0.5 text-[11px] font-mono-tech text-[#FFD17A]">
              <button type="button" data-jump-sig="${ch.bar}" data-sig-kind="key" class="cursor-pointer hover:underline">Bar ${ch.bar + 1}: ${formatKeyShort(ch.keyChange)}</button>
              <button type="button" data-rm-sig="${ch.bar}" data-sig-kind="key" class="opacity-70 hover:opacity-100 cursor-pointer" title="Remove key change">×</button>
            </span>`
          : '';
        const tChip = ch.timeChange
          ? `<span class="inline-flex items-center gap-1 bg-[#5A9BD4]/15 border border-[#5A9BD4]/55 rounded-[3px] px-1.5 py-0.5 text-[11px] font-mono-tech text-[#9ED1FF]">
              <button type="button" data-jump-sig="${ch.bar}" data-sig-kind="meter" class="cursor-pointer hover:underline">Bar ${ch.bar + 1}: ${formatTimeSig(ch.timeChange)}</button>
              <button type="button" data-rm-sig="${ch.bar}" data-sig-kind="meter" class="opacity-70 hover:opacity-100 cursor-pointer" title="Remove time signature change">×</button>
            </span>`
          : '';
        return kChip + tChip;
      })
      .join('');

  el.querySelectorAll<HTMLButtonElement>('[data-jump-sig]').forEach((btn) =>
    btn.addEventListener('click', () => {
      const b = Number(btn.dataset.jumpSig);
      state.selectedChordBar = b;
      setSelectedBarRange(b, b, b);
      if (state.activeBar >= 0) state.activeBar = b;
      renderAll();
      if (btn.dataset.sigKind === 'key') openKeyModal(b);
      else openMeterModal(b);
    })
  );
  el.querySelectorAll<HTMLButtonElement>('[data-rm-sig]').forEach((btn) =>
    btn.addEventListener('click', () => {
      const b = Number(btn.dataset.rmSig);
      if (btn.dataset.sigKind === 'key') {
        setKeySignatureChange(b, null);
        showToast(`Removed key change at Bar ${b + 1}.`);
      } else {
        setTimeSignature(getBarTimeSig(b - 1, state), b);
        showToast(`Removed time signature change at Bar ${b + 1}.`);
      }
      renderAll();
    })
  );
}

function syncZoomUI(): void {
  const btn = document.getElementById('btn-score-zoom-reset');
  if (btn) btn.textContent = `${Math.round(getScoreZoomScale() * 100)}%`;
}

function zoomScoreBy(delta: number): void {
  const next = Math.max(MIN_SCORE_ZOOM, Math.min(MAX_SCORE_ZOOM, (state.scoreZoom || DEFAULT_SCORE_ZOOM) + delta));
  if (next !== state.scoreZoom) {
    state.scoreZoom = next;
    renderAll();
  }
}

function resetScoreZoom(): void {
  if (state.scoreZoom !== DEFAULT_SCORE_ZOOM) {
    state.scoreZoom = DEFAULT_SCORE_ZOOM;
    renderAll();
  }
}

function zoomPrBy(delta: number): void {
  const next = Math.max(160, Math.min(420, (state.prZoom || 240) + delta));
  if (next !== state.prZoom) {
    state.prZoom = next;
    renderPianoRoll(renderAll);
  }
}

function resetPrZoom(): void {
  if (state.prZoom !== 240) {
    state.prZoom = 240;
    renderPianoRoll(renderAll);
  }
}

function renderAll(): void {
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
  syncSigChangesStrip();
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
    renderMixerView({ onChange: renderAll, onJumpToSoundLab: jumpToSoundLab });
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

let hasBootstrapped = false;
let pendingChangeLabel: string | undefined;

function bindGlobalControls(): void {
  // Populate grouped full key selector (all 12 keys x Major, Minor, Harmonic/Melodic Minor, Modes, Pentatonic, Blues)
  const keySel = document.getElementById('select-key') as HTMLSelectElement | null;
  if (keySel) populateGroupedKeyOptions(keySel, false);

  document.querySelectorAll<HTMLButtonElement>('.mode-tab').forEach((btn) =>
    btn.addEventListener('click', () => syncModeView(btn.dataset.mode as AppMode))
  );

  // Arrangement toolbar
  const scrollToLastSystem = () => {
    requestAnimationFrame(() => {
      const systems = document.querySelectorAll<HTMLElement>('.score-system');
      const last = systems[systems.length - 1];
      last?.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
    });
  };
  document.getElementById('btn-add-1bar')?.addEventListener('click', () => {
    const added = addBars(1);
    renderAll();
    if (added) scrollToLastSystem();
    showToast(added ? `Extended song to ${state.totalBars} bars!` : 'Max 64 bars reached.');
  });
  document.getElementById('btn-add-4bars')?.addEventListener('click', () => {
    const added = addBars(4);
    renderAll();
    if (added) scrollToLastSystem();
    showToast(added ? `Added ${added} bars (now ${state.totalBars} bars).` : 'Max 64 bars reached.');
  });
  document.getElementById('btn-insert-bar')?.addEventListener('click', () => {
    const sel = getSelectedBarRange();
    const at = sel ? sel.start : state.selectedChordBar;
    if (insertBarAt(at)) {
      setSelectedBarRange(at, at, at);
      state.selectedChordBar = at;
      renderAll();
      showToast(`Inserted bar at Bar ${at + 1}.`);
    } else showToast('Max 64 bars reached.', true);
  });
  document.getElementById('btn-del-bar')?.addEventListener('click', () => {
    const sel = getSelectedBarRange() ?? { start: state.selectedChordBar, end: state.selectedChordBar };
    if (sel.start === sel.end) {
      if (getTotalBars(state) <= 1) { showToast('Cannot delete the only bar.', true); return; }
      animateAndRemoveBar(sel.start, renderAll);
      return;
    }
    const removed = deleteBarRange(sel.start, sel.end);
    if (removed > 0) {
      const nextB = Math.max(0, Math.min(getTotalBars(state) - 1, sel.start));
      setSelectedBarRange(nextB, nextB, nextB);
      state.selectedChordBar = nextB;
      renderAll();
      showToast(`Deleted ${removed} bar${removed === 1 ? '' : 's'} (now ${state.totalBars} bars).`);
    } else showToast('Cannot delete the only bar.', true);
  });
  document.getElementById('btn-clear-bar')?.addEventListener('click', () => {
    const sel = getSelectedBarRange() ?? { start: state.selectedChordBar, end: state.selectedChordBar };
    clearBarRange(sel.start, sel.end);
    renderAll();
    const lbl = sel.start === sel.end ? `Bar ${sel.start + 1}` : `Bars ${sel.start + 1}–${sel.end + 1}`;
    showToast(`Cleared all notes in ${lbl}.`);
  });

  // Multi-bar selection action bar buttons
  document.querySelectorAll<HTMLButtonElement>('[data-barsel-act]').forEach((btn) =>
    btn.addEventListener('click', () => {
      const act = btn.dataset.barselAct!;
      const sel = getSelectedBarRange();
      if (!sel) return;
      const total = getTotalBars(state);
      const lbl = sel.start === sel.end ? `Bar ${sel.start + 1}` : `Bars ${sel.start + 1}–${sel.end + 1}`;
      if (act === 'done') { clearSelectedBarRange(); setActiveScoreTrackKey(null); renderAll(); return; }
      if (act === 'ins-before') {
        if (insertBarAt(sel.start)) { setSelectedBarRange(sel.start, sel.start, sel.start); state.selectedChordBar = sel.start; renderAll(); showToast(`Inserted bar before Bar ${sel.start + 1}.`); }
      } else if (act === 'ins-after') {
        const at = sel.end + 1;
        if (insertBarAt(at)) { setSelectedBarRange(at, at, at); state.selectedChordBar = at; renderAll(); showToast(`Inserted bar after Bar ${sel.end + 1}.`); }
      } else if (act === 'move-left') {
        const moved = moveBarRange(sel.start, sel.end, sel.start - 1);
        if (moved) { setSelectedBarRange(moved.newStart, moved.newEnd, moved.newStart); state.selectedChordBar = moved.newStart; renderAll(); showToast(`Moved ${lbl} left.`); }
      } else if (act === 'move-right') {
        const moved = moveBarRange(sel.start, sel.end, sel.end + 2);
        if (moved) { setSelectedBarRange(moved.newStart, moved.newEnd, moved.newStart); state.selectedChordBar = moved.newStart; renderAll(); showToast(`Moved ${lbl} right.`); }
      } else if (act === 'dup') {
        const res = duplicateBarRangeAt(sel.start, sel.end, sel.end + 1);
        if (res) { setSelectedBarRange(res.newStart, res.newEnd, res.newStart); state.selectedChordBar = res.newStart; renderAll(); showToast(`Duplicated ${lbl} to Bars ${res.newStart + 1}–${res.newEnd + 1}.`); }
      } else if (act === 'key') {
        state.selectedChordBar = sel.start; openKeyModal(sel.start);
      } else if (act === 'meter') {
        state.selectedChordBar = sel.start; openMeterModal(sel.start);
      } else if (act === 'clear') {
        const activeKey = getActiveScoreTrackKey();
        if (activeKey) {
          const activeTrack = getAllTracks(state).find((t) => getTrackKey(t) === activeKey);
          const name = activeTrack ? getTrackDisplayName(activeTrack, state) : activeKey;
          clearTrackBarRange(activeKey, sel.start, sel.end);
          renderAll();
          showToast(`Cleared ${name} in ${lbl}.`);
        } else {
          clearBarRange(sel.start, sel.end); renderAll(); showToast(`Cleared notes in ${lbl}.`);
        }
      } else if (act === 'delete') {
        if (total <= 1) return;
        const rm = deleteBarRange(sel.start, sel.end);
        if (rm > 0) {
          const nb = Math.max(0, Math.min(getTotalBars(state) - 1, sel.start));
          setSelectedBarRange(nb, nb, nb); state.selectedChordBar = nb; renderAll();
          showToast(`Deleted ${rm} bar${rm === 1 ? '' : 's'}.`);
        }
      }
    })
  );
  document.getElementById('btn-dup-4bars')?.addEventListener('click', () => {
    const total = getTotalBars(state);
    const start = Math.max(0, total - 4);
    const added = duplicateBarRange(start, total - 1);
    renderAll();
    showToast(added ? `Duplicated ${added} bars (now ${state.totalBars} bars).` : 'Max 64 bars reached.');
  });
  document.getElementById('btn-remove-bar')?.addEventListener('click', () => {
    const total = getTotalBars(state);
    if (total <= 1) return;
    animateAndRemoveBar(total - 1, renderAll);
  });
  document.getElementById('btn-build-song')?.addEventListener('click', () => {
    buildFullSongArrangement();
    renderAll();
    showToast('Built a 16-bar Intro / Verse / Chorus / Bridge song!');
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
  document.getElementById('btn-score-zoom-out')?.addEventListener('click', () => zoomScoreBy(-SCORE_ZOOM_STEP));
  document.getElementById('btn-score-zoom-reset')?.addEventListener('click', resetScoreZoom);
  document.getElementById('btn-score-zoom-in')?.addEventListener('click', () => zoomScoreBy(SCORE_ZOOM_STEP));

  // Clicking anywhere off interactive controls/selections deselects both bars and notes
  document.addEventListener('mousedown', (e) => {
    if (e.button !== 0) return;
    if (!getSelectedBarRange() && selectedNoteIds.size === 0 && !getActiveScoreTrackKey()) return;
    const t = e.target as HTMLElement | null;
    // Ignore targets detached mid-event by an inner re-render (e.g. clicking a note triggers renderScoreSVG)
    if (!t || !t.isConnected) return;
    if (
      t.closest(
        '.sec-bar-cell, .chord-cell, .score-system-svg, [data-lane-row], #bar-selection-bar, #selection-bar, #note-inspector-panel, #sig-changes-strip, .tb-row, header, #panel-pr, #panel-grid, #pr-selection-controls, button, input, select, textarea, label, a, [role="button"], .cs-wrap, .cs-menu, .bar-ctx-menu, .modal-card, .dropdown-menu'
      )
    ) {
      return;
    }
    const hadNotes = selectedNoteIds.size > 0;
    const hadBars = Boolean(getSelectedBarRange());
    const hadTrack = Boolean(getActiveScoreTrackKey());
    if (hadNotes) clearSelection();
    if (hadBars) clearSelectedBarRange();
    if (hadTrack) setActiveScoreTrackKey(null);
    if (hadNotes || hadBars || hadTrack) renderAll();
  });

  // Re-wrap score systems cleanly when the viewport / sidebar resizes
  const scoreScrollEl = document.getElementById('score-scroll');
  if (scoreScrollEl && typeof ResizeObserver !== 'undefined') {
    let lastBucket = Math.round(scoreScrollEl.clientWidth / 16);
    let resizeRaf = 0;
    const ro = new ResizeObserver((entries) => {
      const w = entries[0]?.contentRect.width ?? 0;
      if (w < 120) return;
      const bucket = Math.round(w / 16);
      if (bucket === lastBucket) return;
      lastBucket = bucket;
      if (resizeRaf) cancelAnimationFrame(resizeRaf);
      resizeRaf = requestAnimationFrame(() => {
        syncScoreSystemsShell(renderAll);
        renderSectionStrip(renderAll);
        renderChordTrack(renderAll);
        renderLaneHeaders(renderAll);
        renderScoreSVG();
  syncScorePointerCursor();
      });
    });
    ro.observe(scoreScrollEl);
  }

  // Tool, Key, Concert/Transposing Controls
  document.querySelectorAll<HTMLButtonElement>('.tool-btn').forEach((btn) =>
    btn.addEventListener('click', () => {
      setPointerTool(btn.dataset.tool as PointerTool);
      syncToolButtons();
      syncScorePointerCursor();
    })
  );
  document.getElementById('btn-select-all')?.addEventListener('click', selectAllActiveNotes);
  document.getElementById('btn-paste-notes')?.addEventListener('click', pasteCopiedNotes);
  const handleUnmuteAll = () => {
    const count = clearAllMutes(state);
    if (!count) return;
    renderAll();
    showToast(`Unmuted ${count} instrument${count === 1 ? '' : 's'}.`);
  };
  const handleUnsoloAll = () => {
    const count = clearAllSolos(state);
    if (!count) return;
    renderAll();
    showToast(`Unsoloed ${count} instrument${count === 1 ? '' : 's'}.`);
  };
  document.getElementById('btn-unmute-all')?.addEventListener('click', handleUnmuteAll);
  document.getElementById('btn-mixer-unmute-all')?.addEventListener('click', handleUnmuteAll);
  document.getElementById('btn-unsolo-all')?.addEventListener('click', handleUnsoloAll);
  document.getElementById('btn-mixer-unsolo-all')?.addEventListener('click', handleUnsoloAll);
  document.getElementById('btn-insp-rest-before')?.addEventListener('click', () => runSelectionAction('rest-before'));
  document.getElementById('btn-insp-rest-after')?.addEventListener('click', () => runSelectionAction('rest-after'));
  document.getElementById('btn-insp-note-before')?.addEventListener('click', () => runSelectionAction('note-before'));
  document.getElementById('btn-insp-note-after')?.addEventListener('click', () => runSelectionAction('note-after'));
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

  // Durations, Dot, Triplet, Rest (Toolbar + Selected Note Inspector)
  document.querySelectorAll<HTMLButtonElement>('.dur-btn').forEach((b) =>
    b.addEventListener('click', () => applyDurationToSelection('set', Number(b.dataset.dur)))
  );
  document.querySelectorAll<HTMLButtonElement>('.note-dur-btn').forEach((b) =>
    b.addEventListener('click', () => applyDurationToSelection('set', Number(b.dataset.noteDur)))
  );
  document.getElementById('btn-entry-dot')?.addEventListener('click', () => applyDurationToSelection('dot'));
  document.getElementById('note-insp-dot')?.addEventListener('click', () => applyDurationToSelection('dot'));
  document.getElementById('btn-entry-triplet')?.addEventListener('click', () => applyDurationToSelection('triplet'));
  document.getElementById('note-insp-triplet')?.addEventListener('click', () => applyDurationToSelection('triplet'));
  document.getElementById('btn-entry-rest')?.addEventListener('click', () => {
    state.entryRest = !state.entryRest;
    syncEntryToolbarUI();
    showToast(state.entryRest ? 'Rest entry ON — click staff to place rests.' : 'Rest entry OFF.');
  });

  // Accidentals & Enharmonic Respelling (Toolbar + Selected Note Inspector)
  document.querySelectorAll<HTMLButtonElement>('.acc-btn').forEach((b) =>
    b.addEventListener('click', () => applyAccidentalToSelection(b.dataset.acc as AccidentalType))
  );
  document.querySelectorAll<HTMLButtonElement>('.note-acc-btn').forEach((b) =>
    b.addEventListener('click', () => applyAccidentalToSelection(b.dataset.noteAcc as AccidentalType))
  );
  const triggerEnharmonic = () => {
    if (selectedNoteIds.size > 0) {
      toggleEnharmonicSpelling(selectedNoteIds);
      renderAll();
      showToast('Respelled enharmonically (♯↔♭).');
    } else {
      showToast('Select notes to toggle enharmonic spelling.');
    }
  };
  document.getElementById('btn-enharmonic')?.addEventListener('click', triggerEnharmonic);
  document.getElementById('note-insp-enharmonic')?.addEventListener('click', triggerEnharmonic);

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

  document.getElementById('btn-chord-row')?.addEventListener('click', () => {
    const next = !getShowChordSymbols();
    setShowChordSymbols(next);
    renderAll();
    showToast(next ? 'Chord symbols row shown.' : 'Chord symbols row hidden — click "Chords" to show it again.');
  });
  document.getElementById('btn-note-names')?.addEventListener('click', () => { toggleNoteNames(); syncNoteNamesButton(); });
  document.getElementById('btn-mentor-overlay')?.addEventListener('click', () => {
    state.mentorOverlay = !state.mentorOverlay;
    renderAll();
    showToast(state.mentorOverlay ? 'Melody Hints ON — blue: chord tone, white: passing, amber: tension.' : 'Melody Hints OFF — using consistent track colors.');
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
  document.getElementById('btn-pr-zoom-out')?.addEventListener('click', () => zoomPrBy(-40));
  document.getElementById('btn-pr-zoom-in')?.addEventListener('click', () => zoomPrBy(40));

  // Intercept browser zoom (Ctrl/Cmd + / - / 0 and Ctrl/Cmd + wheel) and route to internal zoom
  const isZoomTargetPianoRoll = (targetEl: Element | null): boolean =>
    state.drawerTab === 'pr' && Boolean(
      targetEl?.closest('#panel-pr, #pr-extra-controls') ||
      document.getElementById('panel-pr')?.matches(':hover')
    );

  window.addEventListener(
    'keydown',
    (e) => {
      if (!(e.ctrlKey || e.metaKey) || e.altKey) return;
      const isZoomIn = e.key === '+' || e.key === '=' || e.key === 'Add' || e.code === 'Equal' || e.code === 'NumpadAdd';
      const isZoomOut = e.key === '-' || e.key === '_' || e.key === 'Subtract' || e.code === 'Minus' || e.code === 'NumpadSubtract';
      const isZoomReset = e.key === '0' || e.code === 'Digit0' || e.code === 'Numpad0';
      if (!isZoomIn && !isZoomOut && !isZoomReset) return;
      e.preventDefault();
      e.stopPropagation();
      if (isZoomTargetPianoRoll(e.target instanceof Element ? e.target : null)) {
        if (isZoomIn) zoomPrBy(40);
        else if (isZoomOut) zoomPrBy(-40);
        else resetPrZoom();
      } else {
        if (isZoomIn) zoomScoreBy(SCORE_ZOOM_STEP);
        else if (isZoomOut) zoomScoreBy(-SCORE_ZOOM_STEP);
        else resetScoreZoom();
      }
    },
    { capture: true }
  );

  let wheelZoomAccum = 0;
  window.addEventListener(
    'wheel',
    (e) => {
      if (!(e.ctrlKey || e.metaKey) || e.altKey) return;
      e.preventDefault();
      wheelZoomAccum += e.deltaY;
      if (Math.abs(wheelZoomAccum) < 40) return;
      const zoomIn = wheelZoomAccum < 0;
      wheelZoomAccum = 0;
      if (isZoomTargetPianoRoll(e.target instanceof Element ? e.target : null)) {
        zoomPrBy(zoomIn ? 40 : -40);
      } else {
        zoomScoreBy(zoomIn ? SCORE_ZOOM_STEP : -SCORE_ZOOM_STEP);
      }
    },
    { passive: false, capture: true }
  );

  // Global Shortcuts & Musical Typing / Live Recording
  window.addEventListener('keydown', (e) => {
    const targetEl = e.target as HTMLElement | null;
    const mod = e.ctrlKey || e.metaKey;
    const tag = targetEl?.tagName;
    if (tag === 'INPUT' || tag === 'SELECT' || tag === 'TEXTAREA') return;

    if (e.code === 'Escape' || e.key === 'Escape') {
      if (isSaveReviewModalOpen()) { closeSaveReviewModal(); return; }
      if (isChangesModalOpen()) { closeChangesModal(); return; }
      if (isHelpModalOpen()) { closeHelpModal(); return; }
      if (isTemplatesModalOpen()) { closeTemplatesModal(); return; }
      if (isTrackLibraryOpen()) { closeTrackLibraryModal(); return; }
      closeMeterModal();
      closeKeyModal();
      closeMetaModal();
      if (isFileMenuOpen()) { closeFileMenu(); return; }
      const hadNotes = selectedNoteIds.size > 0;
      const hadBars = Boolean(getSelectedBarRange());
      const hadTrack = Boolean(getActiveScoreTrackKey());
      if (hadNotes || hadBars || hadTrack) {
        if (hadNotes) clearSelection();
        if (hadBars) clearSelectedBarRange();
        if (hadTrack) setActiveScoreTrackKey(null);
        renderAll();
        return;
      }
      if (audioEngine.isPlaying) { audioEngine.stop(); updatePlayButtonUI(false); }
      return;
    }

    if (targetEl?.closest('.cs-wrap, .cs-menu')) return;

    if (e.key === 'Shift' && getPointerTool() === 'select' && !isShiftDrawActive()) {
      setShiftDrawActive(true);
      syncToolButtons();
      syncScorePointerCursor();
      return;
    }
    if (e.code === 'Space') {
      if (isHelpModalOpen() || isTemplatesModalOpen()) return;
      e.preventDefault();
      updatePlayButtonUI(audioEngine.toggle());
      return;
    }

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
      if (undo()) {
        pendingChangeLabel = 'Undo';
        audioEngine.syncAllChannelStrips();
        audioEngine.syncMasterFX();
        renderAll();
        const last = getLastChangeEntry();
        showToast(last ? `Undid (${last.summary}).` : 'Undid last change.');
      }
      return;
    }
    if (mod && (e.key.toLowerCase() === 'y' || (e.key.toLowerCase() === 'z' && e.shiftKey))) {
      e.preventDefault();
      if (redo()) {
        pendingChangeLabel = 'Redo';
        audioEngine.syncAllChannelStrips();
        audioEngine.syncMasterFX();
        renderAll();
        const last = getLastChangeEntry();
        showToast(last ? `Redid (${last.summary}).` : 'Redid change.');
      }
      return;
    }
    const barSel = getSelectedBarRange();
    const isDeleteKey = e.code === 'Delete' || e.code === 'Backspace' || e.key === 'Delete' || e.key === 'Backspace';

    if (mod && e.key.toLowerCase() === 'c') {
      if (selectedNoteIds.size > 0) { e.preventDefault(); runSelectionAction('copy'); return; }
      if (barSel) {
        e.preventDefault();
        const activeKey = getActiveScoreTrackKey();
        if (activeKey) {
          const activeTrack = getAllTracks(state).find((t) => getTrackKey(t) === activeKey);
          const name = activeTrack ? getTrackDisplayName(activeTrack, state) : activeKey;
          const n = copyTrackBarRange(activeKey, barSel.start, barSel.end);
          const lbl = barSel.start === barSel.end ? `Bar ${barSel.start + 1}` : `Bars ${barSel.start + 1}–${barSel.end + 1}`;
          showToast(`Copied ${name} ${lbl} (${n} note${n === 1 ? '' : 's'}) — Ctrl+V to paste.`);
          renderAll();
        } else {
          const count = copyBarRange(barSel.start, barSel.end);
          showToast(`Copied ${count} full bar${count === 1 ? '' : 's'} (all lines) — Ctrl+V to paste.`);
        }
        return;
      }
    }
    if (mod && e.key.toLowerCase() === 'x') {
      if (selectedNoteIds.size > 0) { e.preventDefault(); runSelectionAction('cut', e.shiftKey); return; }
      if (barSel) {
        e.preventDefault();
        const activeKey = getActiveScoreTrackKey();
        if (activeKey) {
          const activeTrack = getAllTracks(state).find((t) => getTrackKey(t) === activeKey);
          const name = activeTrack ? getTrackDisplayName(activeTrack, state) : activeKey;
          const n = copyTrackBarRange(activeKey, barSel.start, barSel.end);
          clearTrackBarRange(activeKey, barSel.start, barSel.end);
          const lbl = barSel.start === barSel.end ? `Bar ${barSel.start + 1}` : `Bars ${barSel.start + 1}–${barSel.end + 1}`;
          renderAll();
          showToast(`Cut ${name} ${lbl} (${n} note${n === 1 ? '' : 's'}) — Ctrl+V to paste.`);
        } else {
          const count = copyBarRange(barSel.start, barSel.end);
          clearBarRange(barSel.start, barSel.end);
          renderAll();
          showToast(`Cut ${count} full bar${count === 1 ? '' : 's'} (all lines) — Ctrl+V to paste.`);
        }
        return;
      }
    }
    if (mod && e.key.toLowerCase() === 'v') {
      if (getLastClipboardKind() === 'track-bars' && hasTrackBarClipboard()) {
        e.preventDefault();
        pasteCopiedNotes();
        return;
      }
      if (getLastClipboardKind() === 'bars' && barSel && hasBarClipboard()) {
        e.preventDefault();
        if (pasteBarRange(barSel.start)) {
          renderAll();
          showToast(`Pasted bars starting at Bar ${barSel.start + 1}.`);
        }
        return;
      }
      if (hasNoteClipboard()) {
        e.preventDefault();
        pasteCopiedNotes();
        return;
      }
      if (hasBarClipboard()) {
        e.preventDefault();
        const target = barSel ? barSel.start : state.selectedChordBar;
        if (pasteBarRange(target)) {
          renderAll();
          showToast(`Pasted bars starting at Bar ${target + 1}.`);
        }
        return;
      }
    }
    if (mod && e.key.toLowerCase() === 'd') {
      if (selectedNoteIds.size > 0) { e.preventDefault(); runSelectionAction('dup'); return; }
      if (barSel) {
        e.preventDefault();
        const res = duplicateBarRangeAt(barSel.start, barSel.end, barSel.end + 1);
        if (res) {
          setSelectedBarRange(res.newStart, res.newEnd, res.newStart);
          state.selectedChordBar = res.newStart;
          renderAll();
          showToast(`Duplicated to Bars ${res.newStart + 1}–${res.newEnd + 1}.`);
        }
        return;
      }
    }

    if (selectedNoteIds.size > 0 && state.mode !== 'soundlab') {
      if (isDeleteKey) { e.preventDefault(); runSelectionAction('delete', e.shiftKey); return; }
      if (e.code === 'ArrowUp') { e.preventDefault(); runSelectionAction('up', e.shiftKey || mod); return; }
      if (e.code === 'ArrowDown') { e.preventDefault(); runSelectionAction('down', e.shiftKey || mod); return; }
      if (e.code === 'ArrowLeft') { e.preventDefault(); runSelectionAction('left', e.shiftKey); return; }
      if (e.code === 'ArrowRight') { e.preventDefault(); runSelectionAction('right', e.shiftKey); return; }
    } else if (barSel && state.mode !== 'soundlab' && isDeleteKey) {
      e.preventDefault();
      if (e.shiftKey) {
        if (getTotalBars(state) <= 1) { showToast('Cannot delete the only bar.', true); return; }
        const rm = deleteBarRange(barSel.start, barSel.end);
        if (rm > 0) {
          const nb = Math.max(0, Math.min(getTotalBars(state) - 1, barSel.start));
          setSelectedBarRange(nb, nb, nb);
          state.selectedChordBar = nb;
          renderAll();
          showToast(`Deleted ${rm} bar${rm === 1 ? '' : 's'}.`);
        }
      } else {
        const activeKey = getActiveScoreTrackKey();
        const lbl = barSel.start === barSel.end ? `Bar ${barSel.start + 1}` : `Bars ${barSel.start + 1}–${barSel.end + 1}`;
        if (activeKey) {
          const activeTrack = getAllTracks(state).find((t) => getTrackKey(t) === activeKey);
          const name = activeTrack ? getTrackDisplayName(activeTrack, state) : activeKey;
          clearTrackBarRange(activeKey, barSel.start, barSel.end);
          renderAll();
          showToast(`Cleared ${name} in ${lbl} (Shift+Del deletes full bar).`);
        } else {
          clearBarRange(barSel.start, barSel.end);
          renderAll();
          showToast(`Cleared notes in ${lbl} (Shift+Del deletes bar).`);
        }
      }
      return;
    }

    // Alt+M / Alt+S: unmute or unsolo all instruments anywhere in the app
    if (!mod && e.altKey && !e.shiftKey) {
      if (e.code === 'KeyM') {
        e.preventDefault();
        const count = clearAllMutes(state);
        if (count) { renderAll(); showToast(`Unmuted ${count} instrument${count === 1 ? '' : 's'}.`); }
        else showToast('No muted instruments.');
        return;
      }
      if (e.code === 'KeyS') {
        e.preventDefault();
        const count = clearAllSolos(state);
        if (count) { renderAll(); showToast(`Unsoloed ${count} instrument${count === 1 ? '' : 's'}.`); }
        else showToast('No soloed instruments.');
        return;
      }
    }

    // Alt+N / Alt+R: insert note or rest after selected note on score
    if (!mod && e.altKey && state.mode !== 'soundlab' && selectedNoteIds.size > 0) {
      if (e.code === 'KeyN') { e.preventDefault(); runSelectionAction('note-after'); return; }
      if (e.code === 'KeyR') { e.preventDefault(); runSelectionAction('rest-after'); return; }
    }

    // Shift+2..8: stack diatonic interval above selected pitched note(s) to build chords fast
    if (!mod && !e.altKey && e.shiftKey && state.mode !== 'soundlab' && selectedNoteIds.size > 0) {
      const ivMap: Record<string, { steps: number; label: string }> = {
        Digit2: { steps: 1, label: '2nd' },
        Digit3: { steps: 2, label: '3rd' },
        Digit4: { steps: 3, label: '4th' },
        Digit5: { steps: 4, label: '5th' },
        Digit6: { steps: 5, label: '6th' },
        Digit7: { steps: 6, label: '7th' },
        Digit8: { steps: 7, label: 'octave' },
      };
      const iv = ivMap[e.code];
      if (iv) {
        e.preventDefault();
        const added = harmonizeSelectedNotes(selectedNoteIds, iv.steps);
        if (added.length) {
          audioEngine.ensureInit();
          const selAll = [...selectedNoteIds, ...added];
          const first = getSelectedNotes().find((i) => i.role !== 'rhythm' && !i.note.isRest);
          if (first) {
            const tr = getPitchedTrackById(first.trackId);
            const chordNotes = tr.notes
              .filter((n) => !n.isRest && n.startTick === first.note.startTick && (n.voice ?? 1) === (first.note.voice ?? 1))
              .sort((a, b) => a.pitchMidi - b.pitchMidi);
            const now = audioEngine.audioContext!.currentTime;
            chordNotes.slice(0, 6).forEach((n, idx) => audioEngine.triggerTrackNote(tr, n.pitchMidi, now + idx * 0.015, 0.45, 0.72));
          }
          setSelection(selAll);
          markGuideStep('edit');
          renderAll();
          showToast(`Stacked +${iv.label} (${added.length} tone${added.length === 1 ? '' : 's'}).`);
        } else {
          showToast(`That ${iv.label} is already in the chord.`);
        }
        return;
      }
    }

    // Notation shortcuts when not in Sound Lab
    if (!mod && !e.altKey && state.mode !== 'soundlab') {
      const durMap: Record<string, number> = { '1': 1920, '2': 960, '3': 480, '4': 240, '5': 120, '6': 60 };
      if (durMap[e.key]) {
        applyDurationToSelection('set', durMap[e.key]);
        return;
      }
      if (e.key === '.') {
        applyDurationToSelection('dot');
        return;
      }
      if (e.key === '=') {
        applyAccidentalToSelection('#');
        return;
      }
      if (e.key === '-') {
        applyAccidentalToSelection('b');
        return;
      }
      if (e.shiftKey && e.key.toLowerCase() === 'n' && selectedNoteIds.size > 0) {
        e.preventDefault();
        runSelectionAction('note-before'); return;
      }
      if (e.shiftKey && e.key.toLowerCase() === 'r' && selectedNoteIds.size > 0) {
        e.preventDefault();
        runSelectionAction('rest-before'); return;
      }
      if (e.key.toLowerCase() === 'n') {
        applyAccidentalToSelection('n');
        return;
      }
      if (e.key.toLowerCase() === 'r') {
        state.entryRest = !state.entryRest; syncEntryToolbarUI(); return;
      }
      if (e.key.toLowerCase() === 'e' && selectedNoteIds.size > 0) {
        toggleEnharmonicSpelling(selectedNoteIds);
        renderAll();
        showToast('Respelled enharmonically (♯↔♭).');
        return;
      }
      if (e.key.toLowerCase() === 'i' && selectedNoteIds.size > 0) {
        toggleNoteTie(selectedNoteIds); renderAll(); return;
      }
      if (e.key.toLowerCase() === 't' && !e.repeat && !state.recording) {
        applyDurationToSelection('triplet');
        return;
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
    if (e.key === 'Shift' && isShiftDrawActive()) {
      setShiftDrawActive(false);
      syncToolButtons();
      syncScorePointerCursor();
    }
    const midi = KEYBOARD_NOTE_MAP[e.key.toLowerCase()];
    if (midi !== undefined) {
      const lane = state.mode === 'soundlab' ? state.soundLabLane : state.drawerTab === 'pr' ? state.activePrLane : 'melody';
      highlightMiniPianoKey(getMiniPianoBaseMidi(lane) + (midi - 60), false);
    }
  });

  window.addEventListener('blur', () => {
    if (isShiftDrawActive()) {
      setShiftDrawActive(false);
      syncToolButtons();
      syncScorePointerCursor();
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
bindGlobalControls();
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
