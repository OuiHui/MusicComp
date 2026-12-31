import {
  classifyDurationTicks,
  formatKeyShort,
  formatTimeSig,
  getAllSignatureChanges,
  getBarAtTick,
  getBarKeyMode,
  getBarTimeSig,
} from '../core/meter';
import {
  getActiveScoreTrackKey,
  getEffectivePointerTool,
  getSelectedBarRange,
  getSelectedNotes,
  selectedNoteIds,
  setSelectedBarRange,
} from '../core/selection';
import {
  getAllTracks,
  getLastClipboardKind,
  getMuteSoloCounts,
  getNoteClipboardCount,
  getTotalBars,
  getTrackBarClipboardInfo,
  getTrackDisplayName,
  getTrackInstrument,
  getTrackKey,
  hasNoteClipboard,
  setKeySignatureChange,
  setTimeSignature,
  state,
} from '../core/state';
import { getKeySigAlter, getScoreTranspositionOffset, spellMidiForKey } from '../core/theory';
import type { AccidentalType, AppMode } from '../core/types';
import { renderMixerView } from '../renderers/mixer';
import { renderPianoRoll } from '../renderers/pianoRoll';
import {
  DEFAULT_SCORE_ZOOM,
  MAX_SCORE_ZOOM,
  MIN_SCORE_ZOOM,
  getScoreZoomScale,
  getShowChordSymbols,
} from '../renderers/scoreDraw';
import { getShowNoteNames } from '../renderers/scoreSvg';
import { syncSoundLabUI } from '../renderers/soundLab';
import { renderStudyButtons } from './inspector';
import { showToast } from './toast';
import { openKeyModal, openMeterModal } from './transport';

export const DURATION_LABELS: Record<number, string> = {
  1920: '1',
  960: '½',
  480: '¼',
  240: '⅛',
  120: '1/16',
  60: '1/32',
};

export const ACC_LABELS: Record<AccidentalType, string> = {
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

/** Switch the top-level stage view (sketch / decompose / soundlab / mixer). */
export function syncModeView(mode: AppMode, onChange: () => void): void {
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
  if (mode === 'mixer') {
    renderMixerView({
      onChange,
      onJumpToSoundLab: (trackKey) => jumpToSoundLab(trackKey, onChange),
    });
  }
  if (mode === 'decompose') renderStudyButtons();
}

export function jumpToSoundLab(trackKey: string, onChange: () => void): void {
  state.soundLabLane = trackKey;
  syncModeView('soundlab', onChange);
}

export function syncNoteNamesButton(): void {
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

export function getSelectedDurationState(): {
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

export function getSelectedAccidentalState(): { acc: AccidentalType | null; label: string } {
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

export function syncEntryToolbarUI(): void {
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

export function syncToolButtons(): void {
  const cur = getEffectivePointerTool();
  document.querySelectorAll<HTMLButtonElement>('.tool-btn').forEach((b) => {
    const active = b.dataset.tool === cur;
    b.className = `tool-btn font-semibold rounded-[3px] cursor-pointer ${
      active ? 'bg-[#E8E4DA] text-[#141517]' : 'text-[#A6A196] hover:text-[#E8E4DA]'
    }`;
  });
}

export function syncArrangementUI(): void {
  const total = getTotalBars(state);
  const count = document.getElementById('arr-bar-count');
  if (count) count.textContent = `${total} Bar${total === 1 ? '' : 's'}`;
}

export function syncSelectionUI(): void {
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

export function syncMuteSoloUI(): void {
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

export function syncBarSelectionUI(): void {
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

export function syncSigChangesStrip(onChange: () => void): void {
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
      onChange();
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
      onChange();
    })
  );
}

export function syncZoomUI(): void {
  const btn = document.getElementById('btn-score-zoom-reset');
  if (btn) btn.textContent = `${Math.round(getScoreZoomScale() * 100)}%`;
}

export function zoomScoreBy(delta: number, onChange: () => void): void {
  const next = Math.max(MIN_SCORE_ZOOM, Math.min(MAX_SCORE_ZOOM, (state.scoreZoom || DEFAULT_SCORE_ZOOM) + delta));
  if (next !== state.scoreZoom) {
    state.scoreZoom = next;
    onChange();
  }
}

export function resetScoreZoom(onChange: () => void): void {
  if (state.scoreZoom !== DEFAULT_SCORE_ZOOM) {
    state.scoreZoom = DEFAULT_SCORE_ZOOM;
    onChange();
  }
}

export function zoomPrBy(delta: number, onChange: () => void): void {
  const next = Math.max(160, Math.min(420, (state.prZoom || 240) + delta));
  if (next !== state.prZoom) {
    state.prZoom = next;
    renderPianoRoll(onChange);
  }
}

export function resetPrZoom(onChange: () => void): void {
  if (state.prZoom !== 240) {
    state.prZoom = 240;
    renderPianoRoll(onChange);
  }
}
