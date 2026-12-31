import {
  getBarDurationTicks,
  getBarStartTick,
  getEffectiveEntryDuration,
  getSongTotalTicks,
} from './meter';
import {
  getAllPitchedTracks,
  getAllTracks,
  getTotalBars,
  saveSnapshot,
  state,
} from './state';
import { uid } from './theory';
import type {
  AccidentalType,
  AppState,
  ArticulationType,
  NoteEvent,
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

export interface EventGroup {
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
export function groupEventsByStartTick(notes: NoteEvent[]): EventGroup[] {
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

  let prevEnd = barStart;
  let hasOverlap = false;
  let spillsPastBar = false;
  for (const g of groups) {
    if (g.startTick < prevEnd) hasOverlap = true;
    if (g.endTick > barEnd) spillsPastBar = true;
    prevEnd = Math.max(prevEnd, g.endTick);
  }

  if (hasOverlap || spillsPastBar || toRemove.size > 0) {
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

            for (let i = groups.length - 1; i > firstTargetIdx; i--) {
              if (overflow <= 0) break;
              const g = groups[i];
              if (targetTicks.has(g.startTick) || g.durationTicks <= 0) continue;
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
