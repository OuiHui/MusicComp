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
  getActiveScoreTrackKey,
  getEffectivePointerTool,
  getNextDrumMidi,
  getPointerTool,
  getSelectedBarRange,
  isNoteSelected,
  pruneSelection,
  selectedNoteIds,
  setActiveScoreTrackKey,
  setSelectedBarRange,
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
  insertEventBeforeNote,
  moveEventsToSlot,
  placeSequentialNoteInBar,
  saveSnapshot,
  stackNoteOnTick,
  state,
} from '../core/state';
import {
  classifyMelodyNote,
  diatonicStepToMidiInKey,
  formatChordSymbol,
  getKeySigAlter,
  getScoreTranspositionOffset,
  midiToName,
  spellMidiForKey,
  uid,
} from '../core/theory';
import { markGuideStep } from '../ui/guide';
import { showToast } from '../ui/toast';
import { openNoteContextMenu, openStaffContextMenu } from './scoreContextMenu';
import {
  ROW_STRIDE,
  SCORE_LEFT,
  STEP_PX,
  getBarCenterX,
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
} from './scoreDraw';
import {
  DEFAULT_READOUT,
  computeDropTarget,
  detectInsertGapInBar,
  detectStackTargetInBar,
  findHitNoteId,
  findNoteById,
  formatAnchorLabel,
  getSvgCoords,
  getSvgFromEvent,
  hideAllGhosts,
  resolveEntryMidi,
  updateInsertCaret,
  type DropTargetInfo,
} from './scoreTargets';

export { getShowNoteNames, renderScoreSVG, updateScorePlayhead };

export function toggleNoteNames(): boolean {
  const next = !getShowNoteNames();
  setShowNoteNames(next);
  renderScoreSVG();
  return next;
}

export function syncScorePointerCursor(): void {
  const isSelect = getEffectivePointerTool() === 'select';
  document.querySelectorAll<SVGSVGElement>('.score-system-svg').forEach((svg) => {
    svg.style.cursor = isSelect ? 'default' : 'crosshair';
  });
  if (isSelect) hideAllGhosts();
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
    document.querySelectorAll<SVGSVGElement>('.score-system-svg').forEach((other) => {
      if (other !== svg) {
        other.querySelector('.svg-hover-ghost')?.setAttribute('opacity', '0');
        other.querySelector('.svg-insert-caret')?.setAttribute('opacity', '0');
        other.querySelector('.svg-hover-lane')?.setAttribute('opacity', '0');
      }
    });

    const ghost = svg.querySelector('.svg-hover-ghost');
    const head = svg.querySelector('.svg-ghost-head');
    const line = svg.querySelector('.svg-ghost-line');
    const laneBand = svg.querySelector('.svg-hover-lane');
    if (!ghost || !head || !line) return;

    const tracks = getAllTracks(state);
    const { sx, sy } = getSvgCoords(svg, sys, e);
    const isSelect = getEffectivePointerTool(e.shiftKey) === 'select';
    const hitId = findHitNoteId(e.target, hitCtx.sysIdx, sx, sy, isSelect);

    if (hitId) {
      svg.style.cursor = 'grab';
      ghost.setAttribute('opacity', '0');
      updateInsertCaret(svg, false);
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
        const spHover = found.track.role !== 'rhythm' && !found.note.isRest
          ? spellMidiForKey(
            found.note.pitchMidi + getScoreTranspositionOffset(getTrackInstrument(found.trackKey), state.concertPitch),
            barKey,
            { explicitAccidental: found.note.accidental, preferredSpelling: found.note.preferredSpelling }
          )
          : null;
        const accHint = spHover && spHover.alter !== 0 && spHover.alter === getKeySigAlter(spHover.deg, barKey)
          ? 'in key sig'
          : found.note.accidental && found.note.accidental !== 'auto'
          ? `acc:${found.note.accidental}`
          : '';
        const extra = [
          accHint,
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

    if (sx < SCORE_LEFT || sx > SCORE_LEFT + sys.scoreW || isSelect || !tracks.length) {
      svg.style.cursor = isSelect ? 'default' : 'crosshair';
      ghost.setAttribute('opacity', '0');
      updateInsertCaret(svg, false);
      laneBand?.setAttribute('opacity', '0');
      if (readout) readout.textContent = DEFAULT_READOUT;
      return;
    }
    svg.style.cursor = 'crosshair';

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
      updateInsertCaret(svg, false);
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
      const effDur = getEffectiveEntryDuration(state.drawDuration, state.entryDotted, state.entryTriplet);

      const stackTarget = !state.entryRest && barBg ? detectStackTargetInBar(track, bar, state.entryVoice, sx, barBg) : null;
      if (stackTarget) {
        ghost.setAttribute('opacity', '0');
        const clef = getTrackClef(track);
        const m = resolveEntryMidi(sy, staffTop, clef, barKey, e.altKey);
        const headY = yForPitch(m, staffTop, clef, barKey);
        const accTxt = state.entryAccidental !== 'auto' ? ` (${state.entryAccidental})` : '';
        const whatTxt = `${midiToName(m, (SCALES[barKey] ?? SCALES['C Major']).preferFlats)}${accTxt}`;
        const dup = stackTarget.anchorPitches.includes(m - getScoreTranspositionOffset(getTrackInstrument(getTrackKey(track)), state.concertPitch));
        updateInsertCaret(svg, true, stackTarget.x, staffTop, headY, false, 'stack');
        if (readout) {
          readout.textContent = dup
            ? `${getTrackDisplayName(track, state)} · ${whatTxt} already in chord (${stackTarget.anchorLabel}) — aim higher or lower`
            : `${getTrackDisplayName(track, state)} · Click to stack ${whatTxt} onto ${stackTarget.anchorLabel} (chord) · Shift+3/5/7 for intervals`;
        }
        return;
      }

      const gapTarget = barBg ? detectInsertGapInBar(track, bar, state.entryVoice, sx, barBg, effDur) : null;
      if (gapTarget) {
        ghost.setAttribute('opacity', '0');
        const clef = getTrackClef(track);
        let headY = staffTop + 18;
        let whatTxt = 'REST';
        if (!state.entryRest) {
          const m = resolveEntryMidi(sy, staffTop, clef, barKey, e.altKey);
          headY = yForPitch(m, staffTop, clef, barKey);
          const accTxt = state.entryAccidental !== 'auto' ? ` (${state.entryAccidental})` : '';
          whatTxt = `${midiToName(m, (SCALES[barKey] ?? SCALES['C Major']).preferFlats)}${accTxt}`;
        }
        updateInsertCaret(svg, true, gapTarget.insertX, staffTop, headY, state.entryRest);
        if (readout) {
          const trimTxt = gapTarget.willTrim ? ' · trims bar end' : '';
          readout.textContent = `${getTrackDisplayName(track, state)} · Click to insert ${whatTxt} before ${gapTarget.anchorLabel} (shifts right)${trimTxt}`;
        }
        return;
      }

      updateInsertCaret(svg, false);
      const slot = getNextSequentialSlotInBar(track, bar, state.entryVoice, state);
      if (!slot || !barBg) {
        ghost.setAttribute('opacity', '0');
        if (readout) {
          readout.textContent = `${getTrackDisplayName(track, state)} · Bar ${bar + 1} is full (${formatTimeSig(getBarTimeSig(bar, state))}) — hover between notes to insert, or delete a note`;
        }
        return;
      }
      const beat = ((slot.startTick - getBarStartTick(bar, state)) / PPQ + 1).toFixed(1).replace(/\.0$/, '');
      const fitTxt = effDur > slot.maxDurationTicks ? ` · fits ${slot.maxDurationTicks}t` : '';
      const barHasNotes = track.notes.some((n) => n.startTick >= barBg.startTick && n.startTick < barBg.startTick + barBg.durTicks);
      const willBeCenteredWhole =
        !barHasNotes &&
        slot.startTick === barBg.startTick &&
        effDur >= barBg.durTicks &&
        (state.entryRest || classifyDurationTicks(effDur).type === 'whole');
      gx = willBeCenteredWhole ? getBarCenterX(barBg) : xForTickInBar(slot.startTick, barBg);
      if (state.entryRest) {
        gy = staffTop + 18;
        label = `${getTrackDisplayName(track, state)} · REST · Bar ${bar + 1}, Beat ${beat}${fitTxt}`;
      } else {
        const clef = getTrackClef(track);
        const m = resolveEntryMidi(sy, staffTop, clef, barKey, e.altKey);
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

  root.addEventListener('contextmenu', (e) => {
    const hitCtx = getSvgFromEvent(e.target);
    if (!hitCtx) return;
    const { svg, sysIdx, sys } = hitCtx;
    const { sx, sy } = getSvgCoords(svg, sys, e);
    const hitId = findHitNoteId(e.target, sysIdx, sx, sy, true);
    if (hitId) {
      const found = findNoteById(hitId);
      if (!found || found.track.role === 'rhythm') return;
      e.preventDefault();
      setActiveScoreTrackKey(found.trackKey);
      setSelectionSource('score');
      if (!isNoteSelected(hitId)) {
        setSelection([hitId]);
        onChange();
      }
      openNoteContextMenu(e.clientX, e.clientY, hitId, found.track, found.note, onChange);
      return;
    }

    const tracks = getAllTracks(state);
    if (!tracks.length || sx < SCORE_LEFT || sx > SCORE_LEFT + sys.scoreW || sy < 24 || sy > staffTopForIndex(tracks.length - 1) + 64) {
      return;
    }
    e.preventDefault();
    const staffIdx = Math.max(0, Math.min(tracks.length - 1, Math.floor((sy - 14) / ROW_STRIDE)));
    const track = tracks[staffIdx];
    const barIdx = Math.max(sys.startBar, Math.min(sys.endBar, getBarAtTick(tickForXInLayout(sx, sys.bars), state)));
    setActiveScoreTrackKey(getTrackKey(track));
    state.selectedChordBar = barIdx;
    const curSel = getSelectedBarRange();
    if (!curSel || barIdx < curSel.start || barIdx > curSel.end) {
      setSelectedBarRange(barIdx, barIdx, barIdx);
    }
    onChange();
    openStaffContextMenu(e.clientX, e.clientY, track, barIdx, onChange);
  });

  root.addEventListener('dblclick', (e) => {
    const hitCtx = getSvgFromEvent(e.target);
    if (!hitCtx) return;
    const { sx, sy } = getSvgCoords(hitCtx.svg, hitCtx.sys, e);
    const hitId = findHitNoteId(e.target, hitCtx.sysIdx, sx, sy, true);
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
    const isShiftDraw = getPointerTool() === 'select' && e.shiftKey;
    const isSelect = getEffectivePointerTool(e.shiftKey) === 'select';
    const hitId = findHitNoteId(e.target, sysIdx, startX, startY, isSelect);
    const addMod = isShiftDraw ? (e.ctrlKey || e.metaKey) : (e.shiftKey || e.ctrlKey || e.metaKey);

    if (hitId) {
      e.preventDefault();
      e.stopPropagation();
      isInteracting = true;
      const wasAlreadySelected = isNoteSelected(hitId);
      clearSelectedBarRange();
      setSelectionSource('score');
      if (addMod) toggleSelection(hitId);
      else if (!wasAlreadySelected) setSelection([hitId]);

      const anchor = findNoteById(hitId);
      if (anchor) setActiveScoreTrackKey(anchor.trackKey);
      const isPitchedAnchor = Boolean(anchor && anchor.track.role !== 'rhythm');
      const anchorVoice = ((anchor?.note.voice ?? 1) as 1 | 2);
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

      const moveCandidates = anchor && isPitchedAnchor
        ? dragItems.filter((d) => d.track === anchor.track && (d.note.voice ?? 1) === anchorVoice)
        : [];
      const movingIds = new Set(moveCandidates.map((d) => d.id));
      const movingByTick = new Map<number, number>();
      moveCandidates.forEach((d) => {
        movingByTick.set(d.origTick, Math.max(movingByTick.get(d.origTick) ?? 0, d.note.durationTicks));
      });
      const movingDur = [...movingByTick.values()].reduce((s, v) => s + v, 0);
      const movingSrcBars = new Set(moveCandidates.map((d) => getBarAtTick(d.origTick, state)));
      const anchorStaffIdx = anchor ? tracks.indexOf(anchor.track) : -1;
      const anchorStaffTop = anchorStaffIdx >= 0 ? staffTopForIndex(anchorStaffIdx) : 0;

      let dragged = false;
      let saved = false;
      let dragMode: 'none' | 'pitch' | 'move' = 'none';
      let pendingDrop: DropTargetInfo | null = null;
      let lastPreview = anchor ? anchor.note.pitchMidi : -1;
      renderScoreSVG();

      const clearAllMoveCarets = () => {
        document.querySelectorAll('.svg-insert-caret').forEach((c) => c.setAttribute('opacity', '0'));
      };

      const onMove = (me: MouseEvent) => {
        const { sx: curX, sy: curY } = getSvgCoords(svg, sys, me);
        const dx = curX - startX;
        const dy = curY - startY;
        const dist = Math.hypot(dx, dy);

        if (!isPitchedAnchor) {
          if (!dragged && dist > 4) {
            dragged = true;
            if (!saved) { saveSnapshot(); saved = true; }
            svg.style.cursor = 'grabbing';
          }
          if (!dragged) return;
          const tickSnap = me.shiftKey ? STEP_TICKS : Math.min(240, state.prSnapTicks);
          const dTicks = Math.round((tickForXInLayout(curX, sys.bars) - tickForXInLayout(startX, sys.bars)) / tickSnap) * tickSnap;
          const dDrumRows = Math.round((startY - curY) / 11);
          dragItems.forEach((d) => {
            if (d.track.role === 'rhythm') {
              d.note.startTick = Math.max(0, Math.min(sys.endTick - 60, d.origTick + dTicks));
              d.note.pitchMidi = getNextDrumMidi(d.origMidi, dDrumRows);
            }
          });
          const ai = dragItems.find((d) => d.id === hitId);
          if (ai && !ai.note.isRest && ai.note.pitchMidi !== lastPreview) {
            lastPreview = ai.note.pitchMidi;
            audioEngine.triggerTrackNote(ai.track, lastPreview, audioEngine.audioContext!.currentTime, 0.22, 0.8);
          }
          renderScoreSVG();
          return;
        }

        const absX = Math.abs(dx);
        const absY = Math.abs(dy);
        const isRestAnchor = Boolean(anchor?.note.isRest);
        const elemUnder = document.elementFromPoint(me.clientX, me.clientY);
        const overOtherSys = elemUnder?.closest<SVGSVGElement>('.score-system-svg');
        const onOtherSys = Boolean(overOtherSys && overOtherSys !== svg);

        if (dragMode === 'none') {
          if (dist <= 6) return;
          dragged = true;
          svg.style.cursor = 'grabbing';
          if (isRestAnchor || onOtherSys || (absX >= 10 && absX >= absY * 0.9)) {
            dragMode = 'move';
          } else {
            dragMode = 'pitch';
          }
        } else if (dragMode === 'pitch' && (onOtherSys || (absX >= 22 && absX > absY * 1.35))) {
          dragItems.forEach((d) => { d.note.pitchMidi = d.origMidi; });
          if (saved) {
            state.history.pop();
            saved = false;
          }
          lastPreview = anchor ? anchor.note.pitchMidi : -1;
          renderScoreSVG();
          dragMode = 'move';
        }

        if (dragMode === 'move' && anchor) {
          const targetSvg = overOtherSys ?? svg;
          const targetSysIdx = Number(targetSvg.dataset.sysIdx);
          const targetSys = getScoreSystems()[targetSysIdx] ?? sys;
          const { sx: tX } = getSvgCoords(targetSvg, targetSys, me);
          const rawTick = tickForXInLayout(tX, targetSys.bars);
          const barIdx = Math.max(targetSys.startBar, Math.min(targetSys.endBar, getBarAtTick(rawTick, state)));
          const barBg = targetSys.bars.find((b) => b.bar === barIdx);
          if (!barBg) return;

          const sameBar = movingSrcBars.size === 1 && movingSrcBars.has(barIdx);
          pendingDrop = computeDropTarget(anchor.track, barIdx, anchorVoice, tX, barBg, movingIds, movingDur, sameBar);

          clearAllMoveCarets();
          const clef = getTrackClef(anchor.track);
          const bKey = getBarKeyMode(barIdx, state);
          const headY = anchor.note.isRest
            ? anchorStaffTop + 18
            : yForPitch(anchor.note.pitchMidi, anchorStaffTop, clef, bKey);
          updateInsertCaret(targetSvg, true, pendingDrop.caretX, anchorStaffTop, headY, Boolean(anchor.note.isRest), 'move');
          if (readout) {
            const name = movingIds.size > 1
              ? `${movingIds.size} events`
              : formatAnchorLabel(anchor.note, bKey);
            const trimTxt = pendingDrop.willTrim ? ' · trims bar end' : '';
            readout.textContent = `${getTrackDisplayName(anchor.track, state)} · Drop ${name} ${pendingDrop.label}${trimTxt}`;
          }
          return;
        }

        if (!saved) { saveSnapshot(); saved = true; }
        const dSteps = Math.round((startY - curY) / STEP_PX);
        dragItems.forEach((d) => {
          d.note.startTick = d.origTick;
          if (!d.note.isRest) {
            const clef = getTrackClef(d.track);
            const bKey = getBarKeyMode(getBarAtTick(d.note.startTick, state), state);
            const minM = clef === 'bass' ? 24 : 45, maxM = clef === 'bass' ? 60 : 88;
            d.note.pitchMidi = Math.max(minM, Math.min(maxM, me.altKey ? d.origMidi + dSteps : diatonicStepToMidiInKey(d.origStep + dSteps, bKey)));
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
        clearAllMoveCarets();
        svg.style.cursor = getEffectivePointerTool() === 'select' ? 'default' : 'crosshair';

        if (dragMode === 'move' && pendingDrop && movingIds.size > 0) {
          const drop = pendingDrop;
          const res = moveEventsToSlot(
            [...movingIds],
            { barIdx: drop.barIdx, beforeNoteId: drop.beforeNoteId, afterNoteId: drop.afterNoteId },
            { overflow: 'fit' }
          );
          if (res.overflowedBar !== null) {
            showToast(`Not enough room in Bar ${res.overflowedBar} — shorten or delete a note first.`, true);
          } else if (res.moved > 0) {
            if (anchor && !anchor.note.isRest) {
              audioEngine.triggerTrackNote(anchor.track, anchor.note.pitchMidi, audioEngine.audioContext!.currentTime, 0.25, 0.8);
            }
            markGuideStep('edit');
            const name = res.moved > 1 ? `${res.moved} notes` : anchor ? formatAnchorLabel(anchor.note, getBarKeyMode(drop.barIdx, state)) : 'note';
            const trimTxt = res.trimmed ? ' (trimmed bar end — Undo to revert)' : '';
            showToast(`Moved ${name} ${drop.label}${trimTxt}.`);
          }
        } else if (dragged) {
          markGuideStep('edit');
        }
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
      if (boxDragging || (selectedNoteIds.size > 0 && !addMod)) {
        if (!boxDragging) {
          clearSelection();
          clearSelectedBarRange();
          setActiveScoreTrackKey(null);
        }
        onChange();
        return;
      }
      if (isSelect) {
        if (tracks.length && startX >= SCORE_LEFT && startX <= SCORE_LEFT + sys.scoreW && startY >= 24 && startY <= staffTopForIndex(tracks.length - 1) + 64) {
          const staffIdx = Math.max(0, Math.min(tracks.length - 1, Math.floor((startY - 14) / ROW_STRIDE)));
          const track = tracks[staffIdx];
          const trackKey = getTrackKey(track);
          const barIdx = Math.max(sys.startBar, Math.min(sys.endBar, getBarAtTick(tickForXInLayout(startX, sys.bars), state)));
          const curSel = getSelectedBarRange();
          const sameCell = Boolean(
            !addMod &&
            selectedNoteIds.size === 0 &&
            curSel &&
            curSel.start === barIdx &&
            curSel.end === barIdx &&
            getActiveScoreTrackKey() === trackKey
          );
          clearSelection();
          if (sameCell) {
            clearSelectedBarRange();
            setActiveScoreTrackKey(null);
          } else {
            setActiveScoreTrackKey(trackKey);
            state.selectedChordBar = barIdx;
            setSelectedBarRange(barIdx, barIdx, barIdx);
          }
        } else {
          clearSelection();
          clearSelectedBarRange();
          setActiveScoreTrackKey(null);
        }
        onChange();
        return;
      }
      if (!tracks.length || startX < SCORE_LEFT || startX > SCORE_LEFT + sys.scoreW || startY < 24 || startY > staffTopForIndex(tracks.length - 1) + 64) {
        clearSelection();
        clearSelectedBarRange();
        setActiveScoreTrackKey(null);
        onChange();
        return;
      }
      const staffIdx = Math.max(0, Math.min(tracks.length - 1, Math.floor((startY - 14) / ROW_STRIDE)));
      const track = tracks[staffIdx];
      setActiveScoreTrackKey(getTrackKey(track));
      const staffTop = staffTopForIndex(staffIdx);
      const rawTick = tickForXInLayout(startX, sys.bars);
      const barIdx = Math.max(sys.startBar, Math.min(sys.endBar, getBarAtTick(rawTick, state)));
      const barKey = getBarKeyMode(barIdx, state);
      const barBg = sys.bars.find((b) => b.bar === barIdx);
      state.selectedChordBar = barIdx;
      const effDur = getEffectiveEntryDuration(state.drawDuration, state.entryDotted, state.entryTriplet);

      if (track.role === 'rhythm') {
        saveSnapshot();
        const offsetDelta = staffTop - 320;
        const stepTick = Math.max(sys.startTick, Math.min(sys.endTick - STEP_TICKS, Math.round(rawTick / STEP_TICKS) * STEP_TICKS));
        const row = DRUM_ROWS.reduce((a, b) => (Math.abs(b.staffY + offsetDelta - startY) < Math.abs(a.staffY + offsetDelta - startY) ? b : a));
        track.notes.push({ id: uid(), pitchMidi: row.midi, startTick: stepTick, durationTicks: STEP_TICKS, velocity: 0.85, isGhostNote: false });
        audioEngine.triggerTrackNote(track, row.midi, audioEngine.audioContext!.currentTime, 0.2, 0.85);
      } else {
        const stackTarget = !state.entryRest && barBg ? detectStackTargetInBar(track, barIdx, state.entryVoice, startX, barBg) : null;
        if (stackTarget) {
          const clef = getTrackClef(track);
          let midi = resolveEntryMidi(startY, staffTop, clef, barKey, e.altKey);
          midi = Math.max(21, Math.min(108, midi - getScoreTranspositionOffset(getTrackInstrument(getTrackKey(track)), state.concertPitch)));

          const res = stackNoteOnTick(track, stackTarget.startTick, state.entryVoice, {
            pitchMidi: midi,
            accidental: state.entryAccidental !== 'auto' ? state.entryAccidental : undefined,
            preferredSpelling: state.entryAccidental === 'b' || state.entryAccidental === 'bb' ? 'flat' : state.entryAccidental === '#' || state.entryAccidental === '##' ? 'sharp' : undefined,
            articulations: state.entryArticulation ? [state.entryArticulation] : undefined,
          });
          if (res.alreadyExists) {
            showToast('That pitch is already in the chord — click a line/space above or below.');
            onChange();
            return;
          }
          if (res.note) {
            const now = audioEngine.audioContext!.currentTime;
            res.chordPitches.slice(0, 6).forEach((m, idx) => {
              audioEngine.triggerTrackNote(track, m, now + idx * 0.015, 0.45, 0.72);
            });
            const noteLbl = midiToName(midi, (SCALES[barKey] ?? SCALES['C Major']).preferFlats);
            showToast(`Stacked ${noteLbl} onto ${stackTarget.anchorLabel} (${res.chordPitches.length}-note chord).`);
            markGuideStep('edit');
            onChange();
            return;
          }
        }

        const gapTarget = barBg ? detectInsertGapInBar(track, barIdx, state.entryVoice, startX, barBg, effDur) : null;
        if (gapTarget) {
          if (state.entryRest) {
            const res = insertEventBeforeNote(gapTarget.anchorNote.id, {
              isRest: true,
              durationTicks: effDur,
              tuplet: state.entryTriplet ? { actual: 3, normal: 2 } : null,
              overflow: 'fit',
            });
            if (res.overflowedBar !== null) {
              showToast(`Not enough room in Bar ${res.overflowedBar} — shorten or delete a note first.`, true);
              onChange();
              return;
            }
            const trimTxt = res.trimmed ? ' (trimmed bar end — Undo to revert)' : '';
            showToast(`Inserted rest before ${gapTarget.anchorLabel}${trimTxt}.`);
          } else {
            const clef = getTrackClef(track);
            let midi = resolveEntryMidi(startY, staffTop, clef, barKey, e.altKey);
            midi = Math.max(21, Math.min(108, midi - getScoreTranspositionOffset(getTrackInstrument(getTrackKey(track)), state.concertPitch)));

            const isHarmony = getTrackKey(track) === 'harmony';
            const res = insertEventBeforeNote(gapTarget.anchorNote.id, {
              isRest: false,
              pitchMidi: midi,
              durationTicks: effDur,
              velocity: isHarmony ? 0.68 : 0.85,
              accidental: state.entryAccidental !== 'auto' ? state.entryAccidental : undefined,
              preferredSpelling: state.entryAccidental === 'b' || state.entryAccidental === 'bb' ? 'flat' : state.entryAccidental === '#' || state.entryAccidental === '##' ? 'sharp' : undefined,
              tuplet: state.entryTriplet ? { actual: 3, normal: 2 } : null,
              articulations: state.entryArticulation ? [state.entryArticulation] : undefined,
              overflow: 'fit',
            });
            if (res.overflowedBar !== null) {
              showToast(`Not enough room in Bar ${res.overflowedBar} — shorten or delete a note first.`, true);
              onChange();
              return;
            }
            audioEngine.triggerTrackNote(track, midi, audioEngine.audioContext!.currentTime, 0.4, 0.82);
            const noteLbl = midiToName(midi, (SCALES[barKey] ?? SCALES['C Major']).preferFlats);
            const trimTxt = res.trimmed ? ' (trimmed bar end — Undo to revert)' : '';
            showToast(`Inserted ${noteLbl} before ${gapTarget.anchorLabel}${trimTxt}.`);
          }
          markGuideStep('edit');
          onChange();
          return;
        }

        if (state.entryRest) {
          const res = placeSequentialNoteInBar(track, barIdx, {
            durationTicks: effDur,
            isRest: true,
            tuplet: state.entryTriplet ? { actual: 3, normal: 2 } : null,
            voice: state.entryVoice,
          });
          if (!res) {
            showToast(`Bar ${barIdx + 1} is full (${formatTimeSig(getBarTimeSig(barIdx, state))}) — hover between notes to insert, or delete a note.`);
            onChange();
            return;
          }
          if (res.fitted) showToast(`Fitted rest to remaining ${res.note.durationTicks} ticks in Bar ${barIdx + 1}.`);
        } else {
          const clef = getTrackClef(track);
          let midi = resolveEntryMidi(startY, staffTop, clef, barKey, e.altKey);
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
            showToast(`Bar ${barIdx + 1} is full (${formatTimeSig(getBarTimeSig(barIdx, state))}) — hover between notes to insert, or delete a note.`);
            onChange();
            return;
          }
          audioEngine.triggerTrackNote(track, midi, audioEngine.audioContext!.currentTime, 0.4, 0.82);
          if (res.fitted) showToast(`Fitted note to remaining ${res.note.durationTicks} ticks in Bar ${barIdx + 1}.`);
        }
      }
      markGuideStep('edit');
      onChange();
    };
    window.addEventListener('mousemove', onMove);
    window.addEventListener('mouseup', onUp);
  });
}
