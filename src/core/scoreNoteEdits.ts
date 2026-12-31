import {
  getBarAtTick,
  getBarDurationTicks,
  getBarKeyMode,
  getBarStartTick,
  getEffectiveEntryDuration,
  getSongTotalTicks,
} from './meter';
import { groupEventsByStartTick, reflowBarVoice, type EventGroup } from './scoreReflow';
import { getAllPitchedTracks, getAllTracks, getTotalBars, saveSnapshot, state } from './state';
import { applyAccidentalToMidi, toggleEnharmonicOfNote, uid } from './theory';
import type {
  AccidentalType,
  AppState,
  ArticulationType,
  NoteEvent,
  OrnamentType,
  Track,
} from './types';

function forEachSelectedNote(
  ids: Set<string>,
  fn: (track: Track, note: NoteEvent) => boolean,
  targetState: AppState = state
): number {
  if (!ids.size) return 0;
  let changed = 0;
  let saved = false;
  getAllTracks(targetState).forEach((track) => {
    track.notes.forEach((note) => {
      if (!ids.has(note.id)) return;
      if (!saved) { saveSnapshot(targetState); saved = true; }
      if (fn(track, note)) changed++;
    });
  });
  return changed;
}

export function setNoteAccidental(ids: Set<string>, acc: AccidentalType, targetState: AppState = state): number {
  return forEachSelectedNote(ids, (track, note) => {
    if (track.role === 'rhythm' || note.isRest) return false;
    const key = getBarKeyMode(getBarAtTick(note.startTick, targetState), targetState);
    Object.assign(
      note,
      applyAccidentalToMidi(note.pitchMidi, acc, key, {
        explicitAccidental: note.accidental,
        preferredSpelling: note.preferredSpelling,
      })
    );
    return true;
  }, targetState);
}

export function toggleEnharmonicSpelling(ids: Set<string>, targetState: AppState = state): number {
  return forEachSelectedNote(ids, (track, note) => {
    if (track.role === 'rhythm' || note.isRest) return false;
    const key = getBarKeyMode(getBarAtTick(note.startTick, targetState), targetState);
    Object.assign(note, toggleEnharmonicOfNote(note, key));
    return true;
  }, targetState);
}

export function setNoteDuration(
  ids: Set<string>,
  baseTicks: number,
  dotted = false,
  triplet = false,
  targetState: AppState = state
): number {
  const totalTicks = getSongTotalTicks(targetState);
  const eff = getEffectiveEntryDuration(baseTicks, dotted, triplet);
  return forEachSelectedNote(ids, (_track, note) => {
    note.durationTicks = Math.max(30, Math.min(totalTicks - note.startTick, eff));
    note.tuplet = triplet ? { actual: 3, normal: 2 } : null;
    return true;
  }, targetState);
}

export function toggleNoteDot(ids: Set<string>, targetState: AppState = state): number {
  const totalTicks = getSongTotalTicks(targetState);
  const standards = [60, 120, 240, 480, 960, 1920];
  return forEachSelectedNote(ids, (_track, note) => {
    const dottedMatch = standards.find((b) => Math.abs(note.durationTicks - b * 1.5) <= 6);
    note.durationTicks = dottedMatch
      ? dottedMatch
      : Math.min(totalTicks - note.startTick, Math.round(note.durationTicks * 1.5));
    return true;
  }, targetState);
}

export function toggleNoteTriplet(ids: Set<string>, targetState: AppState = state): number {
  const totalTicks = getSongTotalTicks(targetState);
  return forEachSelectedNote(ids, (_track, note) => {
    if (note.tuplet) {
      note.durationTicks = Math.min(totalTicks - note.startTick, Math.round((note.durationTicks * note.tuplet.actual) / note.tuplet.normal));
      note.tuplet = null;
    } else {
      note.durationTicks = Math.max(20, Math.round((note.durationTicks * 2) / 3));
      note.tuplet = { actual: 3, normal: 2 };
    }
    return true;
  }, targetState);
}

export function toggleNoteTie(ids: Set<string>, targetState: AppState = state): number {
  if (!ids.size) return 0;
  let changed = 0;
  let saved = false;
  const ensureSaved = () => {
    if (!saved) { saveSnapshot(targetState); saved = true; }
  };

  getAllTracks(targetState).forEach((track) => {
    const selected = track.notes.filter((n) => ids.has(n.id) && !n.isRest);
    if (!selected.length) return;

    const byVoicePitch = new Map<string, NoteEvent[]>();
    selected.forEach((n) => {
      const k = `${n.voice ?? 1}:${n.pitchMidi}`;
      const list = byVoicePitch.get(k) ?? [];
      list.push(n);
      byVoicePitch.set(k, list);
    });

    byVoicePitch.forEach((group) => {
      group.sort((a, b) => a.startTick - b.startTick);
      const chains: NoteEvent[][] = [];
      let cur: NoteEvent[] = [group[0]];
      for (let i = 1; i < group.length; i++) {
        const prev = cur[cur.length - 1];
        const cand = group[i];
        if (Math.abs(cand.startTick - (prev.startTick + prev.durationTicks)) <= 20) {
          cur.push(cand);
        } else {
          chains.push(cur);
          cur = [cand];
        }
      }
      chains.push(cur);

      chains.forEach((chain) => {
        if (chain.length === 1) {
          ensureSaved();
          chain[0].tied = !chain[0].tied;
          changed++;
          return;
        }
        const starters = chain.slice(0, -1);
        const last = chain[chain.length - 1];
        const allTied = starters.every((n) => Boolean(n.tied));
        ensureSaved();
        starters.forEach((n) => {
          n.tied = !allTied;
          changed++;
        });
        if (last.tied) {
          const hasNext = track.notes.some(
            (cand) =>
              cand.id !== last.id &&
              !cand.isRest &&
              (cand.voice ?? 1) === (last.voice ?? 1) &&
              cand.pitchMidi === last.pitchMidi &&
              Math.abs(cand.startTick - (last.startTick + last.durationTicks)) <= 20
          );
          if (!hasNext) {
            last.tied = false;
            changed++;
          }
        }
      });
    });
  });
  return changed;
}

export function toggleNoteSlur(ids: Set<string>, targetState: AppState = state): number {
  const ordered: NoteEvent[] = [];
  getAllTracks(targetState).forEach((track) => {
    track.notes.forEach((note) => {
      if (ids.has(note.id) && !note.isRest) ordered.push(note);
    });
  });
  if (!ordered.length) return 0;
  saveSnapshot(targetState);
  ordered.sort((a, b) => a.startTick - b.startTick);
  if (ordered.length === 1) {
    const n = ordered[0];
    if (n.slurStart) { n.slurStart = false; n.slurEnd = false; }
    else { n.slurStart = true; }
    return 1;
  }
  const first = ordered[0];
  const last = ordered[ordered.length - 1];
  const clearing = Boolean(first.slurStart && last.slurEnd);
  first.slurStart = !clearing;
  last.slurEnd = !clearing;
  return ordered.length;
}

export function toggleNoteArticulation(ids: Set<string>, art: ArticulationType, targetState: AppState = state): number {
  return forEachSelectedNote(ids, (_track, note) => {
    if (note.isRest) return false;
    const list = note.articulations ? [...note.articulations] : [];
    const idx = list.indexOf(art);
    if (idx >= 0) list.splice(idx, 1);
    else list.push(art);
    note.articulations = list.length ? list : undefined;
    return true;
  }, targetState);
}

export function setNoteOrnament(ids: Set<string>, ornament: OrnamentType | null, targetState: AppState = state): number {
  return forEachSelectedNote(ids, (track, note) => {
    if (track.role === 'rhythm' || note.isRest) return false;
    note.ornament = note.ornament === ornament ? null : ornament;
    return true;
  }, targetState);
}

export function setNoteLyric(noteId: string, lyric: string, targetState: AppState = state): boolean {
  for (const track of getAllTracks(targetState)) {
    const note = track.notes.find((n) => n.id === noteId);
    if (note) {
      saveSnapshot(targetState);
      note.lyric = lyric.trim() || undefined;
      return true;
    }
  }
  return false;
}

export function setNoteVoice(ids: Set<string>, voice: 1 | 2, targetState: AppState = state): number {
  return forEachSelectedNote(ids, (_track, note) => {
    note.voice = voice;
    return true;
  }, targetState);
}

export interface InsertEventOptions {
  isRest: boolean;
  durationTicks: number;
  pitchMidi?: number;
  velocity?: number;
  accidental?: AccidentalType;
  preferredSpelling?: 'sharp' | 'flat';
  articulations?: ArticulationType[];
  tuplet?: { actual: number; normal: number } | null;
  overflow?: 'revert' | 'fit';
}

export interface InsertEventResult {
  note: NoteEvent | null;
  overflowedBar: number | null;
  fitted: boolean;
  trimmed: boolean;
  track: Track | null;
}

function insertEventRelativeToNote(
  noteId: string,
  side: 'before' | 'after',
  opts: InsertEventOptions,
  targetState: AppState = state
): InsertEventResult {
  const overflowMode = opts.overflow ?? 'revert';
  for (const track of getAllPitchedTracks(targetState)) {
    const anchor = track.notes.find((n) => n.id === noteId);
    if (!anchor) continue;

    const barIdx = getBarAtTick(anchor.startTick, targetState);
    const barStart = getBarStartTick(barIdx, targetState);
    const barDur = getBarDurationTicks(barIdx, targetState);
    const barEnd = barStart + barDur;
    const voice: 1 | 2 = (anchor.voice ?? 1) as 1 | 2;

    const bvNotes = track.notes.filter(
      (n) => (n.voice ?? 1) === voice && n.startTick >= barStart && n.startTick < barEnd
    );
    const backup = bvNotes.map((n) => ({
      note: n,
      startTick: n.startTick,
      durationTicks: n.durationTicks,
      tuplet: n.tuplet ? { ...n.tuplet } : n.tuplet,
    }));

    const requestedDur = Math.max(20, Math.round(opts.durationTicks));
    const placedDur = Math.min(requestedDur, barDur);
    const fitted = placedDur < requestedDur;

    let insertTick = anchor.startTick;
    if (side === 'after') {
      const siblingEnd = bvNotes
        .filter((n) => n.startTick === anchor.startTick)
        .reduce((maxE, n) => Math.max(maxE, n.startTick + n.durationTicks), anchor.startTick + anchor.durationTicks);
      insertTick = siblingEnd;
    }

    saveSnapshot(targetState);
    const isRest = Boolean(opts.isRest);
    const newNote: NoteEvent = {
      id: uid(),
      pitchMidi: isRest ? 60 : (opts.pitchMidi ?? anchor.pitchMidi),
      startTick: Math.min(insertTick, Math.max(barStart, barEnd - placedDur)),
      durationTicks: placedDur,
      velocity: isRest ? 0 : (opts.velocity ?? Math.max(0.5, anchor.velocity || 0.85)),
      ...(isRest ? { isRest: true } : {}),
      ...(!isRest && opts.accidental && opts.accidental !== 'auto' ? { accidental: opts.accidental } : {}),
      ...(!isRest && opts.preferredSpelling ? { preferredSpelling: opts.preferredSpelling } : {}),
      ...(!isRest && opts.articulations?.length ? { articulations: [...opts.articulations] } : {}),
      tuplet: opts.tuplet && !fitted ? { ...opts.tuplet } : null,
      voice,
    };

    const shiftFrom = side === 'after' && insertTick >= barEnd ? barEnd : insertTick;
    bvNotes.forEach((n) => {
      if (n.startTick >= shiftFrom) n.startTick += placedDur;
    });
    if (side === 'after' && insertTick >= barEnd) {
      newNote.startTick = barEnd;
    }
    track.notes.push(newNote);

    const groups = groupEventsByStartTick([...bvNotes, newNote]);
    let totalDur = groups.reduce((s, g) => s + g.durationTicks, 0);
    const toRemove = new Set<string>();
    let trimmed = false;

    if (totalDur > barDur) {
      let overflow = totalDur - barDur;
      for (let i = groups.length - 1; i >= 0 && overflow > 0; i--) {
        const g = groups[i];
        if (g.notes.includes(newNote) || !g.notes.every((n) => n.isRest)) continue;
        if (g.durationTicks <= overflow) {
          g.notes.forEach((n) => toRemove.add(n.id));
          overflow -= g.durationTicks;
          g.durationTicks = 0;
        } else {
          const nextDur = g.durationTicks - overflow;
          g.notes.forEach((n) => { n.durationTicks = nextDur; n.tuplet = null; });
          g.durationTicks = nextDur;
          overflow = 0;
        }
      }
      totalDur = groups.reduce((s, g) => s + g.durationTicks, 0);
    }

    if (overflowMode === 'fit' && totalDur > barDur) {
      let overflow = totalDur - barDur;
      for (let i = groups.length - 1; i >= 0 && overflow > 0; i--) {
        const g = groups[i];
        if (g.notes.includes(newNote) || g.durationTicks <= 0) continue;
        if (g.durationTicks <= overflow || g.durationTicks - overflow < 30) {
          g.notes.forEach((n) => toRemove.add(n.id));
          overflow -= g.durationTicks;
          g.durationTicks = 0;
          trimmed = true;
        } else {
          const nextDur = g.durationTicks - overflow;
          g.notes.forEach((n) => { n.durationTicks = nextDur; n.tuplet = null; });
          g.durationTicks = nextDur;
          overflow = 0;
          trimmed = true;
        }
      }
      totalDur = groups.reduce((s, g) => s + g.durationTicks, 0);
    }

    if (totalDur > barDur) {
      track.notes = track.notes.filter((n) => n.id !== newNote.id);
      backup.forEach((bk) => {
        bk.note.startTick = bk.startTick;
        bk.note.durationTicks = bk.durationTicks;
        bk.note.tuplet = bk.tuplet;
      });
      targetState.history.pop();
      return { note: null, overflowedBar: barIdx + 1, fitted: false, trimmed: false, track };
    }

    if (toRemove.size) {
      track.notes = track.notes.filter((n) => !toRemove.has(n.id));
    }
    let cursor = barStart;
    for (const g of groups) {
      if (g.durationTicks <= 0) continue;
      for (const n of g.notes) {
        if (!toRemove.has(n.id)) n.startTick = cursor;
      }
      cursor += g.durationTicks;
    }
    track.notes.sort((a, b) => a.startTick - b.startTick || a.pitchMidi - b.pitchMidi);
    return { note: newNote, overflowedBar: null, fitted, trimmed, track };
  }
  return { note: null, overflowedBar: null, fitted: false, trimmed: false, track: null };
}

export function insertEventBeforeNote(
  noteId: string,
  opts: InsertEventOptions,
  targetState: AppState = state
): InsertEventResult {
  return insertEventRelativeToNote(noteId, 'before', opts, targetState);
}

export function insertEventAfterNote(
  noteId: string,
  opts: InsertEventOptions,
  targetState: AppState = state
): InsertEventResult {
  return insertEventRelativeToNote(noteId, 'after', opts, targetState);
}

export interface MoveEventsTarget {
  barIdx: number;
  beforeNoteId?: string | null;
  afterNoteId?: string | null;
}

export interface MoveEventsResult {
  moved: number;
  overflowedBar: number | null;
  trimmed: boolean;
  targetBar: number | null;
  track: Track | null;
}

/**
 * Moves one or more pitched notes/rests (from the same track and voice) to a target
 * position in the same bar or another bar.
 */
export function moveEventsToSlot(
  noteIds: string[],
  target: MoveEventsTarget,
  opts: { overflow?: 'revert' | 'fit' } = {},
  targetState: AppState = state
): MoveEventsResult {
  const overflowMode = opts.overflow ?? 'revert';
  if (!noteIds.length) return { moved: 0, overflowedBar: null, trimmed: false, targetBar: null, track: null };

  const idSet = new Set(noteIds);
  let track: Track | null = null;
  let anchor: NoteEvent | null = null;
  for (const t of getAllPitchedTracks(targetState)) {
    const found = t.notes.find((n) => idSet.has(n.id));
    if (found) { track = t; anchor = found; break; }
  }
  if (!track || !anchor) return { moved: 0, overflowedBar: null, trimmed: false, targetBar: null, track: null };

  const voice = (anchor.voice ?? 1) as 1 | 2;
  const totalBars = getTotalBars(targetState);
  const dstBar = Math.max(0, Math.min(totalBars - 1, target.barIdx));
  const dstBarStart = getBarStartTick(dstBar, targetState);
  const dstBarDur = getBarDurationTicks(dstBar, targetState);
  const dstBarEnd = dstBarStart + dstBarDur;

  const movingNotes = track.notes
    .filter((n) => idSet.has(n.id) && (n.voice ?? 1) === voice)
    .sort((a, b) => a.startTick - b.startTick || a.pitchMidi - b.pitchMidi);
  if (!movingNotes.length) return { moved: 0, overflowedBar: null, trimmed: false, targetBar: null, track };

  const movingIds = new Set(movingNotes.map((n) => n.id));
  if (
    (target.beforeNoteId && movingIds.has(target.beforeNoteId)) ||
    (target.afterNoteId && movingIds.has(target.afterNoteId))
  ) {
    return { moved: 0, overflowedBar: null, trimmed: false, targetBar: dstBar, track };
  }

  const srcBars = [...new Set(movingNotes.map((n) => getBarAtTick(n.startTick, targetState)))].sort((a, b) => a - b);
  const sameSingleBar = srcBars.length === 1 && srcBars[0] === dstBar;

  const affectedBars = [...new Set([...srcBars, dstBar])];
  const backup = new Map<NoteEvent, { startTick: number; durationTicks: number; tuplet: NoteEvent['tuplet'] }>();
  affectedBars.forEach((b) => {
    const bs = getBarStartTick(b, targetState);
    const be = bs + getBarDurationTicks(b, targetState);
    track!.notes.forEach((n) => {
      if ((n.voice ?? 1) === voice && n.startTick >= bs && n.startTick < be) {
        backup.set(n, {
          startTick: n.startTick,
          durationTicks: n.durationTicks,
          tuplet: n.tuplet ? { ...n.tuplet } : n.tuplet,
        });
      }
    });
  });

  const movingGroups = groupEventsByStartTick(movingNotes);
  const dstRemainingNotes = track.notes.filter(
    (n) => (n.voice ?? 1) === voice && n.startTick >= dstBarStart && n.startTick < dstBarEnd && !movingIds.has(n.id)
  );
  const dstRemainingGroups = groupEventsByStartTick(dstRemainingNotes);

  let insIdx = dstRemainingGroups.length;
  if (target.beforeNoteId) {
    const idx = dstRemainingGroups.findIndex((g) => g.notes.some((n) => n.id === target.beforeNoteId));
    if (idx >= 0) insIdx = idx;
  } else if (target.afterNoteId) {
    const idx = dstRemainingGroups.findIndex((g) => g.notes.some((n) => n.id === target.afterNoteId));
    if (idx >= 0) insIdx = idx + 1;
  }

  const dstNewOrder: EventGroup[] = [
    ...dstRemainingGroups.slice(0, insIdx),
    ...movingGroups,
    ...dstRemainingGroups.slice(insIdx),
  ];

  if (sameSingleBar) {
    let cursor = dstBarStart;
    let changed = false;
    for (const g of dstNewOrder) {
      if (g.notes.some((n) => n.startTick !== cursor)) changed = true;
      cursor += g.durationTicks;
    }
    if (!changed) return { moved: 0, overflowedBar: null, trimmed: false, targetBar: dstBar, track };

    saveSnapshot(targetState);
    cursor = dstBarStart;
    for (const g of dstNewOrder) {
      for (const n of g.notes) n.startTick = cursor;
      cursor += g.durationTicks;
    }
    track.notes.sort((a, b) => a.startTick - b.startTick || a.pitchMidi - b.pitchMidi);
    return { moved: movingNotes.length, overflowedBar: null, trimmed: false, targetBar: dstBar, track };
  }

  saveSnapshot(targetState);
  const movingGroupSet = new Set(movingGroups);
  let totalDur = dstNewOrder.reduce((s, g) => s + g.durationTicks, 0);
  const toRemove = new Set<string>();
  let trimmed = false;

  if (totalDur > dstBarDur) {
    let overflow = totalDur - dstBarDur;
    for (let i = dstNewOrder.length - 1; i >= 0 && overflow > 0; i--) {
      const g = dstNewOrder[i];
      if (movingGroupSet.has(g) || !g.notes.every((n) => n.isRest)) continue;
      if (g.durationTicks <= overflow) {
        g.notes.forEach((n) => toRemove.add(n.id));
        overflow -= g.durationTicks;
        g.durationTicks = 0;
      } else {
        const nextDur = g.durationTicks - overflow;
        g.notes.forEach((n) => { n.durationTicks = nextDur; n.tuplet = null; });
        g.durationTicks = nextDur;
        overflow = 0;
      }
    }
    totalDur = dstNewOrder.reduce((s, g) => s + g.durationTicks, 0);
  }

  if (overflowMode === 'fit' && totalDur > dstBarDur) {
    let overflow = totalDur - dstBarDur;
    for (let i = dstNewOrder.length - 1; i >= 0 && overflow > 0; i--) {
      const g = dstNewOrder[i];
      if (movingGroupSet.has(g) || g.durationTicks <= 0) continue;
      if (g.durationTicks <= overflow || g.durationTicks - overflow < 30) {
        g.notes.forEach((n) => toRemove.add(n.id));
        overflow -= g.durationTicks;
        g.durationTicks = 0;
        trimmed = true;
      } else {
        const nextDur = g.durationTicks - overflow;
        g.notes.forEach((n) => { n.durationTicks = nextDur; n.tuplet = null; });
        g.durationTicks = nextDur;
        overflow = 0;
        trimmed = true;
      }
    }
    totalDur = dstNewOrder.reduce((s, g) => s + g.durationTicks, 0);
  }

  if (totalDur > dstBarDur) {
    backup.forEach((bk, note) => {
      note.startTick = bk.startTick;
      note.durationTicks = bk.durationTicks;
      note.tuplet = bk.tuplet;
    });
    targetState.history.pop();
    return { moved: 0, overflowedBar: dstBar + 1, trimmed: false, targetBar: dstBar, track };
  }

  if (toRemove.size) {
    track.notes = track.notes.filter((n) => !toRemove.has(n.id));
  }

  let dstCursor = dstBarStart;
  for (const g of dstNewOrder) {
    if (g.durationTicks <= 0) continue;
    for (const n of g.notes) {
      if (!toRemove.has(n.id)) n.startTick = dstCursor;
    }
    dstCursor += g.durationTicks;
  }

  for (const sb of srcBars) {
    if (sb === dstBar) continue;
    reflowBarVoice(track, sb, voice, targetState);
  }

  track.notes.sort((a, b) => a.startTick - b.startTick || a.pitchMidi - b.pitchMidi);
  return { moved: movingNotes.length, overflowedBar: null, trimmed, targetBar: dstBar, track };
}

/**
 * Returns the previous (-1) or next (+1) note/rest ID in the same pitched track and voice,
 * stepping across chord groups cleanly (for ← / → keyboard navigation on the score).
 */
export function getAdjacentNoteId(
  noteId: string,
  dir: -1 | 1,
  targetState: AppState = state
): { noteId: string; track: Track; note: NoteEvent } | null {
  for (const track of getAllPitchedTracks(targetState)) {
    const anchor = track.notes.find((n) => n.id === noteId);
    if (!anchor) continue;
    const voice = (anchor.voice ?? 1) as 1 | 2;
    const groups = groupEventsByStartTick(track.notes.filter((n) => (n.voice ?? 1) === voice));
    const curIdx = groups.findIndex((g) => g.startTick === anchor.startTick);
    if (curIdx < 0) return null;
    const nextIdx = curIdx + dir;
    if (nextIdx < 0 || nextIdx >= groups.length) return null;
    const targetNote = groups[nextIdx].notes[0];
    return targetNote ? { noteId: targetNote.id, track, note: targetNote } : null;
  }
  return null;
}
