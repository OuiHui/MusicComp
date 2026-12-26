import { audioEngine } from '../audio/engine';
import { DRUM_ROWS, PPQ, SCALES, STEP_TICKS } from '../core/constants';
import { formatRangeLabel, isMidiInRange } from '../core/instruments';
import {
  classifyDurationTicks,
  getBarAtTick,
  getBarDurationTicks,
  getBarKeyMode,
  getBarStartTick,
  getBarTempo,
  getBarTimeSig,
  getBeamGroupTicks,
  getEffectiveEntryDuration,
  getSongTotalTicks,
  getTimeSigBeatTicks,
  isKeyChangeBar,
  isTimeSigChangeBar,
} from '../core/meter';
import {
  clearSelection,
  getNextDrumMidi,
  getPointerTool,
  isNoteSelected,
  pruneSelection,
  selectedNoteIds,
  setSelection,
  toggleSelection,
} from '../core/selection';
import {
  deleteNotesByIds,
  getAllTracks,
  getLoopRange,
  getTotalBars,
  getTrackClef,
  getTrackInstrument,
  getTrackKey,
  saveSnapshot,
  state,
} from '../core/state';
import {
  classifyMelodyNote,
  diatonicStepToMidiInKey,
  getClefRefStep,
  getScoreTranspositionOffset,
  midiToName,
  spellMidiForKey,
  uid,
} from '../core/theory';
import type { ArticulationType, ClefType, NoteEvent, PitchedTrack, Track } from '../core/types';
import { markGuideStep } from '../ui/guide';

const SCORE_LEFT = 88;
const ROW_STRIDE = 104;
const STAFF_PAD_TOP = 38;
const LINE_GAP = 9;
const STEP_PX = LINE_GAP / 2;

const NOTE_LABELS_KEY = 'cadencelab_note_labels_v1';
let showNoteNames = true;
try {
  const saved = localStorage.getItem(NOTE_LABELS_KEY);
  if (saved === 'false') showNoteNames = false;
} catch {
  // Ignore
}

export function getShowNoteNames(): boolean {
  return showNoteNames;
}

export function toggleNoteNames(): boolean {
  showNoteNames = !showNoteNames;
  try {
    localStorage.setItem(NOTE_LABELS_KEY, String(showNoteNames));
  } catch {
    // Ignore
  }
  renderScoreSVG();
  return showNoteNames;
}

export interface BarGeometry {
  bar: number;
  x: number;
  w: number;
  startTick: number;
  durTicks: number;
}

export function getScoreBarGeometries(): BarGeometry[] {
  const totalBars = getTotalBars(state);
  const baseBarW = Math.max(110, Math.min(280, state.scoreZoom || 204));
  const out: BarGeometry[] = [];
  let x = SCORE_LEFT;
  let startTick = 0;
  for (let b = 0; b < totalBars; b++) {
    const durTicks = getBarDurationTicks(b, state);
    const w = Math.max(96, Math.round(baseBarW * (durTicks / 1920)));
    out.push({ bar: b, x, w, startTick, durTicks });
    x += w;
    startTick += durTicks;
  }
  return out;
}

function getLayout() {
  const bars = getScoreBarGeometries();
  const totalBars = bars.length;
  const totalTicks = bars.reduce((s, b) => s + b.durTicks, 0);
  const scoreW = bars.reduce((s, b) => s + b.w, 0);
  const viewW = SCORE_LEFT + scoreW + 20;
  const tracks = getAllTracks(state);
  const viewH = Math.max(428, STAFF_PAD_TOP + tracks.length * ROW_STRIDE + 8);
  return { bars, totalBars, totalTicks, scoreW, viewW, viewH, tracks };
}

function xForTickInLayout(tick: number, bars: BarGeometry[]): number {
  if (!bars.length) return SCORE_LEFT;
  for (const bg of bars) {
    if (tick >= bg.startTick && tick < bg.startTick + bg.durTicks) {
      return bg.x + ((tick - bg.startTick) / Math.max(1, bg.durTicks)) * bg.w;
    }
  }
  const last = bars[bars.length - 1];
  if (tick >= last.startTick + last.durTicks) return last.x + last.w;
  return SCORE_LEFT;
}

function tickForXInLayout(x: number, bars: BarGeometry[]): number {
  if (!bars.length) return 0;
  for (const bg of bars) {
    if (x >= bg.x && x < bg.x + bg.w) {
      return bg.startTick + ((x - bg.x) / Math.max(1, bg.w)) * bg.durTicks;
    }
  }
  if (x < bars[0].x) return 0;
  const last = bars[bars.length - 1];
  return last.startTick + last.durTicks - 60;
}

function staffTopForIndex(idx: number): number {
  return STAFF_PAD_TOP + idx * ROW_STRIDE;
}

function trackColor(t: Track): string {
  if (t.role === 'rhythm') return '#E8E4DA';
  return t.color ?? (t.role === 'melody' ? '#5A9BD4' : t.role === 'harmony' ? '#E5A23A' : '#4FA88B');
}

function yForStep(step: number, botY: number, refStep: number): number {
  return botY - (step - refStep) * STEP_PX;
}

function yForPitch(midi: number, staffTop: number, clef: ClefType, keyMode: string, explicitAcc?: NoteEvent['accidental'], pref?: 'sharp' | 'flat'): number {
  const ref = getClefRefStep(clef);
  const sp = spellMidiForKey(midi, keyMode, { explicitAccidental: explicitAcc, preferredSpelling: pref });
  return yForStep(sp.diatonicStep, staffTop + 36, ref);
}

function yToMidi(y: number, staffTop: number, clef: ClefType, keyMode: string, minM: number, maxM: number, chromatic = false): number {
  const ref = getClefRefStep(clef);
  const step = ref + Math.round((staffTop + 36 - y) / STEP_PX);
  if (chromatic) {
    const deg = ((step % 7) + 7) % 7;
    const oct = Math.floor(step / 7);
    const naturals = [0, 2, 4, 5, 7, 9, 11];
    return Math.max(minM, Math.min(maxM, (oct + 1) * 12 + naturals[deg]));
  }
  return Math.max(minM, Math.min(maxM, diatonicStepToMidiInKey(step, keyMode)));
}

function shortPitchLetter(midi: number, keyMode: string, pref?: 'sharp' | 'flat'): string {
  const scale = SCALES[keyMode] ?? SCALES['C Major'];
  const useFlats = pref ? pref === 'flat' : scale.preferFlats;
  return midiToName(midi, useFlats).replace(/-?\d+$/, '').replace('#', '♯').replace('b', '♭');
}

function drawClef(clef: ClefType, x: number, top: number): string {
  if (clef === 'bass') {
    return `<g transform="translate(${x},${top})" fill="#E8E4DA">
      <circle cx="8" cy="10" r="2.8"/>
      <path d="M6.5 9.5 C10 1 22 4 21 15 C20 24 12 30 4 33" fill="none" stroke="#E8E4DA" stroke-width="2.6" stroke-linecap="round"/>
      <circle cx="25" cy="7.5" r="1.7"/>
      <circle cx="25" cy="15.5" r="1.7"/>
    </g>`;
  }
  if (clef === 'alto' || clef === 'tenor') {
    const cy = clef === 'alto' ? top + 18 : top + 9;
    return `<g transform="translate(${x + 4},${cy - 18})" fill="#E8E4DA">
      <rect x="0" y="0" width="3.5" height="36" rx="0.5"/>
      <rect x="5.5" y="0" width="1.5" height="36"/>
      <path d="M7.5 18 Q19 15 16 6 Q13 1 8 7 M7.5 18 Q19 21 16 30 Q13 35 8 29" fill="none" stroke="#E8E4DA" stroke-width="1.9" stroke-linecap="round"/>
    </g>`;
  }
  if (clef === 'perc') {
    return `<g transform="translate(${x + 2},${top})" fill="#E8E4DA">
      <rect x="6" y="9" width="4.5" height="18" rx="0.5"/>
      <rect x="13.5" y="9" width="4.5" height="18" rx="0.5"/>
    </g>`;
  }
  const tag =
    clef === 'treble8va'
      ? `<text x="${x + 12}" y="${top - 7}" font-family="Newsreader, Georgia, serif" font-size="9" font-style="italic" text-anchor="middle" fill="#E8E4DA">8va</text>`
      : clef === 'treble8vb'
      ? `<text x="${x + 12}" y="${top + 48}" font-family="Newsreader, Georgia, serif" font-size="9" font-style="italic" text-anchor="middle" fill="#E8E4DA">8vb</text>`
      : '';
  return `<g transform="translate(${x},${top - 8}) scale(0.84)" fill="none" stroke="#E8E4DA" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round">
    <path d="M13 54 C10 58 4 56 5 51 C6 46 13 46 14 52 C14 55 12 58 9 58"/>
    <path d="M12 53 L14 6 C14 1 19 2 18 10 C17 19 5 26 5 35 C5 44 12 48 18 45 C23 42 23 35 18 32 C13 30 9 34 10 38 C11 41 14 42 16 40"/>
  </g>${tag}`;
}

function drawKeySignature(keyMode: string, xStart: number, top: number, clef: ClefType): string {
  const scale = SCALES[keyMode] ?? SCALES['C Major'];
  if (!scale.fifths) return '';
  const sharpPosTreble = [0, 3, -1, 2, 5, 1, 4];
  const flatPosTreble = [4, 1, 5, 2, 6, 3, 7];
  const sharpPosBass = [2, 5, 1, 4, 7, 3, 6];
  const flatPosBass = [6, 3, 7, 4, 8, 5, 9];
  const sharpPosAlto = [1, 4, 0, 3, 6, 2, 5];
  const flatPosAlto = [5, 2, 6, 3, 7, 4, 8];
  const isSharp = scale.fifths > 0;
  const count = Math.min(7, Math.abs(scale.fifths));
  const positions =
    clef === 'bass'
      ? (isSharp ? sharpPosBass : flatPosBass)
      : clef === 'alto' || clef === 'tenor'
      ? (isSharp ? sharpPosAlto : flatPosAlto)
      : (isSharp ? sharpPosTreble : flatPosTreble);
  const sym = isSharp ? '♯' : '♭';
  let out = '';
  for (let i = 0; i < count; i++) {
    out += `<text x="${xStart + i * 6.5}" y="${top + positions[i] * STEP_PX + 3.5}" font-size="12.5" font-family="serif" fill="#E8E4DA">${sym}</text>`;
  }
  return out;
}

function drawTimeSignature(x: number, top: number, num: number, den: number, highlight = false): string {
  const fill = highlight ? '#5A9BD4' : '#E8E4DA';
  return `<g font-family="Newsreader, Georgia, serif" font-weight="600" font-size="16" fill="${fill}" text-anchor="middle" pointer-events="none">
    <text x="${x}" y="${top + 15.5}">${num}</text>
    <text x="${x}" y="${top + 33.5}">${den}</text>
  </g>`;
}

function drawLedgerLines(x: number, y: number, top: number, bot: number): string {
  let out = '';
  if (y < top - 3) {
    for (let ly = top - LINE_GAP; ly >= y - 1; ly -= LINE_GAP) {
      out += `<line x1="${x - 7}" y1="${ly}" x2="${x + 7}" y2="${ly}" stroke="#737882" stroke-width="0.9" />`;
    }
  }
  if (y > bot + 3) {
    for (let ly = bot + LINE_GAP; ly <= y + 1; ly += LINE_GAP) {
      out += `<line x1="${x - 7}" y1="${ly}" x2="${x + 7}" y2="${ly}" stroke="#737882" stroke-width="0.9" />`;
    }
  }
  return out;
}

function accidentalGlyph(acc: '' | 'bb' | 'b' | 'n' | '#' | '##'): string {
  if (acc === 'bb') return '𝄫';
  if (acc === 'b')  return '♭';
  if (acc === 'n')  return '♮';
  if (acc === '#')  return '♯';
  if (acc === '##') return '𝄪';
  return '';
}

function drawRestGlyph(x: number, top: number, durTicks: number, ink: string): string {
  const cls = classifyDurationTicks(durTicks);
  if (cls.type === 'whole') {
    return `<rect x="${x - 5.5}" y="${top + 9}" width="11" height="4.5" fill="${ink}" pointer-events="none"/>`;
  }
  if (cls.type === 'half') {
    return `<rect x="${x - 5.5}" y="${top + 13.5}" width="11" height="4.5" fill="${ink}" pointer-events="none"/>`;
  }
  if (cls.type === 'quarter') {
    return `<path d="M${x - 1} ${top + 8} l4 5 -4 4 4 5 c-2 0 -4 1 -3 4" fill="none" stroke="${ink}" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" pointer-events="none"/>`;
  }
  if (cls.type === 'eighth') {
    return `<g stroke="${ink}" stroke-width="1.4" fill="${ink}" pointer-events="none"><circle cx="${x - 2}" cy="${top + 14}" r="2"/><path d="M${x} ${top + 14} q 3 0 4 -3 l-4 15" fill="none"/></g>`;
  }
  return `<g stroke="${ink}" stroke-width="1.2" fill="${ink}" pointer-events="none"><circle cx="${x - 2}" cy="${top + 11}" r="1.8"/><circle cx="${x - 3.5}" cy="${top + 18}" r="1.8"/><path d="M${x + 2} ${top + 10} l-5 19" fill="none"/></g>`;
}

function drawArticulations(x: number, y: number, stemUp: boolean, arts: ArticulationType[] | undefined, ink: string): string {
  if (!arts?.length) return '';
  let out = '';
  const dir = stemUp ? 1 : -1; // place opposite stem
  let offset = 11;
  arts.forEach((a) => {
    const ay = y + dir * offset;
    if (a === 'staccato') {
      out += `<circle cx="${x}" cy="${ay}" r="1.7" fill="${ink}" pointer-events="none"/>`;
      offset += 7;
    } else if (a === 'staccatissimo') {
      const tip = ay + dir * 3;
      out += `<polygon points="${x - 2},${ay} ${x + 2},${ay} ${x},${tip}" fill="${ink}" pointer-events="none"/>`;
      offset += 8;
    } else if (a === 'tenuto') {
      out += `<line x1="${x - 4.5}" y1="${ay}" x2="${x + 4.5}" y2="${ay}" stroke="${ink}" stroke-width="1.5" pointer-events="none"/>`;
      offset += 6;
    } else if (a === 'accent') {
      out += `<path d="M${x - 4.5} ${ay - 2.5} L${x + 4.5} ${ay} L${x - 4.5} ${ay + 2.5}" fill="none" stroke="${ink}" stroke-width="1.35" pointer-events="none"/>`;
      offset += 8;
    } else if (a === 'marcato') {
      out += `<path d="M${x - 3.5} ${ay + 2.5} L${x} ${ay - 3.5} L${x + 3.5} ${ay + 2.5}" fill="none" stroke="${ink}" stroke-width="1.4" pointer-events="none"/>`;
      offset += 8;
    } else if (a === 'fermata') {
      const fy = y - 16;
      out += `<path d="M${x - 7} ${fy} A 7 6 0 0 1 ${x + 7} ${fy}" fill="none" stroke="#E5A23A" stroke-width="1.4" pointer-events="none"/><circle cx="${x}" cy="${fy - 1}" r="1.5" fill="#E5A23A" pointer-events="none"/>`;
    }
  });
  return out;
}

function drawOrnament(x: number, staffTop: number, ornament: NoteEvent['ornament'], color: string): string {
  if (!ornament) return '';
  const oy = staffTop - 7;
  if (ornament === 'trill') {
    return `<text x="${x}" y="${oy}" text-anchor="middle" font-family="Newsreader, Georgia, serif" font-style="italic" font-weight="600" font-size="11" fill="${color}" pointer-events="none">tr</text>`;
  }
  if (ornament === 'mordent') {
    return `<path d="M${x - 6} ${oy - 2} l3 -3 3 3 3 -3 3 3" fill="none" stroke="${color}" stroke-width="1.3" pointer-events="none"/><line x1="${x}" y1="${oy - 6}" x2="${x}" y2="${oy}" stroke="${color}" stroke-width="1" pointer-events="none"/>`;
  }
  if (ornament === 'turn') {
    return `<path d="M${x - 6} ${oy - 2} c2 -4 4 -4 6 0 c2 4 4 4 6 0" fill="none" stroke="${color}" stroke-width="1.35" pointer-events="none"/>`;
  }
  return `<text x="${x - 8}" y="${oy + 4}" font-size="8" font-family="IBM Plex Mono, monospace" fill="${color}" pointer-events="none">♪̸</text>`;
}

function drawNoteLabel(x: number, y: number, text: string, color: string): string {
  return `<text x="${x}" y="${y}" text-anchor="middle" font-family="IBM Plex Mono, monospace" font-size="7.8" font-weight="600" fill="${color}" pointer-events="none" style="paint-order:stroke;stroke:#17191C;stroke-width:3px;stroke-linejoin:round;">${text}</text>`;
}

function drawSelectionRing(x: number, y: number): string {
  return `<circle cx="${x}" cy="${y}" r="8.2" fill="rgba(90,155,212,0.2)" stroke="#5A9BD4" stroke-width="2" pointer-events="none" />
          <circle cx="${x}" cy="${y}" r="6.4" fill="none" stroke="#FCFBF7" stroke-width="1" pointer-events="none" />`;
}

function drawOutOfRangeRing(x: number, y: number): string {
  return `<circle cx="${x}" cy="${y}" r="7.4" fill="none" stroke="#E05A3A" stroke-width="1.35" stroke-dasharray="2 1.8" pointer-events="none" />`;
}

interface RenderedNotePos {
  id: string;
  trackKey: string;
  x: number;
  y: number;
}
let renderedNotes: RenderedNotePos[] = [];

function drawPitchedStaffNotes(
  track: PitchedTrack,
  staffTop: number,
  bars: BarGeometry[]
): string {
  const key = getTrackKey(track);
  const clef = getTrackClef(track);
  const baseColor = trackColor(track);
  const inst = getTrackInstrument(key);
  const transOff = getScoreTranspositionOffset(inst, state.concertPitch);
  const ref = getClefRefStep(clef);

  if (!track.notes.length) {
    const midX = SCORE_LEFT + Math.min(360, bars.reduce((s, b) => s + b.w, 0) / 2);
    return `<text x="${midX}" y="${staffTop + 22}" text-anchor="middle" font-family="IBM Plex Sans, sans-serif" font-size="10.5" fill="#6F7480">Click to add ${track.name.toLowerCase()} notes</text>`;
  }

  const parts: string[] = [];
  const noteCoords = new Map<string, { x: number; y: number; pitchMidi: number; startTick: number; endTick: number; stemUp: boolean }>();

  // Process bar by bar for true bar-local accidental memory & compound beaming!
  bars.forEach((bg) => {
    const barStart = bg.startTick;
    const barEnd = bg.startTick + bg.durTicks;
    const barKey = getBarKeyMode(bg.bar, state);
    const barTs = getBarTimeSig(bg.bar, state);
    const beamGroupTicks = getBeamGroupTicks(barTs);
    const barAlts = new Map<number, number>();
    const padLeft = isTimeSigChangeBar(bg.bar, state) || isKeyChangeBar(bg.bar, state) ? 22 : 12;
    const xForBarTick = (t: number) => bg.x + padLeft + ((t - barStart) / Math.max(1, bg.durTicks)) * Math.max(40, bg.w - padLeft - 10);

    const barNotes = track.notes
      .filter((n) => n.startTick >= barStart && n.startTick < barEnd)
      .sort((a, b) => a.startTick - b.startTick || a.pitchMidi - b.pitchMidi);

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
        group.forEach((n) => {
          if (n.isRest) {
            parts.push(drawRestGlyph(baseX, staffTop, n.durationTicks, baseColor));
            renderedNotes.push({ id: n.id, trackKey: key, x: baseX, y: staffTop + 18 });
            parts.push(`<circle class="svg-note-hit" data-note-id="${n.id}" data-track-key="${key}" cx="${baseX}" cy="${staffTop + 18}" r="8" fill="transparent" />`);
            return;
          }
          const spelled = spellMidiForKey(n.pitchMidi + transOff, barKey, {
            explicitAccidental: n.accidental,
            preferredSpelling: n.preferredSpelling,
            barAlterations: barAlts,
          });
          const isSecond = spelled.diatonicStep - prevStep === 1;
          const shifted = isSecond && !prevShifted;
          const x = shifted ? baseX + 8.5 : baseX;
          const y = yForStep(spelled.diatonicStep, staffTop + 36, ref);
          renderedNotes.push({ id: n.id, trackKey: key, x, y });
          noteCoords.set(n.id, { x, y, pitchMidi: n.pitchMidi, startTick: n.startTick, endTick: n.startTick + n.durationTicks, stemUp: y >= staffTop + 18 });
          parts.push(drawLedgerLines(x, y, staffTop, staffTop + 36));
          if (isNoteSelected(n.id)) parts.push(drawSelectionRing(x, y));
          else if (state.mentorOverlay && !isMidiInRange(n.pitchMidi, inst.range)) parts.push(drawOutOfRangeRing(x, y));
          const acc = accidentalGlyph(spelled.accidental);
          if (acc) parts.push(`<text x="${baseX - 12.5}" y="${y + 4}" font-size="11.5" font-family="serif" fill="${baseColor}" pointer-events="none">${acc}</text>`);
          const cls = classifyDurationTicks(n.durationTicks);
          const hollow = cls.type === 'whole' || cls.type === 'half';
          parts.push(`<ellipse cx="${x}" cy="${y}" rx="4.5" ry="3.2" transform="rotate(-18 ${x} ${y})" fill="${hollow ? '#17191C' : baseColor}" stroke="${baseColor}" stroke-width="1.35" pointer-events="none" />`);
          if (cls.dotted) parts.push(`<circle cx="${x + 7.2}" cy="${y - 1}" r="1.4" fill="${baseColor}" pointer-events="none"/>`);
          parts.push(`<circle class="svg-note-hit" data-note-id="${n.id}" data-track-key="${key}" cx="${x}" cy="${y}" r="8" fill="transparent" />`);
          prevStep = spelled.diatonicStep;
          prevShifted = shifted;
        });
        if (showNoteNames) {
          const pitched = group.filter((g) => !g.isRest);
          if (pitched.length) {
            parts.push(`<text x="${baseX + 18}" y="${staffTop + 21}" font-family="IBM Plex Mono, monospace" font-size="7.8" fill="#C9A25B" opacity="0.9" pointer-events="none">${pitched.map((n) => shortPitchLetter(n.pitchMidi + transOff, barKey, n.preferredSpelling)).join('·')}</text>`);
          }
        }
      });
      return;
    }

    // Beaming for 8th / 16th / 32nd notes grouped by meter beat!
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
          const cCls = classifyDurationTicks(cand.durationTicks);
          const sameGrp = Math.floor((cand.startTick - barStart) / beamGroupTicks) === beatGrp;
          const sameVoice = (cand.voice ?? 1) === (n.voice ?? 1);
          if ((cCls.type === 'eighth' || cCls.type === '16th' || cCls.type === '32nd') && sameGrp && sameVoice && cand.startTick - grp[grp.length - 1].startTick <= beamGroupTicks) {
            grp.push(cand);
            bj++;
          } else break;
        }
        if (grp.length >= 2) {
          const items = grp.map((gn) => {
            const sp = spellMidiForKey(gn.pitchMidi + transOff, barKey, { explicitAccidental: gn.accidental, preferredSpelling: gn.preferredSpelling });
            const c = classifyDurationTicks(gn.durationTicks);
            return { gn, x: xForBarTick(gn.startTick), y: yForStep(sp.diatonicStep, staffTop + 36, ref), beams: c.type === '32nd' ? 3 : c.type === '16th' ? 2 : 1 };
          });
          const avgY = items.reduce((s, it) => s + it.y, 0) / items.length;
          const stemUp = grp[0].voice === 2 ? false : grp[0].voice === 1 && grp[0].voice !== undefined ? true : avgY >= staffTop + 18;
          const beamY = stemUp ? Math.min(...items.map((it) => it.y)) - 20 : Math.max(...items.map((it) => it.y)) + 20;
          items.forEach((it) => {
            beamedIds.add(it.gn.id);
            beamedStemDir.set(it.gn.id, stemUp);
            const sx = stemUp ? it.x + 4.2 : it.x - 4.2;
            parts.push(`<line x1="${sx}" y1="${it.y}" x2="${sx}" y2="${beamY}" stroke="${baseColor}" stroke-width="1.2" pointer-events="none" />`);
          });
          const f = items[0];
          const l = items[items.length - 1];
          const fx = stemUp ? f.x + 4.2 : f.x - 4.2;
          const lx = stemUp ? l.x + 4.2 : l.x - 4.2;
          parts.push(`<line x1="${fx}" y1="${beamY}" x2="${lx}" y2="${beamY}" stroke="${baseColor}" stroke-width="2.8" pointer-events="none" />`);
          const maxBeams = Math.max(...items.map((it) => it.beams));
          if (maxBeams >= 2) {
            const dy = stemUp ? 4.5 : -4.5;
            parts.push(`<line x1="${fx}" y1="${beamY + dy}" x2="${lx}" y2="${beamY + dy}" stroke="${baseColor}" stroke-width="2.2" pointer-events="none" />`);
          }
          if (maxBeams >= 3) {
            const dy2 = stemUp ? 8.5 : -8.5;
            parts.push(`<line x1="${fx}" y1="${beamY + dy2}" x2="${lx}" y2="${beamY + dy2}" stroke="${baseColor}" stroke-width="1.9" pointer-events="none" />`);
          }
          // Tuplet bracket
          if (grp.some((g) => g.tuplet)) {
            const ty = stemUp ? beamY - 6 : beamY + 12;
            const num = grp.find((g) => g.tuplet)?.tuplet?.actual ?? 3;
            parts.push(`<line x1="${fx}" y1="${ty}" x2="${lx}" y2="${ty}" stroke="#A6A196" stroke-width="0.9" pointer-events="none"/>`);
            parts.push(`<text x="${(fx + lx) / 2}" y="${ty - 2}" text-anchor="middle" font-family="IBM Plex Mono, monospace" font-size="8.5" font-weight="600" fill="#E8E4DA" pointer-events="none">${num}</text>`);
          }
          bi = bj;
          continue;
        }
      }
      bi++;
    }

    // Draw noteheads, accidentals, dots, flags, articulations, ornaments & lyrics
    barNotes.forEach((n) => {
      const x = xForBarTick(n.startTick);
      if (n.isRest) {
        const ink = isNoteSelected(n.id) ? '#5A9BD4' : '#B8B3A8';
        if (isNoteSelected(n.id)) parts.push(drawSelectionRing(x, staffTop + 18));
        parts.push(drawRestGlyph(x, staffTop, n.durationTicks, ink));
        renderedNotes.push({ id: n.id, trackKey: key, x, y: staffTop + 18 });
        parts.push(`<circle class="svg-note-hit" data-note-id="${n.id}" data-track-key="${key}" cx="${x}" cy="${staffTop + 18}" r="8.5" fill="transparent" />`);
        return;
      }

      const sp = spellMidiForKey(n.pitchMidi + transOff, barKey, {
        explicitAccidental: n.accidental,
        preferredSpelling: n.preferredSpelling,
        barAlterations: barAlts,
      });
      const y = yForStep(sp.diatonicStep, staffTop + 36, ref);
      renderedNotes.push({ id: n.id, trackKey: key, x, y });
      parts.push(drawLedgerLines(x, y, staffTop, staffTop + 36));

      const ink =
        key === 'melody'
          ? (() => {
              const c = classifyMelodyNote(n, state.chords, barKey, state.mentorOverlay);
              return c === 'chord' ? '#5A9BD4' : c === 'tension' ? '#E5A23A' : '#E8E4DA';
            })()
          : baseColor;
      const cls = classifyDurationTicks(n.durationTicks);
      const hollow = cls.type === 'whole' || cls.type === 'half';
      const oor = !isMidiInRange(n.pitchMidi, inst.range);

      if (isNoteSelected(n.id)) parts.push(drawSelectionRing(x, y));
      else if (state.mentorOverlay && oor) parts.push(drawOutOfRangeRing(x, y));
      else if (key === 'melody' && classifyMelodyNote(n, state.chords, barKey, state.mentorOverlay) === 'tension') {
        parts.push(`<circle cx="${x}" cy="${y}" r="6.8" fill="none" stroke="#E5A23A" stroke-width="1.2" stroke-dasharray="2 1.5" pointer-events="none" />`);
      }

      const acc = accidentalGlyph(sp.accidental);
      if (acc) {
        parts.push(`<text x="${x - (acc.length > 1 ? 15 : 11.5)}" y="${y + 4}" font-size="11.5" font-family="serif" fill="${ink}" pointer-events="none">${acc}</text>`);
      }

      if (n.ornament === 'grace') {
        parts.push(`<ellipse cx="${x - 8}" cy="${y + 3}" rx="2.7" ry="2" fill="${ink}" pointer-events="none"/><line x1="${x - 5.5}" y1="${y + 3}" x2="${x - 5.5}" y2="${y - 8}" stroke="${ink}" stroke-width="0.9" pointer-events="none"/><line x1="${x - 9}" y1="${y - 3}" x2="${x - 3}" y2="${y - 6}" stroke="${ink}" stroke-width="0.9" pointer-events="none"/>`);
      } else if (n.ornament) {
        parts.push(drawOrnament(x, staffTop, n.ornament, '#E5A23A'));
      }

      parts.push(`<ellipse cx="${x}" cy="${y}" rx="4.5" ry="3.2" transform="rotate(-18 ${x} ${y})" fill="${hollow ? '#17191C' : ink}" stroke="${ink}" stroke-width="1.35" pointer-events="none" />`);
      if (cls.dotted) {
        parts.push(`<circle cx="${x + 7.2}" cy="${y - 1}" r="1.45" fill="${ink}" pointer-events="none"/>`);
      }

      const up = beamedStemDir.has(n.id)
        ? beamedStemDir.get(n.id)!
        : n.voice === 2
        ? false
        : n.voice === 1
        ? true
        : y >= staffTop + 18;
      noteCoords.set(n.id, { x, y, pitchMidi: n.pitchMidi, startTick: n.startTick, endTick: n.startTick + n.durationTicks, stemUp: up });

      if (cls.type !== 'whole' && !beamedIds.has(n.id)) {
        const sx = up ? x + 4.2 : x - 4.2;
        const sy2 = up ? y - 20 : y + 20;
        parts.push(`<line x1="${sx}" y1="${y}" x2="${sx}" y2="${sy2}" stroke="${ink}" stroke-width="1.2" pointer-events="none" />`);
        if (cls.type === 'eighth' || cls.type === '16th' || cls.type === '32nd') {
          parts.push(`<path d="M${sx} ${sy2} q 6 ${up ? 4 : -4} 4 ${up ? 10 : -10}" fill="none" stroke="${ink}" stroke-width="1.3" pointer-events="none" />`);
          if (cls.type === '16th' || cls.type === '32nd') {
            const fy = sy2 + (up ? 4.5 : -4.5);
            parts.push(`<path d="M${sx} ${fy} q 6 ${up ? 4 : -4} 4 ${up ? 9 : -9}" fill="none" stroke="${ink}" stroke-width="1.2" pointer-events="none" />`);
          }
          if (cls.type === '32nd') {
            const fy2 = sy2 + (up ? 8.5 : -8.5);
            parts.push(`<path d="M${sx} ${fy2} q 6 ${up ? 4 : -4} 4 ${up ? 8 : -8}" fill="none" stroke="${ink}" stroke-width="1.1" pointer-events="none" />`);
          }
        }
      }

      if (n.tuplet && !beamedIds.has(n.id)) {
        parts.push(`<text x="${x}" y="${up ? y - 24 : y + 29}" text-anchor="middle" font-family="IBM Plex Mono, monospace" font-size="8" fill="#E8E4DA" pointer-events="none">${n.tuplet.actual}</text>`);
      }

      parts.push(drawArticulations(x, y, up, n.articulations, ink));

      if (showNoteNames) {
        const ly = up ? y + 12 : y - 8;
        parts.push(drawNoteLabel(x, ly, shortPitchLetter(n.pitchMidi + transOff, barKey, n.preferredSpelling), ink));
      }
      if (n.lyric) {
        parts.push(`<text x="${x}" y="${staffTop + 56}" text-anchor="middle" font-family="Newsreader, Georgia, serif" font-size="9.5" fill="#E8E4DA" pointer-events="none">${n.lyric}</text>`);
      }
      parts.push(`<circle class="svg-note-hit" data-note-id="${n.id}" data-track-key="${key}" cx="${x}" cy="${y}" r="8.5" fill="transparent" />`);
    });
  });

  // Draw Ties & Slurs smoothly across beats and barlines!
  const sortedAll = [...track.notes].filter((n) => !n.isRest).sort((a, b) => a.startTick - b.startTick);
  sortedAll.forEach((n) => {
    const c1 = noteCoords.get(n.id);
    if (!c1) return;
    if (n.tied) {
      const next = sortedAll.find((cand) => cand.id !== n.id && cand.pitchMidi === n.pitchMidi && cand.startTick >= n.startTick + n.durationTicks - 20);
      const c2 = next ? noteCoords.get(next.id) : null;
      const tx2 = c2 ? c2.x : Math.min(c1.x + 28, bars[bars.length - 1].x + bars[bars.length - 1].w - 4);
      const ty2 = c2 ? c2.y : c1.y;
      const dir = c1.stemUp ? 1 : -1;
      parts.push(`<path d="M${c1.x + 2} ${c1.y + dir * 4} Q ${(c1.x + tx2) / 2} ${Math.max(c1.y, ty2) + dir * 13} ${tx2 - 2} ${ty2 + dir * 4}" fill="none" stroke="#E8E4DA" stroke-width="1.4" pointer-events="none"/>`);
    }
    if (n.slurStart) {
      const endNote = sortedAll.find((cand) => cand.startTick > n.startTick && cand.slurEnd);
      const c2 = endNote ? noteCoords.get(endNote.id) : null;
      if (c2) {
        const dir = c1.stemUp ? -1 : 1;
        const arch = dir * 16;
        parts.push(`<path d="M${c1.x} ${c1.y + dir * 6} Q ${(c1.x + c2.x) / 2} ${(c1.y + c2.y) / 2 + arch} ${c2.x} ${c2.y + dir * 6}" fill="none" stroke="#7CC4FA" stroke-width="1.35" opacity="0.88" pointer-events="none"/>`);
      }
    }
  });

  // Draw Dynamics & Hairpins attached to this track (or 'all' on melody track)
  (state.dynamics ?? [])
    .filter((d) => d.trackKey === key || (d.trackKey === 'all' && key === 'melody'))
    .forEach((d) => {
      const bg = bars[d.bar];
      if (!bg) return;
      const dx = bg.x + 14 + ((d.beat * PPQ) / Math.max(1, bg.durTicks)) * Math.max(40, bg.w - 20);
      parts.push(`<text x="${dx}" y="${staffTop + 49}" font-family="Newsreader, Georgia, serif" font-style="italic" font-weight="700" font-size="11.5" fill="#E5A23A" pointer-events="none">${d.level}</text>`);
    });

  (state.hairpins ?? [])
    .filter((h) => h.trackKey === key || (h.trackKey === 'all' && key === 'melody'))
    .forEach((h) => {
      const b1 = bars[h.startBar];
      const b2 = bars[h.endBar];
      if (!b1 || !b2) return;
      const hx1 = b1.x + 12 + ((h.startBeat * PPQ) / Math.max(1, b1.durTicks)) * Math.max(40, b1.w - 20);
      const hx2 = b2.x + 12 + ((h.endBeat * PPQ) / Math.max(1, b2.durTicks)) * Math.max(40, b2.w - 20);
      const hy = staffTop + 47;
      if (h.type === 'crescendo') {
        parts.push(`<path d="M${hx1} ${hy} L${hx2} ${hy - 4.5} M${hx1} ${hy} L${hx2} ${hy + 4.5}" fill="none" stroke="#E5A23A" stroke-width="1.2" pointer-events="none"/>`);
      } else {
        parts.push(`<path d="M${hx1} ${hy - 4.5} L${hx2} ${hy} M${hx1} ${hy + 4.5} L${hx2} ${hy}" fill="none" stroke="#E5A23A" stroke-width="1.2" pointer-events="none"/>`);
      }
    });

  return parts.join('');
}

function drawRhythmStaffNotes(
  track: Track,
  staffTop: number,
  bars: BarGeometry[]
): string {
  if (!track.notes.length) {
    const midX = SCORE_LEFT + Math.min(360, bars.reduce((s, b) => s + b.w, 0) / 2);
    return `<text x="${midX}" y="${staffTop + 22}" text-anchor="middle" font-family="IBM Plex Sans, sans-serif" font-size="10.5" fill="#6F7480">Click here (or Drum Beats below) to add drum hits</text>`;
  }
  const offsetDelta = staffTop - 320;
  const parts: string[] = [];
  track.notes.forEach((n) => {
    const row = DRUM_ROWS.find((r) => r.midi === n.pitchMidi);
    if (!row) return;
    const x = xForTickInLayout(n.startTick, bars) + 6;
    const y = row.staffY + offsetDelta;
    renderedNotes.push({ id: n.id, trackKey: 'rhythm', x, y });
    if (isNoteSelected(n.id)) parts.push(drawSelectionRing(x, y));
    const ink = n.isGhostNote ? '#807C74' : '#E8E4DA';
    if (row.head === 'x') {
      parts.push(`<path d="M${x - 3} ${y - 3} L${x + 3} ${y + 3} M${x + 3} ${y - 3} L${x - 3} ${y + 3}" stroke="${ink}" stroke-width="1.3" pointer-events="none" />`);
    } else {
      parts.push(`<ellipse cx="${x}" cy="${y}" rx="3.8" ry="2.8" fill="${ink}" pointer-events="none" />`);
    }
    parts.push(`<line x1="${x + 3.4}" y1="${y}" x2="${x + 3.4}" y2="${y - 13}" stroke="${ink}" stroke-width="1" pointer-events="none" />`);
    parts.push(`<circle class="svg-note-hit" data-note-id="${n.id}" data-track-key="rhythm" cx="${x}" cy="${y}" r="7.5" fill="transparent" />`);
  });
  return parts.join('');
}

export function renderScoreSVG(): void {
  const svg = document.getElementById('score-svg');
  if (!(svg instanceof SVGSVGElement)) return;

  const { bars, totalBars, scoreW, viewW, viewH, tracks } = getLayout();

  svg.setAttribute('viewBox', `0 0 ${viewW} ${viewH}`);
  svg.style.width = `${viewW}px`;
  svg.style.height = `${viewH}px`;

  renderedNotes = [];
  const p: string[] = [];

  // Loop brace highlight band
  if (state.loopEnabled) {
    const lr = getLoopRange(state);
    const lb = bars[lr.startBar];
    const rb = bars[lr.endBar];
    if (lb && rb) {
      const lx = lb.x;
      const lw = rb.x + rb.w - lx;
      p.push(`<rect x="${lx}" y="2" width="${lw}" height="${viewH - 4}" fill="rgba(79,168,139,0.06)" />`);
      p.push(`<line x1="${lx}" y1="3" x2="${lx + lw}" y2="3" stroke="#4FA88B" stroke-width="2.5" />`);
    }
  }

  // Active bar subtle highlight
  const hlBar = state.activeBar >= 0 ? Math.min(totalBars - 1, state.activeBar) : Math.min(totalBars - 1, state.selectedChordBar);
  if (bars[hlBar]) {
    p.push(`<rect x="${bars[hlBar].x}" y="8" width="${bars[hlBar].w}" height="${viewH - 16}" fill="#23262C" opacity="0.58" />`);
  }

  p.push(`<rect id="svg-hover-lane" x="${SCORE_LEFT}" y="12" width="${scoreW}" height="90" fill="#FFFFFF" opacity="0" pointer-events="none" />`);

  // Bar headers: Bar #, Tempo, Voltas (1. / 2.), Navigation markers, Rehearsal/Expression text, Beat gridlines
  bars.forEach((bg) => {
    const b = bg.bar;
    const ts = getBarTimeSig(b, state);
    const beatTicks = getTimeSigBeatTicks(ts);
    p.push(`<text x="${bg.x + 5}" y="15" font-family="IBM Plex Mono, monospace" font-size="8.6" fill="#8C8880">${b + 1}</text>`);

    // Tempo change marking
    if (b === 0 || state.tempoChanges?.[b]) {
      const tc = state.tempoChanges?.[b];
      const lbl = tc?.ramp === 'rit' ? 'rit.' : tc?.ramp === 'accel' ? 'accel.' : (tc?.label ?? '');
      p.push(`<text x="${bg.x + 22}" y="15" font-family="Newsreader, Georgia, serif" font-size="9.5" font-style="italic" font-weight="600" fill="#E8E4DA">♩=${getBarTempo(b, state)}${lbl ? ' ' + lbl : ''}</text>`);
    }

    // Volta bracket (1st / 2nd ending)
    const volta = state.voltas?.[b];
    if (volta) {
      p.push(`<path d="M${bg.x + 2} 28 L${bg.x + 2} 20 L${bg.x + bg.w - 2} 20" fill="none" stroke="#E5A23A" stroke-width="1.3"/>`);
      p.push(`<text x="${bg.x + 6}" y="29" font-family="IBM Plex Mono, monospace" font-size="8.5" font-weight="700" fill="#E5A23A">${volta}.</text>`);
    }

    // Navigation markers (Segno, Coda, Fine, D.C., D.S.)
    const nav = state.navMarkers?.[b];
    if (nav) {
      const navText = nav === 'segno' ? '𝄋' : nav === 'coda' ? '𝄌' : nav === 'fine' ? 'Fine' : nav === 'dc-al-fine' ? 'D.C. al Fine' : 'D.S. al Coda';
      p.push(`<text x="${bg.x + bg.w - 6}" y="28" text-anchor="end" font-family="Newsreader, Georgia, serif" font-style="italic" font-weight="600" font-size="10.5" fill="#F0A943">${navText}</text>`);
    }

    // Beat gridlines adapted to bar meter
    for (let bt = beatTicks; bt < bg.durTicks; bt += beatTicks) {
      const bx = bg.x + (bt / bg.durTicks) * bg.w;
      p.push(`<line x1="${bx}" y1="24" x2="${bx}" y2="${viewH - 12}" stroke="#282B31" stroke-width="0.7" stroke-dasharray="2 3" />`);
    }
  });

  // Rehearsal & Expression text marks
  (state.textMarks ?? []).forEach((tm) => {
    const bg = bars[tm.bar];
    if (!bg) return;
    const tx = bg.x + 12 + ((tm.beat * PPQ) / Math.max(1, bg.durTicks)) * Math.max(40, bg.w - 20);
    if (tm.kind === 'rehearsal') {
      p.push(`<rect x="${tx - 5}" y="18" width="${Math.max(16, tm.text.length * 7 + 8)}" height="14" rx="2" fill="none" stroke="#5A9BD4" stroke-width="1.3"/>`);
      p.push(`<text x="${tx + 2}" y="28.5" font-family="IBM Plex Mono, monospace" font-size="9.5" font-weight="700" fill="#7CC4FA">${tm.text}</text>`);
    } else {
      p.push(`<text x="${tx}" y="29" font-family="Newsreader, Georgia, serif" font-style="italic" font-size="10" fill="#D8D4CA">${tm.text}</text>`);
    }
  });

  // Staff lines, clefs, key signatures & Bar-0 time signatures
  const bar0Ts = getBarTimeSig(0, state);
  const bar0Key = getBarKeyMode(0, state);
  tracks.forEach((t, idx) => {
    const top = staffTopForIndex(idx);
    const clef = getTrackClef(t);
    for (let i = 0; i < 5; i++) {
      const ly = top + i * LINE_GAP;
      p.push(`<line x1="8" y1="${ly}" x2="${SCORE_LEFT + scoreW}" y2="${ly}" stroke="#3F444E" stroke-width="0.85" />`);
    }
    p.push(drawClef(clef, 10, top));
    if (clef !== 'perc') p.push(drawKeySignature(bar0Key, clef === 'bass' ? 38 : 34, top, clef));
    p.push(drawTimeSignature(74, top, bar0Ts.numerator, bar0Ts.denominator));
  });

  // Barlines (Single / Double / Final / Repeat Start / Repeat End / Both) & mid-piece Meter / Key Changes
  const repStarts = new Set(state.repeatStarts ?? []);
  bars.forEach((bg) => {
    const b = bg.bar;
    const bl = state.barlines?.[b];
    const hasRepStart = repStarts.has(b) || bl === 'repeat-start';
    const tsChange = b > 0 && isTimeSigChangeBar(b, state);
    const kChange = b > 0 && isKeyChangeBar(b, state);
    const curTs = getBarTimeSig(b, state);
    const curKey = getBarKeyMode(b, state);

    tracks.forEach((t, idx) => {
      const top = staffTopForIndex(idx);
      const bot = top + 36;
      const clef = getTrackClef(t);

      // Left barline of Bar 0
      if (b === 0) p.push(`<line x1="${bg.x}" y1="${top}" x2="${bg.x}" y2="${bot}" stroke="#7A7F89" stroke-width="1"/>`);

      // Forward repeat dots on left side of bar
      if (hasRepStart) {
        p.push(`<line x1="${bg.x + 1}" y1="${top}" x2="${bg.x + 1}" y2="${bot}" stroke="#E8E4DA" stroke-width="2.6"/>`);
        p.push(`<line x1="${bg.x + 5}" y1="${top}" x2="${bg.x + 5}" y2="${bot}" stroke="#E8E4DA" stroke-width="1"/>`);
        p.push(`<circle cx="${bg.x + 9}" cy="${top + 13.5}" r="1.6" fill="#E8E4DA"/><circle cx="${bg.x + 9}" cy="${top + 22.5}" r="1.6" fill="#E8E4DA"/>`);
      }

      // Mid-piece key signature change
      if (kChange && clef !== 'perc') {
        p.push(drawKeySignature(curKey, bg.x + 4, top, clef));
      }

      // Mid-piece time signature change
      if (tsChange) {
        p.push(drawTimeSignature(bg.x + 12, top, curTs.numerator, curTs.denominator, true));
      }

      // Right barline
      const rx = bg.x + bg.w;
      if (bl === 'double') {
        p.push(`<line x1="${rx - 3}" y1="${top}" x2="${rx - 3}" y2="${bot}" stroke="#E8E4DA" stroke-width="1"/>`);
        p.push(`<line x1="${rx}" y1="${top}" x2="${rx}" y2="${bot}" stroke="#E8E4DA" stroke-width="1"/>`);
      } else if (bl === 'final' || (b === totalBars - 1 && !bl)) {
        p.push(`<line x1="${rx - 4}" y1="${top}" x2="${rx - 4}" y2="${bot}" stroke="#E8E4DA" stroke-width="1"/>`);
        p.push(`<line x1="${rx}" y1="${top}" x2="${rx}" y2="${bot}" stroke="#E8E4DA" stroke-width="2.8"/>`);
      } else if (bl === 'repeat-end' || bl === 'repeat-both') {
        p.push(`<circle cx="${rx - 9}" cy="${top + 13.5}" r="1.6" fill="#E8E4DA"/><circle cx="${rx - 9}" cy="${top + 22.5}" r="1.6" fill="#E8E4DA"/>`);
        p.push(`<line x1="${rx - 4}" y1="${top}" x2="${rx - 4}" y2="${bot}" stroke="#E8E4DA" stroke-width="1"/>`);
        p.push(`<line x1="${rx}" y1="${top}" x2="${rx}" y2="${bot}" stroke="#E8E4DA" stroke-width="2.8"/>`);
        if (bl === 'repeat-both') {
          p.push(`<circle cx="${rx + 5}" cy="${top + 13.5}" r="1.6" fill="#E8E4DA"/><circle cx="${rx + 5}" cy="${top + 22.5}" r="1.6" fill="#E8E4DA"/>`);
        }
      } else {
        p.push(`<line x1="${rx}" y1="${top}" x2="${rx}" y2="${bot}" stroke="#7A7F89" stroke-width="1"/>`);
      }
    });
  });

  tracks.forEach((t, idx) => {
    const top = staffTopForIndex(idx);
    if (t.role === 'rhythm') p.push(drawRhythmStaffNotes(t, top, bars));
    else p.push(drawPitchedStaffNotes(t, top, bars));
  });

  p.push(`<rect id="svg-marquee" x="0" y="0" width="0" height="0" fill="rgba(90,155,212,0.18)" stroke="#5A9BD4" stroke-width="1.2" opacity="0" pointer-events="none" />`);
  p.push(`<g id="svg-hover-ghost" opacity="0" pointer-events="none">
    <ellipse id="svg-ghost-head" cx="0" cy="0" rx="4.9" ry="3.5" fill="#4FA88B" opacity="0.58" />
    <line id="svg-ghost-line" x1="0" y1="8" x2="0" y2="${viewH - 8}" stroke="#5A9BD4" stroke-width="0.65" stroke-dasharray="2 2" opacity="0.4" />
  </g>`);
  p.push(`<line id="svg-playhead" x1="${SCORE_LEFT}" y1="6" x2="${SCORE_LEFT}" y2="${viewH - 6}" stroke="#E05A3A" stroke-width="1.8" opacity="0" />`);

  svg.innerHTML = p.join('');
}

export function updateScorePlayhead(progress01: number, visible: boolean): void {
  const el = document.getElementById('svg-playhead');
  if (!el) return;
  const { bars, totalTicks } = getLayout();
  el.setAttribute('opacity', visible ? '1' : '0');
  const x = xForTickInLayout(progress01 * totalTicks, bars);
  el.setAttribute('x1', String(x));
  el.setAttribute('x2', String(x));
}

function getSvgCoords(svg: SVGSVGElement, e: MouseEvent): { sx: number; sy: number } {
  const rect = svg.getBoundingClientRect();
  const { viewW, viewH } = getLayout();
  return {
    sx: ((e.clientX - rect.left) / rect.width) * viewW,
    sy: ((e.clientY - rect.top) / rect.height) * viewH,
  };
}

function findNoteById(id: string): { track: Track; trackKey: string; note: NoteEvent } | null {
  for (const track of getAllTracks(state)) {
    const note = track.notes.find((n) => n.id === id);
    if (note) return { track, trackKey: getTrackKey(track), note };
  }
  return null;
}

const DEFAULT_READOUT = 'Click empty: add · Alt+Click: chromatic · Drag note: move · Drag empty / Shift-click: multi-select · Double-click: delete';

export function bindScoreInteractions(onChange: () => void): void {
  const svgEl = document.getElementById('score-svg');
  if (!(svgEl instanceof SVGSVGElement)) return;
  const readout = document.getElementById('score-hover-readout');
  let isInteracting = false;

  svgEl.addEventListener('mousemove', (e) => {
    if (isInteracting) return;
    const ghost = document.getElementById('svg-hover-ghost');
    const head = document.getElementById('svg-ghost-head');
    const line = document.getElementById('svg-ghost-line');
    const laneBand = document.getElementById('svg-hover-lane');
    if (!ghost || !head || !line) return;

    const { bars, totalTicks, scoreW, tracks } = getLayout();
    const target = e.target as Element | null;
    const hitId = target?.getAttribute('data-note-id');
    const { sx, sy } = getSvgCoords(svgEl, e);

    if (hitId) {
      ghost.setAttribute('opacity', '0');
      const found = findNoteById(hitId);
      if (found && readout) {
        const bar = getBarAtTick(found.note.startTick, state);
        const barStart = getBarStartTick(bar, state);
        const barKey = getBarKeyMode(bar, state);
        const beat = ((found.note.startTick - barStart) / PPQ + 1).toFixed(1).replace(/\.0$/, '');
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
          if (!isMidiInRange(found.note.pitchMidi, inst.range)) {
            rangeWarn = ` [Out of ${inst.name} range ${formatRangeLabel(inst)}]`;
          }
        }
        readout.textContent = `${found.track.name} · ${pitchTxt} · Bar ${bar + 1}, Beat ${beat}${extra ? ` · ${extra}` : ''}${rangeWarn}`;
      }
      return;
    }

    if (sx < SCORE_LEFT || sx > SCORE_LEFT + scoreW || getPointerTool() === 'select') {
      ghost.setAttribute('opacity', '0');
      if (laneBand) laneBand.setAttribute('opacity', '0');
      if (readout) readout.textContent = DEFAULT_READOUT;
      return;
    }

    const staffIdx = Math.max(0, Math.min(tracks.length - 1, Math.floor((sy - 14) / ROW_STRIDE)));
    const track = tracks[staffIdx];
    const staffTop = staffTopForIndex(staffIdx);
    const rawTick = tickForXInLayout(sx, bars);
    const isRhythm = track.role === 'rhythm';
    const snap = isRhythm ? STEP_TICKS : Math.min(240, state.drawDuration);
    const tick = Math.max(0, Math.min(totalTicks - snap, Math.round(rawTick / snap) * snap));
    const bar = getBarAtTick(tick, state);
    const barKey = getBarKeyMode(bar, state);
    const barStart = getBarStartTick(bar, state);
    const beat = ((tick - barStart) / PPQ + 1).toFixed(1).replace(/\.0$/, '');

    if (laneBand) {
      laneBand.setAttribute('y', String(staffTop - 16));
      laneBand.setAttribute('height', String(ROW_STRIDE - 8));
      laneBand.setAttribute('opacity', '0.035');
    }

    const gx = xForTickInLayout(tick, bars) + (isRhythm ? 6 : 12);
    let gy = sy;
    let label = '';
    if (isRhythm) {
      const offsetDelta = staffTop - 320;
      const row = DRUM_ROWS.reduce((a, b) => (Math.abs(b.staffY + offsetDelta - sy) < Math.abs(a.staffY + offsetDelta - sy) ? b : a));
      gy = row.staffY + offsetDelta;
      label = `Drums · ${row.label} · Bar ${bar + 1}, Beat ${beat}`;
    } else if (state.entryRest) {
      gy = staffTop + 18;
      label = `${track.name} · REST · Bar ${bar + 1}, Beat ${beat}`;
    } else {
      const clef = getTrackClef(track);
      const minM = clef === 'bass' ? 28 : 45;
      const maxM = clef === 'bass' ? 60 : 88;
      const m = yToMidi(sy, staffTop, clef, barKey, minM, maxM, e.altKey || state.entryAccidental !== 'auto');
      gy = yForPitch(m, staffTop, clef, barKey);
      const accTxt = state.entryAccidental !== 'auto' ? ` (${state.entryAccidental})` : '';
      label = `${track.name} · ${midiToName(m, (SCALES[barKey] ?? SCALES['C Major']).preferFlats)}${accTxt} · Bar ${bar + 1}, Beat ${beat}`;
    }
    head.setAttribute('cx', String(gx));
    head.setAttribute('cy', String(gy));
    line.setAttribute('x1', String(gx));
    line.setAttribute('x2', String(gx));
    ghost.setAttribute('opacity', '1');
    if (readout) readout.textContent = label;
  });

  svgEl.addEventListener('mouseleave', () => {
    if (isInteracting) return;
    document.getElementById('svg-hover-ghost')?.setAttribute('opacity', '0');
    document.getElementById('svg-hover-lane')?.setAttribute('opacity', '0');
    if (readout) readout.textContent = DEFAULT_READOUT;
  });

  svgEl.addEventListener('dblclick', (e) => {
    const hitId = (e.target as Element | null)?.getAttribute('data-note-id');
    if (!hitId) return;
    e.preventDefault();
    deleteNotesByIds(new Set([hitId]));
    pruneSelection();
    markGuideStep('edit');
    onChange();
  });

  svgEl.addEventListener('mousedown', (e) => {
    if (e.button !== 0) return;
    audioEngine.ensureInit();
    const { bars, totalTicks, scoreW, tracks } = getLayout();
    const { sx: startX, sy: startY } = getSvgCoords(svgEl, e);
    const hitId = (e.target as Element | null)?.getAttribute('data-note-id');
    const addMod = e.shiftKey || e.ctrlKey || e.metaKey;

    if (hitId) {
      e.preventDefault();
      isInteracting = true;
      if (addMod) toggleSelection(hitId);
      else if (!isNoteSelected(hitId)) setSelection([hitId]);

      const anchor = findNoteById(hitId);
      const dragItems = [...selectedNoteIds]
        .map((id) => {
          const found = findNoteById(id);
          if (!found) return null;
          const bKey = getBarKeyMode(getBarAtTick(found.note.startTick, state), state);
          return {
            id,
            track: found.track,
            note: found.note,
            origTick: found.note.startTick,
            origMidi: found.note.pitchMidi,
            origStep: spellMidiForKey(found.note.pitchMidi, bKey, { explicitAccidental: found.note.accidental, preferredSpelling: found.note.preferredSpelling }).diatonicStep,
          };
        })
        .filter((x): x is NonNullable<typeof x> => Boolean(x));

      let dragged = false;
      let saved = false;
      let lastPreview = anchor ? anchor.note.pitchMidi : -1;
      renderScoreSVG();

      const onMove = (me: MouseEvent) => {
        const { sx: curX, sy: curY } = getSvgCoords(svgEl, me);
        if (!dragged && Math.hypot(curX - startX, curY - startY) > 4) {
          dragged = true;
          if (!saved) { saveSnapshot(); saved = true; }
          svgEl.style.cursor = 'grabbing';
        }
        if (!dragged) return;
        const tickSnap = me.shiftKey ? STEP_TICKS : Math.min(240, state.prSnapTicks);
        const startTickRef = tickForXInLayout(startX, bars);
        const curTickRef = tickForXInLayout(curX, bars);
        const dTicks = Math.round((curTickRef - startTickRef) / tickSnap) * tickSnap;
        const dSteps = Math.round((startY - curY) / STEP_PX);
        const dDrumRows = Math.round((startY - curY) / 11);

        dragItems.forEach((d) => {
          d.note.startTick = Math.max(0, Math.min(totalTicks - 60, d.origTick + dTicks));
          if (d.track.role === 'rhythm') {
            d.note.pitchMidi = getNextDrumMidi(d.origMidi, dDrumRows);
          } else if (!d.note.isRest) {
            const clef = getTrackClef(d.track);
            const bKey = getBarKeyMode(getBarAtTick(d.note.startTick, state), state);
            const minM = clef === 'bass' ? 24 : 45;
            const maxM = clef === 'bass' ? 60 : 88;
            if (me.altKey) {
              d.note.pitchMidi = Math.max(minM, Math.min(maxM, d.origMidi + dSteps));
            } else {
              d.note.pitchMidi = Math.max(minM, Math.min(maxM, diatonicStepToMidiInKey(d.origStep + dSteps, bKey)));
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
        svgEl.style.cursor = getPointerTool() === 'select' ? 'default' : 'crosshair';
        if (dragged) markGuideStep('edit');
        else if (anchor && !anchor.note.isRest && !addMod) {
          audioEngine.triggerTrackNote(anchor.track, anchor.note.pitchMidi, audioEngine.audioContext!.currentTime, 0.25, 0.8);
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
      const { sx: curX, sy: curY } = getSvgCoords(svgEl, me);
      if (!boxDragging && Math.hypot(curX - startX, curY - startY) > 5) {
        boxDragging = true;
        document.getElementById('svg-hover-ghost')?.setAttribute('opacity', '0');
      }
      if (!boxDragging) return;
      const x1 = Math.min(startX, curX);
      const y1 = Math.min(startY, curY);
      const x2 = Math.max(startX, curX);
      const y2 = Math.max(startY, curY);
      const nextIds = new Set(baseSelected);
      renderedNotes.forEach((rn) => {
        if (rn.x >= x1 && rn.x <= x2 && rn.y >= y1 && rn.y <= y2) nextIds.add(rn.id);
      });
      setSelection(nextIds);
      renderScoreSVG();
      const marq = document.getElementById('svg-marquee');
      if (marq) {
        marq.setAttribute('x', String(x1));
        marq.setAttribute('y', String(y1));
        marq.setAttribute('width', String(x2 - x1));
        marq.setAttribute('height', String(y2 - y1));
        marq.setAttribute('opacity', '1');
      }
    };

    const onUp = () => {
      window.removeEventListener('mousemove', onMove);
      window.removeEventListener('mouseup', onUp);
      isInteracting = false;
      if (boxDragging || getPointerTool() === 'select' || (selectedNoteIds.size > 0 && !addMod)) {
        if (!boxDragging) clearSelection();
        onChange();
        return;
      }
      if (startX < SCORE_LEFT || startX > SCORE_LEFT + scoreW) return;
      const staffIdx = Math.max(0, Math.min(tracks.length - 1, Math.floor((startY - 14) / ROW_STRIDE)));
      const track = tracks[staffIdx];
      const staffTop = staffTopForIndex(staffIdx);
      const rawTick = tickForXInLayout(startX, bars);
      const barIdx = getBarAtTick(rawTick, state);
      const barStart = getBarStartTick(barIdx, state);
      const barDur = getBarDurationTicks(barIdx, state);
      const barKey = getBarKeyMode(barIdx, state);
      state.selectedChordBar = barIdx;
      const effDur = getEffectiveEntryDuration(state.drawDuration, state.entryDotted, state.entryTriplet);

      saveSnapshot();
      if (track.role === 'rhythm') {
        const offsetDelta = staffTop - 320;
        const stepTick = Math.max(0, Math.min(totalTicks - STEP_TICKS, Math.round(rawTick / STEP_TICKS) * STEP_TICKS));
        const row = DRUM_ROWS.reduce((a, b) => (Math.abs(b.staffY + offsetDelta - startY) < Math.abs(a.staffY + offsetDelta - startY) ? b : a));
        track.notes.push({ id: uid(), pitchMidi: row.midi, startTick: stepTick, durationTicks: STEP_TICKS, velocity: 0.85, isGhostNote: false });
        audioEngine.triggerTrackNote(track, row.midi, audioEngine.audioContext!.currentTime, 0.2, 0.85);
      } else if (state.entryRest) {
        const snap = Math.min(240, effDur);
        const tick = Math.max(0, Math.min(totalTicks - 60, Math.round(rawTick / snap) * snap));
        track.notes.push({
          id: uid(),
          pitchMidi: 60,
          startTick: tick,
          durationTicks: Math.min(totalTicks - tick, effDur),
          velocity: 0,
          isRest: true,
          tuplet: state.entryTriplet ? { actual: 3, normal: 2 } : null,
          voice: state.entryVoice,
        });
      } else {
        const clef = getTrackClef(track);
        const minM = clef === 'bass' ? 28 : 45;
        const maxM = clef === 'bass' ? 60 : 88;
        let midi = yToMidi(startY, staffTop, clef, barKey, minM, maxM, e.altKey || state.entryAccidental !== 'auto');
        // Apply explicit accidental offset on placement
        if (state.entryAccidental === '#') midi = Math.min(108, midi + 1);
        else if (state.entryAccidental === '##') midi = Math.min(108, midi + 2);
        else if (state.entryAccidental === 'b') midi = Math.max(21, midi - 1);
        else if (state.entryAccidental === 'bb') midi = Math.max(21, midi - 2);

        const inst = getTrackInstrument(getTrackKey(track));
        const transOff = getScoreTranspositionOffset(inst, state.concertPitch);
        midi = Math.max(21, Math.min(108, midi - transOff));

        const key = getTrackKey(track);
        const isHarmony = key === 'harmony';
        const snap = isHarmony ? barDur : Math.min(240, effDur);
        const tick = isHarmony ? barStart : Math.max(0, Math.min(totalTicks - 60, Math.round(rawTick / snap) * snap));
        track.notes.push({
          id: uid(),
          pitchMidi: midi,
          startTick: tick,
          durationTicks: isHarmony ? barDur : Math.min(totalTicks - tick, effDur),
          velocity: isHarmony ? 0.68 : 0.85,
          accidental: state.entryAccidental !== 'auto' ? state.entryAccidental : undefined,
          preferredSpelling: state.entryAccidental === 'b' || state.entryAccidental === 'bb' ? 'flat' : state.entryAccidental === '#' || state.entryAccidental === '##' ? 'sharp' : undefined,
          tuplet: state.entryTriplet ? { actual: 3, normal: 2 } : null,
          voice: state.entryVoice,
          articulations: state.entryArticulation ? [state.entryArticulation] : undefined,
        });
        audioEngine.triggerTrackNote(track, midi, audioEngine.audioContext!.currentTime, 0.4, 0.82);
      }
      markGuideStep('edit');
      onChange();
    };
    window.addEventListener('mousemove', onMove);
    window.addEventListener('mouseup', onUp);
  });
}

export function getScoreTotalTicks(): number {
  return getSongTotalTicks(state);
}
