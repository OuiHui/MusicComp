import { SCALES } from '../core/constants';
import { classifyDurationTicks, getKeyChangeAccidentals } from '../core/meter';
import type { ArticulationType, ClefType, NoteEvent } from '../core/types';

export function accidentalGlyph(acc: '' | 'bb' | 'b' | 'n' | '#' | '##'): string {
  switch (acc) {
    case 'bb': return '𝄫';
    case 'b':  return '♭';
    case 'n':  return '♮';
    case '#':  return '♯';
    case '##': return '𝄪';
    default:   return '';
  }
}

export function drawClef(clef: ClefType, x: number, top: number, ink = '#E8E4DA', scale = 1): string {
  const s = scale === 1 ? '' : ` scale(${scale})`;
  if (clef === 'bass') {
    return `<g transform="translate(${x},${top})${s}" fill="${ink}">
      <circle cx="8" cy="10" r="2.8"/>
      <path d="M6.5 9.5 C10 1 22 4 21 15 C20 24 12 30 4 33" fill="none" stroke="${ink}" stroke-width="2.6" stroke-linecap="round"/>
      <circle cx="25" cy="7.5" r="1.7"/><circle cx="25" cy="15.5" r="1.7"/>
    </g>`;
  }
  if (clef === 'alto' || clef === 'tenor') {
    const cy = clef === 'alto' ? top + 18 * scale : top + 9 * scale;
    return `<g transform="translate(${x + 4},${cy - 18 * scale})${s}" fill="${ink}">
      <rect x="0" y="0" width="3.5" height="36" rx="0.5"/><rect x="5.5" y="0" width="1.5" height="36"/>
      <path d="M7.5 18 Q19 15 16 6 Q13 1 8 7 M7.5 18 Q19 21 16 30 Q13 35 8 29" fill="none" stroke="${ink}" stroke-width="1.9" stroke-linecap="round"/>
    </g>`;
  }
  if (clef === 'perc') {
    return `<g transform="translate(${x + 2},${top})${s}" fill="${ink}">
      <rect x="6" y="9" width="4.5" height="18" rx="0.5"/><rect x="13.5" y="9" width="4.5" height="18" rx="0.5"/>
    </g>`;
  }
  const tag = clef === 'treble8va'
    ? `<text x="${x + 11}" y="${top - 6}" font-family="Newsreader, Georgia, serif" font-size="${9 * scale}" font-style="italic" text-anchor="middle" fill="${ink}">8va</text>`
    : clef === 'treble8vb'
    ? `<text x="${x + 11}" y="${top + 48 * scale}" font-family="Newsreader, Georgia, serif" font-size="${9 * scale}" font-style="italic" text-anchor="middle" fill="${ink}">8vb</text>`
    : '';
  return `<g transform="translate(${x},${top - 8 * scale}) scale(${0.84 * scale})" fill="none" stroke="${ink}" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round">
    <path d="M13 54 C10 58 4 56 5 51 C6 46 13 46 14 52 C14 55 12 58 9 58"/>
    <path d="M12 53 L14 6 C14 1 19 2 18 10 C17 19 5 26 5 35 C5 44 12 48 18 45 C23 42 23 35 18 32 C13 30 9 34 10 38 C11 41 14 42 16 40"/>
  </g>${tag}`;
}

export function drawKeySignature(
  keyMode: string,
  xStart: number,
  top: number,
  clef: ClefType,
  ink = '#E8E4DA',
  stepPx = 4.5,
  spacing = 6.5,
  fontSize = 12.5
): string {
  const scale = SCALES[keyMode] ?? SCALES['C Major'];
  if (!scale.fifths) return '';
  const sharpT = [0, 3, -1, 2, 5, 1, 4], flatT = [4, 1, 5, 2, 6, 3, 7];
  const sharpB = [2, 5, 1, 4, 7, 3, 6], flatB = [6, 3, 7, 4, 8, 5, 9];
  const sharpA = [1, 4, 0, 3, 6, 2, 5], flatA = [5, 2, 6, 3, 7, 4, 8];
  const isSharp = scale.fifths > 0;
  const positions = clef === 'bass'
    ? (isSharp ? sharpB : flatB)
    : clef === 'alto' || clef === 'tenor'
    ? (isSharp ? sharpA : flatA)
    : (isSharp ? sharpT : flatT);
  const sym = isSharp ? '♯' : '♭';
  let out = '';
  for (let i = 0; i < Math.min(7, Math.abs(scale.fifths)); i++) {
    out += `<text x="${xStart + i * spacing}" y="${top + positions[i] * stepPx + 3.5}" font-size="${fontSize}" font-family="serif" fill="${ink}">${sym}</text>`;
  }
  return out;
}

export function drawKeySignatureChange(
  prevKey: string,
  nextKey: string,
  xStart: number,
  top: number,
  clef: ClefType,
  ink = '#F0A943',
  stepPx = 4.5,
  spacing = 6.5,
  fontSize = 12
): string {
  const items = getKeyChangeAccidentals(prevKey, nextKey);
  if (!items.length) return '';
  const sharpT = [0, 3, -1, 2, 5, 1, 4], flatT = [4, 1, 5, 2, 6, 3, 7];
  const sharpB = [2, 5, 1, 4, 7, 3, 6], flatB = [6, 3, 7, 4, 8, 5, 9];
  const sharpA = [1, 4, 0, 3, 6, 2, 5], flatA = [5, 2, 6, 3, 7, 4, 8];
  let out = '';
  items.forEach((it, idx) => {
    const positions = clef === 'bass'
      ? (it.isSharpOrder ? sharpB : flatB)
      : clef === 'alto' || clef === 'tenor'
      ? (it.isSharpOrder ? sharpA : flatA)
      : (it.isSharpOrder ? sharpT : flatT);
    const color = it.sym === '♮' ? '#D8D4CA' : ink;
    out += `<text x="${xStart + idx * spacing}" y="${top + positions[it.index] * stepPx + 3.5}" font-size="${fontSize}" font-family="serif" fill="${color}" pointer-events="none">${it.sym}</text>`;
  });
  return out;
}

export function drawTimeSignature(x: number, top: number, num: number, den: number, highlight = false): string {
  const fill = highlight ? '#5A9BD4' : '#E8E4DA';
  return `<g font-family="Newsreader, Georgia, serif" font-weight="600" font-size="16" fill="${fill}" text-anchor="middle" pointer-events="none">
    <text x="${x}" y="${top + 15.5}">${num}</text>
    <text x="${x}" y="${top + 33.5}">${den}</text>
  </g>`;
}

export function drawLedgerLines(x: number, y: number, top: number, bot: number, lineGap = 9): string {
  let out = '';
  if (y < top - 3) {
    for (let ly = top - lineGap; ly >= y - 1; ly -= lineGap) {
      out += `<line x1="${x - 7}" y1="${ly}" x2="${x + 7}" y2="${ly}" stroke="#737882" stroke-width="0.9" pointer-events="none" />`;
    }
  }
  if (y > bot + 3) {
    for (let ly = bot + lineGap; ly <= y + 1; ly += lineGap) {
      out += `<line x1="${x - 7}" y1="${ly}" x2="${x + 7}" y2="${ly}" stroke="#737882" stroke-width="0.9" pointer-events="none" />`;
    }
  }
  return out;
}

export function drawRestGlyph(x: number, top: number, durTicks: number, ink: string): string {
  const cls = classifyDurationTicks(durTicks);
  if (cls.type === 'whole') return `<rect x="${x - 5.5}" y="${top + 9}" width="11" height="4.5" fill="${ink}" pointer-events="none"/>`;
  if (cls.type === 'half') return `<rect x="${x - 5.5}" y="${top + 13.5}" width="11" height="4.5" fill="${ink}" pointer-events="none"/>`;
  if (cls.type === 'quarter') {
    return `<path d="M${x - 1} ${top + 8} l4 5 -4 4 4 5 c-2 0 -4 1 -3 4" fill="none" stroke="${ink}" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" pointer-events="none"/>`;
  }
  if (cls.type === 'eighth') {
    return `<g stroke="${ink}" stroke-width="1.4" fill="${ink}" pointer-events="none"><circle cx="${x - 2}" cy="${top + 14}" r="2"/><path d="M${x} ${top + 14} q 3 0 4 -3 l-4 15" fill="none"/></g>`;
  }
  return `<g stroke="${ink}" stroke-width="1.2" fill="${ink}" pointer-events="none"><circle cx="${x - 2}" cy="${top + 11}" r="1.8"/><circle cx="${x - 3.5}" cy="${top + 18}" r="1.8"/><path d="M${x + 2} ${top + 10} l-5 19" fill="none"/></g>`;
}

export function drawArticulations(x: number, y: number, stemUp: boolean, arts: ArticulationType[] | undefined, ink: string): string {
  if (!arts?.length) return '';
  let out = '';
  const dir = stemUp ? 1 : -1;
  let offset = 11;
  arts.forEach((a) => {
    const ay = y + dir * offset;
    if (a === 'staccato') { out += `<circle cx="${x}" cy="${ay}" r="1.7" fill="${ink}" pointer-events="none"/>`; offset += 7; }
    else if (a === 'staccatissimo') { out += `<polygon points="${x - 2},${ay} ${x + 2},${ay} ${x},${ay + dir * 3}" fill="${ink}" pointer-events="none"/>`; offset += 8; }
    else if (a === 'tenuto') { out += `<line x1="${x - 4.5}" y1="${ay}" x2="${x + 4.5}" y2="${ay}" stroke="${ink}" stroke-width="1.5" pointer-events="none"/>`; offset += 6; }
    else if (a === 'accent') { out += `<path d="M${x - 4.5} ${ay - 2.5} L${x + 4.5} ${ay} L${x - 4.5} ${ay + 2.5}" fill="none" stroke="${ink}" stroke-width="1.35" pointer-events="none"/>`; offset += 8; }
    else if (a === 'marcato') { out += `<path d="M${x - 3.5} ${ay + 2.5} L${x} ${ay - 3.5} L${x + 3.5} ${ay + 2.5}" fill="none" stroke="${ink}" stroke-width="1.4" pointer-events="none"/>`; offset += 8; }
    else if (a === 'fermata') {
      const fy = y - 16;
      out += `<path d="M${x - 7} ${fy} A 7 6 0 0 1 ${x + 7} ${fy}" fill="none" stroke="#E5A23A" stroke-width="1.4" pointer-events="none"/><circle cx="${x}" cy="${fy - 1}" r="1.5" fill="#E5A23A" pointer-events="none"/>`;
    }
  });
  return out;
}

export function drawOrnament(x: number, staffTop: number, ornament: NoteEvent['ornament'], color: string): string {
  if (!ornament) return '';
  const oy = staffTop - 7;
  if (ornament === 'trill') return `<text x="${x}" y="${oy}" text-anchor="middle" font-family="Newsreader, Georgia, serif" font-style="italic" font-weight="600" font-size="11" fill="${color}" pointer-events="none">tr</text>`;
  if (ornament === 'mordent') return `<path d="M${x - 6} ${oy - 2} l3 -3 3 3 3 -3 3 3" fill="none" stroke="${color}" stroke-width="1.3" pointer-events="none"/><line x1="${x}" y1="${oy - 6}" x2="${x}" y2="${oy}" stroke="${color}" stroke-width="1" pointer-events="none"/>`;
  if (ornament === 'turn') return `<path d="M${x - 6} ${oy - 2} c2 -4 4 -4 6 0 c2 4 4 4 6 0" fill="none" stroke="${color}" stroke-width="1.35" pointer-events="none"/>`;
  return `<text x="${x - 8}" y="${oy + 4}" font-size="8" font-family="IBM Plex Mono, monospace" fill="${color}" pointer-events="none">♪̸</text>`;
}

export function drawNoteLabel(x: number, y: number, text: string, color: string): string {
  return `<text x="${x}" y="${y}" text-anchor="middle" font-family="IBM Plex Mono, monospace" font-size="7.8" font-weight="600" fill="${color}" pointer-events="none" style="paint-order:stroke;stroke:#17191C;stroke-width:3px;stroke-linejoin:round;">${text}</text>`;
}

export function drawSelectionRing(x: number, y: number): string {
  return `<circle cx="${x}" cy="${y}" r="7.3" fill="rgba(90,155,212,0.2)" stroke="#5A9BD4" stroke-width="1.5" pointer-events="none" /><circle cx="${x}" cy="${y}" r="5.9" fill="none" stroke="#FCFBF7" stroke-width="0.9" pointer-events="none" />`;
}

export function drawOutOfRangeRing(x: number, y: number): string {
  return `<circle cx="${x}" cy="${y}" r="7.4" fill="none" stroke="#E05A3A" stroke-width="1.35" stroke-dasharray="2 1.8" pointer-events="none" />`;
}
