import { DYNAMIC_VELOCITY, PPQ, SCALES, STEP_TICKS } from './constants';
import type { AppState, TempoChange, TimeSignature } from './types';

export const DEFAULT_TIME_SIG: TimeSignature = { numerator: 4, denominator: 4 };

export function normalizeTimeSig(ts?: Partial<TimeSignature> | null): TimeSignature {
  const num = Math.max(1, Math.min(16, Math.round(Number(ts?.numerator) || 4)));
  const rawDen = Number(ts?.denominator) || 4;
  const den: 2 | 4 | 8 | 16 = rawDen === 2 || rawDen === 4 || rawDen === 8 || rawDen === 16 ? rawDen : 4;
  return { numerator: num, denominator: den };
}

export function timeSigEquals(a: TimeSignature, b: TimeSignature): boolean {
  return a.numerator === b.numerator && a.denominator === b.denominator;
}

export function formatTimeSig(ts: TimeSignature): string {
  return `${ts.numerator}/${ts.denominator}`;
}

function getTimeSigTicks(ts: TimeSignature): number {
  return Math.round(ts.numerator * ((PPQ * 4) / ts.denominator));
}

function isCompoundMeter(ts: TimeSignature): boolean {
  return ts.denominator === 8 && ts.numerator >= 6 && ts.numerator % 3 === 0;
}

/** Beat duration in ticks used for metronome clicks, beaming, and visual beat lines */
export function getTimeSigBeatTicks(ts: TimeSignature): number {
  if (isCompoundMeter(ts)) return PPQ * 1.5; // dotted quarter (720) in 6/8, 9/8, 12/8
  return Math.round((PPQ * 4) / ts.denominator);
}

/** Beat grouping for horizontal beaming on the score */
export function getBeamGroupTicks(ts: TimeSignature): number {
  if (isCompoundMeter(ts)) return PPQ * 1.5; // group 3 eighths
  if (ts.denominator === 2) return PPQ * 2;
  if (ts.denominator === 8) return PPQ; // e.g., 5/8, 7/8, 3/8 -> group by 2 or whole bar
  return PPQ; // quarter note beat
}

/** Number of 16th-note slots for step sequencer grid in this meter */
export function getTimeSigStepCount(ts: TimeSignature): number {
  const ticks = getTimeSigTicks(ts);
  return Math.max(2, Math.min(32, Math.round(ticks / STEP_TICKS)));
}

/** Visual beat-cell sizes (in 16th-note steps) for step sequencer grouping */
export function getStepGroupSizes(ts: TimeSignature): number[] {
  const total = getTimeSigStepCount(ts);
  if (isCompoundMeter(ts)) {
    // 6 steps (3 eighths) per dotted-quarter group
    const out: number[] = [];
    let rem = total;
    while (rem > 0) {
      const sz = Math.min(6, rem);
      out.push(sz);
      rem -= sz;
    }
    return out;
  }
  if (ts.denominator === 8) {
    // e.g. 5/8 = 6+4 (3+2 eighths), 7/8 = 4+4+6 (2+2+3 eighths), 3/8 = 6
    if (ts.numerator === 5) return [6, 4];
    if (ts.numerator === 7) return [4, 4, 6];
    const out: number[] = [];
    let rem = total;
    while (rem > 0) {
      const sz = Math.min(4, rem);
      out.push(sz);
      rem -= sz;
    }
    return out;
  }
  const perBeat = Math.max(2, Math.round(((PPQ * 4) / ts.denominator) / STEP_TICKS));
  const out: number[] = [];
  let rem = total;
  while (rem > 0) {
    const sz = Math.min(perBeat, rem);
    out.push(sz);
    rem -= sz;
  }
  return out;
}

export function getBarCount(s: Pick<AppState, 'totalBars' | 'chords'>): number {
  return Math.max(1, Math.min(64, s.totalBars || s.chords.length || 4));
}

export function getBarTimeSig(
  bar: number,
  s: Pick<AppState, 'timeSignature' | 'timeSigChanges'>
): TimeSignature {
  let sig = normalizeTimeSig(s.timeSignature);
  const changes = s.timeSigChanges;
  if (!changes) return sig;
  const keys = Object.keys(changes)
    .map(Number)
    .filter((k) => Number.isFinite(k) && k <= bar)
    .sort((a, b) => a - b);
  for (const k of keys) {
    if (changes[k]) sig = normalizeTimeSig(changes[k]);
  }
  return sig;
}

export function isTimeSigChangeBar(
  bar: number,
  s: Pick<AppState, 'timeSignature' | 'timeSigChanges'>
): boolean {
  if (bar === 0) return true;
  const prev = getBarTimeSig(bar - 1, s);
  const curr = getBarTimeSig(bar, s);
  return !timeSigEquals(prev, curr);
}

export function getBarDurationTicks(
  bar: number,
  s: Pick<AppState, 'timeSignature' | 'timeSigChanges'>
): number {
  return getTimeSigTicks(getBarTimeSig(bar, s));
}

export function getBarStartTick(
  bar: number,
  s: Pick<AppState, 'timeSignature' | 'timeSigChanges'>
): number {
  const b = Math.max(0, bar);
  let acc = 0;
  for (let i = 0; i < b; i++) {
    acc += getBarDurationTicks(i, s);
  }
  return acc;
}

export function getSongTotalTicks(
  s: Pick<AppState, 'totalBars' | 'chords' | 'timeSignature' | 'timeSigChanges'>
): number {
  const n = getBarCount(s);
  let acc = 0;
  for (let i = 0; i < n; i++) acc += getBarDurationTicks(i, s);
  return acc;
}

export function getBarAtTick(
  tick: number,
  s: Pick<AppState, 'totalBars' | 'chords' | 'timeSignature' | 'timeSigChanges'>
): number {
  const n = getBarCount(s);
  const t = Math.max(0, tick);
  let acc = 0;
  for (let i = 0; i < n; i++) {
    const dur = getBarDurationTicks(i, s);
    if (t < acc + dur) return i;
    acc += dur;
  }
  return n - 1;
}

export function tickToBarBeatSub(
  tick: number,
  s: Pick<AppState, 'totalBars' | 'chords' | 'timeSignature' | 'timeSigChanges'>
): { bar: number; beat: number; sub: number; tickInBar: number } {
  const bar = getBarAtTick(tick, s);
  const barStart = getBarStartTick(bar, s);
  const ts = getBarTimeSig(bar, s);
  const beatTicks = getTimeSigBeatTicks(ts);
  const tickInBar = Math.max(0, tick - barStart);
  const beat = Math.floor(tickInBar / beatTicks) + 1;
  const sub = Math.floor((tickInBar % beatTicks) / STEP_TICKS) + 1;
  return { bar: bar + 1, beat, sub, tickInBar };
}

export function getBarKeyMode(
  bar: number,
  s: Pick<AppState, 'keyMode' | 'keyChanges'>
): string {
  let key = SCALES[s.keyMode] ? s.keyMode : 'C Major';
  const changes = s.keyChanges;
  if (!changes) return key;
  const keys = Object.keys(changes)
    .map(Number)
    .filter((k) => Number.isFinite(k) && k <= bar)
    .sort((a, b) => a - b);
  for (const k of keys) {
    if (changes[k] && SCALES[changes[k]]) key = changes[k];
  }
  return key;
}

export function isKeyChangeBar(
  bar: number,
  s: Pick<AppState, 'keyMode' | 'keyChanges'>
): boolean {
  if (bar === 0) return true;
  return getBarKeyMode(bar - 1, s) !== getBarKeyMode(bar, s);
}

export function formatKeyShort(keyMode: string): string {
  const pretty = keyMode.replace(/#/g, '♯').replace(/([A-G])b(?=\s|$)/g, '$1♭');
  const m = pretty.match(/^([A-G][♯♭]?)\s+(.+)$/);
  if (!m) return pretty;
  const [, root, qual] = m;
  if (qual === 'Major') return `${root} Maj`;
  if (qual === 'Minor') return `${root}m`;
  if (qual === 'Harmonic Minor') return `${root}m(h)`;
  if (qual === 'Melodic Minor') return `${root}m(m)`;
  if (qual === 'Major Pentatonic') return `${root} Maj5`;
  if (qual === 'Minor Pentatonic') return `${root}m5`;
  return `${root} ${qual.slice(0, 3)}`;
}

export interface KeyChangeItem {
  sym: '♯' | '♭' | '♮';
  index: number; // 0..6 index in sharp/flat order
  isSharpOrder: boolean;
}

export function getKeyChangeAccidentals(prevKey: string, nextKey: string): KeyChangeItem[] {
  const p = (SCALES[prevKey] ?? SCALES['C Major']).fifths;
  const n = (SCALES[nextKey] ?? SCALES['C Major']).fifths;
  const items: KeyChangeItem[] = [];

  if (n === 0 && p !== 0) {
    const isSharp = p > 0;
    const count = Math.min(7, Math.abs(p));
    for (let i = 0; i < count; i++) items.push({ sym: '♮', index: i, isSharpOrder: isSharp });
    return items;
  }
  if ((p > 0 && n < 0) || (p < 0 && n > 0)) {
    const pIsSharp = p > 0;
    for (let i = 0; i < Math.min(7, Math.abs(p)); i++) items.push({ sym: '♮', index: i, isSharpOrder: pIsSharp });
    const nIsSharp = n > 0;
    const nSym = nIsSharp ? '♯' : '♭';
    for (let i = 0; i < Math.min(7, Math.abs(n)); i++) items.push({ sym: nSym, index: i, isSharpOrder: nIsSharp });
    return items;
  }
  const isSharp = n > 0;
  const nCount = Math.min(7, Math.abs(n));
  const pCount = Math.min(7, Math.abs(p));
  const sym = isSharp ? '♯' : '♭';
  for (let i = 0; i < nCount; i++) items.push({ sym, index: i, isSharpOrder: isSharp });
  for (let i = nCount; i < pCount; i++) items.push({ sym: '♮', index: i, isSharpOrder: isSharp });
  return items;
}

export interface BarChangeHeaderMetrics {
  hasKeyChange: boolean;
  hasTimeChange: boolean;
  prevKey: string;
  currKey: string;
  keyOffsetX: number;
  keyWidth: number;
  timeOffsetX: number;
  timeWidth: number;
  padLeft: number;
  extraWidth: number;
}

export function getBarChangeHeaderMetrics(
  bar: number,
  s: Pick<AppState, 'keyMode' | 'keyChanges' | 'timeSignature' | 'timeSigChanges'>
): BarChangeHeaderMetrics {
  const hasKeyChange = bar > 0 && isKeyChangeBar(bar, s);
  const hasTimeChange = bar > 0 && isTimeSigChangeBar(bar, s);
  const prevKey = bar > 0 ? getBarKeyMode(bar - 1, s) : getBarKeyMode(0, s);
  const currKey = getBarKeyMode(bar, s);
  const accCount = hasKeyChange ? getKeyChangeAccidentals(prevKey, currKey).length : 0;
  const keyOffsetX = 5;
  const keyWidth = accCount > 0 ? accCount * 6.5 + 5 : 0;
  const timeOffsetX = keyOffsetX + keyWidth + (keyWidth > 0 ? 7 : 8);
  const timeWidth = hasTimeChange ? 15 : 0;
  const padLeft = hasKeyChange || hasTimeChange
    ? Math.max(22, (hasTimeChange ? timeOffsetX + 12 : keyOffsetX + keyWidth + 6))
    : 12;
  const extraWidth = hasKeyChange || hasTimeChange ? Math.max(0, padLeft - 12) : 0;
  return { hasKeyChange, hasTimeChange, prevKey, currKey, keyOffsetX, keyWidth, timeOffsetX, timeWidth, padLeft, extraWidth };
}

export function getBarLayoutWidthPx(
  bar: number,
  baseBarW: number,
  s: Pick<AppState, 'keyMode' | 'keyChanges' | 'timeSignature' | 'timeSigChanges'>
): number {
  const metrics = getBarChangeHeaderMetrics(bar, s);
  return Math.max(96, Math.round(baseBarW * (getBarDurationTicks(bar, s) / 1920)) + metrics.extraWidth);
}

export function getAllSignatureChanges(
  s: Pick<AppState, 'totalBars' | 'chords' | 'keyMode' | 'keyChanges' | 'timeSignature' | 'timeSigChanges'>
): Array<{ bar: number; keyChange?: string; timeChange?: TimeSignature }> {
  const total = getBarCount(s);
  const list: Array<{ bar: number; keyChange?: string; timeChange?: TimeSignature }> = [];
  for (let b = 1; b < total; b++) {
    const kc = isKeyChangeBar(b, s) ? getBarKeyMode(b, s) : undefined;
    const tc = isTimeSigChangeBar(b, s) ? getBarTimeSig(b, s) : undefined;
    if (kc || tc) list.push({ bar: b, keyChange: kc, timeChange: tc });
  }
  return list;
}

export function getBarTempo(
  bar: number,
  s: Pick<AppState, 'bpm' | 'tempoChanges'>,
  progressInBar01 = 0
): number {
  let bpm = Math.max(40, Math.min(240, s.bpm || 108));
  let activeChange: TempoChange | null = null;
  let activeChangeBar = -1;
  const changes = s.tempoChanges;
  if (changes) {
    const keys = Object.keys(changes)
      .map(Number)
      .filter((k) => Number.isFinite(k) && k <= bar)
      .sort((a, b) => a - b);
    for (const k of keys) {
      if (changes[k]) {
        bpm = Math.max(40, Math.min(240, changes[k].bpm));
        activeChange = changes[k];
        activeChangeBar = k;
      }
    }
  }
  if (activeChange?.ramp && activeChangeBar === bar) {
    const factor = activeChange.ramp === 'rit' ? 1 - 0.25 * progressInBar01 : 1 + 0.25 * progressInBar01;
    return Math.max(40, Math.min(240, Math.round(bpm * factor)));
  }
  return bpm;
}

export function getEffectiveEntryDuration(
  baseTicks: number,
  dotted = false,
  triplet = false
): number {
  let d = baseTicks;
  if (dotted) d = Math.round(d * 1.5);
  if (triplet) d = Math.round((d * 2) / 3);
  return Math.max(20, d);
}

/**
 * Compute dynamic gain multiplier (0.25..1.45) at a given (bar, tickInBar) for a track
 * from dynamic marks (ppp..fff) and hairpins (crescendo/diminuendo).
 */
export function getDynamicVelocityAtTick(
  tick: number,
  trackKey: string,
  s: Pick<AppState, 'dynamics' | 'hairpins' | 'totalBars' | 'chords' | 'timeSignature' | 'timeSigChanges'>
): number | null {
  const dynList = (s.dynamics ?? []).filter((d) => d.trackKey === 'all' || d.trackKey === trackKey);
  const hpList = (s.hairpins ?? []).filter((h) => h.trackKey === 'all' || h.trackKey === trackKey);
  if (!dynList.length && !hpList.length) return null;

  let lastDynTick = -1;
  let baseVel: number | null = null;
  for (const d of dynList) {
    const dt = getBarStartTick(d.bar, s) + Math.round(d.beat * PPQ);
    if (dt <= tick && dt >= lastDynTick) {
      lastDynTick = dt;
      baseVel = DYNAMIC_VELOCITY[d.level] ?? 0.72;
    }
  }

  let vel = baseVel;
  for (const h of hpList) {
    const hStart = getBarStartTick(h.startBar, s) + Math.round(h.startBeat * PPQ);
    const hEnd = getBarStartTick(h.endBar, s) + Math.round(h.endBeat * PPQ);
    if (tick >= hStart && tick <= hEnd && hEnd > hStart) {
      const frac = (tick - hStart) / (hEnd - hStart);
      const anchor = vel ?? 0.68;
      const delta = h.type === 'crescendo' ? 0.28 * frac : -0.28 * frac;
      vel = Math.max(0.18, Math.min(1.0, anchor + delta));
    }
  }
  return vel;
}

/**
 * Compute ordered list of bar indices honoring repeat barlines (|: :|), 1st/2nd endings (voltas),
 * Segno/Coda, D.C. al Fine, D.S. al Coda, and Fine!
 */
export function expandPlaybackBarOrder(
  s: Pick<AppState, 'totalBars' | 'chords' | 'barlines' | 'repeatStarts' | 'voltas' | 'navMarkers'>,
  startBar = 0,
  endBar?: number
): number[] {
  const total = getBarCount(s);
  const sB = Math.max(0, Math.min(total - 1, startBar));
  const eB = Math.max(sB, Math.min(total - 1, endBar ?? total - 1));

  const hasStructure =
    Object.values(s.barlines ?? {}).some((bl) => bl === 'repeat-end' || bl === 'repeat-both' || bl === 'repeat-start') ||
    (s.repeatStarts ?? []).length > 0 ||
    Object.keys(s.navMarkers ?? {}).length > 0;

  if (!hasStructure) {
    return Array.from({ length: eB - sB + 1 }, (_, i) => sB + i);
  }

  const repeatStartSet = new Set<number>(s.repeatStarts ?? []);
  Object.entries(s.barlines ?? {}).forEach(([k, v]) => {
    if (v === 'repeat-start') repeatStartSet.add(Number(k));
    if (v === 'repeat-both') repeatStartSet.add(Number(k) + 1);
  });

  const segnoBar = Object.entries(s.navMarkers ?? {}).find(([, v]) => v === 'segno')?.[0];
  const codaBar = Object.entries(s.navMarkers ?? {}).find(([, v]) => v === 'coda')?.[0];

  const order: number[] = [];
  const repeatTaken = new Set<number>();
  let jumpedBack = false;
  let b = sB;
  let guard = 0;
  const maxLen = Math.max(128, total * 6);

  while (b <= eB && guard < maxLen) {
    guard++;
    const volta = s.voltas?.[b];
    // On second pass of a repeated section, skip 1st ending
    if (volta === 1 && repeatTaken.size > 0 && order.includes(b)) {
      b++;
      continue;
    }

    order.push(b);

    const nav = s.navMarkers?.[b];
    if (jumpedBack && nav === 'fine') break;
    if (jumpedBack && nav === 'coda' && codaBar !== undefined && b !== Number(codaBar)) {
      b = Number(codaBar);
      continue;
    }

    const bl = s.barlines?.[b];
    if ((bl === 'repeat-end' || bl === 'repeat-both') && !repeatTaken.has(b)) {
      repeatTaken.add(b);
      // Find nearest preceding repeat start
      let target = sB;
      for (let i = b; i >= sB; i--) {
        if (repeatStartSet.has(i)) {
          target = i;
          break;
        }
      }
      b = target;
      continue;
    }

    if (!jumpedBack && nav === 'dc-al-fine') {
      jumpedBack = true;
      b = sB;
      continue;
    }
    if (!jumpedBack && nav === 'ds-al-coda' && segnoBar !== undefined) {
      jumpedBack = true;
      b = Number(segnoBar);
      continue;
    }

    b++;
  }
  return order;
}

/**
 * Duration ratio to human notation label (whole, half, quarter, 8th, 16th, 32nd) + dot flag.
 */
export function classifyDurationTicks(ticks: number): {
  type: 'whole' | 'half' | 'quarter' | 'eighth' | '16th' | '32nd';
  baseTicks: number;
  dotted: boolean;
  triplet: boolean;
} {
  const candidates: Array<{ type: 'whole' | 'half' | 'quarter' | 'eighth' | '16th' | '32nd'; base: number }> = [
    { type: 'whole',   base: 1920 },
    { type: 'half',    base: 960 },
    { type: 'quarter', base: 480 },
    { type: 'eighth',  base: 240 },
    { type: '16th',    base: 120 },
    { type: '32nd',    base: 60 },
  ];
  let best = { type: 'quarter' as 'whole' | 'half' | 'quarter' | 'eighth' | '16th' | '32nd', baseTicks: 480, dotted: false, triplet: false, err: Infinity };
  for (const c of candidates) {
    const plainErr = Math.abs(ticks - c.base);
    if (plainErr < best.err) best = { type: c.type, baseTicks: c.base, dotted: false, triplet: false, err: plainErr };
    const dotErr = Math.abs(ticks - c.base * 1.5);
    if (dotErr < best.err) best = { type: c.type, baseTicks: c.base, dotted: true, triplet: false, err: dotErr };
    const tripErr = Math.abs(ticks - Math.round((c.base * 2) / 3));
    if (tripErr < best.err) best = { type: c.type, baseTicks: c.base, dotted: false, triplet: true, err: tripErr };
  }
  return { type: best.type, baseTicks: best.baseTicks, dotted: best.dotted, triplet: best.triplet };
}
