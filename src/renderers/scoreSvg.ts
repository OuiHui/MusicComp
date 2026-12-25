import { audioEngine } from '../audio/engine';
import { BAR_TICKS, DRUM_ROWS, SCALES, STEP_TICKS, TOTAL_BARS, TOTAL_TICKS } from '../core/constants';
import { saveSnapshot, state } from '../core/state';
import { classifyMelodyNote, midiToName, spellMidiForKey, uid } from '../core/theory';
import type { NoteEvent } from '../core/types';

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

const yForStep = (step: number, botY: number, refStep: number): number => botY - (step - refStep) * STEP_PX;
const yMel = (m: number): number => yForStep(spellMidiForKey(m, state.keyMode).diatonicStep, STAFF_TOPS.melody + 36, E4_STEP);
const yHarm = (m: number): number => yForStep(spellMidiForKey(m, state.keyMode).diatonicStep, STAFF_TOPS.harmony + 36, E4_STEP);
const yBass = (m: number): number => yForStep(spellMidiForKey(m, state.keyMode).diatonicStep, STAFF_TOPS.bass + 36, G2_STEP);

const xForTick = (tick: number): number => SCORE_LEFT + (tick / TOTAL_TICKS) * SCORE_W;

function yToMidi(y: number, botY: number, refStep: number, minM: number, maxM: number): number {
  const steps = Math.round((botY - y) / STEP_PX);
  const target = refStep + steps;
  const oct = Math.floor(target / 7);
  const deg = ((target % 7) + 7) % 7;
  const semi = [0, 2, 4, 5, 7, 9, 11][deg];
  return Math.max(minM, Math.min(maxM, oct * 12 + semi));
}

function drawTrebleClef(x: number, top: number): string {
  // Crisp minimalist vector treble clef scaled to 36px staff height
  const s = 0.84;
  const ty = top - 8;
  return `<g transform="translate(${x},${ty}) scale(${s})" fill="none" stroke="#191816" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round">
    <path d="M13 54 C10 58 4 56 5 51 C6 46 13 46 14 52 C14 55 12 58 9 58"/>
    <path d="M12 53 L14 6 C14 1 19 2 18 10 C17 19 5 26 5 35 C5 44 12 48 18 45 C23 42 23 35 18 32 C13 30 9 34 10 38 C11 41 14 42 16 40"/>
  </g>`;
}

function drawBassClef(x: number, top: number): string {
  return `<g transform="translate(${x},${top})" fill="#191816">
    <circle cx="8" cy="10" r="2.8"/>
    <path d="M6.5 9.5 C10 1 22 4 21 15 C20 24 12 30 4 33" fill="none" stroke="#191816" stroke-width="2.6" stroke-linecap="round"/>
    <circle cx="25" cy="7.5" r="1.7"/>
    <circle cx="25" cy="15.5" r="1.7"/>
  </g>`;
}

function drawPercClef(x: number, top: number): string {
  return `<g transform="translate(${x},${top})" fill="#191816">
    <rect x="6" y="9" width="4.5" height="18" rx="0.5"/>
    <rect x="13.5" y="9" width="4.5" height="18" rx="0.5"/>
  </g>`;
}

function drawKeySignature(keyMode: string, xStart: number, top: number, clef: 'treble' | 'bass'): string {
  const scale = SCALES[keyMode] ?? SCALES['C Major'];
  if (!scale.fifths) return '';

  // Staff line/space positions (0 = top line, 8 = bottom line)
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
    out += `<text x="${xStart + i * 7}" y="${py}" font-size="13" font-family="serif" fill="#191816">${sym}</text>`;
  }
  return out;
}

function drawTimeSignature(x: number, top: number): string {
  return `<g font-family="Newsreader, Georgia, serif" font-weight="600" font-size="17" fill="#191816" text-anchor="middle">
    <text x="${x}" y="${top + 15.5}">4</text>
    <text x="${x}" y="${top + 33.5}">4</text>
  </g>`;
}

function drawLedgerLines(x: number, y: number, top: number, bot: number): string {
  let out = '';
  if (y < top - 3) {
    for (let ly = top - LINE_GAP; ly >= y - 1; ly -= LINE_GAP) {
      out += `<line x1="${x - 7}" y1="${ly}" x2="${x + 7}" y2="${ly}" stroke="#191816" stroke-width="0.9" />`;
    }
  }
  if (y > bot + 3) {
    for (let ly = bot + LINE_GAP; ly <= y + 1; ly += LINE_GAP) {
      out += `<line x1="${x - 7}" y1="${ly}" x2="${x + 7}" y2="${ly}" stroke="#191816" stroke-width="0.9" />`;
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

function drawMelodyWithBeams(): string {
  const parts: string[] = [];
  const notes = [...state.tracks.melody.notes].sort((a, b) => a.startTick - b.startTick);
  const beamedIds = new Set<string>();

  // Detect pairs/groups of consecutive 8th notes inside the same beat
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

  // Draw beamed groups first
  groups.forEach((grp) => {
    const coords = grp.map((n) => {
      const x = xForTick(n.startTick) + 10;
      const y = yMel(n.pitchMidi);
      const cls = classifyMelodyNote(n, state.chords, state.keyMode, state.mentorOverlay);
      const ink = cls === 'chord' ? '#26588A' : cls === 'tension' ? '#B56E10' : '#191816';
      return { n, x, y, ink };
    });
    const avgY = coords.reduce((sum, c) => sum + c.y, 0) / coords.length;
    const stemUp = avgY >= STAFF_TOPS.melody + 18;
    const first = coords[0];
    const last = coords[coords.length - 1];
    const beamY1 = stemUp ? Math.min(...coords.map((c) => c.y)) - 22 : Math.max(...coords.map((c) => c.y)) + 22;
    const beamY2 = beamY1;

    coords.forEach((c) => {
      const sx = stemUp ? c.x + 4.2 : c.x - 4.2;
      parts.push(`<line x1="${sx}" y1="${c.y}" x2="${sx}" y2="${beamY1}" stroke="${c.ink}" stroke-width="1.2" />`);
    });
    const bx1 = stemUp ? first.x + 4.2 : first.x - 4.2;
    const bx2 = stemUp ? last.x + 4.2 : last.x - 4.2;
    parts.push(`<line x1="${bx1}" y1="${beamY1}" x2="${bx2}" y2="${beamY2}" stroke="#191816" stroke-width="3.2" stroke-linecap="butt" />`);
  });

  // Draw all melody noteheads & un-beamed stems/flags
  notes.forEach((n) => {
    const x = xForTick(n.startTick) + 10;
    const spelled = spellMidiForKey(n.pitchMidi, state.keyMode);
    const y = yMel(n.pitchMidi);
    parts.push(drawLedgerLines(x, y, STAFF_TOPS.melody, STAFF_TOPS.melody + 36));

    const cls = classifyMelodyNote(n, state.chords, state.keyMode, state.mentorOverlay);
    const ink = cls === 'chord' ? '#26588A' : cls === 'tension' ? '#B56E10' : '#191816';
    const hollow = n.durationTicks >= 960;

    if (cls === 'tension') {
      parts.push(`<circle cx="${x}" cy="${y}" r="6.8" fill="none" stroke="#B56E10" stroke-width="1.2" stroke-dasharray="2 1.5" />`);
    }
    if (spelled.accidental) {
      parts.push(`<text x="${x - 12.5}" y="${y + 4}" font-size="12" font-family="serif" fill="${ink}">${accidentalGlyph(spelled.accidental)}</text>`);
    }
    parts.push(
      `<ellipse cx="${x}" cy="${y}" rx="4.7" ry="3.35" transform="rotate(-18 ${x} ${y})" fill="${hollow ? '#FCFBF7' : ink}" stroke="${ink}" stroke-width="1.4" />`
    );

    if (n.durationTicks < 1920 && !beamedIds.has(n.id)) {
      const up = y >= STAFF_TOPS.melody + 18;
      const sx = up ? x + 4.2 : x - 4.2;
      const sy2 = up ? y - 22 : y + 22;
      parts.push(`<line x1="${sx}" y1="${y}" x2="${sx}" y2="${sy2}" stroke="${ink}" stroke-width="1.2" />`);
      if (n.durationTicks <= 240) {
        const flagPath = up
          ? `M${sx} ${sy2} q 6 4 4 10`
          : `M${sx} ${sy2} q 6 -4 4 -10`;
        parts.push(`<path d="${flagPath}" fill="none" stroke="${ink}" stroke-width="1.35" />`);
      }
    }
  });

  return parts.join('');
}

function drawHarmonyNotes(): string {
  const parts: string[] = [];
  // Group harmony notes by startTick so close seconds can be horizontally offset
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

      parts.push(drawLedgerLines(x, y, STAFF_TOPS.harmony, STAFF_TOPS.harmony + 36));
      if (spelled.accidental) {
        parts.push(`<text x="${baseX - 12.5}" y="${y + 4}" font-size="11.5" font-family="serif" fill="#191816">${accidentalGlyph(spelled.accidental)}</text>`);
      }
      const hollow = n.durationTicks >= 960;
      parts.push(
        `<ellipse cx="${x}" cy="${y}" rx="4.6" ry="3.3" transform="rotate(-18 ${x} ${y})" fill="${hollow ? '#FCFBF7' : '#191816'}" stroke="#191816" stroke-width="1.35" />`
      );

      prevStep = spelled.diatonicStep;
      prevShifted = shifted;
    });
  });

  return parts.join('');
}

function drawBassNotes(): string {
  const parts: string[] = [];
  state.tracks.bass.notes.forEach((n) => {
    const x = xForTick(n.startTick) + 10;
    const spelled = spellMidiForKey(n.pitchMidi, state.keyMode);
    const y = yBass(n.pitchMidi);
    parts.push(drawLedgerLines(x, y, STAFF_TOPS.bass, STAFF_TOPS.bass + 36));
    if (spelled.accidental) {
      parts.push(`<text x="${x - 12.5}" y="${y + 4}" font-size="11.5" font-family="serif" fill="#2A6A58">${accidentalGlyph(spelled.accidental)}</text>`);
    }
    const hollow = n.durationTicks >= 960;
    parts.push(
      `<ellipse cx="${x}" cy="${y}" rx="4.6" ry="3.3" transform="rotate(-18 ${x} ${y})" fill="${hollow ? '#FCFBF7' : '#2A6A58'}" stroke="#2A6A58" stroke-width="1.4" />`
    );
    if (n.durationTicks < 1920) {
      parts.push(`<line x1="${x + 4.2}" y1="${y}" x2="${x + 4.2}" y2="${y - 21}" stroke="#2A6A58" stroke-width="1.2" />`);
      if (n.durationTicks <= 240) {
        parts.push(`<path d="M${x + 4.2} ${y - 21} q 6 4 4 10" fill="none" stroke="#2A6A58" stroke-width="1.3" />`);
      }
    }
  });
  return parts.join('');
}

function drawRhythmNotes(): string {
  const parts: string[] = [];
  state.tracks.rhythm.notes.forEach((n) => {
    const row = DRUM_ROWS.find((r) => r.midi === n.pitchMidi);
    if (!row) return;
    const x = xForTick(n.startTick) + 6;
    const y = row.staffY;
    const ink = n.isGhostNote ? '#5C5850' : '#191816';
    if (row.head === 'x') {
      parts.push(`<path d="M${x - 3} ${y - 3} L${x + 3} ${y + 3} M${x + 3} ${y - 3} L${x - 3} ${y + 3}" stroke="${ink}" stroke-width="1.3" />`);
    } else {
      parts.push(`<ellipse cx="${x}" cy="${y}" rx="3.8" ry="2.8" fill="${ink}" />`);
    }
    if (n.isGhostNote) {
      parts.push(`<text x="${x - 7.5}" y="${y + 3}" font-size="9" fill="#5C5850">(</text><text x="${x + 4.2}" y="${y + 3}" font-size="9" fill="#5C5850">)</text>`);
    }
    parts.push(`<line x1="${x + 3.4}" y1="${y}" x2="${x + 3.4}" y2="${y - 14}" stroke="${ink}" stroke-width="1" />`);
  });
  return parts.join('');
}

export function renderScoreSVG(): void {
  const svg = document.getElementById('score-svg');
  if (!svg) return;

  const p: string[] = [];

  // Active bar subtle highlight
  const hlBar = state.activeBar >= 0 ? state.activeBar : state.selectedChordBar;
  p.push(`<rect x="${SCORE_LEFT + hlBar * BAR_W}" y="8" width="${BAR_W}" height="384" fill="#EAE7E0" opacity="0.48" />`);

  // Measure numbers
  for (let b = 0; b < TOTAL_BARS; b++) {
    p.push(
      `<text x="${SCORE_LEFT + b * BAR_W + 4}" y="18" font-family="IBM Plex Mono, monospace" font-size="9.5" fill="#8C8880">m.${b + 1}</text>`
    );
  }

  // Beat gridlines
  for (let beat = 1; beat < 16; beat++) {
    if (beat % 4 === 0) continue;
    const bx = SCORE_LEFT + (beat / 16) * SCORE_W;
    p.push(`<line x1="${bx}" y1="22" x2="${bx}" y2="372" stroke="#E2DFD7" stroke-width="0.75" stroke-dasharray="2 3" />`);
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
      p.push(`<line x1="10" y1="${ly}" x2="${SCORE_LEFT + SCORE_W}" y2="${ly}" stroke="#5C5850" stroke-width="0.85" />`);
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
      p.push(`<line x1="${x}" y1="${st.top}" x2="${x}" y2="${st.top + 36}" stroke="#191816" stroke-width="${sw}" />`);
    });
  }

  // Note layers
  p.push(drawMelodyWithBeams());
  p.push(drawHarmonyNotes());
  p.push(drawBassNotes());
  p.push(drawRhythmNotes());

  // Hover ghost indicator (updated on pointermove)
  p.push(`<g id="svg-hover-ghost" opacity="0" pointer-events="none">
    <ellipse id="svg-ghost-head" cx="0" cy="0" rx="4.6" ry="3.3" fill="#CF4627" opacity="0.45" />
    <line id="svg-ghost-line" x1="0" y1="8" x2="0" y2="392" stroke="#CF4627" stroke-width="0.6" stroke-dasharray="2 2" opacity="0.35" />
  </g>`);

  // Vermilion Playhead
  p.push(`<line id="svg-playhead" x1="${SCORE_LEFT}" y1="8" x2="${SCORE_LEFT}" y2="392" stroke="#CF4627" stroke-width="1.6" opacity="0" />`);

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

export function bindScoreInteractions(onChange: () => void): void {
  const svgEl = document.getElementById('score-svg');
  if (!(svgEl instanceof SVGSVGElement)) return;
  const readout = document.getElementById('score-hover-readout');

  svgEl.addEventListener('mousemove', (e) => {
    const ghost = document.getElementById('svg-hover-ghost');
    const head = document.getElementById('svg-ghost-head');
    const line = document.getElementById('svg-ghost-line');
    if (!ghost || !head || !line) return;

    const { sx, sy } = getSvgCoords(svgEl, e);
    if (sx < SCORE_LEFT || sx > SCORE_LEFT + SCORE_W) {
      ghost.setAttribute('opacity', '0');
      if (readout) readout.textContent = '';
      return;
    }

    const rawTick = ((sx - SCORE_LEFT) / SCORE_W) * TOTAL_TICKS;
    const isRhythm = sy >= 295;
    const snap = isRhythm ? STEP_TICKS : 240;
    const tick = Math.max(0, Math.min(TOTAL_TICKS - snap, Math.round(rawTick / snap) * snap));
    const bar = Math.floor(tick / BAR_TICKS) + 1;
    const beat = ((tick % BAR_TICKS) / 480 + 1).toFixed(1).replace(/\.0$/, '');

    let gx = xForTick(tick) + (isRhythm ? 6 : 10);
    let gy = sy;
    let label = '';

    if (sy < 105) {
      const m = yToMidi(sy, STAFF_TOPS.melody + 36, E4_STEP, 57, 83);
      gy = yMel(m);
      label = `MEL ${midiToName(m)} · B${bar}.${beat}`;
    } else if (sy < 195) {
      const m = yToMidi(sy, STAFF_TOPS.harmony + 36, E4_STEP, 48, 76);
      gx = xForTick(tick) + 14;
      gy = yHarm(m);
      label = `HRM ${midiToName(m)} · B${bar}.${beat}`;
    } else if (sy < 295) {
      const m = yToMidi(sy, STAFF_TOPS.bass + 36, G2_STEP, 33, 57);
      gy = yBass(m);
      label = `BAS ${midiToName(m)} · B${bar}.${beat}`;
    } else {
      const row = DRUM_ROWS.reduce((a, b) => (Math.abs(b.staffY - sy) < Math.abs(a.staffY - sy) ? b : a));
      gy = row.staffY;
      label = `${row.label} · B${bar}.${beat}`;
    }

    head.setAttribute('cx', String(gx));
    head.setAttribute('cy', String(gy));
    line.setAttribute('x1', String(gx));
    line.setAttribute('x2', String(gx));
    ghost.setAttribute('opacity', '1');
    if (readout) readout.textContent = label;
  });

  svgEl.addEventListener('mouseleave', () => {
    const ghost = document.getElementById('svg-hover-ghost');
    if (ghost) ghost.setAttribute('opacity', '0');
    if (readout) readout.textContent = '';
  });

  svgEl.addEventListener('click', (e) => {
    audioEngine.ensureInit();
    const { sx, sy } = getSvgCoords(svgEl, e);
    if (sx < SCORE_LEFT || sx > SCORE_LEFT + SCORE_W) return;

    const rawTick = ((sx - SCORE_LEFT) / SCORE_W) * TOTAL_TICKS;
    const barIdx = Math.min(TOTAL_BARS - 1, Math.max(0, Math.floor(rawTick / BAR_TICKS)));

    if (sy >= 295) {
      // Rhythm staff toggle
      const stepTick = Math.max(0, Math.min(TOTAL_TICKS - STEP_TICKS, Math.round(rawTick / STEP_TICKS) * STEP_TICKS));
      const row = DRUM_ROWS.reduce((a, b) => (Math.abs(b.staffY - sy) < Math.abs(a.staffY - sy) ? b : a));
      saveSnapshot();
      const idx = state.tracks.rhythm.notes.findIndex((n) => n.pitchMidi === row.midi && n.startTick === stepTick);
      if (idx >= 0) {
        state.tracks.rhythm.notes.splice(idx, 1);
      } else {
        state.tracks.rhythm.notes.push({
          id: uid(),
          pitchMidi: row.midi,
          startTick: stepTick,
          durationTicks: STEP_TICKS,
          velocity: 0.85,
          isGhostNote: false,
        });
        audioEngine.triggerTrackNote(state.tracks.rhythm, row.midi, audioEngine.audioContext!.currentTime, 0.2, 0.85);
      }
      onChange();
      return;
    }

    const snap = 240;
    const tick = Math.max(0, Math.min(TOTAL_TICKS - snap, Math.round(rawTick / snap) * snap));

    if (sy < 105) {
      // Melody staff toggle
      const midi = yToMidi(sy, STAFF_TOPS.melody + 36, E4_STEP, 57, 83);
      saveSnapshot();
      const idx = state.tracks.melody.notes.findIndex(
        (n) => Math.abs(n.startTick - tick) < 120 && Math.abs(n.pitchMidi - midi) <= 1
      );
      if (idx >= 0) {
        state.tracks.melody.notes.splice(idx, 1);
      } else {
        state.tracks.melody.notes.push({
          id: uid(),
          pitchMidi: midi,
          startTick: tick,
          durationTicks: state.drawDuration,
          velocity: 0.85,
        });
        audioEngine.auditionNote('melody', midi, 0.35, 0.85);
      }
    } else if (sy < 195) {
      // Harmony staff: select chord bar AND toggle clicked harmony tone
      state.selectedChordBar = barIdx;
      const barStart = barIdx * BAR_TICKS;
      const midi = yToMidi(sy, STAFF_TOPS.harmony + 36, E4_STEP, 48, 76);
      saveSnapshot();
      const idx = state.tracks.harmony.notes.findIndex(
        (n) => n.startTick >= barStart && n.startTick < barStart + BAR_TICKS && Math.abs(n.pitchMidi - midi) <= 1
      );
      if (idx >= 0) {
        state.tracks.harmony.notes.splice(idx, 1);
      } else {
        state.tracks.harmony.notes.push({
          id: uid(),
          pitchMidi: midi,
          startTick: barStart,
          durationTicks: BAR_TICKS,
          velocity: 0.68,
        });
        audioEngine.auditionNote('harmony', midi, 0.55, 0.7);
      }
    } else {
      // Bass staff toggle
      const midi = yToMidi(sy, STAFF_TOPS.bass + 36, G2_STEP, 33, 57);
      saveSnapshot();
      const idx = state.tracks.bass.notes.findIndex(
        (n) => Math.abs(n.startTick - tick) < 120 && Math.abs(n.pitchMidi - midi) <= 1
      );
      if (idx >= 0) {
        state.tracks.bass.notes.splice(idx, 1);
      } else {
        state.tracks.bass.notes.push({
          id: uid(),
          pitchMidi: midi,
          startTick: tick,
          durationTicks: state.drawDuration,
          velocity: 0.84,
        });
        audioEngine.auditionNote('bass', midi, 0.35, 0.84);
      }
    }

    onChange();
  });
}
