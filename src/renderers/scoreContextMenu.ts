import { audioEngine } from '../audio/engine';
import { PPQ } from '../core/constants';
import { getBarAtTick, getBarDurationTicks, getBarKeyMode, getBarStartTick, getEffectiveEntryDuration } from '../core/meter';
import {
  getSelectedBarRange,
  isNoteSelected,
  pruneSelection,
  selectedNoteIds,
  setSelection,
  setSelectionSource,
} from '../core/selection';
import {
  buildChordOnSelectedNotes,
  copyNotes,
  copyTrackBarRange,
  deleteNotesOnScore,
  getNoteClipboardCount,
  getTrackBarClipboardInfo,
  getTrackDisplayName,
  getTrackKey,
  harmonizeSelectedNotes,
  hasNoteClipboard,
  insertEventAfterNote,
  insertEventBeforeNote,
  pasteNotes,
  pasteTrackBarRange,
  saveSnapshot,
  state,
} from '../core/state';
import type { NoteEvent, Track } from '../core/types';
import { markGuideStep } from '../ui/guide';
import { showToast } from '../ui/toast';
import { formatAnchorLabel } from './scoreTargets';

let activeNoteMenu: HTMLDivElement | null = null;

export function closeNoteContextMenu(): void {
  if (activeNoteMenu) {
    activeNoteMenu.remove();
    activeNoteMenu = null;
  }
}

function attachDismissListeners(menu: HTMLDivElement): void {
  document.body.appendChild(menu);
  activeNoteMenu = menu;

  const dismiss = (ev: MouseEvent) => {
    if (!menu.contains(ev.target as Node)) {
      closeNoteContextMenu();
      window.removeEventListener('mousedown', dismiss, true);
    }
  };
  const onKey = (ev: KeyboardEvent) => {
    if (ev.key === 'Escape') {
      ev.stopPropagation();
      closeNoteContextMenu();
      window.removeEventListener('keydown', onKey, true);
    }
  };
  window.setTimeout(() => {
    window.addEventListener('mousedown', dismiss, true);
    window.addEventListener('keydown', onKey, true);
  }, 0);
}

export function openNoteContextMenu(
  clientX: number,
  clientY: number,
  noteId: string,
  track: Track,
  note: NoteEvent,
  onChange: () => void
): void {
  closeNoteContextMenu();
  const barIdx = getBarAtTick(note.startTick, state);
  const barKey = getBarKeyMode(barIdx, state);
  const beat = ((note.startTick - getBarStartTick(barIdx, state)) / PPQ + 1).toFixed(1).replace(/\.0$/, '');
  const titleLabel = `${formatAnchorLabel(note, barKey)} · Bar ${barIdx + 1}, Beat ${beat}`;

  const menu = document.createElement('div');
  menu.className = 'bar-ctx-menu';
  menu.style.left = `${Math.min(window.innerWidth - 228, Math.max(8, clientX))}px`;
  menu.style.top = `${Math.min(window.innerHeight - 250, Math.max(8, clientY))}px`;

  const doInsert = (side: 'before' | 'after', isRest: boolean) => {
    const dur = getEffectiveEntryDuration(state.drawDuration, state.entryDotted, state.entryTriplet);
    const fn = side === 'after' ? insertEventAfterNote : insertEventBeforeNote;
    const res = fn(noteId, {
      isRest,
      durationTicks: dur,
      pitchMidi: note.pitchMidi,
      tuplet: state.entryTriplet ? { actual: 3, normal: 2 } : null,
      overflow: 'fit',
    });
    if (res.overflowedBar !== null) {
      showToast(`Not enough room in Bar ${res.overflowedBar} — shorten or delete a note first.`, true);
      return;
    }
    if (res.note) {
      setSelectionSource('score');
      setSelection([res.note.id]);
      if (!isRest && res.track) {
        audioEngine.ensureInit();
        audioEngine.triggerTrackNote(res.track, res.note.pitchMidi, audioEngine.audioContext!.currentTime, 0.28, 0.8);
      }
      markGuideStep('edit');
      onChange();
      const trimNote = res.trimmed ? ' (trimmed bar end — Undo to revert)' : '';
      showToast(`Inserted ${isRest ? 'rest' : 'note'} ${side}${trimNote}.`);
    }
  };

  const addItem = (label: string, shortcut: string, fn: () => void, danger = false) => {
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = `bar-ctx-item${danger ? ' is-danger' : ''}`;
    btn.innerHTML = `<span>${label}</span><span class="font-mono-tech text-[10px] text-[#8C93A0]">${shortcut}</span>`;
    btn.addEventListener('click', () => {
      closeNoteContextMenu();
      fn();
    });
    menu.appendChild(btn);
  };

  const title = document.createElement('div');
  title.className = 'bar-ctx-title';
  title.textContent = `${getTrackDisplayName(track, state)} · ${titleLabel}`;
  menu.appendChild(title);

  addItem('Insert Note Before', 'Shift+N', () => doInsert('before', false));
  addItem('Insert Rest Before', 'Shift+R', () => doInsert('before', true));
  addItem('Insert Note After', 'Alt+N', () => doInsert('after', false));
  addItem('Insert Rest After', 'Alt+R', () => doInsert('after', true));

  const sep = document.createElement('div');
  sep.className = 'bar-ctx-sep';
  menu.appendChild(sep);

  const trackKey = getTrackKey(track);
  const trackName = getTrackDisplayName(track, state);
  const selBarRange = getSelectedBarRange();
  const rangeStart = selBarRange && barIdx >= selBarRange.start && barIdx <= selBarRange.end ? selBarRange.start : barIdx;
  const rangeEnd = selBarRange && barIdx >= selBarRange.start && barIdx <= selBarRange.end ? selBarRange.end : barIdx;
  const rangeLbl = rangeStart === rangeEnd ? `Bar ${rangeStart + 1}` : `Bars ${rangeStart + 1}–${rangeEnd + 1}`;
  const tbClip = getTrackBarClipboardInfo();

  if (!note.isRest) {
    const chordIds = selectedNoteIds.size > 0 && isNoteSelected(noteId) ? new Set(selectedNoteIds) : new Set([noteId]);
    addItem('Stack 3rd Above', 'Shift+3', () => {
      const added = harmonizeSelectedNotes(chordIds, 2);
      if (!added.length) { showToast('That 3rd is already in the chord.'); return; }
      onChange();
      showToast(`Added ${added.length} 3rd${added.length === 1 ? '' : 's'} above.`);
    });
    addItem('Stack 5th Above', 'Shift+5', () => {
      const added = harmonizeSelectedNotes(chordIds, 4);
      if (!added.length) { showToast('That 5th is already in the chord.'); return; }
      onChange();
      showToast(`Added ${added.length} 5th${added.length === 1 ? '' : 's'} above.`);
    });
    addItem('Build Key Triad (1-3-5)', '', () => {
      const res = buildChordOnSelectedNotes(chordIds, 'diatonic');
      if (!res.chordNoteIds.length) return;
      setSelection(res.chordNoteIds);
      if (res.track && res.rootPitches.length) {
        audioEngine.ensureInit();
        const now = audioEngine.audioContext!.currentTime;
        res.rootPitches.slice(0, 6).forEach((m, i) => audioEngine.triggerTrackNote(res.track!, m, now + i * 0.015, 0.5, 0.72));
      }
      onChange();
    });
    const sepChord = document.createElement('div');
    sepChord.className = 'bar-ctx-sep';
    menu.appendChild(sepChord);
  }

  addItem('Copy Note(s)', 'Ctrl+C', () => {
    const ids = selectedNoteIds.size > 0 && isNoteSelected(noteId) ? new Set(selectedNoteIds) : new Set([noteId]);
    const n = copyNotes(ids);
    showToast(`Copied ${n} note${n === 1 ? '' : 's'} — click any instrument and press Ctrl+V.`);
    onChange();
  });
  addItem(`Copy ${trackName} ${rangeLbl}`, '', () => {
    const n = copyTrackBarRange(trackKey, rangeStart, rangeEnd);
    showToast(`Copied ${trackName} ${rangeLbl} (${n} note${n === 1 ? '' : 's'}) — paste onto any instrument.`);
  });
  if (tbClip && tbClip.isRhythm === (track.role === 'rhythm')) {
    addItem(`Paste ${tbClip.sourceTrackName} (${tbClip.barCount}b) Here`, '', () => {
      const res = pasteTrackBarRange(trackKey, barIdx);
      if (res.blockedReason) { showToast(res.blockedReason, true); return; }
      onChange();
      showToast(`Pasted ${res.pastedNotes} note${res.pastedNotes === 1 ? '' : 's'} into ${trackName} from Bar ${barIdx + 1}.`);
    });
  }
  if (hasNoteClipboard()) {
    addItem(`Paste ${getNoteClipboardCount()} Note(s) into ${trackName}`, 'Ctrl+V', () => {
      const created = pasteNotes(getBarStartTick(barIdx, state), trackKey, state, { scoreMode: true });
      if (!created.length) { showToast(`Could not paste those notes into ${trackName}.`, true); return; }
      setSelectionSource('score');
      setSelection(created);
      onChange();
      showToast(`Pasted ${created.length} note${created.length === 1 ? '' : 's'} into ${trackName} from Bar ${barIdx + 1}.`);
    });
  }

  const sep2 = document.createElement('div');
  sep2.className = 'bar-ctx-sep';
  menu.appendChild(sep2);

  if (!note.isRest) {
    addItem('Replace with Rest', 'Del', () => {
      deleteNotesOnScore(new Set([noteId]), state, { collapse: false });
      pruneSelection();
      markGuideStep('edit');
      onChange();
    });
  }
  addItem(note.isRest ? 'Remove Rest & Close Gap' : 'Delete & Close Gap', 'Shift+Del', () => {
    deleteNotesOnScore(new Set([noteId]), state, { collapse: true });
    pruneSelection();
    markGuideStep('edit');
    onChange();
  }, true);

  attachDismissListeners(menu);
}

export function openStaffContextMenu(
  clientX: number,
  clientY: number,
  track: Track,
  barIdx: number,
  onChange: () => void
): void {
  closeNoteContextMenu();
  const trackKey = getTrackKey(track);
  const trackName = getTrackDisplayName(track, state);
  const isRhythm = track.role === 'rhythm';
  const selBarRange = getSelectedBarRange();
  const rangeStart = selBarRange && barIdx >= selBarRange.start && barIdx <= selBarRange.end ? selBarRange.start : barIdx;
  const rangeEnd = selBarRange && barIdx >= selBarRange.start && barIdx <= selBarRange.end ? selBarRange.end : barIdx;
  const rangeLbl = rangeStart === rangeEnd ? `Bar ${rangeStart + 1}` : `Bars ${rangeStart + 1}–${rangeEnd + 1}`;
  const tbClip = getTrackBarClipboardInfo();

  const menu = document.createElement('div');
  menu.className = 'bar-ctx-menu';
  menu.style.left = `${Math.min(window.innerWidth - 246, Math.max(8, clientX))}px`;
  menu.style.top = `${Math.min(window.innerHeight - 230, Math.max(8, clientY))}px`;

  const addItem = (label: string, shortcut: string, fn: () => void, danger = false, disabled = false) => {
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.disabled = disabled;
    btn.className = `bar-ctx-item${danger ? ' is-danger' : ''}`;
    btn.innerHTML = `<span>${label}</span><span class="font-mono-tech text-[10px] text-[#8C93A0]">${shortcut}</span>`;
    btn.addEventListener('click', () => {
      closeNoteContextMenu();
      fn();
    });
    menu.appendChild(btn);
  };

  const title = document.createElement('div');
  title.className = 'bar-ctx-title';
  title.textContent = `${trackName} · ${rangeLbl}`;
  menu.appendChild(title);

  addItem(`Copy ${trackName} ${rangeLbl}`, '', () => {
    const n = copyTrackBarRange(trackKey, rangeStart, rangeEnd);
    showToast(`Copied ${trackName} ${rangeLbl} (${n} note${n === 1 ? '' : 's'}) — right-click any instrument to paste.`);
  });

  if (tbClip) {
    const compatible = tbClip.isRhythm === isRhythm;
    addItem(
      `Paste ${tbClip.sourceTrackName} (${tbClip.barCount}b) Here`,
      compatible ? '' : 'Type mismatch',
      () => {
        const res = pasteTrackBarRange(trackKey, barIdx);
        if (res.blockedReason) { showToast(res.blockedReason, true); return; }
        onChange();
        showToast(`Pasted ${res.pastedNotes} note${res.pastedNotes === 1 ? '' : 's'} into ${trackName} from Bar ${barIdx + 1}.`);
      },
      false,
      !compatible
    );
  }

  if (hasNoteClipboard()) {
    addItem(`Paste ${getNoteClipboardCount()} Copied Note(s) Here`, 'Ctrl+V', () => {
      const created = pasteNotes(getBarStartTick(barIdx, state), trackKey, state, { scoreMode: true });
      if (!created.length) { showToast(`Could not paste those notes into ${trackName}.`, true); return; }
      setSelectionSource('score');
      setSelection(created);
      onChange();
      showToast(`Pasted ${created.length} note${created.length === 1 ? '' : 's'} into ${trackName} from Bar ${barIdx + 1}.`);
    });
  }

  const sep = document.createElement('div');
  sep.className = 'bar-ctx-sep';
  menu.appendChild(sep);

  addItem(`Clear ${trackName} ${rangeLbl}`, '', () => {
    const startTick = getBarStartTick(rangeStart, state);
    const endTick = getBarStartTick(rangeEnd, state) + getBarDurationTicks(rangeEnd, state);
    saveSnapshot();
    track.notes = track.notes.filter((n) => n.startTick < startTick || n.startTick >= endTick);
    pruneSelection();
    onChange();
    showToast(`Cleared ${trackName} ${rangeLbl}.`);
  }, true);

  attachDismissListeners(menu);
}
