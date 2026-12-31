import { audioEngine } from '../audio/engine';
import { getBarAtTick, getBarKeyMode, getBarStartTick, getEffectiveEntryDuration } from '../core/meter';
import {
  clearSelection,
  getActiveScoreTrackKey,
  getSelectedBarRange,
  getSelectedNotes,
  getSelectionSource,
  selectedNoteIds,
  setSelection,
  setSelectionSource,
} from '../core/selection';
import {
  applyScoreDurationMutation,
  copyNotes,
  deleteNotesByIds,
  deleteNotesOnScore,
  duplicateNotes,
  getAdjacentNoteId,
  getAllTracks,
  getLastClipboardKind,
  getPitchedTrackById,
  getTrackDisplayName,
  getTrackInstrument,
  getTrackKey,
  harmonizeSelectedNotes,
  hasNoteClipboard,
  hasTrackBarClipboard,
  insertEventAfterNote,
  insertEventBeforeNote,
  moveSelectedNotes,
  pasteNotes,
  pasteTrackBarRange,
  scaleSelectedRhythm,
  setNoteAccidental,
  setNoteDuration,
  state,
  toggleNoteDot,
  toggleNoteTriplet,
} from '../core/state';
import { getKeySigAlter, getScoreTranspositionOffset, spellMidiForKey } from '../core/theory';
import type { AccidentalType } from '../core/types';
import { markGuideStep } from './guide';
import { showToast } from './toast';
import { ACC_LABELS, syncEntryToolbarUI, syncSelectionUI } from './toolbarSync';

/** Apply a duration preset, dot, or triplet toggle to selected notes or entry state. */
export function applyDurationToSelection(
  mode: 'set' | 'dot' | 'triplet',
  baseTicks: number | undefined,
  onChange: () => void
): void {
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
    onChange();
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
  onChange();
}

/** Apply an accidental to selected pitched notes or entry state. */
export function applyAccidentalToSelection(acc: AccidentalType, onChange: () => void): void {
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
  onChange();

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

export function pasteCopiedNotes(onChange: () => void): void {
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
    onChange();
    showToast(`Pasted ${res.pastedNotes} note${res.pastedNotes === 1 ? '' : 's'} into ${destLabel} from Bar ${targetBar + 1}.`);
    return;
  }
  if (!hasNoteClipboard()) return;
  const fromPr = state.drawerTab === 'pr' && getSelectionSource() === 'pr';
  const targetTrackKey = fromPr ? state.activePrLane : (getActiveScoreTrackKey() ?? undefined);
  const targetTick = getBarStartTick(state.selectedChordBar, state);
  const created = pasteNotes(targetTick, targetTrackKey, state, { scoreMode: !fromPr });
  if (!created.length) {
    showToast(
      targetTrackKey
        ? 'Could not paste those notes onto the selected instrument (or bar is full).'
        : 'No room left to paste notes from this bar.',
      true
    );
    return;
  }
  setSelectionSource(fromPr ? 'pr' : 'score');
  setSelection(created);
  markGuideStep('edit');
  onChange();
  const destTrack = targetTrackKey ? getAllTracks(state).find((t) => getTrackKey(t) === targetTrackKey) : null;
  const destTxt = destTrack ? ` into ${getTrackDisplayName(destTrack, state)}` : '';
  showToast(`Pasted ${created.length} note${created.length === 1 ? '' : 's'}${destTxt} from Bar ${state.selectedChordBar + 1}.`);
}

export function selectAllActiveNotes(onChange: () => void): void {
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
  onChange();
  showToast(`Selected ${track.notes.length} ${trackLabel} notes.`);
}

export function runSelectionAction(action: string, fine: boolean, onChange: () => void): void {
  if (action === 'paste') {
    pasteCopiedNotes(onChange);
    return;
  }
  if (!selectedNoteIds.size) return;
  if (action === 'clear') {
    clearSelection();
    onChange();
    return;
  }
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
      onChange();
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
      if (removed > 0) {
        markGuideStep('edit');
        onChange();
        showToast(`Deleted ${removed} note${removed === 1 ? '' : 's'}.`);
      }
    } else {
      const res = deleteNotesOnScore(selectedNoteIds, state, { collapse: fine });
      clearSelection();
      if (res.deleted > 0 || res.rested > 0) {
        markGuideStep('edit');
        onChange();
        if (res.rested > 0 && res.deleted === 0) {
          showToast(`Replaced ${res.rested} note${res.rested === 1 ? '' : 's'} with explicit rest${res.rested === 1 ? '' : 's'} (Shift+Del removes gap).`);
        } else {
          showToast(`Deleted ${res.deleted + res.rested} item${res.deleted + res.rested === 1 ? '' : 's'}${res.reflowed > 0 ? ' and closed gap' : ''}.`);
        }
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
    onChange();
    showToast(`Cut ${n} note${n === 1 ? '' : 's'} — Ctrl+V to paste.`);
    return;
  }
  if (action === 'dup') {
    const newIds = duplicateNotes(selectedNoteIds, state, { scoreMode: !isPr });
    if (newIds.length) {
      setSelectionSource(isPr ? 'pr' : 'score');
      setSelection(newIds);
      markGuideStep('edit');
      onChange();
      showToast(`Duplicated ${newIds.length} note${newIds.length === 1 ? '' : 's'}.`);
    } else {
      showToast('No room left in song to duplicate.', true);
    }
    return;
  }
  if (action === 'harm3') {
    const newIds = harmonizeSelectedNotes(selectedNoteIds, 2);
    onChange();
    showToast(`Harmonized +3rd (${newIds.length} notes).`);
    return;
  }
  if (action === 'rhy2') {
    scaleSelectedRhythm(selectedNoteIds, 2);
    onChange();
    showToast('Doubled rhythm (augmentation).');
    return;
  }
  if (action === 'rhyHalf') {
    scaleSelectedRhythm(selectedNoteIds, 0.5);
    onChange();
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
          onChange();
        }
        return;
      }
    } else {
      moveSelectedNotes(selectedNoteIds, { deltaTicks: (action === 'left' ? -1 : 1) * (fine ? 60 : 240) });
    }
  }
  markGuideStep('edit');
  onChange();
}
