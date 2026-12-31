import { DRUM_ROWS, PPQ, SCALES, getTrackColor } from '../core/constants';
import { isMidiInRange } from '../core/instruments';
import {
  classifyDurationTicks,
  formatKeyShort,
  formatTimeSig,
  getBarChangeHeaderMetrics,
  getBarDurationTicks,
  getBarKeyMode,
  getBarLayoutWidthPx,
  getBarTempo,
  getBarTimeSig,
  getBeamGroupTicks,
  getTimeSigBeatTicks,
} from '../core/meter';
import { getActiveScoreTrackKey, getSelectedBarRange, isNoteSelected } from '../core/selection';
import {
  getAllTracks,
  getLastClipboardKind,
  getTotalBars,
  getTrackBarClipboardInfo,
  getTrackClef,
  getTrackDisplayName,
  getTrackInstrument,
  getTrackKey,
  hasNoteClipboard,
  splitDurationIntoRestTicks,
  state,
} from '../core/state';
import {
  classifyMelodyNote,
  diatonicStepToMidiInKey,
  getClefRefStep,
  getScoreTranspositionOffset,
  midiToName,
  spellMidiForKey,
} from '../core/theory';
import type { ClefType, NoteEvent, PitchedTrack, Track } from '../core/types';
import {
  accidentalGlyph,
  drawArticulations,
  drawClef,
  drawKeySignature,
  drawKeySignatureChange,
  drawLedgerLines,
  drawNoteLabel,
  drawOrnament,
  drawOutOfRangeRing,
  drawRestGlyph,
  drawSelectionRing,
  drawTimeSignature,
} from './scoreGlyphs';

export const SCORE_LEFT = 88;
export const ROW_STRIDE = 104;
export const HEADER_COL_W = 184;
export const DEFAULT_SCORE_ZOOM = 204;
export const MIN_SCORE_ZOOM = 108;
export const MAX_SCORE_ZOOM = 348;
export const SCORE_ZOOM_STEP = 24;
const STAFF_PAD_TOP = 38;
const LINE_GAP = 9;
export const STEP_PX = LINE_GAP / 2;

export function getScoreZoomScale(): number {
  const z = Math.max(MIN_SCORE_ZOOM, Math.min(MAX_SCORE_ZOOM, state.scoreZoom || DEFAULT_SCORE_ZOOM));
  return z / DEFAULT_SCORE_ZOOM;
}

const NOTE_LABELS_KEY = 'cadencelab_note_labels_v1';
let showNoteNames = true;
try {
  if (typeof localStorage !== 'undefined' && localStorage.getItem(NOTE_LABELS_KEY) === 'false') showNoteNames = false;
} catch { /* Ignore */ }

export function getShowNoteNames(): boolean { return showNoteNames; }
export function setShowNoteNames(v: boolean): void {
  showNoteNames = v;
  try {
    if (typeof localStorage !== 'undefined') localStorage.setItem(NOTE_LABELS_KEY, String(v));
  } catch { /* Ignore */ }
}

const CHORD_SYMBOLS_KEY = 'cadencelab_chord_symbols_v1';
let showChordSymbols = true;
try {
  if (typeof localStorage !== 'undefined' && localStorage.getItem(CHORD_SYMBOLS_KEY) === 'false') showChordSymbols = false;
} catch { /* Ignore */ }

export function getShowChordSymbols(): boolean { return showChordSymbols; }
export function setShowChordSymbols(v: boolean): void {
  showChordSymbols = v;
  try {
    if (typeof localStorage !== 'undefined') localStorage.setItem(CHORD_SYMBOLS_KEY, String(v));
  } catch { /* Ignore */ }
}

export interface BarGeometry {
  bar: number;
  x: number;
  w: number;
  startTick: number;
  durTicks: number;
  sysIdx: number;
}

export interface ScoreSystem {
  sysIdx: number;
  startBar: number;
  endBar: number;
  bars: BarGeometry[];
  scoreW: number;
  viewW: number;
  viewH: number;
  startTick: number;
  endTick: number;
}

export interface RenderedNotePos {
  id: string;
  trackKey: string;
  x: number;
  y: number;
  sysIdx: number;
  isRest?: boolean;
  yMin?: number;
  yMax?: number;
}

export let renderedNotes: RenderedNotePos[] = [];

/**
 * Finds the best matching note or rest near an SVG coordinate (handles noteheads,
 * stems, and full vertical height of rest glyphs so clicking directly always selects).
 */
export function findNoteAtSvgPoint(
  notes: RenderedNotePos[],
  sysIdx: number,
  sx: number,
  sy: number,
  generous = false
): string | null {
  let bestId: string | null = null;
  let bestScore = Infinity;
  const headHalfW = generous ? 13 : 7.5;
  const headHalfH = generous ? 12 : 4.2;
  const stemHalfW = 7;
  const restHalfW = generous ? 13 : 11;

  for (const rn of notes) {
    if (rn.sysIdx !== sysIdx) continue;
    const dx = Math.abs(sx - rn.x);
    const dy = Math.abs(sy - rn.y);

    if (rn.isRest) {
      const yMin = rn.yMin ?? rn.y - 16;
      const yMax = rn.yMax ?? rn.y + 16;
      if (dx <= restHalfW && sy >= yMin - 3 && sy <= yMax + 3) {
        const score = Math.hypot(dx, dy * 0.4);
        if (score < bestScore) { bestScore = score; bestId = rn.id; }
      }
      continue;
    }

    // Tight notehead hit box in Draw mode (generous=false) leaves adjacent 3rds (9px away)
    // free for click-to-stack chord entry.
    if (generous ? Math.hypot(dx, dy) <= headHalfW : (dx <= headHalfW && dy <= headHalfH)) {
      const dist = Math.hypot(dx, dy);
      if (dist < bestScore) { bestScore = dist; bestId = rn.id; }
      continue;
    }

    // Stem hit matching only in Select mode (generous=true) so Draw mode can stack tones above/below
    if (generous && rn.yMin !== undefined && rn.yMax !== undefined && dx <= stemHalfW && sy >= rn.yMin - 2 && sy <= rn.yMax + 2) {
      const score = dx + 6;
      if (score < bestScore) { bestScore = score; bestId = rn.id; }
    }
  }
  return bestId;
}

// Lightweight state-diff tracker so we only animate genuine add/remove changes
let lastKnownContainerW = 1080;
let prevTrackKeysForAnim: string[] | null = null;
let prevBarCountForAnim: number | null = null;
let prevSysCountForAnim: number | null = null;
let newlyAddedTrackKeys = new Set<string>();
let newlyAddedBarStart = -1;
let newlyAddedSysStart = -1;
let animClearTimer: number | null = null;

export function markTrackAddedForAnim(key: string): void {
  newlyAddedTrackKeys.add(key);
}

export function getNewlyAddedTrackKeys(): Set<string> {
  return newlyAddedTrackKeys;
}

export function getNewlyAddedBarStart(): number {
  return newlyAddedBarStart;
}

export function getNewlyAddedSysStart(): number {
  return newlyAddedSysStart;
}

export function getAvailableBarsWidth(): number {
  if (typeof document !== 'undefined') {
    const scroller = document.getElementById('score-scroll');
    if (scroller && scroller.clientWidth > 120) {
      lastKnownContainerW = scroller.clientWidth;
    }
  }
  const s = getScoreZoomScale();
  // Subtract horizontal padding (20px), border (2px), left headers (184px), scaled clef/key/time (SCORE_LEFT * s), scaled right pad (14 * s)
  const screenUsableW = lastKnownContainerW - 22 - HEADER_COL_W - SCORE_LEFT * s - 14 * s;
  return Math.max(DEFAULT_SCORE_ZOOM, screenUsableW / s);
}

export function getScoreBarGeometries(): BarGeometry[] {
  const systems = getScoreSystems();
  return systems.flatMap((sys) => sys.bars);
}

export function getScoreSystems(): ScoreSystem[] {
  const totalBars = getTotalBars(state);
  const baseBarW = DEFAULT_SCORE_ZOOM;
  const usableW = getAvailableBarsWidth();
  const tracks = getAllTracks(state);
  const viewH = Math.max(148, STAFF_PAD_TOP + Math.max(1, tracks.length) * ROW_STRIDE + 8);

  const rawBars: Array<{ bar: number; w: number; startTick: number; durTicks: number }> = [];
  let startTick = 0;
  for (let b = 0; b < totalBars; b++) {
    const durTicks = getBarDurationTicks(b, state);
    const w = getBarLayoutWidthPx(b, baseBarW, state);
    rawBars.push({ bar: b, w, startTick, durTicks });
    startTick += durTicks;
  }

  const systems: ScoreSystem[] = [];
  let current: typeof rawBars = [];
  let usedW = 0;

  const flush = () => {
    if (!current.length) return;
    const sysIdx = systems.length;
    let x = SCORE_LEFT;
    const bars: BarGeometry[] = current.map((rb) => {
      const bg: BarGeometry = { bar: rb.bar, x, w: rb.w, startTick: rb.startTick, durTicks: rb.durTicks, sysIdx };
      x += rb.w;
      return bg;
    });
    const scoreW = bars.reduce((sum, b) => sum + b.w, 0);
    systems.push({
      sysIdx,
      startBar: bars[0].bar,
      endBar: bars[bars.length - 1].bar,
      bars,
      scoreW,
      viewW: SCORE_LEFT + scoreW + 14,
      viewH,
      startTick: bars[0].startTick,
      endTick: bars[bars.length - 1].startTick + bars[bars.length - 1].durTicks,
    });
    current = [];
    usedW = 0;
  };

  for (const rb of rawBars) {
    if (current.length > 0 && usedW + rb.w > usableW) {
      flush();
    }
    current.push(rb);
    usedW += rb.w;
  }
  flush();

  return systems;
}

export function getScoreLayout() {
  const systems = getScoreSystems();
  const bars = systems.flatMap((s) => s.bars);
  const totalBars = bars.length;
  const totalTicks = bars.reduce((s, b) => s + b.durTicks, 0);
  const tracks = getAllTracks(state);
  const viewH = systems[0]?.viewH ?? Math.max(148, STAFF_PAD_TOP + Math.max(1, tracks.length) * ROW_STRIDE + 8);
  const maxViewW = systems.reduce((m, s) => Math.max(m, s.viewW), SCORE_LEFT + 220);
  return {
    systems,
    bars,
    totalBars,
    totalTicks,
    scoreW: maxViewW - SCORE_LEFT - 14,
    viewW: maxViewW,
    viewH,
    tracks,
  };
}

export function xForTickInBar(tick: number, bg: BarGeometry): number {
  const padLeft = getBarChangeHeaderMetrics(bg.bar, state).padLeft;
  return bg.x + padLeft + ((tick - bg.startTick) / Math.max(1, bg.durTicks)) * Math.max(40, bg.w - padLeft - 10);
}

export function getBarCenterX(bg: BarGeometry): number {
  const padLeft = getBarChangeHeaderMetrics(bg.bar, state).padLeft;
  return bg.x + padLeft + Math.max(40, bg.w - padLeft - 10) / 2;
}

/**
 * Returns true when an onset at `startTick` consists solely of full-bar whole note(s)
 * with no other events in the bar, so standard engraving centers them in the measure.
 */
export function isCenteredWholeEventInBar(
  barNotes: NoteEvent[],
  startTick: number,
  bg: BarGeometry
): boolean {
  if (startTick !== bg.startTick || !barNotes.length) return false;
  let hasWholeNote = false;
  for (const n of barNotes) {
    if (n.startTick !== bg.startTick) return false;
    if (n.isRest) {
      if (n.durationTicks < bg.durTicks) return false;
    } else {
      if (classifyDurationTicks(n.durationTicks).type !== 'whole') return false;
      if (n.durationTicks < bg.durTicks) return false;
      hasWholeNote = true;
    }
  }
  return hasWholeNote;
}

export function xForBarNoteTick(tick: number, bg: BarGeometry, barNotes: NoteEvent[]): number {
  if (isCenteredWholeEventInBar(barNotes, tick, bg)) {
    return getBarCenterX(bg);
  }
  return xForTickInBar(tick, bg);
}

export function xForTickInLayout(tick: number, bars: BarGeometry[]): number {
  if (!bars.length) return SCORE_LEFT;
  for (const bg of bars) {
    if (tick >= bg.startTick && tick < bg.startTick + bg.durTicks) {
      return bg.x + ((tick - bg.startTick) / Math.max(1, bg.durTicks)) * bg.w;
    }
  }
  const last = bars[bars.length - 1];
  return tick >= last.startTick + last.durTicks ? last.x + last.w : SCORE_LEFT;
}

export function tickForXInLayout(x: number, bars: BarGeometry[]): number {
  if (!bars.length) return 0;
  for (const bg of bars) {
    if (x >= bg.x && x < bg.x + bg.w) return bg.startTick + ((x - bg.x) / Math.max(1, bg.w)) * bg.durTicks;
  }
  if (x < bars[0].x) return bars[0].startTick;
  const last = bars[bars.length - 1];
  return last.startTick + last.durTicks - 60;
}

export function staffTopForIndex(idx: number): number {
  return STAFF_PAD_TOP + idx * ROW_STRIDE;
}

export function yForPitch(midi: number, staffTop: number, clef: ClefType, keyMode: string, explicitAcc?: NoteEvent['accidental'], pref?: 'sharp' | 'flat'): number {
  const sp = spellMidiForKey(midi, keyMode, { explicitAccidental: explicitAcc, preferredSpelling: pref });
  return staffTop + 36 - (sp.diatonicStep - getClefRefStep(clef)) * STEP_PX;
}

export function yToMidi(y: number, staffTop: number, clef: ClefType, keyMode: string, minM: number, maxM: number, chromatic = false): number {
  const step = getClefRefStep(clef) + Math.round((staffTop + 36 - y) / STEP_PX);
  if (chromatic) {
    const naturals = [0, 2, 4, 5, 7, 9, 11];
    return Math.max(minM, Math.min(maxM, (Math.floor(step / 7) + 1) * 12 + naturals[((step % 7) + 7) % 7]));
  }
  return Math.max(minM, Math.min(maxM, diatonicStepToMidiInKey(step, keyMode)));
}

export function resolveStemUp(
  ys: number[],
  midY: number,
  voice: 1 | 2 | undefined,
  hasTwoVoices: boolean
): boolean {
  if (hasTwoVoices) {
    if (voice === 2) return false;
    if (voice === 1) return true;
  }
  if (!ys.length) return true;
  let maxDist = -1;
  let farthestY = midY;
  for (const y of ys) {
    const d = Math.abs(y - midY);
    if (d > maxDist || (d === maxDist && y < farthestY)) {
      maxDist = d;
      farthestY = y;
    }
  }
  return farthestY > midY;
}

export function resolveCurveDir(
  stemUps: boolean[],
  voice: 1 | 2 | undefined,
  hasTwoVoices: boolean
): 1 | -1 {
  if (hasTwoVoices) {
    if (voice === 2) return 1;
    if (voice === 1) return -1;
  }
  if (stemUps.length && stemUps.every(Boolean)) return 1;
  return -1;
}

/**
 * Picks tie curve direction for a note inside a same-tick chord (sorted low pitch -> high pitch).
 * Single notes keep `fallbackDir`; 2+ note chords split outward (lower notes below, upper notes above).
 */
export function resolveChordTieDir(
  indexInChord: number,
  chordSize: number,
  fallbackDir: 1 | -1
): 1 | -1 {
  if (chordSize <= 1) return fallbackDir;
  const half = Math.floor(chordSize / 2);
  if (indexInChord < half) return 1;
  if (indexInChord >= chordSize - half) return -1;
  return fallbackDir;
}

function drawTieCrescent(x1: number, y1: number, x2: number, y2: number, dir: 1 | -1, color = '#E8E4DA'): string {
  const span = Math.max(8, x2 - x1);
  const arch = Math.max(6, Math.min(12.5, span * 0.12));
  const halfThick = 1.75;
  const midX = (x1 + x2) / 2;
  const anchorY = dir > 0 ? Math.max(y1, y2) : Math.min(y1, y2);
  const outerCtrlY = anchorY + dir * (arch + halfThick);
  const innerCtrlY = anchorY + dir * Math.max(1.5, arch - halfThick);
  return `<path d="M${x1.toFixed(1)} ${y1.toFixed(1)} Q ${midX.toFixed(1)} ${outerCtrlY.toFixed(1)} ${x2.toFixed(1)} ${y2.toFixed(1)} Q ${midX.toFixed(1)} ${innerCtrlY.toFixed(1)} ${x1.toFixed(1)} ${y1.toFixed(1)} Z" fill="${color}" pointer-events="none"/>`;
}

function drawTieHalfArch(x1: number, y1: number, x2: number, dir: 1 | -1, side: 'out' | 'in', color = '#E8E4DA'): string {
  const span = Math.max(12, x2 - x1);
  const arch = Math.max(5, Math.min(8, span * 0.25));
  const thick = 1.6;
  const yTip = y1 + dir * arch;
  if (side === 'out') {
    const cx = x1 + span * 0.45;
    return `<path d="M${x1.toFixed(1)} ${y1.toFixed(1)} Q ${cx.toFixed(1)} ${(yTip + dir * thick * 0.5).toFixed(1)} ${x2.toFixed(1)} ${(yTip + dir * thick * 0.5).toFixed(1)} L${x2.toFixed(1)} ${(yTip - dir * thick * 0.5).toFixed(1)} Q ${cx.toFixed(1)} ${(yTip - dir * thick * 0.5).toFixed(1)} ${x1.toFixed(1)} ${y1.toFixed(1)} Z" fill="${color}" pointer-events="none"/>`;
  }
  const cx = x2 - span * 0.45;
  return `<path d="M${x1.toFixed(1)} ${(yTip + dir * thick * 0.5).toFixed(1)} Q ${cx.toFixed(1)} ${(yTip + dir * thick * 0.5).toFixed(1)} ${x2.toFixed(1)} ${y1.toFixed(1)} Q ${cx.toFixed(1)} ${(yTip - dir * thick * 0.5).toFixed(1)} ${x1.toFixed(1)} ${(yTip - dir * thick * 0.5).toFixed(1)} Z" fill="${color}" pointer-events="none"/>`;
}

const TIE_ADJACENCY_TOLERANCE = 20;

function findTiedContinuationNote(n: NoteEvent, sortedAll: NoteEvent[]): NoteEvent | undefined {
  const nVoice = (n.voice ?? 1) as 1 | 2;
  const targetStart = n.startTick + n.durationTicks;
  return sortedAll.find(
    (cand) =>
      cand.id !== n.id &&
      (cand.voice ?? 1) === nVoice &&
      cand.pitchMidi === n.pitchMidi &&
      Math.abs(cand.startTick - targetStart) <= TIE_ADJACENCY_TOLERANCE
  );
}

function shortPitchLetter(midi: number, keyMode: string, pref?: 'sharp' | 'flat'): string {
  const scale = SCALES[keyMode] ?? SCALES['C Major'];
  return midiToName(midi, pref ? pref === 'flat' : scale.preferFlats).replace(/-?\d+$/, '').replace('#', '♯').replace('b', '♭');
}

function drawPitchedStaffNotes(track: PitchedTrack, staffTop: number, sys: ScoreSystem): string {
  const { bars, sysIdx } = sys;
  const key = getTrackKey(track);
  const clef = getTrackClef(track);
  const baseColor = getTrackColor(track);
  const inst = getTrackInstrument(key);
  const transOff = getScoreTranspositionOffset(inst, state.concertPitch);
  const ref = getClefRefStep(clef);

  const sysNotes = track.notes.filter((n) => n.startTick >= sys.startTick && n.startTick < sys.endTick);
  if (!sysNotes.length && sysIdx === 0 && !track.notes.length) {
    const midX = SCORE_LEFT + Math.min(360, sys.scoreW / 2);
    return `<text x="${midX}" y="${staffTop + 22}" text-anchor="middle" font-family="IBM Plex Sans, sans-serif" font-size="10.5" fill="#6F7480">Click to add ${getTrackDisplayName(track, state).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')} notes</text>`;
  }

  const parts: string[] = [];
  const noteCoords = new Map<string, { x: number; y: number; stemUp: boolean }>();
  const barTwoVoices = new Map<number, boolean>();
  const midY = staffTop + 18;
  const sortedAll = [...track.notes].filter((n) => !n.isRest).sort((a, b) => a.startTick - b.startTick || a.pitchMidi - b.pitchMidi);

  // Map each non-rest note to its position within its same-tick/same-voice chord (sorted low -> high)
  const chordTieSlot = new Map<string, { idx: number; size: number }>();
  const slotBuckets = new Map<string, NoteEvent[]>();
  sortedAll.forEach((n) => {
    const sk = `${n.startTick}:${n.voice ?? 1}`;
    const list = slotBuckets.get(sk) ?? [];
    list.push(n);
    slotBuckets.set(sk, list);
  });
  slotBuckets.forEach((list) => {
    list.sort((a, b) => a.pitchMidi - b.pitchMidi);
    list.forEach((n, idx) => chordTieSlot.set(n.id, { idx, size: list.length }));
  });

  // Precompute which notes have an actual tie curving above/below so pitch labels stay clear
  const barHasTwoVoicesAll = new Map<number, boolean>();
  bars.forEach((bg) => {
    const vs = new Set<1 | 2>(
      sysNotes
        .filter((n) => n.startTick >= bg.startTick && n.startTick < bg.startTick + bg.durTicks)
        .map((n) => (n.voice ?? 1) as 1 | 2)
    );
    barHasTwoVoicesAll.set(bg.bar, vs.size > 1);
  });
  const noteYEstimate = (n: NoteEvent): number => {
    const bg = bars.find((b) => n.startTick >= b.startTick && n.startTick < b.startTick + b.durTicks);
    const k = bg ? getBarKeyMode(bg.bar, state) : getBarKeyMode(0, state);
    const sp = spellMidiForKey(n.pitchMidi + transOff, k, { explicitAccidental: n.accidental, preferredSpelling: n.preferredSpelling });
    return staffTop + 36 - (sp.diatonicStep - ref) * STEP_PX;
  };
  const tiedSides = new Map<string, { above: boolean; below: boolean }>();
  const markTieSide = (id: string, dir: 1 | -1) => {
    const cur = tiedSides.get(id) ?? { above: false, below: false };
    if (dir < 0) cur.above = true;
    else cur.below = true;
    tiedSides.set(id, cur);
  };
  const barIdxForTick = (t: number) => bars.find((b) => t >= b.startTick && t < b.startTick + b.durTicks)?.bar;
  sortedAll.forEach((n) => {
    if (!n.tied) return;
    const next = findTiedContinuationNote(n, sortedAll);
    if (!next) return;
    const nVoice = (n.voice ?? 1) as 1 | 2;
    const b1 = barIdxForTick(n.startTick);
    const b2 = barIdxForTick(next.startTick);
    const twoV = Boolean((b1 !== undefined && barHasTwoVoicesAll.get(b1)) || (b2 !== undefined && barHasTwoVoicesAll.get(b2)));
    const su1 = resolveStemUp([noteYEstimate(n)], midY, nVoice, twoV);
    const su2 = resolveStemUp([noteYEstimate(next)], midY, nVoice, twoV);
    const fallbackDir = resolveCurveDir([su1, su2], nVoice, twoV);
    const slot = chordTieSlot.get(n.id) ?? { idx: 0, size: 1 };
    const dir = resolveChordTieDir(slot.idx, slot.size, fallbackDir);
    markTieSide(n.id, dir);
    markTieSide(next.id, dir);
  });

  bars.forEach((bg) => {
    const barStart = bg.startTick;
    const barEnd = bg.startTick + bg.durTicks;
    const barKey = getBarKeyMode(bg.bar, state);
    const barTs = getBarTimeSig(bg.bar, state);
    const barBeatTicks = getTimeSigBeatTicks(barTs);
    const beamGroupTicks = getBeamGroupTicks(barTs);
    const barChords = state.chords
      .filter((c) => c.bar === bg.bar)
      .sort((a, b) => (a.beatOffsetTicks ?? 0) - (b.beatOffsetTicks ?? 0));
    const chordAtTick = (t: number) => {
      const local = t - barStart;
      let chosen = barChords[0];
      for (const ch of barChords) {
        if ((ch.beatOffsetTicks ?? 0) <= local) chosen = ch;
      }
      return chosen;
    };
    const barAlts = new Map<number, number>();
    const barNotes = sysNotes
      .filter((n) => n.startTick >= barStart && n.startTick < barEnd)
      .sort((a, b) => a.startTick - b.startTick || a.pitchMidi - b.pitchMidi);
    const xForBarTick = (t: number) => xForBarNoteTick(t, bg, barNotes);

    // Render safety-net rest glyphs for leading/interior gaps only when the voice fits cleanly inside the bar
    const activeVoices = new Set<1 | 2>(barNotes.map((n) => (n.voice ?? 1) as 1 | 2));
    const hasTwoVoices = activeVoices.size > 1;
    barTwoVoices.set(bg.bar, hasTwoVoices);
    activeVoices.forEach((voice) => {
      const vNotes = barNotes.filter((n) => (n.voice ?? 1) === voice);
      let cursor = barStart;
      const gaps: Array<{ start: number; dur: number }> = [];
      let validBar = true;
      for (let i = 0; i < vNotes.length;) {
        const tick = vNotes[i].startTick;
        let maxEnd = tick + vNotes[i].durationTicks;
        let j = i + 1;
        while (j < vNotes.length && vNotes[j].startTick === tick) {
          maxEnd = Math.max(maxEnd, tick + vNotes[j].durationTicks);
          j++;
        }
        if (tick < cursor || maxEnd > barEnd) { validBar = false; break; }
        if (tick > cursor) gaps.push({ start: cursor, dur: tick - cursor });
        cursor = maxEnd;
        i = j;
      }
      if (!validBar) return;
      for (const gap of gaps) {
        let rt = gap.start;
        for (const dur of splitDurationIntoRestTicks(gap.dur)) {
          parts.push(`<g opacity="0.72">${drawRestGlyph(xForBarTick(rt), staffTop, dur, '#8C8880')}</g>`);
          rt += dur;
        }
      }
    });

    if (key === 'harmony') {
      const byTick = new Map<number, NoteEvent[]>();
      barNotes.forEach((n) => {
        const list = byTick.get(n.startTick) ?? [];
        list.push(n);
        byTick.set(n.startTick, list);
      });
      byTick.forEach((group, tick) => {
        const baseX = xForBarTick(tick);
        let prevStep = -999;
        let prevShifted = false;
        let chordMinY = Infinity;
        let chordMaxY = -Infinity;
        const chordYs: number[] = [];
        const chordNoteMeta: Array<{ id: string; x: number; y: number }> = [];
        let chordCls: ReturnType<typeof classifyDurationTicks> | null = null;
        group.forEach((n) => {
          if (n.isRest) {
            parts.push(drawRestGlyph(baseX, staffTop, n.durationTicks, baseColor));
            renderedNotes.push({ id: n.id, trackKey: key, x: baseX, y: staffTop + 18, sysIdx, isRest: true, yMin: staffTop + 2, yMax: staffTop + 34 });
            parts.push(`<rect class="svg-note-hit" data-note-id="${n.id}" data-track-key="${key}" x="${baseX - 11}" y="${staffTop + 2}" width="22" height="32" fill="transparent" pointer-events="all" />`);
            return;
          }
          const spelled = spellMidiForKey(n.pitchMidi + transOff, barKey, { explicitAccidental: n.accidental, preferredSpelling: n.preferredSpelling, barAlterations: barAlts });
          const shifted = spelled.diatonicStep - prevStep === 1 && !prevShifted;
          const x = shifted ? baseX + 9.2 : baseX;
          const y = staffTop + 36 - (spelled.diatonicStep - ref) * STEP_PX;
          chordMinY = Math.min(chordMinY, y);
          chordMaxY = Math.max(chordMaxY, y);
          chordYs.push(y);
          chordNoteMeta.push({ id: n.id, x, y });
          renderedNotes.push({ id: n.id, trackKey: key, x, y, sysIdx });
          parts.push(drawLedgerLines(x, y, staffTop, staffTop + 36));
          if (isNoteSelected(n.id)) parts.push(drawSelectionRing(x, y));
          else if (state.mentorOverlay && !isMidiInRange(n.pitchMidi, inst.range)) parts.push(drawOutOfRangeRing(x, y));
          const acc = accidentalGlyph(spelled.accidental);
          if (acc) parts.push(`<text x="${baseX - 13.5}" y="${y + 4}" font-size="11.5" font-family="serif" fill="${baseColor}" pointer-events="none">${acc}</text>`);
          const cls = classifyDurationTicks(n.durationTicks);
          if (!chordCls) chordCls = cls;
          const hollow = cls.type === 'whole' || cls.type === 'half';
          const rx = cls.type === 'whole' ? 5.4 : cls.type === 'half' ? 5.0 : 4.6;
          const ry = cls.type === 'whole' ? 3.6 : cls.type === 'half' ? 3.5 : 3.2;
          const rot = cls.type === 'whole' ? '' : ` transform="rotate(-18 ${x} ${y})"`;
          parts.push(`<ellipse cx="${x}" cy="${y}" rx="${rx}" ry="${ry}"${rot} fill="${hollow ? '#111316' : baseColor}" stroke="${baseColor}" stroke-width="${hollow ? '1.3' : '1.2'}" pointer-events="none" />`);
          if (cls.dotted) parts.push(`<circle cx="${x + 10.6}" cy="${y - 1}" r="1.6" fill="${baseColor}" pointer-events="none"/>`);
          parts.push(`<ellipse class="svg-note-hit" data-note-id="${n.id}" data-track-key="${key}" cx="${x}" cy="${y}" rx="7.5" ry="4.2" fill="transparent" pointer-events="all" />`);
          prevStep = spelled.diatonicStep;
          prevShifted = shifted;
        });
        const chordStemUp = resolveStemUp(chordYs, midY, group[0]?.voice, hasTwoVoices);
        chordNoteMeta.forEach((m) => noteCoords.set(m.id, { x: m.x, y: m.y, stemUp: chordStemUp }));
        if (chordCls && (chordCls as ReturnType<typeof classifyDurationTicks>).type !== 'whole' && Number.isFinite(chordMinY)) {
          const sx = chordStemUp ? baseX + 4.5 : baseX - 4.5;
          const sy1 = chordStemUp ? chordMaxY : chordMinY;
          const sy2 = chordStemUp ? chordMinY - 18 : chordMaxY + 18;
          parts.push(`<line x1="${sx}" y1="${sy1}" x2="${sx}" y2="${sy2}" stroke="${baseColor}" stroke-width="1.2" pointer-events="none" />`);
        }
        if (showNoteNames) {
          const pitched = group.filter((g) => !g.isRest);
          if (pitched.length) {
            parts.push(`<text x="${baseX + 18}" y="${staffTop + 21}" font-family="IBM Plex Mono, monospace" font-size="7.8" fill="#C9A25B" opacity="0.9" pointer-events="none">${pitched.map((n) => shortPitchLetter(n.pitchMidi + transOff, barKey, n.preferredSpelling)).join('·')}</text>`);
          }
        }
      });
      return;
    }

    const pitchedBarNotes = barNotes.filter((n) => !n.isRest);
    const beamedIds = new Set<string>();
    const beamedStemDir = new Map<string, boolean>();
    let bi = 0;
    while (bi < pitchedBarNotes.length) {
      const n = pitchedBarNotes[bi];
      const cls = classifyDurationTicks(n.durationTicks);
      if (cls.type === 'eighth' || cls.type === '16th' || cls.type === '32nd') {
        const beatGrp = Math.floor((n.startTick - barStart) / beamGroupTicks);
        const grp = [n];
        let bj = bi + 1;
        while (bj < pitchedBarNotes.length) {
          const cand = pitchedBarNotes[bj];
          const prev = grp[grp.length - 1];
          const cCls = classifyDurationTicks(cand.durationTicks);
          const hasRestBetween = barNotes.some(
            (rn) => rn.isRest && (rn.voice ?? 1) === (n.voice ?? 1) && rn.startTick >= prev.startTick + prev.durationTicks && rn.startTick < cand.startTick
          );
          if ((cCls.type === 'eighth' || cCls.type === '16th' || cCls.type === '32nd') &&
            Math.floor((cand.startTick - barStart) / beamGroupTicks) === beatGrp &&
            (cand.voice ?? 1) === (n.voice ?? 1) &&
            !hasRestBetween &&
            cand.startTick - prev.startTick <= beamGroupTicks) {
            grp.push(cand);
            bj++;
          } else break;
        }
        if (grp.length >= 2) {
          const items = grp.map((gn) => {
            const sp = spellMidiForKey(gn.pitchMidi + transOff, barKey, { explicitAccidental: gn.accidental, preferredSpelling: gn.preferredSpelling });
            const c = classifyDurationTicks(gn.durationTicks);
            return { gn, x: xForBarTick(gn.startTick), y: staffTop + 36 - (sp.diatonicStep - ref) * STEP_PX, beams: c.type === '32nd' ? 3 : c.type === '16th' ? 2 : 1 };
          });
          const stemUp = resolveStemUp(items.map((it) => it.y), midY, grp[0].voice, hasTwoVoices);
          const beamY = stemUp ? Math.min(...items.map((it) => it.y)) - 20 : Math.max(...items.map((it) => it.y)) + 20;
          items.forEach((it) => {
            beamedIds.add(it.gn.id);
            beamedStemDir.set(it.gn.id, stemUp);
            const sx = stemUp ? it.x + 4.2 : it.x - 4.2;
            parts.push(`<line x1="${sx}" y1="${it.y}" x2="${sx}" y2="${beamY}" stroke="${baseColor}" stroke-width="1.2" pointer-events="none" />`);
          });
          const stemX = (it: (typeof items)[number]) => (stemUp ? it.x + 4.2 : it.x - 4.2);
          const fx = stemX(items[0]);
          const lx = stemX(items[items.length - 1]);
          parts.push(`<line x1="${fx}" y1="${beamY}" x2="${lx}" y2="${beamY}" stroke="${baseColor}" stroke-width="2.8" pointer-events="none" />`);
          for (const lvl of [2, 3] as const) {
            const by = beamY + (stemUp ? (lvl === 2 ? 4.5 : 8.5) : (lvl === 2 ? -4.5 : -8.5));
            const sw = lvl === 2 ? 2.2 : 1.9;
            let ri = 0;
            while (ri < items.length) {
              if (items[ri].beams < lvl) { ri++; continue; }
              let rj = ri;
              while (rj + 1 < items.length && items[rj + 1].beams >= lvl) rj++;
              if (rj > ri) {
                parts.push(`<line x1="${stemX(items[ri])}" y1="${by}" x2="${stemX(items[rj])}" y2="${by}" stroke="${baseColor}" stroke-width="${sw}" pointer-events="none" />`);
              } else {
                const sx = stemX(items[ri]);
                const pointRight = ri === 0
                  ? true
                  : ri === items.length - 1
                    ? false
                    : items[ri + 1].beams > items[ri - 1].beams;
                const adjX = stemX(pointRight ? items[ri + 1] : items[ri - 1]);
                const stubW = Math.min(7.5, Math.max(4, Math.abs(adjX - sx) * 0.42));
                const ex = pointRight ? sx + stubW : sx - stubW;
                parts.push(`<line x1="${sx}" y1="${by}" x2="${ex}" y2="${by}" stroke="${baseColor}" stroke-width="${sw}" pointer-events="none" />`);
              }
              ri = rj + 1;
            }
          }
          if (grp.some((g) => g.tuplet)) {
            const ty = stemUp ? beamY - 6 : beamY + 12;
            const num = grp.find((g) => g.tuplet)?.tuplet?.actual ?? 3;
            parts.push(`<line x1="${fx}" y1="${ty}" x2="${lx}" y2="${ty}" stroke="#A6A196" stroke-width="0.9" pointer-events="none"/><text x="${(fx + lx) / 2}" y="${ty - 2}" text-anchor="middle" font-family="IBM Plex Mono, monospace" font-size="8.5" font-weight="600" fill="#E8E4DA" pointer-events="none">${num}</text>`);
          }
          bi = bj;
          continue;
        }
      }
      bi++;
    }

    // Precompute stacked same-tick chord groups per voice so non-harmony tracks share one stem & offset seconds
    const chordSlotGroups = new Map<string, Array<{ note: NoteEvent; x: number; y: number; step: number }>>();
    barNotes.forEach((n) => {
      if (n.isRest) return;
      const sp0 = spellMidiForKey(n.pitchMidi + transOff, barKey, { explicitAccidental: n.accidental, preferredSpelling: n.preferredSpelling });
      const slotKey = `${n.startTick}:${n.voice ?? 1}`;
      const list = chordSlotGroups.get(slotKey) ?? [];
      list.push({ note: n, x: xForBarTick(n.startTick), y: staffTop + 36 - (sp0.diatonicStep - ref) * STEP_PX, step: sp0.diatonicStep });
      chordSlotGroups.set(slotKey, list);
    });
    const chordShiftX = new Map<string, number>();
    const chordSharedStem = new Map<string, { stemUp: boolean; sx: number; sy1: number; sy2: number; drawStem: boolean; labelAnchorId: string; labelText: string }>();
    chordSlotGroups.forEach((items) => {
      if (items.length < 2) return;
      items.sort((a, b) => a.step - b.step || a.note.pitchMidi - b.note.pitchMidi);
      let prevStep = -999;
      let prevShifted = false;
      items.forEach((it) => {
        const shifted = it.step - prevStep === 1 && !prevShifted;
        if (shifted) chordShiftX.set(it.note.id, 9.2);
        prevStep = it.step;
        prevShifted = shifted;
      });
      const baseX = items[0].x;
      const minY = Math.min(...items.map((it) => it.y));
      const maxY = Math.max(...items.map((it) => it.y));
      const stemUp = beamedStemDir.get(items[0].note.id) ?? resolveStemUp(items.map((it) => it.y), midY, items[0].note.voice, hasTwoVoices);
      const cls0 = classifyDurationTicks(Math.max(...items.map((it) => it.note.durationTicks)));
      const hollow0 = cls0.type === 'whole' || cls0.type === 'half';
      const sx = stemUp ? baseX + (hollow0 ? 4.6 : 4.2) : baseX - (hollow0 ? 4.6 : 4.2);
      const sy1 = stemUp ? maxY : minY;
      const sy2 = stemUp ? minY - 20 : maxY + 20;
      const labelAnchor = stemUp ? items[0].note.id : items[items.length - 1].note.id;
      const labelText = items.map((it) => shortPitchLetter(it.note.pitchMidi + transOff, barKey, it.note.preferredSpelling)).join('·');
      items.forEach((it, idx) => {
        chordSharedStem.set(it.note.id, {
          stemUp,
          sx,
          sy1,
          sy2,
          drawStem: idx === 0 && cls0.type !== 'whole' && !beamedIds.has(it.note.id),
          labelAnchorId: labelAnchor,
          labelText,
        });
      });
    });

    barNotes.forEach((n) => {
      const baseX = xForBarTick(n.startTick);
      const x = baseX + (chordShiftX.get(n.id) ?? 0);
      if (n.isRest) {
        const ink = isNoteSelected(n.id) ? '#5A9BD4' : '#B8B3A8';
        if (isNoteSelected(n.id)) parts.push(drawSelectionRing(baseX, staffTop + 18));
        parts.push(drawRestGlyph(baseX, staffTop, n.durationTicks, ink));
        renderedNotes.push({ id: n.id, trackKey: key, x: baseX, y: staffTop + 18, sysIdx, isRest: true, yMin: staffTop + 2, yMax: staffTop + 34 });
        parts.push(`<rect class="svg-note-hit" data-note-id="${n.id}" data-track-key="${key}" x="${baseX - 11}" y="${staffTop + 2}" width="22" height="32" fill="transparent" pointer-events="all" />`);
        return;
      }

      const sp = spellMidiForKey(n.pitchMidi + transOff, barKey, { explicitAccidental: n.accidental, preferredSpelling: n.preferredSpelling, barAlterations: barAlts });
      const y = staffTop + 36 - (sp.diatonicStep - ref) * STEP_PX;
      const rnPos: RenderedNotePos = { id: n.id, trackKey: key, x, y, sysIdx, isRest: false };
      renderedNotes.push(rnPos);
      parts.push(drawLedgerLines(x, y, staffTop, staffTop + 36));

      const melClass = key === 'melody' && state.mentorOverlay
        ? classifyMelodyNote(n, state.chords, barKey, true, {
          barIdx: bg.bar,
          chord: chordAtTick(n.startTick),
          beatTicks: barBeatTicks,
        })
        : null;
      const ink = melClass ? (melClass === 'chord' ? '#5A9BD4' : melClass === 'tension' ? '#E5A23A' : '#E8E4DA') : baseColor;
      const cls = classifyDurationTicks(n.durationTicks);
      const hollow = cls.type === 'whole' || cls.type === 'half';

      if (isNoteSelected(n.id)) parts.push(drawSelectionRing(x, y));
      else if (state.mentorOverlay && !isMidiInRange(n.pitchMidi, inst.range)) parts.push(drawOutOfRangeRing(x, y));
      else if (melClass === 'tension') parts.push(`<circle cx="${x}" cy="${y}" r="6.8" fill="none" stroke="#E5A23A" stroke-width="1.2" stroke-dasharray="2 1.5" pointer-events="none" />`);

      const acc = accidentalGlyph(sp.accidental);
      if (acc) parts.push(`<text x="${baseX - (acc.length > 1 ? 15 : 11.5)}" y="${y + 4}" font-size="11.5" font-family="serif" fill="${ink}" pointer-events="none">${acc}</text>`);
      if (n.ornament === 'grace') {
        parts.push(`<ellipse cx="${baseX - 8}" cy="${y + 3}" rx="2.7" ry="2" fill="${ink}" pointer-events="none"/><line x1="${baseX - 5.5}" y1="${y + 3}" x2="${baseX - 5.5}" y2="${y - 8}" stroke="${ink}" stroke-width="0.9" pointer-events="none"/><line x1="${baseX - 9}" y1="${y - 3}" x2="${baseX - 3}" y2="${y - 6}" stroke="${ink}" stroke-width="0.9" pointer-events="none"/>`);
      } else if (n.ornament) {
        parts.push(drawOrnament(baseX, staffTop, n.ornament, '#E5A23A'));
      }

      const rx = cls.type === 'whole' ? 5.4 : cls.type === 'half' ? 5.0 : 4.6;
      const ry = cls.type === 'whole' ? 3.6 : cls.type === 'half' ? 3.5 : 3.2;
      const rot = cls.type === 'whole' ? '' : ` transform="rotate(-18 ${x} ${y})"`;
      parts.push(`<ellipse cx="${x}" cy="${y}" rx="${rx}" ry="${ry}"${rot} fill="${hollow ? '#111316' : ink}" stroke="${ink}" stroke-width="${hollow ? '1.3' : '1.2'}" pointer-events="none" />`);
      if (cls.dotted) parts.push(`<circle cx="${x + 10.6}" cy="${y - 1}" r="1.6" fill="${ink}" pointer-events="none"/>`);

      const shared = chordSharedStem.get(n.id);
      const up = shared ? shared.stemUp : (beamedStemDir.get(n.id) ?? resolveStemUp([y], midY, n.voice, hasTwoVoices));
      noteCoords.set(n.id, { x, y, stemUp: up });
      if (cls.type !== 'whole') {
        const sTop = shared ? Math.min(shared.sy1, shared.sy2) : Math.min(y, up ? y - 21 : y + 21);
        const sBot = shared ? Math.max(shared.sy1, shared.sy2) : Math.max(y, up ? y - 21 : y + 21);
        rnPos.yMin = sTop;
        rnPos.yMax = sBot;
      }

      if (shared) {
        if (shared.drawStem) {
          parts.push(`<line x1="${shared.sx}" y1="${shared.sy1}" x2="${shared.sx}" y2="${shared.sy2}" stroke="${ink}" stroke-width="1.25" pointer-events="none" />`);
          if (cls.type === 'eighth' || cls.type === '16th' || cls.type === '32nd') {
            parts.push(`<path d="M${shared.sx} ${shared.sy2} q 7 ${up ? 4 : -4} 5 ${up ? 11 : -11}" fill="none" stroke="${ink}" stroke-width="1.6" stroke-linecap="round" pointer-events="none" />`);
            if (cls.type === '16th' || cls.type === '32nd') parts.push(`<path d="M${shared.sx} ${shared.sy2 + (up ? 5 : -5)} q 7 ${up ? 4 : -4} 5 ${up ? 10 : -10}" fill="none" stroke="${ink}" stroke-width="1.45" stroke-linecap="round" pointer-events="none" />`);
            if (cls.type === '32nd') parts.push(`<path d="M${shared.sx} ${shared.sy2 + (up ? 9.5 : -9.5)} q 7 ${up ? 4 : -4} 5 ${up ? 9 : -9}" fill="none" stroke="${ink}" stroke-width="1.3" stroke-linecap="round" pointer-events="none" />`);
          }
        }
      } else if (cls.type !== 'whole' && !beamedIds.has(n.id)) {
        const sx = up ? x + (hollow ? 4.6 : 4.2) : x - (hollow ? 4.6 : 4.2);
        const sy2 = up ? y - 21 : y + 21;
        parts.push(`<line x1="${sx}" y1="${y}" x2="${sx}" y2="${sy2}" stroke="${ink}" stroke-width="1.25" pointer-events="none" />`);
        if (cls.type === 'eighth' || cls.type === '16th' || cls.type === '32nd') {
          parts.push(`<path d="M${sx} ${sy2} q 7 ${up ? 4 : -4} 5 ${up ? 11 : -11}" fill="none" stroke="${ink}" stroke-width="1.6" stroke-linecap="round" pointer-events="none" />`);
          if (cls.type === '16th' || cls.type === '32nd') parts.push(`<path d="M${sx} ${sy2 + (up ? 5 : -5)} q 7 ${up ? 4 : -4} 5 ${up ? 10 : -10}" fill="none" stroke="${ink}" stroke-width="1.45" stroke-linecap="round" pointer-events="none" />`);
          if (cls.type === '32nd') parts.push(`<path d="M${sx} ${sy2 + (up ? 9.5 : -9.5)} q 7 ${up ? 4 : -4} 5 ${up ? 9 : -9}" fill="none" stroke="${ink}" stroke-width="1.3" stroke-linecap="round" pointer-events="none" />`);
        }
      }
      if (n.tuplet && !beamedIds.has(n.id) && (!shared || shared.drawStem)) parts.push(`<text x="${baseX}" y="${up ? y - 24 : y + 29}" text-anchor="middle" font-family="IBM Plex Mono, monospace" font-size="8" fill="#E8E4DA" pointer-events="none">${n.tuplet.actual}</text>`);
      parts.push(drawArticulations(x, y, up, n.articulations, ink));
      if (showNoteNames) {
        if (shared) {
          if (shared.labelAnchorId === n.id) {
            const side = tiedSides.get(n.id);
            const labelY = up ? (side?.below ? y + 18 : y + 12) : (side?.above ? y - 14.5 : y - 8);
            parts.push(drawNoteLabel(baseX, labelY, shared.labelText, ink));
          }
        } else {
          const side = tiedSides.get(n.id);
          const labelY = up ? (side?.below ? y + 18 : y + 12) : (side?.above ? y - 14.5 : y - 8);
          parts.push(drawNoteLabel(x, labelY, shortPitchLetter(n.pitchMidi + transOff, barKey, n.preferredSpelling), ink));
        }
      }
      if (n.lyric && (!shared || shared.labelAnchorId === n.id)) parts.push(`<text x="${baseX}" y="${staffTop + 56}" text-anchor="middle" font-family="Newsreader, Georgia, serif" font-size="9.5" fill="#E8E4DA" pointer-events="none">${n.lyric}</text>`);
      parts.push(`<ellipse class="svg-note-hit" data-note-id="${n.id}" data-track-key="${key}" cx="${x}" cy="${y}" rx="7.5" ry="4.2" fill="transparent" pointer-events="all" />`);
    });
  });

  const sortedSys = [...sysNotes].filter((n) => !n.isRest).sort((a, b) => a.startTick - b.startTick || a.pitchMidi - b.pitchMidi);
  const sysRightEdge = bars[bars.length - 1].x + bars[bars.length - 1].w - 2;

  const barOfTick = (t: number) => bars.find((b) => t >= b.startTick && t < b.startTick + b.durTicks)?.bar ?? bars[0]?.bar ?? 0;

  sortedSys.forEach((n) => {
    const c1 = noteCoords.get(n.id);
    if (!c1) return;
    const nVoice = (n.voice ?? 1) as 1 | 2;
    const slot = chordTieSlot.get(n.id) ?? { idx: 0, size: 1 };

    // Outgoing tie: only render when an adjacent same-pitch continuation actually exists
    if (n.tied) {
      const next = findTiedContinuationNote(n, sortedAll);
      if (next) {
        const c2 = noteCoords.get(next.id);
        const tieTwoVoices = Boolean(barTwoVoices.get(barOfTick(n.startTick)) || (c2 && barTwoVoices.get(barOfTick(next.startTick))));
        const fallbackDir = resolveCurveDir(c2 ? [c1.stemUp, c2.stemUp] : [c1.stemUp], nVoice, tieTwoVoices);
        const dir = resolveChordTieDir(slot.idx, slot.size, fallbackDir);
        const x1 = c1.x + 5;
        const y1 = c1.y + dir * 4.4;
        if (c2) {
          const x2 = c2.x - 5;
          const y2 = c2.y + dir * 4.4;
          if (x2 > x1 + 4) parts.push(drawTieCrescent(x1, y1, x2, y2, dir));
        } else {
          // Continuation lives on the next wrapped system -> gentle half-arch toward the right
          const x2 = Math.min(c1.x + 32, sysRightEdge);
          if (x2 > x1 + 4) parts.push(drawTieHalfArch(x1, y1, x2, dir, 'out'));
        }
      }
    }

    // Incoming cross-system tie continuation
    const prev = sortedAll.find(
      (cand) =>
        cand.id !== n.id &&
        cand.tied &&
        (cand.voice ?? 1) === nVoice &&
        cand.pitchMidi === n.pitchMidi &&
        Math.abs(cand.startTick + cand.durationTicks - n.startTick) <= TIE_ADJACENCY_TOLERANCE
    );
    if (prev && !noteCoords.has(prev.id)) {
      const prevSlot = chordTieSlot.get(prev.id) ?? slot;
      const tieTwoVoices = Boolean(barTwoVoices.get(barOfTick(n.startTick)));
      const fallbackDir = resolveCurveDir([c1.stemUp], nVoice, tieTwoVoices);
      const dir = resolveChordTieDir(prevSlot.idx, prevSlot.size, fallbackDir);
      const bg = bars.find((b) => n.startTick >= b.startTick && n.startTick < b.startTick + b.durTicks);
      const x1 = Math.max(bg ? bg.x + 4 : SCORE_LEFT + 4, c1.x - 24);
      const x2 = c1.x - 5;
      if (x2 > x1 + 4) parts.push(drawTieHalfArch(x1, c1.y + dir * 4.4, x2, dir, 'in'));
    }

    if (n.slurStart) {
      const endNote = sortedSys.find((cand) => (cand.voice ?? 1) === nVoice && cand.startTick > n.startTick && cand.slurEnd);
      const c2 = endNote ? noteCoords.get(endNote.id) : null;
      if (endNote && c2) {
        const spanNotes = sortedSys.filter((cand) => (cand.voice ?? 1) === nVoice && cand.startTick >= n.startTick && cand.startTick <= endNote.startTick);
        const spanStemUps = spanNotes.map((cand) => noteCoords.get(cand.id)?.stemUp ?? c1.stemUp);
        const slurTwoVoices = spanNotes.some((cand) => barTwoVoices.get(barOfTick(cand.startTick)));
        const dir = resolveCurveDir(spanStemUps, nVoice, slurTwoVoices);
        parts.push(`<path d="M${c1.x} ${c1.y + dir * 6} Q ${(c1.x + c2.x) / 2} ${(c1.y + c2.y) / 2 + dir * 16} ${c2.x} ${c2.y + dir * 6}" fill="none" stroke="#7CC4FA" stroke-width="1.35" opacity="0.88" pointer-events="none"/>`);
      }
    }
  });

  (state.dynamics ?? [])
    .filter((d) => (d.trackKey === key || (d.trackKey === 'all' && key === 'melody')) && d.bar >= sys.startBar && d.bar <= sys.endBar)
    .forEach((d) => {
      const bg = bars.find((x) => x.bar === d.bar);
      if (!bg) return;
      const dx = bg.x + 14 + ((d.beat * PPQ) / Math.max(1, bg.durTicks)) * Math.max(40, bg.w - 20);
      parts.push(`<text x="${dx}" y="${staffTop + 49}" font-family="Newsreader, Georgia, serif" font-style="italic" font-weight="700" font-size="11.5" fill="#E5A23A" pointer-events="none">${d.level}</text>`);
    });

  (state.hairpins ?? [])
    .filter((h) => h.trackKey === key || (h.trackKey === 'all' && key === 'melody'))
    .forEach((h) => {
      if (h.endBar < sys.startBar || h.startBar > sys.endBar) return;
      const b1 = bars.find((x) => x.bar === Math.max(sys.startBar, h.startBar));
      const b2 = bars.find((x) => x.bar === Math.min(sys.endBar, h.endBar));
      if (!b1 || !b2) return;
      const hx1 = h.startBar < sys.startBar ? b1.x + 6 : b1.x + 12 + ((h.startBeat * PPQ) / Math.max(1, b1.durTicks)) * Math.max(40, b1.w - 20);
      const hx2 = h.endBar > sys.endBar ? b2.x + b2.w - 6 : b2.x + 12 + ((h.endBeat * PPQ) / Math.max(1, b2.durTicks)) * Math.max(40, b2.w - 20);
      const hy = staffTop + 47;
      parts.push(h.type === 'crescendo'
        ? `<path d="M${hx1} ${hy} L${hx2} ${hy - 4.5} M${hx1} ${hy} L${hx2} ${hy + 4.5}" fill="none" stroke="#E5A23A" stroke-width="1.2" pointer-events="none"/>`
        : `<path d="M${hx1} ${hy - 4.5} L${hx2} ${hy} M${hx1} ${hy + 4.5} L${hx2} ${hy}" fill="none" stroke="#E5A23A" stroke-width="1.2" pointer-events="none"/>`);
    });

  return parts.join('');
}

function drawRhythmStaffNotes(track: Track, staffTop: number, sys: ScoreSystem): string {
  const { bars, sysIdx } = sys;
  const sysNotes = track.notes.filter((n) => n.startTick >= sys.startTick && n.startTick < sys.endTick);
  if (!sysNotes.length && sysIdx === 0 && !track.notes.length) {
    const midX = SCORE_LEFT + Math.min(360, sys.scoreW / 2);
    return `<text x="${midX}" y="${staffTop + 22}" text-anchor="middle" font-family="IBM Plex Sans, sans-serif" font-size="10.5" fill="#6F7480">Click here (or Drum Beats below) to add drum hits</text>`;
  }
  const offsetDelta = staffTop - 320;
  const parts: string[] = [];
  sysNotes.forEach((n) => {
    const row = DRUM_ROWS.find((r) => r.midi === n.pitchMidi);
    if (!row) return;
    const x = xForTickInLayout(n.startTick, bars) + 6;
    const y = row.staffY + offsetDelta;
    renderedNotes.push({ id: n.id, trackKey: 'rhythm', x, y, sysIdx });
    if (isNoteSelected(n.id)) parts.push(drawSelectionRing(x, y));
    const ink = n.isGhostNote ? '#807C74' : '#E8E4DA';
    parts.push(row.head === 'x'
      ? `<path d="M${x - 3} ${y - 3} L${x + 3} ${y + 3} M${x + 3} ${y - 3} L${x - 3} ${y + 3}" stroke="${ink}" stroke-width="1.3" pointer-events="none" />`
      : `<ellipse cx="${x}" cy="${y}" rx="3.8" ry="2.8" fill="${ink}" pointer-events="none" />`);
    parts.push(`<line x1="${x + 3.4}" y1="${y}" x2="${x + 3.4}" y2="${y - 13}" stroke="${ink}" stroke-width="1" pointer-events="none" />`);
    parts.push(`<circle class="svg-note-hit" data-note-id="${n.id}" data-track-key="rhythm" cx="${x}" cy="${y}" r="9.5" fill="transparent" pointer-events="all" />`);
  });
  return parts.join('');
}

function renderSystemSvgMarkup(sys: ScoreSystem, tracks: Track[], totalBars: number): string {
  const { bars, scoreW, viewH, sysIdx } = sys;
  const p: string[] = [];

  const selRange = getSelectedBarRange();
    const activeTrackKey = getActiveScoreTrackKey();
    const activeTrackIdx = activeTrackKey ? tracks.findIndex((tr) => getTrackKey(tr) === activeTrackKey) : -1;

    // Draw full-column bar selection ONLY when no single track line is focused;
    // when a specific track line is focused, draw only that track's measure box below.
    if (selRange && activeTrackIdx < 0) {
      const sStart = Math.max(sys.startBar, Math.min(totalBars - 1, selRange.start));
      const sEnd = Math.min(sys.endBar, Math.min(totalBars - 1, selRange.end));
      if (sStart <= sEnd) {
        const sb = bars.find((x) => x.bar === sStart);
        const eb = bars.find((x) => x.bar === sEnd);
        if (sb && eb) {
          const sx = sb.x;
          const sw = eb.x + eb.w - sb.x;
          p.push(`<rect x="${sx}" y="2" width="${sw}" height="${viewH - 4}" fill="rgba(90,155,212,0.09)" pointer-events="none" />`);
          if (selRange.start >= sys.startBar) p.push(`<line x1="${sx}" y1="2" x2="${sx}" y2="${viewH - 2}" stroke="#5A9BD4" stroke-width="1.6" stroke-opacity="0.7" pointer-events="none" />`);
          if (selRange.end <= sys.endBar) p.push(`<line x1="${sx + sw}" y1="2" x2="${sx + sw}" y2="${viewH - 2}" stroke="#5A9BD4" stroke-width="1.6" stroke-opacity="0.7" pointer-events="none" />`);
        }
      }
    } else if (!selRange) {
      const hlBar = state.activeBar >= 0 ? Math.min(totalBars - 1, state.activeBar) : Math.min(totalBars - 1, state.selectedChordBar);
      const hlBg = bars.find((x) => x.bar === hlBar);
      if (hlBg) p.push(`<rect x="${hlBg.x}" y="8" width="${hlBg.w}" height="${viewH - 16}" fill="#23262C" opacity="0.58" pointer-events="none" />`);
    }

    // Highlight pulse for newly added bars
    if (newlyAddedBarStart >= 0) {
      bars.forEach((bg) => {
        if (bg.bar >= newlyAddedBarStart) {
          p.push(`<rect class="anim-bar-svg-flash" x="${bg.x}" y="2" width="${bg.w}" height="${viewH - 4}" fill="rgba(79,168,139,0.22)" pointer-events="none" />`);
        }
      });
    }

    p.push(`<rect class="svg-hover-lane" x="${SCORE_LEFT}" y="12" width="${scoreW}" height="90" fill="#FFFFFF" opacity="0" pointer-events="none" />`);

        // Highlight the active (track, measure) cell so users always know which single line & bar copy/paste affects
        if (activeTrackIdx >= 0) {
          const targetBarStart = selRange ? Math.max(sys.startBar, selRange.start) : (state.activeBar >= 0 ? Math.min(totalBars - 1, state.activeBar) : Math.min(totalBars - 1, state.selectedChordBar));
          const targetBarEnd = selRange ? Math.min(sys.endBar, selRange.end) : targetBarStart;
          if (targetBarStart <= targetBarEnd) {
            const sb = bars.find((x) => x.bar === targetBarStart);
            const eb = bars.find((x) => x.bar === targetBarEnd);
            if (sb && eb) {
              const top = staffTopForIndex(activeTrackIdx) - 18;
              const cellH = 74;
              const sx = sb.x + 1;
              const sw = eb.x + eb.w - sb.x - 2;
              const tbClip = getTrackBarClipboardInfo();
              const lastKind = getLastClipboardKind();
              const hasPaste = (lastKind === 'track-bars' && Boolean(tbClip)) || hasNoteClipboard();
              const strokeCol = hasPaste ? '#4FA88B' : '#5A9BD4';
              const fillCol = hasPaste ? 'rgba(79,168,139,0.12)' : 'rgba(90,155,212,0.11)';
              p.push(`<rect x="${sx}" y="${top}" width="${sw}" height="${cellH}" rx="3" fill="${fillCol}" stroke="${strokeCol}" stroke-width="1.6" stroke-opacity="0.88" pointer-events="none" />`);
              if (hasPaste) {
                const pillTxt = lastKind === 'track-bars' && tbClip ? `Ctrl+V · ${tbClip.barCount}b` : 'Ctrl+V';
                const pw = Math.max(38, pillTxt.length * 4.8 + 10);
                const px = sx + sw - pw - 4;
                const py = top + 3;
                if (sw > pw + 12) {
                  p.push(`<rect x="${px}" y="${py}" width="${pw}" height="12" rx="2.5" fill="#101816" stroke="#4FA88B" stroke-width="0.85" pointer-events="none" />`);
                  p.push(`<text x="${px + pw / 2}" y="${py + 8.6}" text-anchor="middle" font-family="IBM Plex Mono, monospace" font-size="7.2" font-weight="700" fill="#9FE4CB" pointer-events="none">${pillTxt}</text>`);
                }
              }
            }
          }
      }

      bars.forEach((bg) => {
        const b = bg.bar;
        const beatTicks = getTimeSigBeatTicks(getBarTimeSig(b, state));
        const metrics = getBarChangeHeaderMetrics(b, state);
        p.push(`<text x="${bg.x + 5}" y="15" font-family="IBM Plex Mono, monospace" font-size="8.6" fill="#8C8880">${b + 1}</text>`);
        if (b === 0 || state.tempoChanges?.[b]) {
          const tc = state.tempoChanges?.[b];
          const lbl = tc?.ramp === 'rit' ? 'rit.' : tc?.ramp === 'accel' ? 'accel.' : (tc?.label ?? '');
          p.push(`<text x="${bg.x + 22}" y="15" font-family="Newsreader, Georgia, serif" font-size="9.5" font-style="italic" font-weight="600" fill="#E8E4DA">♩=${getBarTempo(b, state)}${lbl ? ' ' + lbl : ''}</text>`);
        }

        let badgeX = bg.x + (b === 0 || state.tempoChanges?.[b] ? 64 : 20);
        if (metrics.hasKeyChange && b > 0) {
          const kLbl = formatKeyShort(metrics.currKey);
          const kw = Math.max(30, kLbl.length * 5.6 + 10);
          p.push(`<rect x="${badgeX}" y="5" width="${kw}" height="13" rx="2.5" fill="rgba(240,169,67,0.22)" stroke="#F0A943" stroke-width="0.9" pointer-events="none"/>`);
          p.push(`<text x="${badgeX + kw / 2}" y="14.2" text-anchor="middle" font-family="IBM Plex Mono, monospace" font-size="8" font-weight="700" fill="#FFD17A" pointer-events="none">${kLbl}</text>`);
          badgeX += kw + 3;
        }
        if (metrics.hasTimeChange && b > 0) {
          const tLbl = formatTimeSig(getBarTimeSig(b, state));
          const tw = Math.max(24, tLbl.length * 5.8 + 8);
          p.push(`<rect x="${badgeX}" y="5" width="${tw}" height="13" rx="2.5" fill="rgba(90,155,212,0.22)" stroke="#5A9BD4" stroke-width="0.9" pointer-events="none"/>`);
          p.push(`<text x="${badgeX + tw / 2}" y="14.2" text-anchor="middle" font-family="IBM Plex Mono, monospace" font-size="8" font-weight="700" fill="#9ED1FF" pointer-events="none">${tLbl}</text>`);
        }

        const volta = state.voltas?.[b];
        if (volta) {
          p.push(`<path d="M${bg.x + 2} 28 L${bg.x + 2} 20 L${bg.x + bg.w - 2} 20" fill="none" stroke="#E5A23A" stroke-width="1.3"/>`);
          p.push(`<text x="${bg.x + 6}" y="29" font-family="IBM Plex Mono, monospace" font-size="8.5" font-weight="700" fill="#E5A23A">${volta}.</text>`);
        }
        const nav = state.navMarkers?.[b];
        if (nav) {
          const navText = nav === 'segno' ? '𝄋' : nav === 'coda' ? '𝄌' : nav === 'fine' ? 'Fine' : nav === 'dc-al-fine' ? 'D.C. al Fine' : 'D.S. al Coda';
          p.push(`<text x="${bg.x + bg.w - 6}" y="28" text-anchor="end" font-family="Newsreader, Georgia, serif" font-style="italic" font-weight="600" font-size="10.5" fill="#F0A943">${navText}</text>`);
        }
        for (let bt = beatTicks; bt < bg.durTicks; bt += beatTicks) {
          const bx = xForTickInBar(bg.startTick + bt, bg);
          p.push(`<line x1="${bx}" y1="24" x2="${bx}" y2="${viewH - 12}" stroke="#282B31" stroke-width="0.7" stroke-dasharray="2 3" />`);
        }
      });

      (state.textMarks ?? [])
        .filter((tm) => tm.bar >= sys.startBar && tm.bar <= sys.endBar)
        .forEach((tm) => {
          const bg = bars.find((x) => x.bar === tm.bar);
          if (!bg) return;
          const tx = bg.x + 12 + ((tm.beat * PPQ) / Math.max(1, bg.durTicks)) * Math.max(40, bg.w - 20);
          if (tm.kind === 'rehearsal') {
            p.push(`<rect x="${tx - 5}" y="18" width="${Math.max(16, tm.text.length * 7 + 8)}" height="14" rx="2" fill="none" stroke="#5A9BD4" stroke-width="1.3"/><text x="${tx + 2}" y="28.5" font-family="IBM Plex Mono, monospace" font-size="9.5" font-weight="700" fill="#7CC4FA">${tm.text}</text>`);
          } else {
            p.push(`<text x="${tx}" y="29" font-family="Newsreader, Georgia, serif" font-style="italic" font-size="10" fill="#D8D4CA">${tm.text}</text>`);
          }
        });

      // Render each track inside its own group so add/remove animations target cleanly
      const sysStartTs = getBarTimeSig(sys.startBar, state);
      const sysStartKey = getBarKeyMode(sys.startBar, state);
      const repStarts = new Set(state.repeatStarts ?? []);

      tracks.forEach((t, idx) => {
        const tKey = getTrackKey(t);
        const isAdded = newlyAddedTrackKeys.has(tKey);
        const top = staffTopForIndex(idx);
        const bot = top + 36;
        const clef = getTrackClef(t);

        p.push(`<g class="score-staff-group${isAdded ? ' anim-staff-enter' : ''}" data-staff-key="${tKey}">`);

        // Staff lines + clef + courtesy key & time signature at start of every wrapped line
        for (let i = 0; i < 5; i++) {
          p.push(`<line x1="8" y1="${top + i * LINE_GAP}" x2="${SCORE_LEFT + scoreW}" y2="${top + i * LINE_GAP}" stroke="#3F444E" stroke-width="0.85" />`);
        }
        p.push(drawClef(clef, 10, top));
        if (clef !== 'perc') p.push(drawKeySignature(sysStartKey, clef === 'bass' ? 38 : 34, top, clef));
        p.push(drawTimeSignature(74, top, sysStartTs.numerator, sysStartTs.denominator));

        // Barlines & mid-system signature changes
        bars.forEach((bg, localIdx) => {
          const b = bg.bar;
          const bl = state.barlines?.[b];
          const hasRepStart = repStarts.has(b) || bl === 'repeat-start';
          const metrics = getBarChangeHeaderMetrics(b, state);
          const curTs = getBarTimeSig(b, state);
          const nextMetrics = b < totalBars - 1 ? getBarChangeHeaderMetrics(b + 1, state) : null;

          if (localIdx === 0) {
            p.push(`<line x1="${bg.x}" y1="${top}" x2="${bg.x}" y2="${bot}" stroke="#7A7F89" stroke-width="1"/>`);
          }
          if (hasRepStart) {
            p.push(`<line x1="${bg.x + 1}" y1="${top}" x2="${bg.x + 1}" y2="${bot}" stroke="#E8E4DA" stroke-width="2.6"/><line x1="${bg.x + 5}" y1="${top}" x2="${bg.x + 5}" y2="${bot}" stroke="#E8E4DA" stroke-width="1"/><circle cx="${bg.x + 9}" cy="${top + 13.5}" r="1.6" fill="#E8E4DA"/><circle cx="${bg.x + 9}" cy="${top + 22.5}" r="1.6" fill="#E8E4DA"/>`);
          }
          if (b > sys.startBar && metrics.hasKeyChange && clef !== 'perc') {
            p.push(drawKeySignatureChange(metrics.prevKey, metrics.currKey, bg.x + metrics.keyOffsetX, top, clef, '#F0A943'));
          }
          if (b > sys.startBar && metrics.hasTimeChange) {
            p.push(drawTimeSignature(bg.x + metrics.timeOffsetX, top, curTs.numerator, curTs.denominator, true));
          }

          const rx = bg.x + bg.w;
          const autoDouble = !bl && b < totalBars - 1 && Boolean(nextMetrics && (nextMetrics.hasKeyChange || nextMetrics.hasTimeChange));
          if (bl === 'double' || autoDouble) {
            const lineInk = bl === 'double' ? '#E8E4DA' : (nextMetrics?.hasKeyChange ? '#F0A943' : '#7CC4FA');
            p.push(`<line x1="${rx - 3}" y1="${top}" x2="${rx - 3}" y2="${bot}" stroke="${lineInk}" stroke-width="1"/><line x1="${rx}" y1="${top}" x2="${rx}" y2="${bot}" stroke="${lineInk}" stroke-width="1"/>`);
          } else if (bl === 'final' || (b === totalBars - 1 && !bl)) {
            p.push(`<line x1="${rx - 4}" y1="${top}" x2="${rx - 4}" y2="${bot}" stroke="#E8E4DA" stroke-width="1"/><line x1="${rx}" y1="${top}" x2="${rx}" y2="${bot}" stroke="#E8E4DA" stroke-width="2.8"/>`);
          } else if (bl === 'repeat-end' || bl === 'repeat-both') {
            p.push(`<circle cx="${rx - 9}" cy="${top + 13.5}" r="1.6" fill="#E8E4DA"/><circle cx="${rx - 9}" cy="${top + 22.5}" r="1.6" fill="#E8E4DA"/><line x1="${rx - 4}" y1="${top}" x2="${rx - 4}" y2="${bot}" stroke="#E8E4DA" stroke-width="1"/><line x1="${rx}" y1="${top}" x2="${rx}" y2="${bot}" stroke="#E8E4DA" stroke-width="2.8"/>`);
            if (bl === 'repeat-both') p.push(`<circle cx="${rx + 5}" cy="${top + 13.5}" r="1.6" fill="#E8E4DA"/><circle cx="${rx + 5}" cy="${top + 22.5}" r="1.6" fill="#E8E4DA"/>`);
          } else {
            p.push(`<line x1="${rx}" y1="${top}" x2="${rx}" y2="${bot}" stroke="#7A7F89" stroke-width="1"/>`);
          }
        });

        p.push(t.role === 'rhythm' ? drawRhythmStaffNotes(t, top, sys) : drawPitchedStaffNotes(t, top, sys));
        p.push(`</g>`);
      });

      // Subtle vertical dashed line for mid-system changes
      bars.forEach((bg) => {
        if (bg.bar <= sys.startBar) return;
        const metrics = getBarChangeHeaderMetrics(bg.bar, state);
        if (metrics.hasKeyChange || metrics.hasTimeChange) {
          const accentColor = metrics.hasKeyChange ? '#F0A943' : '#5A9BD4';
          p.push(`<line x1="${bg.x}" y1="18" x2="${bg.x}" y2="${viewH - 10}" stroke="${accentColor}" stroke-width="1" stroke-dasharray="3 3" opacity="0.42" pointer-events="none"/>`);
        }
      });

      p.push(`<rect class="svg-marquee" x="0" y="0" width="0" height="0" fill="rgba(90,155,212,0.18)" stroke="#5A9BD4" stroke-width="1.2" opacity="0" pointer-events="none" />`);
      p.push(`<g class="svg-hover-ghost" opacity="0" pointer-events="none"><ellipse class="svg-ghost-head" cx="0" cy="0" rx="4.9" ry="3.5" fill="#4FA88B" opacity="0.58" /><line class="svg-ghost-line" x1="0" y1="8" x2="0" y2="${viewH - 8}" stroke="#5A9BD4" stroke-width="0.65" stroke-dasharray="2 2" opacity="0.4" /></g>`);
      p.push(`<g class="svg-insert-caret" opacity="0" pointer-events="none"><line class="svg-insert-line" x1="0" y1="0" x2="0" y2="56" stroke="#4FA88B" stroke-width="1.8" stroke-dasharray="3 2" /><polygon class="svg-insert-top" points="0,0 -3.5,-5 3.5,-5" fill="#4FA88B" /><polygon class="svg-insert-bot" points="0,56 -3.5,61 3.5,61" fill="#4FA88B" /><ellipse class="svg-insert-head" cx="0" cy="0" rx="4.9" ry="3.5" fill="#4FA88B" fill-opacity="0.72" stroke="#111316" stroke-width="0.9" /><rect class="svg-insert-pill-bg" x="0" y="0" width="20" height="12" rx="3" fill="#0F141A" stroke="#4FA88B" stroke-width="0.9" /><text class="svg-insert-pill-txt" x="0" y="0" text-anchor="middle" font-family="IBM Plex Mono, monospace" font-size="7.5" font-weight="700" fill="#9FE4CB">+N</text></g>`);
      p.push(`<line id="svg-playhead-${sysIdx}" class="svg-playhead" x1="${SCORE_LEFT}" y1="6" x2="${SCORE_LEFT}" y2="${viewH - 6}" stroke="#E05A3A" stroke-width="1.8" opacity="0" pointer-events="none" />`);
      return p.join('');
    }

    export function computeAnimationDiff(): void {
      const tracks = getAllTracks(state);
      const trackKeys = tracks.map((t) => getTrackKey(t));
      const systems = getScoreSystems();
      const totalBars = getTotalBars(state);

      if (prevTrackKeysForAnim !== null) {
        trackKeys.forEach((k) => {
          if (!prevTrackKeysForAnim!.includes(k)) newlyAddedTrackKeys.add(k);
        });
      }
      newlyAddedBarStart = prevBarCountForAnim !== null && totalBars > prevBarCountForAnim ? prevBarCountForAnim : -1;
      newlyAddedSysStart = prevSysCountForAnim !== null && systems.length > prevSysCountForAnim ? prevSysCountForAnim : -1;

      prevTrackKeysForAnim = trackKeys;
      prevBarCountForAnim = totalBars;
      prevSysCountForAnim = systems.length;

      if (typeof window !== 'undefined' && (newlyAddedTrackKeys.size > 0 || newlyAddedBarStart >= 0 || newlyAddedSysStart >= 0)) {
        if (animClearTimer) window.clearTimeout(animClearTimer);
        animClearTimer = window.setTimeout(() => {
          newlyAddedTrackKeys.clear();
          newlyAddedBarStart = -1;
          newlyAddedSysStart = -1;
          animClearTimer = null;
        }, 360);
      }
    }

    export function renderScoreSVG(): void {
      if (typeof document === 'undefined') return;
      const container = document.getElementById('score-systems');
      if (!container) return;

      const { systems, totalBars, tracks } = getScoreLayout();
      const scale = getScoreZoomScale();
      renderedNotes = [];

      systems.forEach((sys) => {
        const svg = container.querySelector<SVGSVGElement>(`.score-system-svg[data-sys-idx="${sys.sysIdx}"]`);
        if (!svg) return;
        svg.setAttribute('viewBox', `0 0 ${sys.viewW} ${sys.viewH}`);
        svg.style.width = `${(sys.viewW * scale).toFixed(2)}px`;
        svg.style.height = `${(sys.viewH * scale).toFixed(2)}px`;
        svg.innerHTML = renderSystemSvgMarkup(sys, tracks, totalBars);
      });
    }

    let lastScrolledPlayheadSys = -1;

    export function updateScorePlayhead(progress01: number, visible: boolean): void {
      if (typeof document === 'undefined') return;
      const { systems, totalTicks } = getScoreLayout();
      const tick = Math.max(0, Math.min(totalTicks, progress01 * totalTicks));

      let activeSysIdx = 0;
      for (const sys of systems) {
        if (tick >= sys.startTick && tick < sys.endTick) {
          activeSysIdx = sys.sysIdx;
          break;
        }
        if (sys.sysIdx === systems.length - 1) activeSysIdx = sys.sysIdx;
      }

      systems.forEach((sys) => {
        const el = document.getElementById(`svg-playhead-${sys.sysIdx}`);
        if (!el) return;
        if (!visible || sys.sysIdx !== activeSysIdx) {
          el.setAttribute('opacity', '0');
          return;
        }
        const x = xForTickInLayout(tick, sys.bars);
        el.setAttribute('opacity', '1');
        el.setAttribute('x1', String(x));
        el.setAttribute('x2', String(x));
      });

      if (!visible) {
        lastScrolledPlayheadSys = -1;
        return;
      }

      // Gently follow playhead across wrapped systems during playback
      if (activeSysIdx !== lastScrolledPlayheadSys) {
        lastScrolledPlayheadSys = activeSysIdx;
        const sysCard = document.querySelector<HTMLElement>(`.score-system[data-sys-idx="${activeSysIdx}"]`);
        const scroller = document.getElementById('score-scroll');
        if (sysCard && scroller) {
          const sRect = scroller.getBoundingClientRect();
          const cRect = sysCard.getBoundingClientRect();
          if (cRect.top < sRect.top || cRect.bottom > sRect.bottom) {
            sysCard.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
          }
        }
      }
    }
