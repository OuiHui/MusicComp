import { audioEngine } from '../audio/engine';
import { getLastChangeEntry } from '../core/changeLog';
import { KEYBOARD_NOTE_MAP } from '../core/constants';
import {
  clearSelectedBarRange,
  clearSelection,
  getActiveScoreTrackKey,
  getPointerTool,
  getSelectedBarRange,
  getSelectedNotes,
  isShiftDrawActive,
  selectedNoteIds,
  setActiveScoreTrackKey,
  setSelectedBarRange,
  setSelection,
  setShiftDrawActive,
} from '../core/selection';
import {
  clearAllMutes,
  clearAllSolos,
  clearBarRange,
  clearTrackBarRange,
  copyBarRange,
  copyTrackBarRange,
  deleteBarRange,
  duplicateBarRangeAt,
  getAllTracks,
  getPitchedTrackById,
  getTotalBars,
  getTrackDisplayName,
  getTrackKey,
  harmonizeSelectedNotes,
  hasBarClipboard,
  hasNoteClipboard,
  hasTrackBarClipboard,
  getLastClipboardKind,
  pasteBarRange,
  redo,
  state,
  toggleEnharmonicSpelling,
  toggleNoteSlur,
  toggleNoteTie,
  undo,
} from '../core/state';
import { SCORE_ZOOM_STEP } from '../renderers/scoreDraw';
import { syncScorePointerCursor } from '../renderers/scoreSvg';
import { getMiniPianoBaseMidi, highlightMiniPianoKey } from '../renderers/soundLab';
import { closeChangesModal, closeSaveReviewModal, isChangesModalOpen, isSaveReviewModalOpen } from './changeReview';
import { closeHelpModal, closeTemplatesModal, isHelpModalOpen, isTemplatesModalOpen, markGuideStep } from './guide';
import { applyAccidentalToSelection, applyDurationToSelection, pasteCopiedNotes, runSelectionAction, selectAllActiveNotes } from './selectionActions';
import { showToast } from './toast';
import { resetPrZoom, resetScoreZoom, syncEntryToolbarUI, syncToolButtons, zoomPrBy, zoomScoreBy } from './toolbarSync';
import { closeTrackLibraryModal, isTrackLibraryOpen, quickSaveActiveTrack } from './trackLibrary';
import { closeFileMenu, closeKeyModal, closeMetaModal, closeMeterModal, isFileMenuOpen, updatePlayButtonUI } from './transport';

export interface ShortcutHooks {
  onChange: () => void;
  setPendingChangeLabel: (label: string) => void;
}

/** Bind global keyboard shortcuts, browser zoom interception, and musical typing. */
export function bindKeyboardAndZoomShortcuts({ onChange, setPendingChangeLabel }: ShortcutHooks): void {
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
        if (isZoomIn) zoomPrBy(40, onChange);
        else if (isZoomOut) zoomPrBy(-40, onChange);
        else resetPrZoom(onChange);
      } else {
        if (isZoomIn) zoomScoreBy(SCORE_ZOOM_STEP, onChange);
        else if (isZoomOut) zoomScoreBy(-SCORE_ZOOM_STEP, onChange);
        else resetScoreZoom(onChange);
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
        zoomPrBy(zoomIn ? 40 : -40, onChange);
      } else {
        zoomScoreBy(zoomIn ? SCORE_ZOOM_STEP : -SCORE_ZOOM_STEP, onChange);
      }
    },
    { passive: false, capture: true }
  );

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
        onChange();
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
      void quickSaveActiveTrack(onChange);
      return;
    }
    if (mod && e.key.toLowerCase() === 'a' && state.mode !== 'soundlab') {
      e.preventDefault(); selectAllActiveNotes(onChange); return;
    }
    if (mod && e.key.toLowerCase() === 'z' && !e.shiftKey) {
      e.preventDefault();
      if (undo()) {
        setPendingChangeLabel('Undo');
        audioEngine.syncAllChannelStrips();
        audioEngine.syncMasterFX();
        onChange();
        const last = getLastChangeEntry();
        showToast(last ? `Undid (${last.summary}).` : 'Undid last change.');
      }
      return;
    }
    if (mod && (e.key.toLowerCase() === 'y' || (e.key.toLowerCase() === 'z' && e.shiftKey))) {
      e.preventDefault();
      if (redo()) {
        setPendingChangeLabel('Redo');
        audioEngine.syncAllChannelStrips();
        audioEngine.syncMasterFX();
        onChange();
        const last = getLastChangeEntry();
        showToast(last ? `Redid (${last.summary}).` : 'Redid change.');
      }
      return;
    }
    const barSel = getSelectedBarRange();
    const isDeleteKey = e.code === 'Delete' || e.code === 'Backspace' || e.key === 'Delete' || e.key === 'Backspace';

    if (mod && e.key.toLowerCase() === 'c') {
      if (selectedNoteIds.size > 0) { e.preventDefault(); runSelectionAction('copy', false, onChange); return; }
      if (barSel) {
        e.preventDefault();
        const activeKey = getActiveScoreTrackKey();
        if (activeKey) {
          const activeTrack = getAllTracks(state).find((t) => getTrackKey(t) === activeKey);
          const name = activeTrack ? getTrackDisplayName(activeTrack, state) : activeKey;
          const n = copyTrackBarRange(activeKey, barSel.start, barSel.end);
          const lbl = barSel.start === barSel.end ? `Bar ${barSel.start + 1}` : `Bars ${barSel.start + 1}–${barSel.end + 1}`;
          showToast(`Copied ${name} ${lbl} (${n} note${n === 1 ? '' : 's'}) — Ctrl+V to paste.`);
          onChange();
        } else {
          const count = copyBarRange(barSel.start, barSel.end);
          showToast(`Copied ${count} full bar${count === 1 ? '' : 's'} (all lines) — Ctrl+V to paste.`);
        }
        return;
      }
    }
    if (mod && e.key.toLowerCase() === 'x') {
      if (selectedNoteIds.size > 0) { e.preventDefault(); runSelectionAction('cut', e.shiftKey, onChange); return; }
      if (barSel) {
        e.preventDefault();
        const activeKey = getActiveScoreTrackKey();
        if (activeKey) {
          const activeTrack = getAllTracks(state).find((t) => getTrackKey(t) === activeKey);
          const name = activeTrack ? getTrackDisplayName(activeTrack, state) : activeKey;
          const n = copyTrackBarRange(activeKey, barSel.start, barSel.end);
          clearTrackBarRange(activeKey, barSel.start, barSel.end);
          const lbl = barSel.start === barSel.end ? `Bar ${barSel.start + 1}` : `Bars ${barSel.start + 1}–${barSel.end + 1}`;
          onChange();
          showToast(`Cut ${name} ${lbl} (${n} note${n === 1 ? '' : 's'}) — Ctrl+V to paste.`);
        } else {
          const count = copyBarRange(barSel.start, barSel.end);
          clearBarRange(barSel.start, barSel.end);
          onChange();
          showToast(`Cut ${count} full bar${count === 1 ? '' : 's'} (all lines) — Ctrl+V to paste.`);
        }
        return;
      }
    }
    if (mod && e.key.toLowerCase() === 'v') {
      if (getLastClipboardKind() === 'track-bars' && hasTrackBarClipboard()) {
        e.preventDefault();
        pasteCopiedNotes(onChange);
        return;
      }
      if (getLastClipboardKind() === 'bars' && barSel && hasBarClipboard()) {
        e.preventDefault();
        if (pasteBarRange(barSel.start)) {
          onChange();
          showToast(`Pasted bars starting at Bar ${barSel.start + 1}.`);
        }
        return;
      }
      if (hasNoteClipboard()) {
        e.preventDefault();
        pasteCopiedNotes(onChange);
        return;
      }
      if (hasBarClipboard()) {
        e.preventDefault();
        const target = barSel ? barSel.start : state.selectedChordBar;
        if (pasteBarRange(target)) {
          onChange();
          showToast(`Pasted bars starting at Bar ${target + 1}.`);
        }
        return;
      }
    }
    if (mod && e.key.toLowerCase() === 'd') {
      if (selectedNoteIds.size > 0) { e.preventDefault(); runSelectionAction('dup', false, onChange); return; }
      if (barSel) {
        e.preventDefault();
        const res = duplicateBarRangeAt(barSel.start, barSel.end, barSel.end + 1);
        if (res) {
          setSelectedBarRange(res.newStart, res.newEnd, res.newStart);
          state.selectedChordBar = res.newStart;
          onChange();
          showToast(`Duplicated to Bars ${res.newStart + 1}–${res.newEnd + 1}.`);
        }
        return;
      }
    }

    if (selectedNoteIds.size > 0 && state.mode !== 'soundlab') {
      if (isDeleteKey) { e.preventDefault(); runSelectionAction('delete', e.shiftKey, onChange); return; }
      if (e.code === 'ArrowUp') { e.preventDefault(); runSelectionAction('up', e.shiftKey || mod, onChange); return; }
      if (e.code === 'ArrowDown') { e.preventDefault(); runSelectionAction('down', e.shiftKey || mod, onChange); return; }
      if (e.code === 'ArrowLeft') { e.preventDefault(); runSelectionAction('left', e.shiftKey, onChange); return; }
      if (e.code === 'ArrowRight') { e.preventDefault(); runSelectionAction('right', e.shiftKey, onChange); return; }
    } else if (barSel && state.mode !== 'soundlab' && isDeleteKey) {
      e.preventDefault();
      if (e.shiftKey) {
        if (getTotalBars(state) <= 1) { showToast('Cannot delete the only bar.', true); return; }
        const rm = deleteBarRange(barSel.start, barSel.end);
        if (rm > 0) {
          const nb = Math.max(0, Math.min(getTotalBars(state) - 1, barSel.start));
          setSelectedBarRange(nb, nb, nb);
          state.selectedChordBar = nb;
          onChange();
          showToast(`Deleted ${rm} bar${rm === 1 ? '' : 's'}.`);
        }
      } else {
        const activeKey = getActiveScoreTrackKey();
        const lbl = barSel.start === barSel.end ? `Bar ${barSel.start + 1}` : `Bars ${barSel.start + 1}–${barSel.end + 1}`;
        if (activeKey) {
          const activeTrack = getAllTracks(state).find((t) => getTrackKey(t) === activeKey);
          const name = activeTrack ? getTrackDisplayName(activeTrack, state) : activeKey;
          clearTrackBarRange(activeKey, barSel.start, barSel.end);
          onChange();
          showToast(`Cleared ${name} in ${lbl} (Shift+Del deletes full bar).`);
        } else {
          clearBarRange(barSel.start, barSel.end);
          onChange();
          showToast(`Cleared notes in ${lbl} (Shift+Del deletes bar).`);
        }
      }
      return;
    }

    if (!mod && e.altKey && !e.shiftKey) {
      if (e.code === 'KeyM') {
        e.preventDefault();
        const count = clearAllMutes(state);
        if (count) { onChange(); showToast(`Unmuted ${count} instrument${count === 1 ? '' : 's'}.`); }
        else showToast('No muted instruments.');
        return;
      }
      if (e.code === 'KeyS') {
        e.preventDefault();
        const count = clearAllSolos(state);
        if (count) { onChange(); showToast(`Unsoloed ${count} instrument${count === 1 ? '' : 's'}.`); }
        else showToast('No soloed instruments.');
        return;
      }
    }

    if (!mod && e.altKey && state.mode !== 'soundlab' && selectedNoteIds.size > 0) {
      if (e.code === 'KeyN') { e.preventDefault(); runSelectionAction('note-after', false, onChange); return; }
      if (e.code === 'KeyR') { e.preventDefault(); runSelectionAction('rest-after', false, onChange); return; }
    }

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
          onChange();
          showToast(`Stacked +${iv.label} (${added.length} tone${added.length === 1 ? '' : 's'}).`);
        } else {
          showToast(`That ${iv.label} is already in the chord.`);
        }
        return;
      }
    }

    if (!mod && !e.altKey && state.mode !== 'soundlab') {
      const durMap: Record<string, number> = { '1': 1920, '2': 960, '3': 480, '4': 240, '5': 120, '6': 60 };
      if (durMap[e.key]) {
        applyDurationToSelection('set', durMap[e.key], onChange);
        return;
      }
      if (e.key === '.') {
        applyDurationToSelection('dot', undefined, onChange);
        return;
      }
      if (e.key === '=') {
        applyAccidentalToSelection('#', onChange);
        return;
      }
      if (e.key === '-') {
        applyAccidentalToSelection('b', onChange);
        return;
      }
      if (e.shiftKey && e.key.toLowerCase() === 'n' && selectedNoteIds.size > 0) {
        e.preventDefault();
        runSelectionAction('note-before', false, onChange); return;
      }
      if (e.shiftKey && e.key.toLowerCase() === 'r' && selectedNoteIds.size > 0) {
        e.preventDefault();
        runSelectionAction('rest-before', false, onChange); return;
      }
      if (e.key.toLowerCase() === 'n') {
        applyAccidentalToSelection('n', onChange);
        return;
      }
      if (e.key.toLowerCase() === 'r') {
        state.entryRest = !state.entryRest; syncEntryToolbarUI(); return;
      }
      if (e.key.toLowerCase() === 'e' && selectedNoteIds.size > 0) {
        toggleEnharmonicSpelling(selectedNoteIds);
        onChange();
        showToast('Respelled enharmonically (♯↔♭).');
        return;
      }
      if (e.key.toLowerCase() === 'i' && selectedNoteIds.size > 0) {
        toggleNoteTie(selectedNoteIds); onChange(); return;
      }
      if (e.key.toLowerCase() === 't' && !e.repeat && !state.recording) {
        applyDurationToSelection('triplet', undefined, onChange);
        return;
      }
      if (e.key === '[') {
        state.selectedChordBar = Math.max(0, state.selectedChordBar - 1);
        if (state.activeBar >= 0) state.activeBar = state.selectedChordBar;
        onChange(); return;
      }
      if (e.key === ']') {
        state.selectedChordBar = Math.min(getTotalBars(state) - 1, state.selectedChordBar + 1);
        if (state.activeBar >= 0) state.activeBar = state.selectedChordBar;
        onChange(); return;
      }
      if (e.shiftKey && e.key.toLowerCase() === 's' && selectedNoteIds.size > 0) {
        toggleNoteSlur(selectedNoteIds); onChange(); return;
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
          if (audioEngine.recordLiveNote(lane, pitched, 0.85)) onChange();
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
