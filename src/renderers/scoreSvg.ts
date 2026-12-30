import { audioEngine } from '../audio/engine';
import { DRUM_ROWS, PPQ, SCALES, STEP_TICKS } from '../core/constants';
import { formatRangeLabel, isMidiInRange } from '../core/instruments';
import {
  classifyDurationTicks,
  formatTimeSig,
  getBarAtTick,
  getBarKeyMode,
  getBarStartTick,
  getBarTimeSig,
  getEffectiveEntryDuration,
  getTimeSigBeatTicks,
} from '../core/meter';
import {
  clearSelectedBarRange,
  clearSelection,
  getNextDrumMidi,
  getPointerTool,
  isNoteSelected,
  pruneSelection,
  selectedNoteIds,
  setSelection,
  setSelectionSource,
  toggleSelection,
} from '../core/selection';
import {
  deleteNotesOnScore,
  getAllTracks,
  getChordsForBar,
  getNextSequentialSlotInBar,
  getTrackClef,
  getTrackDisplayName,
  getTrackInstrument,
  getTrackKey,
  placeSequentialNoteInBar,
  saveSnapshot,
  state,
} from '../core/state';
import { classifyMelodyNote, diatonicStepToMidiInKey, formatChordSymbol, getScoreTranspositionOffset, midiToName, spellMidiForKey, uid } from '../core/theory';
import type { NoteEvent, Track } from '../core/types';
import { markGuideStep } from '../ui/guide';
import { showToast } from '../ui/toast';
import {
  ROW_STRIDE,
  SCORE_LEFT,
  STEP_PX,
  getScoreSystems,
  getShowNoteNames,
  renderScoreSVG,
  renderedNotes,
  setShowNoteNames,
  staffTopForIndex,
  tickForXInLayout,
  updateScorePlayhead,
  xForTickInBar,
  xForTickInLayout,
  yForPitch,
  yToMidi,
  type ScoreSystem,
} from './scoreDraw';

export { getShowNoteNames, renderScoreSVG, updateScorePlayhead };

export function toggleNoteNames(): boolean {
  const next = !getShowNoteNames();
  setShowNoteNames(next);
  renderScoreSVG();
  return next;
}

function getSvgFromEvent(target: EventTarget | null): { svg: SVGSVGElement; sysIdx: number; sys: ScoreSystem } | null {
  if (!(target instanceof Element)) return null;
  const svg = target.closest<SVGSVGElement>('.score-system-svg');
  if (!svg) return null;
  const sysIdx = Number(svg.dataset.sysIdx);
  const systems = getScoreSystems();
  const sys = systems[sysIdx];
  if (!sys) return null;
  return { svg, sysIdx, sys };
}

function getSvgCoords(svg: SVGSVGElement, sys: ScoreSystem, e: MouseEvent): { sx: number; sy: number } {
  const rect = svg.getBoundingClientRect();
  return {
    sx: ((e.clientX - rect.left) / Math.max(1, rect.width)) * sys.viewW,
    sy: ((e.clientY - rect.top) / Math.max(1, rect.height)) * sys.viewH,
  };
}

function findNoteById(id: string): { track: Track; trackKey: string; note: NoteEvent } | null {
  for (const track of getAllTracks(state)) {
    const note = track.notes.find((n) => n.id === id);
    if (note) return { track, trackKey: getTrackKey(track), note };
  }
  return null;
}

const DEFAULT_READOUT = 'Click bar: add next beat · R: rest · Drag note ↕: pitch · Dbl-click: rest/delete';

function hideAllGhosts(): void {
  document.querySelectorAll('.svg-hover-ghost').forEach((g) => g.setAttribute('opacity', '0'));
  document.querySelectorAll('.svg-hover-lane').forEach((l) => l.setAttribute('opacity', '0'));
}

export function bindScoreInteractions(onChange: () => void): void {
  const root = document.getElementById('score-systems');
  if (!root) return;
  const readout = document.getElementById('score-hover-readout');
  let isInteracting = false;

  root.addEventListener('mousemove', (e) => {
    if (isInteracting) return;
    const hitCtx = getSvgFromEvent(e.target);
    if (!hitCtx) {
      hideAllGhosts();
      return;
    }
    const { svg, sys } = hitCtx;
    // Hide ghosts on other systems
    document.querySelectorAll<SVGSVGElement>('.score-system-svg').forEach((other) => {
      if (other !== svg) {
        other.querySelector('.svg-hover-ghost')?.setAttribute('opacity', '0');
        other.querySelector('.svg-hover-lane')?.setAttribute('opacity', '0');
      }
    });

    const ghost = svg.querySelector('.svg-hover-ghost');
    const head = svg.querySelector('.svg-ghost-head');
    const line = svg.querySelector('.svg-ghost-line');
    const laneBand = svg.querySelector('.svg-hover-lane');
    if (!ghost || !head || !line) return;

    const tracks = getAllTracks(state);
    const hitId = (e.target as Element | null)?.getAttribute('data-note-id');
    const { sx, sy } = getSvgCoords(svg, sys, e);

    if (hitId) {
      ghost.setAttribute('opacity', '0');
      const found = findNoteById(hitId);
      if (found && readout) {
        const bar = getBarAtTick(found.note.startTick, state);
        const barKey = getBarKeyMode(bar, state);
        const beat = ((found.note.startTick - getBarStartTick(bar, state)) / PPQ + 1).toFixed(1).replace(/\.0$/, '');
        const pitchTxt = found.note.isRest
          ? 'Rest'
          : found.track.role === 'rhythm'
          ? (DRUM_ROWS.find((r) => r.midi === found.note.pitchMidi)?.label ?? 'Drum')
          : midiToName(found.note.pitchMidi, found.note.preferredSpelling ? found.note.preferredSpelling === 'flat' : (SCALES[barKey] ?? SCALES['C Major']).preferFlats);
        const extra = [
          found.note.accidental && found.note.accidental !== 'auto' ? `acc:${found.note.accidental}` : '',
          found.note.tied ? 'tie' : '',
          found.note.articulations?.join(',') ?? '',
          found.note.ornament ?? '',
        ].filter(Boolean).join(' · ');
        let rangeWarn = '';
        if (found.track.role !== 'rhythm' && !found.note.isRest) {
          const inst = getTrackInstrument(found.trackKey);
          if (!isMidiInRange(found.note.pitchMidi, inst.range)) rangeWarn = ` [Out of ${inst.name} range ${formatRangeLabel(inst)}]`;
        }
        let roleHint = '';
        if (found.track.role === 'rhythm' && found.note.isGhostNote) {
          roleHint = ' · Ghost (soft hit)';
        } else if (found.trackKey === 'melody' && state.mentorOverlay && !found.note.isRest) {
          const bChords = getChordsForBar(bar, state);
          const local = found.note.startTick - getBarStartTick(bar, state);
          let activeCh = bChords[0];
          for (const ch of bChords) if ((ch.beatOffsetTicks ?? 0) <= local) activeCh = ch;
          const mCls = classifyMelodyNote(found.note, state.chords, barKey, true, {
            barIdx: bar,
            chord: activeCh,
            beatTicks: getTimeSigBeatTicks(getBarTimeSig(bar, state)),
          });
          const chName = activeCh ? formatChordSymbol(activeCh) : 'chord';
          roleHint = mCls === 'chord'
            ? ` · Blue = chord tone (${chName})`
            : mCls === 'tension'
            ? ` · Amber = non-chord on beat / out of key (${chName})`
            : ` · White = passing tone in key`;
        }
        const durCls = classifyDurationTicks(found.note.durationTicks);
        const durLabel = `${durCls.dotted ? 'Dotted ' : ''}${durCls.triplet ? 'Triplet ' : ''}${durCls.type}`;
        readout.textContent = `${getTrackDisplayName(found.track, state)} · ${pitchTxt} · ${durLabel} (${found.note.durationTicks}t) · Bar ${bar + 1}, Beat ${beat}${roleHint}${extra ? ` · ${extra}` : ''}${rangeWarn}`;
      }
      return;
    }

    if (sx < SCORE_LEFT || sx > SCORE_LEFT + sys.scoreW || getPointerTool() === 'select' || !tracks.length) {
      ghost.setAttribute('opacity', '0');
      laneBand?.setAttribute('opacity', '0');
      if (readout) readout.textContent = DEFAULT_READOUT;
      return;
    }

    const staffIdx = Math.max(0, Math.min(tracks.length - 1, Math.floor((sy - 14) / ROW_STRIDE)));
    const track = tracks[staffIdx];
    const staffTop = staffTopForIndex(staffIdx);
    const rawTick = tickForXInLayout(sx, sys.bars);
    const isRhythm = track.role === 'rhythm';

    if (laneBand) {
      laneBand.setAttribute('y', String(staffTop - 16));
      laneBand.setAttribute('height', String(ROW_STRIDE - 8));
      laneBand.setAttribute('opacity', '0.035');
    }

    let gx = 0;
    let gy = sy;
    let label = '';
    if (isRhythm) {
      const tick = Math.max(sys.startTick, Math.min(sys.endTick - STEP_TICKS, Math.round(rawTick / STEP_TICKS) * STEP_TICKS));
      const bar = getBarAtTick(tick, state);
      const beat = ((tick - getBarStartTick(bar, state)) / PPQ + 1).toFixed(1).replace(/\.0$/, '');
      const offsetDelta = staffTop - 320;
      const row = DRUM_ROWS.reduce((a, b) => (Math.abs(b.staffY + offsetDelta - sy) < Math.abs(a.staffY + offsetDelta - sy) ? b : a));
      gx = xForTickInLayout(tick, sys.bars) + 6;
      gy = row.staffY + offsetDelta;
      label = `${getTrackDisplayName(track, state)} · ${row.label} · Bar ${bar + 1}, Beat ${beat}`;
    } else {
      const bar = Math.max(sys.startBar, Math.min(sys.endBar, getBarAtTick(rawTick, state)));
      const barKey = getBarKeyMode(bar, state);
      const barBg = sys.bars.find((b) => b.bar === bar);
      const slot = getNextSequentialSlotInBar(track, bar, state.entryVoice, state);
      if (!slot || !barBg) {
        ghost.setAttribute('opacity', '0');
        if (readout) {
          readout.textContent = `${getTrackDisplayName(track, state)} · Bar ${bar + 1} is full (${formatTimeSig(getBarTimeSig(bar, state))}) — delete a note/rest or pick another bar`;
        }
        return;
      }
      const effDur = getEffectiveEntryDuration(state.drawDuration, state.entryDotted, state.entryTriplet);
      const beat = ((slot.startTick - getBarStartTick(bar, state)) / PPQ + 1).toFixed(1).replace(/\.0$/, '');
      const fitTxt = effDur > slot.maxDurationTicks ? ` · fits ${slot.maxDurationTicks}t` : '';
      gx = xForTickInBar(slot.startTick, barBg);
      if (state.entryRest) {
        gy = staffTop + 18;
        label = `${getTrackDisplayName(track, state)} · REST · Bar ${bar + 1}, Beat ${beat}${fitTxt}`;
      } else {
        const clef = getTrackClef(track);
        const m = yToMidi(sy, staffTop, clef, barKey, clef === 'bass' ? 28 : 45, clef === 'bass' ? 60 : 88, e.altKey || state.entryAccidental !== 'auto');
        gy = yForPitch(m, staffTop, clef, barKey);
        const accTxt = state.entryAccidental !== 'auto' ? ` (${state.entryAccidental})` : '';
        label = `${getTrackDisplayName(track, state)} · ${midiToName(m, (SCALES[barKey] ?? SCALES['C Major']).preferFlats)}${accTxt} · Bar ${bar + 1}, Beat ${beat}${fitTxt}`;
      }
    }
    head.setAttribute('cx', String(gx));
    head.setAttribute('cy', String(gy));
    line.setAttribute('x1', String(gx));
    line.setAttribute('x2', String(gx));
    ghost.setAttribute('opacity', '1');
    if (readout) readout.textContent = label;
  });

  root.addEventListener('mouseleave', () => {
    if (isInteracting) return;
    hideAllGhosts();
    if (readout) readout.textContent = DEFAULT_READOUT;
  });

  root.addEventListener('dblclick', (e) => {
    const hitCtx = getSvgFromEvent(e.target);
    if (!hitCtx) return;
    const hitId = (e.target as Element | null)?.getAttribute('data-note-id');
    if (!hitId) return;
    e.preventDefault();
    deleteNotesOnScore(new Set([hitId]));
    pruneSelection();
    markGuideStep('edit');
    onChange();
  });

  root.addEventListener('mousedown', (e) => {
    if (e.button !== 0) return;
    const hitCtx = getSvgFromEvent(e.target);
    if (!hitCtx) return;
    const { svg, sysIdx, sys } = hitCtx;
    audioEngine.ensureInit();
    const tracks = getAllTracks(state);
    const { sx: startX, sy: startY } = getSvgCoords(svg, sys, e);
    const hitId = (e.target as Element | null)?.getAttribute('data-note-id');
    const addMod = e.shiftKey || e.ctrlKey || e.metaKey;

    if (hitId) {
      e.preventDefault();
      isInteracting = true;
      clearSelectedBarRange();
      setSelectionSource('score');
      if (addMod) toggleSelection(hitId);
      else if (!isNoteSelected(hitId)) setSelection([hitId]);

      const anchor = findNoteById(hitId);
      const dragItems = [...selectedNoteIds]
        .map((id) => {
          const found = findNoteById(id);
          if (!found) return null;
          const bKey = getBarKeyMode(getBarAtTick(found.note.startTick, state), state);
          return {
            id, track: found.track, note: found.note, origTick: found.note.startTick, origMidi: found.note.pitchMidi,
            origStep: spellMidiForKey(found.note.pitchMidi, bKey, { explicitAccidental: found.note.accidental, preferredSpelling: found.note.preferredSpelling }).diatonicStep,
          };
        })
        .filter((x): x is NonNullable<typeof x> => Boolean(x));

      let dragged = false;
      let saved = false;
      let lastPreview = anchor ? anchor.note.pitchMidi : -1;
      renderScoreSVG();

      const onMove = (me: MouseEvent) => {
        const { sx: curX, sy: curY } = getSvgCoords(svg, sys, me);
        if (!dragged && Math.hypot(curX - startX, curY - startY) > 4) {
          dragged = true;
          if (!saved) { saveSnapshot(); saved = true; }
          svg.style.cursor = 'grabbing';
        }
        if (!dragged) return;
        const tickSnap = me.shiftKey ? STEP_TICKS : Math.min(240, state.prSnapTicks);
        const dTicks = Math.round((tickForXInLayout(curX, sys.bars) - tickForXInLayout(startX, sys.bars)) / tickSnap) * tickSnap;
        const dSteps = Math.round((startY - curY) / STEP_PX);
        const dDrumRows = Math.round((startY - curY) / 11);

        dragItems.forEach((d) => {
          if (d.track.role === 'rhythm') {
            d.note.startTick = Math.max(0, Math.min(sys.endTick - 60, d.origTick + dTicks));
            d.note.pitchMidi = getNextDrumMidi(d.origMidi, dDrumRows);
          } else {
            d.note.startTick = d.origTick;
            if (!d.note.isRest) {
              const clef = getTrackClef(d.track);
              const bKey = getBarKeyMode(getBarAtTick(d.note.startTick, state), state);
              const minM = clef === 'bass' ? 24 : 45, maxM = clef === 'bass' ? 60 : 88;
              d.note.pitchMidi = Math.max(minM, Math.min(maxM, me.altKey ? d.origMidi + dSteps : diatonicStepToMidiInKey(d.origStep + dSteps, bKey)));
            }
          }
        });
        const ai = dragItems.find((d) => d.id === hitId);
        if (ai && !ai.note.isRest && ai.note.pitchMidi !== lastPreview) {
          lastPreview = ai.note.pitchMidi;
          audioEngine.triggerTrackNote(ai.track, lastPreview, audioEngine.audioContext!.currentTime, 0.22, 0.8);
        }
        renderScoreSVG();
      };

      const onUp = () => {
        window.removeEventListener('mousemove', onMove);
        window.removeEventListener('mouseup', onUp);
        isInteracting = false;
        svg.style.cursor = getPointerTool() === 'select' ? 'default' : 'crosshair';
        if (dragged) markGuideStep('edit');
        else if (anchor && !anchor.note.isRest && !addMod) audioEngine.triggerTrackNote(anchor.track, anchor.note.pitchMidi, audioEngine.audioContext!.currentTime, 0.25, 0.8);
        onChange();
      };
      window.addEventListener('mousemove', onMove);
      window.addEventListener('mouseup', onUp);
      return;
    }

    e.preventDefault();
    isInteracting = true;
    const baseSelected = addMod ? new Set(selectedNoteIds) : new Set<string>();
    let boxDragging = false;

    const onMove = (me: MouseEvent) => {
      const { sx: curX, sy: curY } = getSvgCoords(svg, sys, me);
      if (!boxDragging && Math.hypot(curX - startX, curY - startY) > 5) {
        boxDragging = true;
        hideAllGhosts();
      }
      if (!boxDragging) return;
      const x1 = Math.min(startX, curX), y1 = Math.min(startY, curY), x2 = Math.max(startX, curX), y2 = Math.max(startY, curY);
      const nextIds = new Set(baseSelected);
      renderedNotes.forEach((rn) => { if (rn.sysIdx === sysIdx && rn.x >= x1 && rn.x <= x2 && rn.y >= y1 && rn.y <= y2) nextIds.add(rn.id); });
      setSelectionSource('score');
      setSelection(nextIds);
      renderScoreSVG();
      const liveSvg = document.querySelector<SVGSVGElement>(`.score-system-svg[data-sys-idx="${sysIdx}"]`);
      const marq = liveSvg?.querySelector('.svg-marquee');
      if (marq) {
        marq.setAttribute('x', String(x1)); marq.setAttribute('y', String(y1));
        marq.setAttribute('width', String(x2 - x1)); marq.setAttribute('height', String(y2 - y1));
        marq.setAttribute('opacity', '1');
      }
    };

    const onUp = () => {
      window.removeEventListener('mousemove', onMove);
      window.removeEventListener('mouseup', onUp);
      isInteracting = false;
      if (boxDragging || getPointerTool() === 'select' || (selectedNoteIds.size > 0 && !addMod)) {
        if (!boxDragging) {
          clearSelection();
          if (getPointerTool() === 'select') clearSelectedBarRange();
        }
        onChange();
        return;
      }
      if (!tracks.length || startX < SCORE_LEFT || startX > SCORE_LEFT + sys.scoreW || startY < 24 || startY > staffTopForIndex(tracks.length - 1) + 64) {
        clearSelectedBarRange();
        onChange();
        return;
      }
      const staffIdx = Math.max(0, Math.min(tracks.length - 1, Math.floor((startY - 14) / ROW_STRIDE)));
      const track = tracks[staffIdx];
      const staffTop = staffTopForIndex(staffIdx);
      const rawTick = tickForXInLayout(startX, sys.bars);
      const barIdx = Math.max(sys.startBar, Math.min(sys.endBar, getBarAtTick(rawTick, state)));
      const barKey = getBarKeyMode(barIdx, state);
      state.selectedChordBar = barIdx;
      const effDur = getEffectiveEntryDuration(state.drawDuration, state.entryDotted, state.entryTriplet);

      if (track.role === 'rhythm') {
        saveSnapshot();
        const offsetDelta = staffTop - 320;
        const stepTick = Math.max(sys.startTick, Math.min(sys.endTick - STEP_TICKS, Math.round(rawTick / STEP_TICKS) * STEP_TICKS));
        const row = DRUM_ROWS.reduce((a, b) => (Math.abs(b.staffY + offsetDelta - startY) < Math.abs(a.staffY + offsetDelta - startY) ? b : a));
        track.notes.push({ id: uid(), pitchMidi: row.midi, startTick: stepTick, durationTicks: STEP_TICKS, velocity: 0.85, isGhostNote: false });
        audioEngine.triggerTrackNote(track, row.midi, audioEngine.audioContext!.currentTime, 0.2, 0.85);
      } else if (state.entryRest) {
        const res = placeSequentialNoteInBar(track, barIdx, {
          durationTicks: effDur,
          isRest: true,
          tuplet: state.entryTriplet ? { actual: 3, normal: 2 } : null,
          voice: state.entryVoice,
        });
        if (!res) {
          showToast(`Bar ${barIdx + 1} is full (${formatTimeSig(getBarTimeSig(barIdx, state))}) — delete a note/rest or pick another bar.`);
          onChange();
          return;
        }
        if (res.fitted) showToast(`Fitted rest to remaining ${res.note.durationTicks} ticks in Bar ${barIdx + 1}.`);
      } else {
        const clef = getTrackClef(track);
        let midi = yToMidi(startY, staffTop, clef, barKey, clef === 'bass' ? 28 : 45, clef === 'bass' ? 60 : 88, e.altKey || state.entryAccidental !== 'auto');
        if (state.entryAccidental === '#') midi = Math.min(108, midi + 1);
        else if (state.entryAccidental === '##') midi = Math.min(108, midi + 2);
        else if (state.entryAccidental === 'b') midi = Math.max(21, midi - 1);
        else if (state.entryAccidental === 'bb') midi = Math.max(21, midi - 2);
        midi = Math.max(21, Math.min(108, midi - getScoreTranspositionOffset(getTrackInstrument(getTrackKey(track)), state.concertPitch)));

        const isHarmony = getTrackKey(track) === 'harmony';
        const res = placeSequentialNoteInBar(track, barIdx, {
          pitchMidi: midi,
          durationTicks: effDur,
          velocity: isHarmony ? 0.68 : 0.85,
          accidental: state.entryAccidental !== 'auto' ? state.entryAccidental : undefined,
          preferredSpelling: state.entryAccidental === 'b' || state.entryAccidental === 'bb' ? 'flat' : state.entryAccidental === '#' || state.entryAccidental === '##' ? 'sharp' : undefined,
          tuplet: state.entryTriplet ? { actual: 3, normal: 2 } : null,
          voice: state.entryVoice,
          articulations: state.entryArticulation ? [state.entryArticulation] : undefined,
        });
        if (!res) {
          showToast(`Bar ${barIdx + 1} is full (${formatTimeSig(getBarTimeSig(barIdx, state))}) — delete a note/rest or pick another bar.`);
          onChange();
          return;
        }
        audioEngine.triggerTrackNote(track, midi, audioEngine.audioContext!.currentTime, 0.4, 0.82);
        if (res.fitted) showToast(`Fitted note to remaining ${res.note.durationTicks} ticks in Bar ${barIdx + 1}.`);
      }
      markGuideStep('edit');
      onChange();
    };
    window.addEventListener('mousemove', onMove);
    window.addEventListener('mouseup', onUp);
  });
}
