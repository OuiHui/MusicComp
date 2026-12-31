import { NOTE_NAMES, NOTE_NAMES_FLAT, NOTE_NAMES_SHARP, SCALES } from './constants';
import { getInstrumentById } from './instruments';
import {
  getBarAtTick,
  getBarDurationTicks,
  getBarKeyMode,
  getBarStartTick,
  getBarTimeSig,
  getEffectiveEntryDuration,
  getSongTotalTicks,
  normalizeTimeSig,
  timeSigEquals,
} from './meter';
import {
  getAllPitchedTracks,
  getAllTracks,
  getTotalBars,
  saveSnapshot,
  state,
  syncBarFromChord,
} from './state';
import { applyAccidentalToMidi, moveMidiByScaleSteps, rootToPc, toggleEnharmonicOfNote, uid } from './theory';
import { changeProjectKey } from './transforms';
import type {
  AccidentalType,
  AppState,
  ArticulationType,
  BarlineType,
  DynamicLevel,
  HairpinType,
  NavMarker,
  NoteEvent,
  OrnamentType,
  TimeSignature,
  Track,
} from './types';

export interface BarEntrySlot {
  startTick: number;
  maxDurationTicks: number;
  isGap: boolean;
}

export interface PlaceSequentialNoteOptions {
  pitchMidi?: number;
  durationTicks: number;
  velocity?: number;
  isRest?: boolean;
  voice?: 1 | 2;
  accidental?: AccidentalType;
  preferredSpelling?: 'sharp' | 'flat';
  tuplet?: { actual: number; normal: number } | null;
  articulations?: ArticulationType[];
}

export interface PlaceSequentialNoteResult {
  note: NoteEvent;
  fitted: boolean;
  slot: BarEntrySlot;
}

interface EventGroup {
  startTick: number;
  endTick: number;
  durationTicks: number;
  notes: NoteEvent[];
}

/** Splits an arbitrary gap duration into standard rest tick values. */
export function splitDurationIntoRestTicks(ticks: number): number[] {
  const units = [1920, 960, 480, 240, 120, 60];
  const out: number[] = [];
  let rem = Math.round(ticks);
  for (const u of units) {
    while (rem >= u) {
      out.push(u);
      rem -= u;
    }
  }
  if (rem >= 20) out.push(rem);
  return out;
}

/** Groups simultaneous events sharing the exact same startTick (preserving chords). */
function groupEventsByStartTick(notes: NoteEvent[]): EventGroup[] {
  const byTick = new Map<number, NoteEvent[]>();
  for (const n of notes) {
    const list = byTick.get(n.startTick);
    if (list) list.push(n);
    else byTick.set(n.startTick, [n]);
  }
  return [...byTick.entries()]
    .sort((a, b) => a[0] - b[0])
    .map(([startTick, grpNotes]) => {
      const durationTicks = Math.max(1, ...grpNotes.map((n) => n.durationTicks));
      return { startTick, endTick: startTick + durationTicks, durationTicks, notes: grpNotes };
    });
}

/**
 * Returns the next deterministic tick slot inside a bar for a pitched track & voice,
 * independent of horizontal cursor position. Returns null when the bar is completely full.
 */
export function getNextSequentialSlotInBar(
  track: Track,
  barIdx: number,
  voice: 1 | 2 = 1,
  targetState: Pick<AppState, 'totalBars' | 'chords' | 'timeSignature' | 'timeSigChanges'> = state
): BarEntrySlot | null {
  const barStart = getBarStartTick(barIdx, targetState);
  const barDur = getBarDurationTicks(barIdx, targetState);
  const barEnd = barStart + barDur;

  const intervals: Array<{ start: number; end: number }> = [];
  for (const n of track.notes) {
    if ((n.voice ?? 1) !== voice) continue;
    const ns = n.startTick;
    const ne = n.startTick + n.durationTicks;
    if (ne <= barStart || ns >= barEnd) continue;
    intervals.push({
      start: Math.max(barStart, ns),
      end: Math.min(barEnd, ne),
    });
  }
  if (!intervals.length) {
    return { startTick: barStart, maxDurationTicks: barDur, isGap: false };
  }

  intervals.sort((a, b) => a.start - b.start || a.end - b.end);
  const merged: Array<{ start: number; end: number }> = [];
  for (const iv of intervals) {
    const prev = merged[merged.length - 1];
    if (prev && iv.start <= prev.end) prev.end = Math.max(prev.end, iv.end);
    else merged.push({ ...iv });
  }

  let cursor = barStart;
  for (const iv of merged) {
    if (iv.start > cursor) {
      return { startTick: cursor, maxDurationTicks: iv.start - cursor, isGap: true };
    }
    cursor = Math.max(cursor, iv.end);
    if (cursor >= barEnd) return null;
  }

  return { startTick: cursor, maxDurationTicks: barEnd - cursor, isGap: false };
}

/**
 * Places a note or explicit rest at the next deterministic slot in the given bar & voice.
 * Returns null without mutating state or undo history if the bar is full.
 */
export function placeSequentialNoteInBar(
  track: Track,
  barIdx: number,
  opts: PlaceSequentialNoteOptions,
  targetState: AppState = state,
  pushHistory = true
): PlaceSequentialNoteResult | null {
  const voice: 1 | 2 = opts.voice ?? targetState.entryVoice ?? 1;
  const slot = getNextSequentialSlotInBar(track, barIdx, voice, targetState);
  if (!slot) return null;

  const requestedDur = Math.max(20, Math.round(opts.durationTicks));
  const placedDur = Math.min(requestedDur, slot.maxDurationTicks);
  const fitted = placedDur < requestedDur;

  if (pushHistory) saveSnapshot(targetState);
  const isRest = Boolean(opts.isRest);
  const note: NoteEvent = {
    id: uid(),
    pitchMidi: isRest ? 60 : (opts.pitchMidi ?? 60),
    startTick: slot.startTick,
    durationTicks: placedDur,
    velocity: isRest ? 0 : (opts.velocity ?? 0.85),
    ...(isRest ? { isRest: true } : {}),
    ...(opts.accidental && opts.accidental !== 'auto' ? { accidental: opts.accidental } : {}),
    ...(opts.preferredSpelling ? { preferredSpelling: opts.preferredSpelling } : {}),
    tuplet: opts.tuplet && !fitted ? opts.tuplet : null,
    voice,
    ...(opts.articulations?.length ? { articulations: [...opts.articulations] } : {}),
  };
  track.notes.push(note);
  return { note, fitted, slot };
}

/**
 * Strictly packs all event groups inside [barStart, barEnd) for a single voice
 * sequentially from barStart with zero overlaps and zero gaps.
 */
export function reflowBarVoice(
  track: Track,
  barIdx: number,
  voice: 1 | 2,
  targetState: Pick<AppState, 'totalBars' | 'chords' | 'timeSignature' | 'timeSigChanges'> = state
): { overflowed: boolean; moved: number } {
  const barStart = getBarStartTick(barIdx, targetState);
  const barDur = getBarDurationTicks(barIdx, targetState);
  const barEnd = barStart + barDur;

  const bvNotes = track.notes.filter(
    (n) => (n.voice ?? 1) === voice && n.startTick >= barStart && n.startTick < barEnd
  );
  if (!bvNotes.length) return { overflowed: false, moved: 0 };

  const groups = groupEventsByStartTick(bvNotes);
  const totalDur = groups.reduce((s, g) => s + g.durationTicks, 0);
  if (totalDur > barDur) return { overflowed: true, moved: 0 };

  let cursor = barStart;
  let moved = 0;
  for (const g of groups) {
    if (g.startTick !== cursor) {
      for (const n of g.notes) {
        n.startTick = cursor;
        moved++;
      }
    }
    cursor += g.durationTicks;
  }
  return { overflowed: false, moved };
}

/**
 * Repairs staggered overlapping events in a pitched bar/voice by packing them sequentially
 * (preserving chord tones sharing an exact startTick). Optionally converts leading or interior
 * uncovered gaps into explicit rest NoteEvents without adding trailing rests.
 */
export function repairPitchedTrackBar(
  track: Track,
  barIdx: number,
  voice: 1 | 2,
  targetState: Pick<AppState, 'totalBars' | 'chords' | 'timeSignature' | 'timeSigChanges'> = state,
  opts?: { fillGapsWithRests?: boolean }
): { packed: number; restsAdded: number } {
  if (track.role === 'rhythm') return { packed: 0, restsAdded: 0 };
  const barStart = getBarStartTick(barIdx, targetState);
  const barDur = getBarDurationTicks(barIdx, targetState);
  const barEnd = barStart + barDur;

  const bvNotes = track.notes.filter(
    (n) => (n.voice ?? 1) === voice && n.startTick >= barStart && n.startTick < barEnd
  );
  if (!bvNotes.length) return { packed: 0, restsAdded: 0 };

  let groups = groupEventsByStartTick(bvNotes);
  let packed = 0;
  const toRemove = new Set<string>();

  // Step 1: If the bar's total duration exceeds barDur (e.g. extra inserted rests),
  // trim/remove rest-only groups until it fits (never removing pitched notes).
  let totalGroupDur = groups.reduce((s, g) => s + g.durationTicks, 0);
  if (totalGroupDur > barDur) {
    let overflow = totalGroupDur - barDur;
    const keptGroups: EventGroup[] = [];
    for (const g of groups) {
      const allRests = g.notes.every((n) => n.isRest);
      if (overflow > 0 && allRests) {
        if (g.durationTicks <= overflow) {
          g.notes.forEach((n) => toRemove.add(n.id));
          overflow -= g.durationTicks;
          packed += g.notes.length;
          continue;
        }
        const nextDur = g.durationTicks - overflow;
        g.notes.forEach((n) => { n.durationTicks = nextDur; });
        g.durationTicks = nextDur;
        g.endTick = g.startTick + nextDur;
        overflow = 0;
        packed += g.notes.length;
      }
      keptGroups.push(g);
    }
    groups = keptGroups;
    totalGroupDur = groups.reduce((s, g) => s + g.durationTicks, 0);
    if (toRemove.size) {
      track.notes = track.notes.filter((n) => !toRemove.has(n.id));
    }
    if (!groups.length) return { packed, restsAdded: 0 };
  }

  // Step 2: Check whether any group overlaps the previous one or spills past barEnd.
  let prevEnd = barStart;
  let hasOverlap = false;
  let spillsPastBar = false;
  for (const g of groups) {
    if (g.startTick < prevEnd) hasOverlap = true;
    if (g.endTick > barEnd) spillsPastBar = true;
    prevEnd = Math.max(prevEnd, g.endTick);
  }

  if (hasOverlap || spillsPastBar || toRemove.size > 0) {
    // Pack sequentially from barStart so notes fit inside the bar without bogus leading rests.
    let cursor = barStart;
    for (const g of groups) {
      const targetStart = cursor < barEnd ? cursor : Math.max(barStart, barEnd - Math.min(60, g.durationTicks));
      for (const n of g.notes) {
        if (n.startTick !== targetStart) {
          n.startTick = targetStart;
          packed++;
        }
      }
      cursor = targetStart + g.durationTicks;
    }
    return { packed, restsAdded: 0 };
  }

  // Step 3: All groups are non-overlapping and end <= barEnd; safe to materialize interior/leading rests.
  const newRests: NoteEvent[] = [];
  if (opts?.fillGapsWithRests) {
    let cursor = barStart;
    for (const g of groups) {
      if (g.startTick > cursor) {
        let rt = cursor;
        for (const dur of splitDurationIntoRestTicks(g.startTick - cursor)) {
          newRests.push({
            id: uid(),
            pitchMidi: 60,
            startTick: rt,
            durationTicks: dur,
            velocity: 0,
            isRest: true,
            voice,
          });
          rt += dur;
        }
      }
      cursor = Math.max(cursor, g.endTick);
    }
    if (newRests.length) track.notes.push(...newRests);
  }

  return { packed, restsAdded: newRests.length };
}

/** Runs repairPitchedTrackBar across all pitched tracks, bars, and voices (1 & 2). */
export function repairAllPitchedBars(
  targetState: AppState = state,
  opts?: { fillGapsWithRests?: boolean }
): { packed: number; restsAdded: number } {
  const totalBars = getTotalBars(targetState);
  let packed = 0;
  let restsAdded = 0;
  getAllPitchedTracks(targetState).forEach((track) => {
    for (let b = 0; b < totalBars; b++) {
      for (const voice of [1, 2] as const) {
        const res = repairPitchedTrackBar(track, b, voice, targetState, opts);
        packed += res.packed;
        restsAdded += res.restsAdded;
      }
    }
    track.notes.sort((a, b) => a.startTick - b.startTick || a.pitchMidi - b.pitchMidi);
  });
  return { packed, restsAdded };
}

/**
 * Score-aware deletion:
 * - Drum hits are removed directly.
 * - Explicit rests are removed and the bar/voice is compacted left (no gap).
 * - Pitched notes with later remaining events in the same bar/voice become explicit rests
 *   (or are removed and compacted left when `opts.collapse` is true);
 *   trailing pitched notes (or partial chord tones) are removed cleanly.
 */
export function deleteNotesOnScore(
  ids: Set<string>,
  targetState: AppState = state,
  opts?: { collapse?: boolean }
): { deleted: number; rested: number; reflowed: number } {
  if (!ids.size) return { deleted: 0, rested: 0, reflowed: 0 };
  const collapse = Boolean(opts?.collapse);
  let deleted = 0;
  let rested = 0;
  let reflowed = 0;
  let saved = false;
  const ensureSaved = () => {
    if (!saved) { saveSnapshot(targetState); saved = true; }
  };

  getAllTracks(targetState).forEach((track) => {
    if (!track.notes.some((n) => ids.has(n.id))) return;
    ensureSaved();

    if (track.role === 'rhythm') {
      const before = track.notes.length;
      track.notes = track.notes.filter((n) => !ids.has(n.id));
      deleted += before - track.notes.length;
      return;
    }

    const totalBars = getTotalBars(targetState);
    const toRemove = new Set<string>();
    const barsToReflow = new Set<string>();

    for (let b = 0; b < totalBars; b++) {
      const barStart = getBarStartTick(b, targetState);
      const barEnd = barStart + getBarDurationTicks(b, targetState);
      for (const voice of [1, 2] as const) {
        const bvNotes = track.notes.filter(
          (n) => (n.voice ?? 1) === voice && n.startTick >= barStart && n.startTick < barEnd
        );
        if (!bvNotes.some((n) => ids.has(n.id))) continue;

        const remaining = bvNotes.filter((n) => !ids.has(n.id));
        const maxRemainingStart = remaining.length ? Math.max(...remaining.map((n) => n.startTick)) : -1;
        const selectedNotes = bvNotes.filter((n) => ids.has(n.id));
        const createdRestAtTick = new Set<number>();

        for (const n of selectedNotes) {
          if (n.isRest) {
            toRemove.add(n.id);
            deleted++;
            barsToReflow.add(`${b}:${voice}`);
            continue;
          }
          const hasSameTickRemaining = remaining.some((r) => r.startTick === n.startTick);
          const hasLaterRemaining = maxRemainingStart > n.startTick;

          if (collapse || hasSameTickRemaining || !hasLaterRemaining) {
            toRemove.add(n.id);
            deleted++;
            if (collapse && hasLaterRemaining) barsToReflow.add(`${b}:${voice}`);
          } else if (!createdRestAtTick.has(n.startTick)) {
            createdRestAtTick.add(n.startTick);
            n.isRest = true;
            n.pitchMidi = 60;
            n.velocity = 0;
            delete n.accidental;
            delete n.preferredSpelling;
            delete n.tied;
            delete n.slurStart;
            delete n.slurEnd;
            delete n.articulations;
            delete n.ornament;
            delete n.lyric;
            delete n.dynamic;
            rested++;
          } else {
            toRemove.add(n.id);
            deleted++;
          }
        }
      }
    }

    if (toRemove.size) {
      track.notes = track.notes.filter((n) => !toRemove.has(n.id));
    }
    barsToReflow.forEach((key) => {
      const [bStr, vStr] = key.split(':');
      reflowed += reflowBarVoice(track, Number(bStr), Number(vStr) as 1 | 2, targetState).moved;
    });
  });

  return { deleted, rested, reflowed };
}

/**
 * Applies a duration/dot/triplet mutation to selected notes on the score and keeps every
 * affected pitched bar/voice strictly packed. In default 'revert' mode, any bar/voice that
 * would overflow is reverted untouched. In 'fit' mode, following rests (then trailing notes)
 * are absorbed/trimmed so the selected note can grow cleanly within the bar.
 */
export function applyScoreDurationMutation(
  ids: Set<string>,
  mode: 'set' | 'dot' | 'triplet',
  opts: { baseTicks?: number; dotted?: boolean; triplet?: boolean; overflow?: 'revert' | 'fit' } = {},
  targetState: AppState = state
): { changed: number; overflowedBars: number[]; trimmedBars: number[]; clampedBars: number[] } {
  if (!ids.size) return { changed: 0, overflowedBars: [], trimmedBars: [], clampedBars: [] };
  const standards = [60, 120, 240, 480, 960, 1920];
  const overflowMode = opts.overflow ?? 'revert';
  const overflowedBars = new Set<number>();
  const trimmedBars = new Set<number>();
  const clampedBars = new Set<number>();
  let changed = 0;
  let saved = false;
  const ensureSaved = () => {
    if (!saved) { saveSnapshot(targetState); saved = true; }
  };

  getAllTracks(targetState).forEach((track) => {
    if (!track.notes.some((n) => ids.has(n.id))) return;

    if (track.role === 'rhythm') {
      const totalTicks = getSongTotalTicks(targetState);
      track.notes.forEach((n) => {
        if (!ids.has(n.id)) return;
        ensureSaved();
        if (mode === 'set' && opts.baseTicks !== undefined) {
          const eff = getEffectiveEntryDuration(opts.baseTicks, opts.dotted, opts.triplet);
          n.durationTicks = Math.max(30, Math.min(totalTicks - n.startTick, eff));
          n.tuplet = opts.triplet ? { actual: 3, normal: 2 } : null;
        } else if (mode === 'dot') {
          const match = standards.find((b) => Math.abs(n.durationTicks - b * 1.5) <= 6);
          n.durationTicks = match ?? Math.min(totalTicks - n.startTick, Math.round(n.durationTicks * 1.5));
        } else if (mode === 'triplet') {
          if (n.tuplet) {
            n.durationTicks = Math.min(totalTicks - n.startTick, Math.round((n.durationTicks * n.tuplet.actual) / n.tuplet.normal));
            n.tuplet = null;
          } else {
            n.durationTicks = Math.max(20, Math.round((n.durationTicks * 2) / 3));
            n.tuplet = { actual: 3, normal: 2 };
          }
        }
        changed++;
      });
      return;
    }

    const totalBars = getTotalBars(targetState);
    for (let b = 0; b < totalBars; b++) {
      const barStart = getBarStartTick(b, targetState);
      const barDur = getBarDurationTicks(b, targetState);
      const barEnd = barStart + barDur;
      for (const voice of [1, 2] as const) {
        const bvNotes = track.notes.filter(
          (n) => (n.voice ?? 1) === voice && n.startTick >= barStart && n.startTick < barEnd
        );
        const directTargets = bvNotes.filter((n) => ids.has(n.id));
        if (!directTargets.length) continue;

        // Include simultaneous chord siblings so stacked chords change duration together
        const targetTicks = new Set(directTargets.map((n) => n.startTick));
        const targets = bvNotes.filter((n) => targetTicks.has(n.startTick));

        const backup = bvNotes.map((n) => ({
          note: n,
          startTick: n.startTick,
          durationTicks: n.durationTicks,
          tuplet: n.tuplet ? { ...n.tuplet } : n.tuplet,
        }));
        const restoreBackup = () => {
          backup.forEach((bk) => {
            bk.note.startTick = bk.startTick;
            bk.note.durationTicks = bk.durationTicks;
            bk.note.tuplet = bk.tuplet;
          });
        };

        ensureSaved();
        let clamped = false;
        let trimmed = false;

        for (const n of targets) {
          if (mode === 'set' && opts.baseTicks !== undefined) {
            const requested = Math.max(30, getEffectiveEntryDuration(opts.baseTicks, opts.dotted, opts.triplet));
            if (overflowMode === 'fit' && requested > barDur) {
              n.durationTicks = barDur;
              n.tuplet = null;
              clamped = true;
            } else {
              n.durationTicks = requested;
              n.tuplet = opts.triplet ? { actual: 3, normal: 2 } : null;
            }
          } else if (mode === 'dot') {
            const match = standards.find((std) => Math.abs(n.durationTicks - std * 1.5) <= 6);
            const next = match ?? Math.round(n.durationTicks * 1.5);
            if (overflowMode === 'fit' && next > barDur) {
              n.durationTicks = barDur;
              clamped = true;
            } else {
              n.durationTicks = next;
            }
          } else if (mode === 'triplet') {
            if (n.tuplet) {
              const next = Math.round((n.durationTicks * n.tuplet.actual) / n.tuplet.normal);
              n.durationTicks = overflowMode === 'fit' ? Math.min(barDur, next) : next;
              if (overflowMode === 'fit' && next > barDur) clamped = true;
              n.tuplet = null;
            } else {
              n.durationTicks = Math.max(20, Math.round((n.durationTicks * 2) / 3));
              n.tuplet = { actual: 3, normal: 2 };
            }
          }
        }

        const toRemove = new Set<string>();
        if (overflowMode === 'fit') {
          const groups = groupEventsByStartTick(bvNotes);
          const totalDur = groups.reduce((s, g) => s + g.durationTicks, 0);
          if (totalDur > barDur) {
            let overflow = totalDur - barDur;
            const targetIndices = groups
              .map((g, i) => (targetTicks.has(g.startTick) ? i : -1))
              .filter((i) => i >= 0);
            const firstTargetIdx = targetIndices[0] ?? 0;
            const lastTargetIdx = targetIndices[targetIndices.length - 1] ?? groups.length - 1;

            // Step A: Absorb explicit rest-only non-target groups (preferring rests after target)
            const restScanOrder: number[] = [];
            for (let i = groups.length - 1; i > lastTargetIdx; i--) restScanOrder.push(i);
            for (let i = firstTargetIdx - 1; i >= 0; i--) restScanOrder.push(i);
            for (let i = lastTargetIdx - 1; i > firstTargetIdx; i--) restScanOrder.push(i);

            for (const i of restScanOrder) {
              if (overflow <= 0) break;
              const g = groups[i];
              if (targetTicks.has(g.startTick) || !g.notes.every((n) => n.isRest)) continue;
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

            // Step B: Trim/remove trailing non-target groups after the target
            for (let i = groups.length - 1; i > firstTargetIdx; i--) {
              if (overflow <= 0) break;
              const g = groups[i];
              if (targetTicks.has(g.startTick) || g.durationTicks <= 0) continue;
              if (g.durationTicks <= overflow || g.durationTicks - overflow < 60) {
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

            // Step C: Clamp target groups if there is still not enough room after the target
            for (let i = groups.length - 1; i >= 0; i--) {
              if (overflow <= 0) break;
              const g = groups[i];
              if (!targetTicks.has(g.startTick)) continue;
              const reducible = Math.max(0, g.durationTicks - 30);
              if (reducible <= 0) continue;
              const cut = Math.min(overflow, reducible);
              const nextDur = g.durationTicks - cut;
              g.notes.forEach((n) => { n.durationTicks = nextDur; n.tuplet = null; });
              g.durationTicks = nextDur;
              overflow -= cut;
              clamped = true;
            }

            const anyTargetChanged = targets.some((n) => {
              const bk = backup.find((item) => item.note === n);
              return bk && (n.durationTicks !== bk.durationTicks || Boolean(n.tuplet) !== Boolean(bk.tuplet));
            });

            if (overflow > 0 || !anyTargetChanged) {
              restoreBackup();
              overflowedBars.add(b + 1);
              continue;
            }
          }
          if (toRemove.size) {
            track.notes = track.notes.filter((n) => !toRemove.has(n.id));
          }
        }

        const reflow = reflowBarVoice(track, b, voice, targetState);
        if (reflow.overflowed) {
          restoreBackup();
          overflowedBars.add(b + 1);
        } else {
          changed += targets.length;
          if (trimmed) trimmedBars.add(b + 1);
          if (clamped) clampedBars.add(b + 1);
        }
      }
    }
  });

  return {
    changed,
    overflowedBars: [...overflowedBars].sort((a, b) => a - b),
    trimmedBars: [...trimmedBars].sort((a, b) => a - b),
    clampedBars: [...clampedBars].sort((a, b) => a - b),
  };
}

function captureBarRelativeNotes(s: AppState): Array<{ note: NoteEvent; bar: number; tickInBar: number }> {
  const total = getTotalBars(s);
  const barStarts = Array.from({ length: total }, (_, b) => getBarStartTick(b, s));
  const out: Array<{ note: NoteEvent; bar: number; tickInBar: number }> = [];
  getAllTracks(s).forEach((track) => {
    track.notes.forEach((note) => {
      const bar = getBarAtTick(note.startTick, s);
      out.push({ note, bar, tickInBar: Math.max(0, note.startTick - barStarts[bar]) });
    });
  });
  return out;
}

function reapplyBarRelativeNotes(
  captured: Array<{ note: NoteEvent; bar: number; tickInBar: number }>,
  s: AppState
): void {
  const total = getTotalBars(s);
  captured.forEach(({ note, bar, tickInBar }) => {
    const safeBar = Math.max(0, Math.min(total - 1, bar));
    const barStart = getBarStartTick(safeBar, s);
    const barDur = getBarDurationTicks(safeBar, s);
    note.startTick = barStart + Math.min(Math.max(0, barDur - 60), tickInBar);
    if (tickInBar === 0 && note.durationTicks > barDur && !note.tied) note.durationTicks = barDur;
  });
}

export function setTimeSignature(ts: TimeSignature, barIdx?: number, targetState: AppState = state): void {
  const nextTs = normalizeTimeSig(ts);
  if (barIdx === undefined || barIdx <= 0) {
    if (timeSigEquals(normalizeTimeSig(targetState.timeSignature), nextTs) && !targetState.timeSigChanges[0]) {
      return;
    }
  } else if (timeSigEquals(getBarTimeSig(barIdx, targetState), nextTs)) {
    return;
  }
  saveSnapshot(targetState);
  const captured = captureBarRelativeNotes(targetState);

  if (barIdx === undefined || barIdx <= 0) {
    targetState.timeSignature = nextTs;
    delete targetState.timeSigChanges[0];
  } else if (timeSigEquals(getBarTimeSig(barIdx - 1, targetState), nextTs)) {
    delete targetState.timeSigChanges[barIdx];
  } else {
    targetState.timeSigChanges[barIdx] = nextTs;
  }

  reapplyBarRelativeNotes(captured, targetState);

  const total = getTotalBars(targetState);
  const startSync = barIdx === undefined || barIdx <= 0 ? 0 : barIdx;
  for (let b = startSync; b < total; b++) {
    const bs = getBarStartTick(b, targetState);
    const be = bs + getBarDurationTicks(b, targetState);
    const barHarm = targetState.tracks.harmony.notes.filter((n) => n.startTick >= bs && n.startTick < be);
    if (barHarm.length > 0 && barHarm.every((n) => n.startTick === bs)) syncBarFromChord(b, targetState);
  }
}

export function setKeySignatureChange(
  barIdx: number,
  keyMode: string | null,
  targetState: AppState = state,
  opts?: { transpose?: boolean }
): void {
  if (barIdx <= 0) {
    if (keyMode && SCALES[keyMode]) changeProjectKey(keyMode, targetState);
    return;
  }
  const prevKey = getBarKeyMode(barIdx - 1, targetState);
  const oldBarKey = getBarKeyMode(barIdx, targetState);
  const nextEffective = !keyMode || !SCALES[keyMode] || prevKey === keyMode ? prevKey : keyMode;
  if (oldBarKey === nextEffective && !opts?.transpose) {
    return;
  }
  saveSnapshot(targetState);
  if (!keyMode || !SCALES[keyMode] || prevKey === keyMode) {
    delete targetState.keyChanges[barIdx];
    return;
  }
  targetState.keyChanges[barIdx] = keyMode;

  if (opts?.transpose) {
    const oldScale = SCALES[oldBarKey] ?? SCALES['C Major'];
    const newScale = SCALES[keyMode];
    let delta = ((newScale.root - oldScale.root) % 12 + 12) % 12;
    if (delta > 6) delta -= 12;
    if (delta !== 0) {
      const total = getTotalBars(targetState);
      let endBar = total - 1;
      for (let b = barIdx + 1; b < total; b++) {
        if (targetState.keyChanges[b]) { endBar = b - 1; break; }
      }
      const tickStart = getBarStartTick(barIdx, targetState);
      const tickEnd = getBarStartTick(endBar, targetState) + getBarDurationTicks(endBar, targetState);
      const names = newScale.preferFlats ? NOTE_NAMES_FLAT : NOTE_NAMES_SHARP;
      targetState.chords.forEach((c) => {
        if (c.bar >= barIdx && c.bar <= endBar) {
          c.root = names[((rootToPc(c.root) + delta) % 12 + 12) % 12] ?? NOTE_NAMES[((rootToPc(c.root) + delta) % 12 + 12) % 12];
          if (c.bassNote) {
            c.bassNote = names[((rootToPc(c.bassNote) + delta) % 12 + 12) % 12];
          }
        }
      });
      getAllPitchedTracks(targetState).forEach((t) => {
        t.notes.forEach((n) => {
          if (!n.isRest && n.startTick >= tickStart && n.startTick < tickEnd) {
            n.pitchMidi = Math.max(21, Math.min(108, n.pitchMidi + delta));
            n.accidental = undefined;
            n.preferredSpelling = undefined;
          }
        });
      });
    }
  }
}

export function setTempoChange(
  barIdx: number,
  bpm: number | null,
  label?: string,
  ramp?: 'rit' | 'accel',
  targetState: AppState = state
): void {
  saveSnapshot(targetState);
  if (bpm === null) {
    delete targetState.tempoChanges[barIdx];
    return;
  }
  const safe = Math.max(40, Math.min(240, Math.round(bpm)));
  if (barIdx <= 0 && !label && !ramp) {
    targetState.bpm = safe;
    delete targetState.tempoChanges[0];
    return;
  }
  targetState.tempoChanges[barIdx] = { bpm: safe, label: label?.trim() || undefined, ramp };
}

export function setBarline(barIdx: number, barline: BarlineType, targetState: AppState = state): void {
  saveSnapshot(targetState);
  if (barline === 'single') delete targetState.barlines[barIdx];
  else targetState.barlines[barIdx] = barline;
}

export function toggleRepeatStart(barIdx: number, targetState: AppState = state): void {
  saveSnapshot(targetState);
  const idx = targetState.repeatStarts.indexOf(barIdx);
  if (idx >= 0) targetState.repeatStarts.splice(idx, 1);
  else targetState.repeatStarts.push(barIdx);
}

export function setVolta(barIdx: number, volta: 1 | 2 | null, targetState: AppState = state): void {
  saveSnapshot(targetState);
  if (volta === null) delete targetState.voltas[barIdx];
  else targetState.voltas[barIdx] = volta;
}

export function setNavMarker(barIdx: number, marker: NavMarker | null, targetState: AppState = state): void {
  saveSnapshot(targetState);
  if (marker === null) delete targetState.navMarkers[barIdx];
  else targetState.navMarkers[barIdx] = marker;
}

export function addDynamicMark(
  bar: number,
  beat: number,
  level: DynamicLevel,
  trackKey = 'all',
  targetState: AppState = state
): void {
  saveSnapshot(targetState);
  const existing = targetState.dynamics.find(
    (d) => d.bar === bar && Math.abs(d.beat - beat) < 0.01 && d.trackKey === trackKey
  );
  if (existing) existing.level = level;
  else targetState.dynamics.push({ id: uid(), bar, beat, trackKey, level });
}

export function removeDynamicMark(id: string, targetState: AppState = state): void {
  saveSnapshot(targetState);
  targetState.dynamics = targetState.dynamics.filter((d) => d.id !== id);
}

export function addHairpin(
  startBar: number,
  startBeat: number,
  endBar: number,
  endBeat: number,
  type: HairpinType,
  trackKey = 'all',
  targetState: AppState = state
): void {
  saveSnapshot(targetState);
  targetState.hairpins.push({
    id: uid(),
    startBar: Math.max(0, startBar),
    startBeat: Math.max(0, startBeat),
    endBar: Math.max(startBar, endBar),
    endBeat: Math.max(0, endBeat),
    trackKey,
    type,
  });
}

export function removeHairpin(id: string, targetState: AppState = state): void {
  saveSnapshot(targetState);
  targetState.hairpins = targetState.hairpins.filter((h) => h.id !== id);
}

export function addTextMark(
  bar: number,
  beat: number,
  text: string,
  kind: 'expression' | 'rehearsal',
  targetState: AppState = state
): void {
  const clean = text.trim().slice(0, 32);
  if (!clean) return;
  saveSnapshot(targetState);
  targetState.textMarks.push({ id: uid(), bar, beat, text: clean, kind });
}

export function removeTextMark(id: string, targetState: AppState = state): void {
  saveSnapshot(targetState);
  targetState.textMarks = targetState.textMarks.filter((t) => t.id !== id);
}

// Note-level notation mutators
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
      // Partition into contiguous adjacent chains so selecting consecutive notes ties
      // forward without stamping a dangling tie onto the trailing note of the chain.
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

    // Shift events at or after insertTick right (when inserting after a note right at barEnd,
    // keep newNote right after anchor so trimming step shortens the trailing end cleanly).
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

    // Step 1: Absorb trailing explicit rests first (no musical loss)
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

    // Step 2 (fit mode only): Trim/remove trailing non-newNote events so insertion succeeds in full bars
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
    // Pack the kept groups explicitly from barStart so an insert-after at barEnd
    // never falls outside reflowBarVoice's [barStart, barEnd) filter.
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
 * position in the same bar (pure reorder, never overflows) or another bar (cross-bar
 * move, compacts source bar, absorbs trailing rests in target bar, and optionally trims
 * target bar end when overflow is 'fit').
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

  // Build destination remaining groups (excluding the moving notes)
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

  // Fast path: pure same-bar reorder — never overflows, skip if order is unchanged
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

  // Cross-bar move
  saveSnapshot(targetState);
  const movingGroupSet = new Set(movingGroups);
  let totalDur = dstNewOrder.reduce((s, g) => s + g.durationTicks, 0);
  const toRemove = new Set<string>();
  let trimmed = false;

  // Step 1: Absorb trailing explicit rests in destination bar first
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

  // Step 2 (fit mode only): Trim/remove trailing non-moving events in destination bar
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

  // Pack destination bar sequentially from dstBarStart
  let dstCursor = dstBarStart;
  for (const g of dstNewOrder) {
    if (g.durationTicks <= 0) continue;
    for (const n of g.notes) {
      if (!toRemove.has(n.id)) n.startTick = dstCursor;
    }
    dstCursor += g.durationTicks;
  }

  // Compact each source bar (excluding dstBar) to close the gap cleanly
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

export type QuickChordKind =
  | 'diatonic'
  | 'diatonic7'
  | 'maj'
  | 'min'
  | 'maj7'
  | 'min7'
  | 'dom7'
  | '5'
  | 'sus2'
  | 'sus4'
  | 'dim'
  | 'aug';

const QUICK_CHORD_SEMITONES: Partial<Record<QuickChordKind, number[]>> = {
  maj: [0, 4, 7],
  min: [0, 3, 7],
  maj7: [0, 4, 7, 11],
  min7: [0, 3, 7, 10],
  dom7: [0, 4, 7, 10],
  '5': [0, 7],
  sus2: [0, 2, 7],
  sus4: [0, 5, 7],
  dim: [0, 3, 6],
  aug: [0, 4, 8],
};

/**
 * Builds a chord directly on each selected note (using the lowest selected note at each tick/voice
 * as root). Replaces existing chord siblings at the same (startTick, voice) cleanly.
 */
export function buildChordOnSelectedNotes(
  ids: Set<string>,
  kind: QuickChordKind,
  targetState: AppState = state
): { chordNoteIds: string[]; rootPitches: number[]; track: Track | null } {
  if (!ids.size) return { chordNoteIds: [], rootPitches: [], track: null };
  const chordNoteIds: string[] = [];
  const rootPitches: number[] = [];
  let firstTrack: Track | null = null;
  let saved = false;

  getAllPitchedTracks(targetState).forEach((track) => {
    const selected = track.notes.filter((n) => ids.has(n.id) && !n.isRest);
    if (!selected.length) return;
    if (!firstTrack) firstTrack = track;

    // Group selected notes by (startTick, voice) and pick the lowest pitch as the chord root
    const rootsBySlot = new Map<string, NoteEvent>();
    selected.forEach((n) => {
      const slotKey = `${n.startTick}:${n.voice ?? 1}`;
      const existing = rootsBySlot.get(slotKey);
      if (!existing || n.pitchMidi < existing.pitchMidi) rootsBySlot.set(slotKey, n);
    });

    if (!saved) { saveSnapshot(targetState); saved = true; }
    const toRemove = new Set<string>();
    const toAdd: NoteEvent[] = [];

    rootsBySlot.forEach((root) => {
      const voice = (root.voice ?? 1) as 1 | 2;
      const key = getBarKeyMode(getBarAtTick(root.startTick, targetState), targetState);

      // Remove existing non-root siblings in the same (startTick, voice) so repeated clicks switch chords cleanly
      track.notes.forEach((n) => {
        if (n.id !== root.id && !n.isRest && n.startTick === root.startTick && (n.voice ?? 1) === voice) {
          toRemove.add(n.id);
        }
      });

      const pitches = kind === 'diatonic'
        ? [0, 2, 4].map((st) => moveMidiByScaleSteps(root.pitchMidi, st, key))
        : kind === 'diatonic7'
        ? [0, 2, 4, 6].map((st) => moveMidiByScaleSteps(root.pitchMidi, st, key))
        : (QUICK_CHORD_SEMITONES[kind] ?? [0, 4, 7]).map((semi) => Math.max(21, Math.min(108, root.pitchMidi + semi)));

      const uniquePitches = [...new Set(pitches)].sort((a, b) => a - b);
      chordNoteIds.push(root.id);
      rootPitches.push(...uniquePitches);
      uniquePitches.forEach((midi) => {
        if (midi === root.pitchMidi) return;
        const id = uid();
        toAdd.push({
          id,
          pitchMidi: midi,
          startTick: root.startTick,
          durationTicks: root.durationTicks,
          velocity: Math.max(0.25, +(root.velocity * 0.9).toFixed(2)),
          tuplet: root.tuplet ? { ...root.tuplet } : null,
          voice,
        });
        chordNoteIds.push(id);
      });
    });

    if (toRemove.size) track.notes = track.notes.filter((n) => !toRemove.has(n.id));
    if (toAdd.length) track.notes.push(...toAdd);
    track.notes.sort((a, b) => a.startTick - b.startTick || a.pitchMidi - b.pitchMidi);
  });

  return { chordNoteIds, rootPitches, track: firstTrack };
}

export function harmonizeSelectedNotes(ids: Set<string>, scaleSteps: number, targetState: AppState = state): string[] {
  const newIds: string[] = [];
  let saved = false;
  getAllPitchedTracks(targetState).forEach((track) => {
    const toAdd: NoteEvent[] = [];
    track.notes.forEach((n) => {
      if (!ids.has(n.id) || n.isRest) return;
      const key = getBarKeyMode(getBarAtTick(n.startTick, targetState), targetState);
      const harmPitch = moveMidiByScaleSteps(n.pitchMidi, scaleSteps, key);
      if (harmPitch === n.pitchMidi) return;
      const voice = (n.voice ?? 1) as 1 | 2;
      const exists =
        track.notes.some((ex) => !ex.isRest && ex.startTick === n.startTick && (ex.voice ?? 1) === voice && ex.pitchMidi === harmPitch) ||
        toAdd.some((ex) => ex.startTick === n.startTick && (ex.voice ?? 1) === voice && ex.pitchMidi === harmPitch);
      if (exists) return;
      if (!saved) { saveSnapshot(targetState); saved = true; }
      const id = uid();
      toAdd.push({
        id,
        pitchMidi: harmPitch,
        startTick: n.startTick,
        durationTicks: n.durationTicks,
        velocity: Math.max(0.25, +(n.velocity * 0.85).toFixed(2)),
        tuplet: n.tuplet ? { ...n.tuplet } : null,
        voice,
      });
      newIds.push(id);
    });
    track.notes.push(...toAdd);
  });
  return newIds;
}

export interface StackNoteOptions {
  pitchMidi: number;
  velocity?: number;
  accidental?: AccidentalType;
  preferredSpelling?: 'sharp' | 'flat';
  articulations?: ArticulationType[];
}

/**
 * Stacks a new chord tone directly onto an existing pitched note group at (startTick, voice),
 * matching the group's duration and tuplet. Returns alreadyExists=true without mutating or
 * adding an undo snapshot if that exact pitch is already present at the same tick & voice.
 */
export function stackNoteOnTick(
  track: Track,
  startTick: number,
  voice: 1 | 2,
  opts: StackNoteOptions,
  targetState: AppState = state,
  pushHistory = true
): { note: NoteEvent | null; chordPitches: number[]; alreadyExists: boolean } {
  if (track.role === 'rhythm') return { note: null, chordPitches: [], alreadyExists: false };
  const existing = track.notes.filter(
    (n) => !n.isRest && n.startTick === startTick && (n.voice ?? 1) === voice
  );
  if (!existing.length) return { note: null, chordPitches: [], alreadyExists: false };
  const pitchMidi = Math.max(21, Math.min(108, Math.round(opts.pitchMidi)));
  if (existing.some((n) => n.pitchMidi === pitchMidi)) {
    return { note: null, chordPitches: existing.map((n) => n.pitchMidi).sort((a, b) => a - b), alreadyExists: true };
  }
  const durationTicks = Math.max(20, ...existing.map((n) => n.durationTicks));
  const tupletSource = existing.find((n) => n.tuplet)?.tuplet ?? null;
  const baseVel = existing[0].velocity || 0.82;
  if (pushHistory) saveSnapshot(targetState);
  const note: NoteEvent = {
    id: uid(),
    pitchMidi,
    startTick,
    durationTicks,
    velocity: opts.velocity ?? Math.max(0.25, +(baseVel * 0.94).toFixed(2)),
    ...(opts.accidental && opts.accidental !== 'auto' ? { accidental: opts.accidental } : {}),
    ...(opts.preferredSpelling ? { preferredSpelling: opts.preferredSpelling } : {}),
    ...(opts.articulations?.length ? { articulations: [...opts.articulations] } : {}),
    tuplet: tupletSource ? { ...tupletSource } : null,
    voice,
  };
  track.notes.push(note);
  track.notes.sort((a, b) => a.startTick - b.startTick || a.pitchMidi - b.pitchMidi);
  const chordPitches = [...existing.map((n) => n.pitchMidi), pitchMidi].sort((a, b) => a - b);
  return { note, chordPitches, alreadyExists: false };
}

export function scaleSelectedRhythm(ids: Set<string>, factor: number, targetState: AppState = state): number {
  const hits: NoteEvent[] = [];
  getAllTracks(targetState).forEach((t) => t.notes.forEach((n) => { if (ids.has(n.id)) hits.push(n); }));
  if (!hits.length) return 0;
  saveSnapshot(targetState);
  const anchor = Math.min(...hits.map((n) => n.startTick));
  const totalTicks = getSongTotalTicks(targetState);
  hits.forEach((n) => {
    n.startTick = Math.max(0, Math.min(totalTicks - 30, Math.round(anchor + (n.startTick - anchor) * factor)));
    n.durationTicks = Math.max(30, Math.min(totalTicks - n.startTick, Math.round(n.durationTicks * factor)));
  });
  return hits.length;
}

export function moveSelectedNotes(
  ids: Set<string>,
  opts: { deltaTicks?: number; deltaScaleSteps?: number; deltaSemitones?: number },
  targetState: AppState = state
): number {
  if (!ids.size) return 0;
  const dTicks = opts.deltaTicks ?? 0;
  const dScale = opts.deltaScaleSteps ?? 0;
  const dSemi = opts.deltaSemitones ?? 0;
  if (!dTicks && !dScale && !dSemi) return 0;

  const totalTicks = getSongTotalTicks(targetState);
  let moved = 0;
  let saved = false;

  getAllTracks(targetState).forEach((track) => {
    const isRhythm = track.role === 'rhythm';
    const inst = isRhythm ? null : getInstrumentById(track.instrumentId, track.role);
    const minM = isRhythm ? 0 : Math.min(track.role === 'bass' ? 24 : track.role === 'harmony' ? 36 : 48, inst!.range.minMidi);
    const maxM = isRhythm ? 127 : Math.max(track.role === 'bass' ? 60 : 88, inst!.range.maxMidi);
    track.notes.forEach((n) => {
      if (!ids.has(n.id)) return;
      if (!saved) { saveSnapshot(targetState); saved = true; }
      if (dTicks !== 0) n.startTick = Math.max(0, Math.min(Math.max(0, totalTicks - 60), n.startTick + dTicks));
      if (!isRhythm && !n.isRest) {
        if (dSemi !== 0) {
          n.pitchMidi = Math.max(minM, Math.min(maxM, n.pitchMidi + dSemi));
          n.accidental = undefined;
        } else if (dScale !== 0) {
          const key = getBarKeyMode(getBarAtTick(n.startTick, targetState), targetState);
          n.pitchMidi = Math.max(minM, Math.min(maxM, moveMidiByScaleSteps(n.pitchMidi, dScale, key)));
        }
      }
      moved++;
    });
  });
  return moved;
}
