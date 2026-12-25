import { audioEngine } from '../audio/engine';
import { BAR_TICKS, DRUM_ROWS, SCALES, STEP_TICKS, TOTAL_BARS, TOTAL_TICKS } from '../core/constants';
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
import { deleteNotesByIds, saveSnapshot, state } from '../core/state';
import {
  classifyMelodyNote,
  diatonicStepToMidiInKey,
  midiToName,
  spellMidiForKey,
  uid,
} from '../core/theory';
import type { NoteEvent, TrackRole } from '../core/types';
import { markGuideStep } from '../ui/guide';

const VIEW_W = 920;
const VIEW_H = 400;
const SCORE_LEFT = 84;
const SCORE_W = 816;
const BAR_W = SCORE_W / TOTAL_BARS; // 204px

const STAFF_TOPS = {
  melody: 30,
  harmony: 126,
  bass: 222,
  rhythm: 320,
} as const;

const LINE_GAP = 9;
const STEP_PX = LINE_GAP / 2; // 4.5px per diatonic step

/** Reference diatonic step for bottom staff line */
const E4_STEP = 4 * 7 + 2; // 30 (Melody & Harmony bottom line)
const G2_STEP = 2 * 7 + 4; // 18 (Bass bottom line)

const NOTE_LABELS_KEY = 'cadencelab_note_labels_v1';
let showNoteNames = true;
try {
  const saved = localStorage.getItem(NOTE_LABELS_KEY);
  if (saved === 'false') showNoteNames = false;
} catch {
  // Ignore storage errors
}

export function getShowNoteNames(): boolean {
  return showNoteNames;
}

export function toggleNoteNames(): boolean {
  showNoteNames = !showNoteNames;
  try {
    localStorage.setItem(NOTE_LABELS_KEY, String(showNoteNames));
  } catch {
    // Ignore storage errors
  }
  renderScoreSVG();
  return showNoteNames;
}

const yForStep = (step: number, botY: number, refStep: number): number => botY - (step - refStep) * STEP_PX;
const yMel = (m: number): number => yForStep(spellMidiForKey(m, state.keyMode).diatonicStep, STAFF_TOPS.melody + 36, E4_STEP);
const yHarm = (m: number): number => yForStep(spellMidiForKey(m, state.keyMode).diatonicStep, STAFF_TOPS.harmony + 36, E4_STEP);
const yBass = (m: number): number => yForStep(spellMidiForKey(m, state.keyMode).diatonicStep, STAFF_TOPS.bass + 36, G2_STEP);

const xForTick = (tick: number): number => SCORE_LEFT + (tick / TOTAL_TICKS) * SCORE_W;

function yToDiatonicStep(y: number, botY: number, refStep: number): number {
  return refStep + Math.round((botY - y) / STEP_PX);
}

function yToMidiInKey(y: number, botY: number, refStep: number, minM: number, maxM: number): number {
  const step = yToDiatonicStep(y, botY, refStep);
  const midi = diatonicStepToMidiInKey(step, state.keyMode);
  return Math.max(minM, Math.min(maxM, midi));
}

function shortPitchLetter(midi: number): string {
  const scale = SCALES[state.keyMode] ?? SCALES['C Major'];
  return midiToName(midi, scale.preferFlats).replace(/-?\d+$/, '').replace('#', '♯').replace('b', '♭');
}

function drawTrebleClef(x: number, top: number): string {
  const s = 0.84;
  const ty = top - 8;
  return `<g transform="translate(${x},${ty}) scale(${s})" fill="none" stroke="#E8E4DA" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round">
    <path d="M13 54 C10 58 4 56 5 51 C6 46 13 46 14 52 C14 55 12 58 9 58"/>
    <path d="M12 53 L14 6 C14 1 19 2 18 10 C17 19 5 26 5 35 C5 44 12 48 18 45 C23 42 23 35 18 32 C13 30 9 34 10 38 C11 41 14 42 16 40"/>
  </g>`;
}

function drawBassClef(x: number, top: number): string {
  return `<g transform="translate(${x},${top})" fill="#E8E4DA">
    <circle cx="8" cy="10" r="2.8"/>
    <path d="M6.5 9.5 C10 1 22 4 21 15 C20 24 12 30 4 33" fill="none" stroke="#E8E4DA" stroke-width="2.6" stroke-linecap="round"/>
    <circle cx="25" cy="7.5" r="1.7"/>
    <circle cx="25" cy="15.5" r="1.7"/>
  </g>`;
}

function drawPercClef(x: number, top: number): string {
  return `<g transform="translate(${x},${top})" fill="#E8E4DA">
    <rect x="6" y="9" width="4.5" height="18" rx="0.5"/>
    <rect x="13.5" y="9" width="4.5" height="18" rx="0.5"/>
  </g>`;
}

function drawKeySignature(keyMode: string, xStart: number, top: number, clef: 'treble' | 'bass'): string {
  const scale = SCALES[keyMode] ?? SCALES['C Major'];
  if (!scale.fifths) return '';

  const sharpPosTreble = [0, 3, -1, 2, 5, 1, 4];
  const flatPosTreble = [4, 1, 5, 2, 6, 3, 7];
  const sharpPosBass = [2, 5, 1, 4, 7, 3, 6];
  const flatPosBass = [6, 3, 7, 4, 8, 5, 9];

  const isSharp = scale.fifths > 0;
  const count = Math.abs(scale.fifths);
  const positions = clef === 'treble'
    ? (isSharp ? sharpPosTreble : flatPosTreble)
    : (isSharp ? sharpPosBass : flatPosBass);

  const sym = isSharp ? '♯' : '♭';
  let out = '';
  for (let i = 0; i < count; i++) {
    const py = top + positions[i] * STEP_PX + 3.5;
    out += `<text x="${xStart + i * 7}" y="${py}" font-size="13" font-family="serif" fill="#E8E4DA">${sym}</text>`;
  }
  return out;
}

function drawTimeSignature(x: number, top: number): string {
  return `<g font-family="Newsreader, Georgia, serif" font-weight="600" font-size="17" fill="#E8E4DA" text-anchor="middle">
    <text x="${x}" y="${top + 15.5}">4</text>
    <text x="${x}" y="${top + 33.5}">4</text>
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

function accidentalGlyph(acc: '' | '#' | 'b' | 'n'): string {
  if (acc === '#') return '♯';
  if (acc === 'b') return '♭';
  if (acc === 'n') return '♮';
  return '';
}

function drawNoteLabel(x: number, y: number, text: string, color: string): string {
  return `<text x="${x}" y="${y}" text-anchor="middle" font-family="IBM Plex Mono, monospace" font-size="8.2" font-weight="600" fill="${color}" pointer-events="none" style="paint-order:stroke;stroke:#17191C;stroke-width:3px;stroke-linejoin:round;">${text}</text>`;
}

function drawSelectionRing(x: number, y: number): string {
  return `<circle cx="${x}" cy="${y}" r="8.2" fill="rgba(90,155,212,0.2)" stroke="#5A9BD4" stroke-width="2" pointer-events="none" />
          <circle cx="${x}" cy="${y}" r="6.4" fill="none" stroke="#FCFBF7" stroke-width="1" pointer-events="none" />`;
}

/** Track rendered SVG coordinates of every note for accurate marquee box selection */
interface RenderedNotePos {
  id: string;
  role: TrackRole;
  x: number;
  y: number;
}
let renderedNotes: RenderedNotePos[] = [];

function drawMelodyWithBeams(): string {
  const parts: string[] = [];
  const notes = [...state.tracks.melody.notes].sort((a, b) => a.startTick - b.startTick);
  if (!notes.length) {
    return `<text x="${SCORE_LEFT + SCORE_W / 2}" y="${STAFF_TOPS.melody + 22}" text-anchor="middle" font-family="IBM Plex Sans, sans-serif" font-size="11" fill="#6F7480">Click anywhere in this row to draw melody notes</text>`;
  }

  const beamedIds = new Set<string>();
  const beamedStemDir = new Map<string, boolean>();

  const groups: NoteEvent[][] = [];
  let i = 0;
  while (i < notes.length) {
    const n = notes[i];
    if (n.durationTicks <= 240) {
      const beatIdx = Math.floor(n.startTick / 480);
      const grp = [n];
      let j = i + 1;
      while (j < notes.length && notes[j].durationTicks <= 240 && Math.floor(notes[j].startTick / 480) === beatIdx && notes[j].startTick - grp[grp.length - 1].startTick <= 240) {
        grp.push(notes[j]);
        j++;
      }
      if (grp.length >= 2) {
        groups.push(grp);
        grp.forEach((gn) => beamedIds.add(gn.id));
        i = j;
        continue;
      }
    }
    i++;
  }

  groups.forEach((grp) => {
    const coords = grp.map((n) => {
      const x = xForTick(n.startTick) + 10;
      const y = yMel(n.pitchMidi);
      const cls = classifyMelodyNote(n, state.chords, state.keyMode, state.mentorOverlay);
      const ink = cls === 'chord' ? '#5A9BD4' : cls === 'tension' ? '#E5A23A' : '#E8E4DA';
      return { n, x, y, ink };
    });
    const avgY = coords.reduce((sum, c) => sum + c.y, 0) / coords.length;
    const stemUp = avgY >= STAFF_TOPS.melody + 18;
    const first = coords[0];
    const last = coords[coords.length - 1];
    const beamY = stemUp ? Math.min(...coords.map((c) => c.y)) - 22 : Math.max(...coords.map((c) => c.y)) + 22;

    coords.forEach((c) => {
      beamedStemDir.set(c.n.id, stemUp);
      const sx = stemUp ? c.x + 4.2 : c.x - 4.2;
      parts.push(`<line x1="${sx}" y1="${c.y}" x2="${sx}" y2="${beamY}" stroke="${c.ink}" stroke-width="1.2" pointer-events="none" />`);
    });
    const bx1 = stemUp ? first.x + 4.2 : first.x - 4.2;
    const bx2 = stemUp ? last.x + 4.2 : last.x - 4.2;
    parts.push(`<line x1="${bx1}" y1="${beamY}" x2="${bx2}" y2="${beamY}" stroke="#E8E4DA" stroke-width="3.2" stroke-linecap="butt" pointer-events="none" />`);
  });

  notes.forEach((n) => {
    const x = xForTick(n.startTick) + 10;
    const spelled = spellMidiForKey(n.pitchMidi, state.keyMode);
    const y = yMel(n.pitchMidi);
    renderedNotes.push({ id: n.id, role: 'melody', x, y });

    parts.push(drawLedgerLines(x, y, STAFF_TOPS.melody, STAFF_TOPS.melody + 36));
    const cls = classifyMelodyNote(n, state.chords, state.keyMode, state.mentorOverlay);
    const ink = cls === 'chord' ? '#5A9BD4' : cls === 'tension' ? '#E5A23A' : '#E8E4DA';
    const hollow = n.durationTicks >= 960;

    if (isNoteSelected(n.id)) {
      parts.push(drawSelectionRing(x, y));
    } else if (cls === 'tension') {
      parts.push(`<circle cx="${x}" cy="${y}" r="6.8" fill="none" stroke="#E5A23A" stroke-width="1.2" stroke-dasharray="2 1.5" pointer-events="none" />`);
    }
    if (spelled.accidental) {
      parts.push(`<text x="${x - 12.5}" y="${y + 4}" font-size="12" font-family="serif" fill="${ink}" pointer-events="none">${accidentalGlyph(spelled.accidental)}</text>`);
    }
    parts.push(
      `<ellipse cx="${x}" cy="${y}" rx="4.7" ry="3.35" transform="rotate(-18 ${x} ${y})" fill="${hollow ? '#17191C' : ink}" stroke="${ink}" stroke-width="1.4" pointer-events="none" />`
    );

    const up = beamedStemDir.has(n.id) ? beamedStemDir.get(n.id)! : y >= STAFF_TOPS.melody + 18;
    if (n.durationTicks < 1920 && !beamedIds.has(n.id)) {
      const sx = up ? x + 4.2 : x - 4.2;
      const sy2 = up ? y - 22 : y + 22;
      parts.push(`<line x1="${sx}" y1="${y}" x2="${sx}" y2="${sy2}" stroke="${ink}" stroke-width="1.2" pointer-events="none" />`);
      if (n.durationTicks <= 240) {
        const flagPath = up
          ? `M${sx} ${sy2} q 6 4 4 10`
          : `M${sx} ${sy2} q 6 -4 4 -10`;
        parts.push(`<path d="${flagPath}" fill="none" stroke="${ink}" stroke-width="1.35" pointer-events="none" />`);
      }
    }

    if (showNoteNames) {
      const ly = up ? y + 12.5 : y - 8;
      const safeLy = ly < 22 ? y + 13 : ly;
      const safeLx = ly < 22 ? x - 11 : x;
      parts.push(drawNoteLabel(safeLx, safeLy, shortPitchLetter(n.pitchMidi), ink));
    }

    // Generous invisible hit circle for easy grab & click
    parts.push(`<circle class="svg-note-hit" data-note-id="${n.id}" data-note-role="melody" cx="${x}" cy="${y}" r="8.5" fill="transparent" />`);
  });

  return parts.join('');
}

function drawHarmonyNotes(): string {
  if (!state.tracks.harmony.notes.length) {
    return `<text x="${SCORE_LEFT + SCORE_W / 2}" y="${STAFF_TOPS.harmony + 22}" text-anchor="middle" font-family="IBM Plex Sans, sans-serif" font-size="11" fill="#6F7480">Click here to add chord notes (or edit chords on the right)</text>`;
  }

  const parts: string[] = [];
  const byTick = new Map<number, NoteEvent[]>();
  state.tracks.harmony.notes.forEach((n) => {
    const bucket = byTick.get(n.startTick) ?? [];
    bucket.push(n);
    byTick.set(n.startTick, bucket);
  });

  byTick.forEach((group, tick) => {
    const sorted = [...group].sort((a, b) => a.pitchMidi - b.pitchMidi);
    const baseX = xForTick(tick) + 14;
    let prevStep = -999;
    let prevShifted = false;

    sorted.forEach((n) => {
      const spelled = spellMidiForKey(n.pitchMidi, state.keyMode);
      const isSecond = spelled.diatonicStep - prevStep === 1;
      const shifted = isSecond && !prevShifted;
      const x = shifted ? baseX + 8.5 : baseX;
      const y = yHarm(n.pitchMidi);
      renderedNotes.push({ id: n.id, role: 'harmony', x, y });

      parts.push(drawLedgerLines(x, y, STAFF_TOPS.harmony, STAFF_TOPS.harmony + 36));
      if (isNoteSelected(n.id)) {
        parts.push(drawSelectionRing(x, y));
      }
      if (spelled.accidental) {
        parts.push(`<text x="${baseX - 12.5}" y="${y + 4}" font-size="11.5" font-family="serif" fill="#E5A23A" pointer-events="none">${accidentalGlyph(spelled.accidental)}</text>`);
      }
      const hollow = n.durationTicks >= 960;
      parts.push(
        `<ellipse cx="${x}" cy="${y}" rx="4.6" ry="3.3" transform="rotate(-18 ${x} ${y})" fill="${hollow ? '#17191C' : '#E5A23A'}" stroke="#E5A23A" stroke-width="1.35" pointer-events="none" />`
      );
      parts.push(`<circle class="svg-note-hit" data-note-id="${n.id}" data-note-role="harmony" cx="${x}" cy="${y}" r="8" fill="transparent" />`);

      prevStep = spelled.diatonicStep;
      prevShifted = shifted;
    });

    if (showNoteNames) {
      const labelText = sorted.map((n) => shortPitchLetter(n.pitchMidi)).join(' · ');
      parts.push(
        `<text x="${baseX + 20}" y="${STAFF_TOPS.harmony + 21}" font-family="IBM Plex Mono, monospace" font-size="8.6" fill="#C9A25B" opacity="0.9" pointer-events="none">${labelText}</text>`
      );
    }
  });

  return parts.join('');
}

function drawBassNotes(): string {
  if (!state.tracks.bass.notes.length) {
    return `<text x="${SCORE_LEFT + SCORE_W / 2}" y="${STAFF_TOPS.bass + 22}" text-anchor="middle" font-family="IBM Plex Sans, sans-serif" font-size="11" fill="#6F7480">Click anywhere in this row to add bass notes</text>`;
  }

  const parts: string[] = [];
  state.tracks.bass.notes.forEach((n) => {
    const x = xForTick(n.startTick) + 10;
    const spelled = spellMidiForKey(n.pitchMidi, state.keyMode);
    const y = yBass(n.pitchMidi);
    renderedNotes.push({ id: n.id, role: 'bass', x, y });

    parts.push(drawLedgerLines(x, y, STAFF_TOPS.bass, STAFF_TOPS.bass + 36));
    if (isNoteSelected(n.id)) {
      parts.push(drawSelectionRing(x, y));
    }
    if (spelled.accidental) {
      parts.push(`<text x="${x - 12.5}" y="${y + 4}" font-size="11.5" font-family="serif" fill="#4FA88B" pointer-events="none">${accidentalGlyph(spelled.accidental)}</text>`);
    }
    const hollow = n.durationTicks >= 960;
    parts.push(
      `<ellipse cx="${x}" cy="${y}" rx="4.6" ry="3.3" transform="rotate(-18 ${x} ${y})" fill="${hollow ? '#17191C' : '#4FA88B'}" stroke="#4FA88B" stroke-width="1.4" pointer-events="none" />`
    );
    if (n.durationTicks < 1920) {
      parts.push(`<line x1="${x + 4.2}" y1="${y}" x2="${x + 4.2}" y2="${y - 21}" stroke="#4FA88B" stroke-width="1.2" pointer-events="none" />`);
      if (n.durationTicks <= 240) {
        parts.push(`<path d="M${x + 4.2} ${y - 21} q 6 4 4 10" fill="none" stroke="#4FA88B" stroke-width="1.3" pointer-events="none" />`);
      }
    }
    if (showNoteNames) {
      parts.push(drawNoteLabel(x, y + 12.5, shortPitchLetter(n.pitchMidi), '#71C7A9'));
    }
    parts.push(`<circle class="svg-note-hit" data-note-id="${n.id}" data-note-role="bass" cx="${x}" cy="${y}" r="8.5" fill="transparent" />`);
  });
  return parts.join('');
}

function drawRhythmNotes(): string {
  if (!state.tracks.rhythm.notes.length) {
    return `<text x="${SCORE_LEFT + SCORE_W / 2}" y="${STAFF_TOPS.rhythm + 22}" text-anchor="middle" font-family="IBM Plex Sans, sans-serif" font-size="11" fill="#6F7480">Click here (or use Drum Beats below) to add drum hits</text>`;
  }

  const parts: string[] = [];
  state.tracks.rhythm.notes.forEach((n) => {
    const row = DRUM_ROWS.find((r) => r.midi === n.pitchMidi);
    if (!row) return;
    const x = xForTick(n.startTick) + 6;
    const y = row.staffY;
    renderedNotes.push({ id: n.id, role: 'rhythm', x, y });

    if (isNoteSelected(n.id)) {
      parts.push(drawSelectionRing(x, y));
    }
    const ink = n.isGhostNote ? '#807C74' : '#E8E4DA';
    if (row.head === 'x') {
      parts.push(`<path d="M${x - 3} ${y - 3} L${x + 3} ${y + 3} M${x + 3} ${y - 3} L${x - 3} ${y + 3}" stroke="${ink}" stroke-width="1.3" pointer-events="none" />`);
    } else {
      parts.push(`<ellipse cx="${x}" cy="${y}" rx="3.8" ry="2.8" fill="${ink}" pointer-events="none" />`);
    }
    if (n.isGhostNote) {
      parts.push(`<text x="${x - 7.5}" y="${y + 3}" font-size="9" fill="#807C74" pointer-events="none">(</text><text x="${x + 4.2}" y="${y + 3}" font-size="9" fill="#807C74" pointer-events="none">)</text>`);
    }
    parts.push(`<line x1="${x + 3.4}" y1="${y}" x2="${x + 3.4}" y2="${y - 14}" stroke="${ink}" stroke-width="1" pointer-events="none" />`);
    parts.push(`<circle class="svg-note-hit" data-note-id="${n.id}" data-note-role="rhythm" cx="${x}" cy="${y}" r="7.5" fill="transparent" />`);
  });
  return parts.join('');
}

export function renderScoreSVG(): void {
  const svg = document.getElementById('score-svg');
  if (!svg) return;

  renderedNotes = [];
  const p: string[] = [];

  // Active bar subtle highlight
  const hlBar = state.activeBar >= 0 ? state.activeBar : state.selectedChordBar;
  p.push(`<rect x="${SCORE_LEFT + hlBar * BAR_W}" y="8" width="${BAR_W}" height="384" fill="#23262C" opacity="0.65" />`);

  // Subtle hover lane highlight band
  p.push(`<rect id="svg-hover-lane" x="${SCORE_LEFT}" y="12" width="${SCORE_W}" height="90" fill="#FFFFFF" opacity="0" pointer-events="none" />`);

  // Measure numbers positioned cleanly above the melody staff
  for (let b = 0; b < TOTAL_BARS; b++) {
    p.push(
      `<text x="${SCORE_LEFT + b * BAR_W + 5}" y="12" font-family="IBM Plex Mono, monospace" font-size="8.8" fill="#8C8880">Bar ${b + 1}</text>`
    );
  }

  // Beat gridlines
  for (let beat = 1; beat < 16; beat++) {
    if (beat % 4 === 0) continue;
    const bx = SCORE_LEFT + (beat / 16) * SCORE_W;
    p.push(`<line x1="${bx}" y1="22" x2="${bx}" y2="372" stroke="#282B31" stroke-width="0.75" stroke-dasharray="2 3" />`);
  }

  // 4 Staff lines + Vector Clefs + Key Signatures + Time Signatures
  const staves: Array<{ top: number; clef: 'treble' | 'bass' | 'perc' }> = [
    { top: STAFF_TOPS.melody, clef: 'treble' },
    { top: STAFF_TOPS.harmony, clef: 'treble' },
    { top: STAFF_TOPS.bass, clef: 'bass' },
    { top: STAFF_TOPS.rhythm, clef: 'perc' },
  ];

  staves.forEach((st) => {
    for (let i = 0; i < 5; i++) {
      const ly = st.top + i * LINE_GAP;
      p.push(`<line x1="10" y1="${ly}" x2="${SCORE_LEFT + SCORE_W}" y2="${ly}" stroke="#3F444E" stroke-width="0.85" />`);
    }
    if (st.clef === 'treble') {
      p.push(drawTrebleClef(12, st.top));
      p.push(drawKeySignature(state.keyMode, 36, st.top, 'treble'));
      p.push(drawTimeSignature(62, st.top));
    } else if (st.clef === 'bass') {
      p.push(drawBassClef(12, st.top));
      p.push(drawKeySignature(state.keyMode, 40, st.top, 'bass'));
      p.push(drawTimeSignature(62, st.top));
    } else {
      p.push(drawPercClef(14, st.top));
      p.push(drawTimeSignature(62, st.top));
    }
  });

  // Measure barlines
  for (let b = 0; b <= TOTAL_BARS; b++) {
    const x = SCORE_LEFT + b * BAR_W;
    const sw = b === TOTAL_BARS ? 2.2 : 1;
    staves.forEach((st) => {
      p.push(`<line x1="${x}" y1="${st.top}" x2="${x}" y2="${st.top + 36}" stroke="#7A7F89" stroke-width="${sw}" />`);
    });
  }

  // Note layers
  p.push(drawMelodyWithBeams());
  p.push(drawHarmonyNotes());
  p.push(drawBassNotes());
  p.push(drawRhythmNotes());

  // Marquee selection box
  p.push(`<rect id="svg-marquee" x="0" y="0" width="0" height="0" fill="rgba(90,155,212,0.18)" stroke="#5A9BD4" stroke-width="1.2" opacity="0" pointer-events="none" />`);

  // Hover ghost indicator
  p.push(`<g id="svg-hover-ghost" opacity="0" pointer-events="none">
    <ellipse id="svg-ghost-head" cx="0" cy="0" rx="4.9" ry="3.5" fill="#4FA88B" opacity="0.58" />
    <line id="svg-ghost-line" x1="0" y1="8" x2="0" y2="392" stroke="#5A9BD4" stroke-width="0.65" stroke-dasharray="2 2" opacity="0.4" />
  </g>`);

  // Vermilion Playhead
  p.push(`<line id="svg-playhead" x1="${SCORE_LEFT}" y1="8" x2="${SCORE_LEFT}" y2="392" stroke="#E05A3A" stroke-width="1.8" opacity="0" />`);

  svg.innerHTML = p.join('');
}

export function updateScorePlayhead(progress01: number, visible: boolean): void {
  const el = document.getElementById('svg-playhead');
  if (!el) return;
  el.setAttribute('opacity', visible ? '1' : '0');
  const x = SCORE_LEFT + progress01 * SCORE_W;
  el.setAttribute('x1', String(x));
  el.setAttribute('x2', String(x));
}

function getSvgCoords(svg: SVGSVGElement, e: MouseEvent): { sx: number; sy: number } {
  const rect = svg.getBoundingClientRect();
  return {
    sx: ((e.clientX - rect.left) / rect.width) * VIEW_W,
    sy: ((e.clientY - rect.top) / rect.height) * VIEW_H,
  };
}

const DEFAULT_READOUT = 'Click empty: add · Drag note: move on scale · Drag empty / Shift-click: select many · Double-click: delete';

function findNoteById(id: string): { role: TrackRole; note: NoteEvent } | null {
  for (const role of ['melody', 'harmony', 'bass', 'rhythm'] as TrackRole[]) {
    const note = state.tracks[role].notes.find((n) => n.id === id);
    if (note) return { role, note };
  }
  return null;
}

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

    const target = e.target as Element | null;
    const hitId = target?.getAttribute('data-note-id');
    const { sx, sy } = getSvgCoords(svgEl, e);
    const scale = SCALES[state.keyMode] ?? SCALES['C Major'];

    if (hitId) {
      ghost.setAttribute('opacity', '0');
      const found = findNoteById(hitId);
      if (found && readout) {
        const bar = Math.floor(found.note.startTick / BAR_TICKS) + 1;
        const beat = ((found.note.startTick % BAR_TICKS) / 480 + 1).toFixed(1).replace(/\.0$/, '');
        const pitchTxt =
          found.role === 'rhythm'
            ? (DRUM_ROWS.find((r) => r.midi === found.note.pitchMidi)?.label ?? 'Drum')
            : midiToName(found.note.pitchMidi, scale.preferFlats);
        const roleLabel = found.role.charAt(0).toUpperCase() + found.role.slice(1);
        readout.textContent = `${roleLabel} · ${pitchTxt} · Bar ${bar}, Beat ${beat} — Drag to move · Shift-click to multi-select · Double-click to delete`;
      }
      return;
    }

    if (sx < SCORE_LEFT || sx > SCORE_LEFT + SCORE_W) {
      ghost.setAttribute('opacity', '0');
      if (laneBand) laneBand.setAttribute('opacity', '0');
      if (readout) readout.textContent = DEFAULT_READOUT;
      return;
    }

    if (getPointerTool() === 'select') {
      ghost.setAttribute('opacity', '0');
      if (readout) readout.textContent = 'Select tool: drag a box across notes to select multiple · Switch to Draw to add notes';
      svgEl.style.cursor = 'default';
      return;
    }
    svgEl.style.cursor = 'crosshair';

    const rawTick = ((sx - SCORE_LEFT) / SCORE_W) * TOTAL_TICKS;
    const isRhythm = sy >= 295;
    const snap = isRhythm ? STEP_TICKS : 240;
    const tick = Math.max(0, Math.min(TOTAL_TICKS - snap, Math.round(rawTick / snap) * snap));
    const barIdx = Math.min(TOTAL_BARS - 1, Math.max(0, Math.floor(rawTick / BAR_TICKS)));
    const bar = barIdx + 1;
    const beat = ((tick % BAR_TICKS) / 480 + 1).toFixed(1).replace(/\.0$/, '');

    let gx = xForTick(tick) + (isRhythm ? 6 : 10);
    let gy = sy;
    let label = '';

    if (sy < 105) {
      if (laneBand) { laneBand.setAttribute('y', '12'); laneBand.setAttribute('height', '88'); laneBand.setAttribute('opacity', '0.035'); }
      const m = yToMidiInKey(sy, STAFF_TOPS.melody + 36, E4_STEP, 57, 83);
      gy = yMel(m);
      const cls = classifyMelodyNote({ id: 'h', pitchMidi: m, startTick: tick, durationTicks: 480, velocity: 0.8 }, state.chords, state.keyMode, true);
      const hint = cls === 'chord' ? 'matches chord' : cls === 'tension' ? 'bold/outside' : 'in key';
      label = `Melody · ${midiToName(m, scale.preferFlats)} (${hint}) · Bar ${bar}, Beat ${beat} — Click to add · Drag to box-select`;
    } else if (sy < 195) {
      if (laneBand) { laneBand.setAttribute('y', '104'); laneBand.setAttribute('height', '90'); laneBand.setAttribute('opacity', '0.035'); }
      const m = yToMidiInKey(sy, STAFF_TOPS.harmony + 36, E4_STEP, 48, 76);
      gx = xForTick(tick) + 14;
      gy = yHarm(m);
      label = `Harmony · ${midiToName(m, scale.preferFlats)} · Bar ${bar} — Click to add chord note · Drag to box-select`;
    } else if (sy < 295) {
      if (laneBand) { laneBand.setAttribute('y', '198'); laneBand.setAttribute('height', '94'); laneBand.setAttribute('opacity', '0.035'); }
      const m = yToMidiInKey(sy, STAFF_TOPS.bass + 36, G2_STEP, 33, 57);
      gy = yBass(m);
      label = `Bass · ${midiToName(m, scale.preferFlats)} · Bar ${bar}, Beat ${beat} — Click to add · Drag to box-select`;
    } else {
      if (laneBand) { laneBand.setAttribute('y', '298'); laneBand.setAttribute('height', '86'); laneBand.setAttribute('opacity', '0.035'); }
      const row = DRUM_ROWS.reduce((a, b) => (Math.abs(b.staffY - sy) < Math.abs(a.staffY - sy) ? b : a));
      gy = row.staffY;
      label = `Drums · ${row.label} · Bar ${bar}, Beat ${beat} — Click to add hit · Drag to box-select`;
    }

    head.setAttribute('cx', String(gx));
    head.setAttribute('cy', String(gy));
    head.setAttribute('fill', '#4FA88B');
    line.setAttribute('x1', String(gx));
    line.setAttribute('x2', String(gx));
    ghost.setAttribute('opacity', '1');
    if (readout) readout.textContent = label;
  });

  svgEl.addEventListener('mouseleave', () => {
    if (isInteracting) return;
    const ghost = document.getElementById('svg-hover-ghost');
    const laneBand = document.getElementById('svg-hover-lane');
    if (ghost) ghost.setAttribute('opacity', '0');
    if (laneBand) laneBand.setAttribute('opacity', '0');
    if (readout) readout.textContent = DEFAULT_READOUT;
  });

  // Double-click any note to delete it immediately
  svgEl.addEventListener('dblclick', (e) => {
    const target = e.target as Element | null;
    const hitId = target?.getAttribute('data-note-id');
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
    const { sx: startX, sy: startY } = getSvgCoords(svgEl, e);
    const target = e.target as Element | null;
    const hitId = target?.getAttribute('data-note-id');
    const addMod = e.shiftKey || e.ctrlKey || e.metaKey;

    // CASE 1: Clicked on an existing note -> select or drag-move (with multi-select!)
    if (hitId) {
      e.preventDefault();
      isInteracting = true;

      if (addMod) {
        toggleSelection(hitId);
      } else if (!isNoteSelected(hitId)) {
        setSelection([hitId]);
      }

      const anchor = findNoteById(hitId);
      const dragItems = [...selectedNoteIds]
        .map((id) => {
          const found = findNoteById(id);
          if (!found) return null;
          return {
            id,
            role: found.role,
            note: found.note,
            origTick: found.note.startTick,
            origMidi: found.note.pitchMidi,
            origStep: spellMidiForKey(found.note.pitchMidi, state.keyMode).diatonicStep,
          };
        })
        .filter((x): x is NonNullable<typeof x> => Boolean(x));

      let dragged = false;
      let snapshotSaved = false;
      let lastPreviewPitch = anchor ? anchor.note.pitchMidi : -1;

      renderScoreSVG();

      const onMove = (me: MouseEvent) => {
        const { sx: curX, sy: curY } = getSvgCoords(svgEl, me);
        if (!dragged && Math.hypot(curX - startX, curY - startY) > 4) {
          dragged = true;
          if (!snapshotSaved) {
            saveSnapshot();
            snapshotSaved = true;
          }
          svgEl.style.cursor = 'grabbing';
        }
        if (!dragged) return;

        const hasRhythmOnly = dragItems.every((d) => d.role === 'rhythm');
        const tickSnap = me.shiftKey || hasRhythmOnly ? STEP_TICKS : 240;
        const deltaTicksRaw = ((curX - startX) / SCORE_W) * TOTAL_TICKS;
        const deltaTicks = Math.round(deltaTicksRaw / tickSnap) * tickSnap;
        const deltaSteps = Math.round((startY - curY) / STEP_PX);
        const deltaDrumRows = Math.round((startY - curY) / 11);

        dragItems.forEach((d) => {
          const maxStart = Math.max(0, TOTAL_TICKS - (d.role === 'rhythm' ? STEP_TICKS : tickSnap));
          d.note.startTick = Math.max(0, Math.min(maxStart, d.origTick + deltaTicks));
          if (d.role === 'rhythm') {
            d.note.pitchMidi = getNextDrumMidi(d.origMidi, deltaDrumRows);
          } else {
            const minM = d.role === 'bass' ? 33 : d.role === 'harmony' ? 45 : 55;
            const maxM = d.role === 'bass' ? 57 : d.role === 'harmony' ? 79 : 84;
            d.note.pitchMidi = Math.max(minM, Math.min(maxM, diatonicStepToMidiInKey(d.origStep + deltaSteps, state.keyMode)));
          }
        });

        // Audition anchor note whenever its pitch changes
        const anchorItem = dragItems.find((d) => d.id === hitId);
        if (anchorItem && anchorItem.note.pitchMidi !== lastPreviewPitch) {
          lastPreviewPitch = anchorItem.note.pitchMidi;
          if (anchorItem.role === 'rhythm') {
            audioEngine.triggerTrackNote(state.tracks.rhythm, lastPreviewPitch, audioEngine.audioContext!.currentTime, 0.16, 0.8);
          } else {
            audioEngine.auditionNote(anchorItem.role, lastPreviewPitch, 0.25, 0.78);
          }
        }

        renderScoreSVG();
      };

      const onUp = () => {
        window.removeEventListener('mousemove', onMove);
        window.removeEventListener('mouseup', onUp);
        isInteracting = false;
        svgEl.style.cursor = getPointerTool() === 'select' ? 'default' : 'crosshair';
        if (dragged) {
          markGuideStep('edit');
        } else if (anchor && !addMod) {
          if (anchor.role === 'rhythm') {
            audioEngine.triggerTrackNote(state.tracks.rhythm, anchor.note.pitchMidi, audioEngine.audioContext!.currentTime, 0.18, 0.82);
          } else {
            audioEngine.auditionNote(anchor.role, anchor.note.pitchMidi, 0.28, 0.8);
          }
        }
        onChange();
      };

      window.addEventListener('mousemove', onMove);
      window.addEventListener('mouseup', onUp);
      return;
    }

    // CASE 2: Clicked empty space -> marquee box drag (allowed from margins too!) OR add note / clear selection
    e.preventDefault();
    isInteracting = true;

    const baseSelected = addMod ? new Set(selectedNoteIds) : new Set<string>();
    let boxDragging = false;

    const onMove = (me: MouseEvent) => {
      const { sx: curX, sy: curY } = getSvgCoords(svgEl, me);
      if (!boxDragging && Math.hypot(curX - startX, curY - startY) > 5) {
        boxDragging = true;
        const ghost = document.getElementById('svg-hover-ghost');
        if (ghost) ghost.setAttribute('opacity', '0');
      }
      if (!boxDragging) return;

      const x1 = Math.min(startX, curX);
      const y1 = Math.min(startY, curY);
      const x2 = Math.max(startX, curX);
      const y2 = Math.max(startY, curY);

      const nextIds = new Set(baseSelected);
      renderedNotes.forEach((rn) => {
        if (rn.x >= x1 && rn.x <= x2 && rn.y >= y1 && rn.y <= y2) {
          nextIds.add(rn.id);
        }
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

      if (boxDragging) {
        onChange();
        return;
      }

      // Plain click on empty space
      if (getPointerTool() === 'select') {
        clearSelection();
        onChange();
        return;
      }

      // In Draw mode, clicking empty space while notes are selected clears selection first
      if (selectedNoteIds.size > 0 && !addMod) {
        clearSelection();
        onChange();
        return;
      }

      // Only add new notes when clicking inside the measure grid (not clef margins)
      if (startX < SCORE_LEFT || startX > SCORE_LEFT + SCORE_W) return;

      const rawTick = ((startX - SCORE_LEFT) / SCORE_W) * TOTAL_TICKS;
      const barIdx = Math.min(TOTAL_BARS - 1, Math.max(0, Math.floor(rawTick / BAR_TICKS)));

      if (startY >= 295) {
        const stepTick = Math.max(0, Math.min(TOTAL_TICKS - STEP_TICKS, Math.round(rawTick / STEP_TICKS) * STEP_TICKS));
        const row = DRUM_ROWS.reduce((a, b) => (Math.abs(b.staffY - startY) < Math.abs(a.staffY - startY) ? b : a));
        saveSnapshot();
        state.tracks.rhythm.notes.push({
          id: uid(),
          pitchMidi: row.midi,
          startTick: stepTick,
          durationTicks: STEP_TICKS,
          velocity: 0.85,
          isGhostNote: false,
        });
        audioEngine.triggerTrackNote(state.tracks.rhythm, row.midi, audioEngine.audioContext!.currentTime, 0.2, 0.85);
        markGuideStep('edit');
        onChange();
        return;
      }

      const snap = 240;
      const tick = Math.max(0, Math.min(TOTAL_TICKS - snap, Math.round(rawTick / snap) * snap));

      if (startY < 105) {
        const midi = yToMidiInKey(startY, STAFF_TOPS.melody + 36, E4_STEP, 57, 83);
        saveSnapshot();
        state.tracks.melody.notes.push({
          id: uid(),
          pitchMidi: midi,
          startTick: tick,
          durationTicks: state.drawDuration,
          velocity: 0.85,
        });
        audioEngine.auditionNote('melody', midi, 0.35, 0.85);
      } else if (startY < 195) {
        state.selectedChordBar = barIdx;
        const barStart = barIdx * BAR_TICKS;
        const midi = yToMidiInKey(startY, STAFF_TOPS.harmony + 36, E4_STEP, 48, 76);
        saveSnapshot();
        state.tracks.harmony.notes.push({
          id: uid(),
          pitchMidi: midi,
          startTick: barStart,
          durationTicks: BAR_TICKS,
          velocity: 0.68,
        });
        audioEngine.auditionNote('harmony', midi, 0.55, 0.7);
      } else {
        const midi = yToMidiInKey(startY, STAFF_TOPS.bass + 36, G2_STEP, 33, 57);
        saveSnapshot();
        state.tracks.bass.notes.push({
          id: uid(),
          pitchMidi: midi,
          startTick: tick,
          durationTicks: state.drawDuration,
          velocity: 0.84,
        });
        audioEngine.auditionNote('bass', midi, 0.35, 0.84);
      }

      markGuideStep('edit');
      onChange();
    };

    window.addEventListener('mousemove', onMove);
    window.addEventListener('mouseup', onUp);
  });
}
