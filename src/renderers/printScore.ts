import { DRUM_ROWS, SCALES } from '../core/constants';
import {
  getBarDurationTicks,
  getBarKeyMode,
  getBarStartTick,
  getBarTempo,
  getBarTimeSig,
  isKeyChangeBar,
  isTimeSigChangeBar,
} from '../core/meter';
import { getAllTracks, getChordsForBar, getTotalBars, getTrackClef, getTrackInstrument, getTrackKey } from '../core/state';
import { formatChordSymbol, getClefRefStep, getScoreTranspositionOffset, spellMidiForKey } from '../core/theory';
import type { AppState, ClefType, NoteEvent } from '../core/types';

function accGlyph(acc: '' | 'bb' | 'b' | 'n' | '#' | '##'): string {
  switch (acc) {
    case 'bb': return '𝄫';
    case 'b':  return '♭';
    case 'n':  return '♮';
    case '#':  return '♯';
    case '##': return '𝄪';
    default:   return '';
  }
}

function drawInkClef(clef: ClefType, x: number, top: number): string {
  if (clef === 'bass') {
    return `<g transform="translate(${x},${top})" fill="#111"><circle cx="7" cy="9" r="2.5"/><path d="M5.5 9 C9 1 19 4 18 14 C17 22 10 27 3 30" fill="none" stroke="#111" stroke-width="2.2" stroke-linecap="round"/><circle cx="22" cy="7" r="1.4"/><circle cx="22" cy="14" r="1.4"/></g>`;
  }
  if (clef === 'alto' || clef === 'tenor') {
    const cy = clef === 'alto' ? top + 16 : top + 8;
    return `<g transform="translate(${x + 4},${cy - 16})" fill="#111"><rect x="0" y="0" width="3" height="32"/><rect x="5" y="0" width="1.2" height="32"/><path d="M6.5 16 Q16 14 14 6 Q11 2 7 7 M6.5 16 Q16 18 14 26 Q11 30 7 25" fill="none" stroke="#111" stroke-width="1.6"/></g>`;
  }
  if (clef === 'perc') {
    return `<g transform="translate(${x + 4},${top})" fill="#111"><rect x="4" y="8" width="3.5" height="16"/><rect x="10" y="8" width="3.5" height="16"/></g>`;
  }
  const tag = clef === 'treble8va' ? `<text x="${x + 11}" y="${top - 5}" font-size="8" font-style="italic" text-anchor="middle" fill="#111">8</text>`
    : clef === 'treble8vb' ? `<text x="${x + 11}" y="${top + 43}" font-size="8" font-style="italic" text-anchor="middle" fill="#111">8</text>` : '';
  return `<g transform="translate(${x},${top - 7}) scale(0.75)" fill="none" stroke="#111" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M12 52 L14 6 C14 1 19 2 18 10 C17 19 5 26 5 35 C5 44 12 48 18 45 C23 42 23 35 18 32 C13 30 9 34 10 38"/></g>${tag}`;
}

function drawKeySigPrint(keyMode: string, x: number, top: number, clef: ClefType): string {
  const sc = SCALES[keyMode] ?? SCALES['C Major'];
  if (!sc.fifths) return '';
  const sharpT = [0, 3, -1, 2, 5, 1, 4];
  const flatT = [4, 1, 5, 2, 6, 3, 7];
  const sharpB = [2, 5, 1, 4, 7, 3, 6];
  const flatB = [6, 3, 7, 4, 8, 5, 9];
  const pos = clef === 'bass' ? (sc.fifths > 0 ? sharpB : flatB) : (sc.fifths > 0 ? sharpT : flatT);
  const sym = sc.fifths > 0 ? '♯' : '♭';
  let out = '';
  for (let i = 0; i < Math.abs(sc.fifths); i++) {
    out += `<text x="${x + i * 6}" y="${top + pos[i] * 4 + 3}" font-size="11.5" font-family="serif" fill="#111">${sym}</text>`;
  }
  return out;
}

/**
 * Render a clean, black-on-white publication-ready printable score into a new tab & trigger Print/PDF.
 */
export function openPrintableScore(s: AppState): void {
  const win = window.open('', '_blank', 'width=980,height=780');
  if (!win) return;

  const totalBars = getTotalBars(s);
  const barsPerSys = 4;
  const tracks = getAllTracks(s);
  const pageW = 900;
  const leftMargin = 66;
  const usableW = pageW - leftMargin - 16;
  const staffH = 32;
  const lineGap = 8;
  const rowStride = 68;
  const sysGap = 42;

  const systems: string[] = [];
  for (let sb = 0; sb < totalBars; sb += barsPerSys) {
    const eb = Math.min(totalBars - 1, sb + barsPerSys - 1);
    const barCount = eb - sb + 1;
    const barW = usableW / barCount;
    const sysH = 30 + tracks.length * rowStride + 14;
    const p: string[] = [];

    p.push(`<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${pageW} ${sysH}" style="width:100%;height:auto;display:block;margin-bottom:${sysGap / 2}px">`);

    // Chord symbols + bar numbers + tempo
    for (let b = sb; b <= eb; b++) {
      const bx = leftMargin + (b - sb) * barW;
      p.push(`<text x="${bx + 3}" y="11" font-family="IBM Plex Mono, monospace" font-size="8" fill="#555">${b + 1}</text>`);
      if (b === 0 || s.tempoChanges?.[b]) {
        p.push(`<text x="${bx + 22}" y="11" font-family="Georgia, serif" font-size="9" font-style="italic" font-weight="bold" fill="#111">♩=${getBarTempo(b, s)}</text>`);
      }
      const chs = getChordsForBar(b, s);
      chs.forEach((c) => {
        const bDur = getBarDurationTicks(b, s);
        const cx = bx + ((c.beatOffsetTicks ?? 0) / bDur) * barW + 10;
        p.push(`<text x="${cx}" y="23" font-family="Georgia, serif" font-weight="bold" font-size="11" fill="#111">${formatChordSymbol(c)}</text>`);
      });
    }

    tracks.forEach((tr, ti) => {
      const top = 34 + ti * rowStride;
      const clef = getTrackClef(tr);
      const tKey = getTrackKey(tr);
      p.push(`<text x="6" y="${top + 19}" font-family="Georgia, serif" font-size="8.5" font-weight="bold" fill="#222">${tr.name.slice(0, 10)}</text>`);
      for (let li = 0; li < 5; li++) {
        p.push(`<line x1="${leftMargin - 36}" y1="${top + li * lineGap}" x2="${pageW - 16}" y2="${top + li * lineGap}" stroke="#333" stroke-width="0.7"/>`);
      }
      p.push(drawInkClef(clef, leftMargin - 35, top));
      if (clef !== 'perc') p.push(drawKeySigPrint(getBarKeyMode(sb, s), leftMargin - 16, top, clef));

      for (let b = sb; b <= eb; b++) {
        const bx = leftMargin + (b - sb) * barW;
        const barStart = getBarStartTick(b, s);
        const barDur = getBarDurationTicks(b, s);
        const barEnd = barStart + barDur;
        const barKey = getBarKeyMode(b, s);
        const barAlts = new Map<number, number>();

        if (b > sb && isKeyChangeBar(b, s) && clef !== 'perc') {
          p.push(drawKeySigPrint(barKey, bx + 2, top, clef));
        }
        if (b === 0 || isTimeSigChangeBar(b, s)) {
          const ts = getBarTimeSig(b, s);
          const tx = bx + 6;
          p.push(`<text x="${tx}" y="${top + 13}" font-family="Georgia, serif" font-size="13" font-weight="bold" text-anchor="middle" fill="#111">${ts.numerator}</text>`);
          p.push(`<text x="${tx}" y="${top + 29}" font-family="Georgia, serif" font-size="13" font-weight="bold" text-anchor="middle" fill="#111">${ts.denominator}</text>`);
        }

        const bl = s.barlines?.[b];
        const rx = bx + barW;
        p.push(`<line x1="${bx}" y1="${top}" x2="${bx}" y2="${top + staffH}" stroke="#222" stroke-width="0.8"/>`);
        if (b === eb) {
          p.push(`<line x1="${rx}" y1="${top}" x2="${rx}" y2="${top + staffH}" stroke="#111" stroke-width="${bl === 'final' || b === totalBars - 1 ? 2.4 : 0.9}"/>`);
        }

        const notes = tr.notes.filter((n) => !n.isRest && n.startTick >= barStart && n.startTick < barEnd).sort((a, b2) => a.startTick - b2.startTick);
        const inst = tr.role === 'rhythm' ? null : getTrackInstrument(tKey, s);
        const tOff = getScoreTranspositionOffset(inst, s.concertPitch);
        const ref = getClefRefStep(clef);

        notes.forEach((n: NoteEvent) => {
          const nx = bx + 18 + ((n.startTick - barStart) / barDur) * (barW - 26);
          let ny = top + 16;
          if (tr.role === 'rhythm') {
            const row = DRUM_ROWS.find((r) => r.midi === n.pitchMidi);
            ny = top + (row ? (row.staffY - 318) * 0.78 : 16);
            if (row?.head === 'x') {
              p.push(`<path d="M${nx - 2.5} ${ny - 2.5} L${nx + 2.5} ${ny + 2.5} M${nx + 2.5} ${ny - 2.5} L${nx - 2.5} ${ny + 2.5}" stroke="#111" stroke-width="1.2"/>`);
            } else {
              p.push(`<ellipse cx="${nx}" cy="${ny}" rx="3.5" ry="2.6" fill="#111"/>`);
            }
          } else {
            const sp = spellMidiForKey(n.pitchMidi + tOff, barKey, { explicitAccidental: n.accidental, preferredSpelling: n.preferredSpelling, barAlterations: barAlts });
            ny = top + 32 - (sp.diatonicStep - ref) * (lineGap / 2);
            const g = accGlyph(sp.accidental);
            if (g) p.push(`<text x="${nx - 10}" y="${ny + 3.5}" font-size="11" font-family="serif" fill="#111">${g}</text>`);
            const hollow = n.durationTicks >= 960;
            p.push(`<ellipse cx="${nx}" cy="${ny}" rx="4" ry="2.9" transform="rotate(-18 ${nx} ${ny})" fill="${hollow ? '#fff' : '#111'}" stroke="#111" stroke-width="1.1"/>`);
            if (n.durationTicks < 1920) {
              const up = ny >= top + 16;
              const sx = up ? nx + 3.8 : nx - 3.8;
              p.push(`<line x1="${sx}" y1="${ny}" x2="${sx}" y2="${up ? ny - 18 : ny + 18}" stroke="#111" stroke-width="1"/>`);
            }
            if (n.lyric) {
              p.push(`<text x="${nx}" y="${top + 48}" font-size="8" font-family="Georgia, serif" text-anchor="middle" fill="#222">${n.lyric}</text>`);
            }
          }
        });
      }
    });

    p.push('</svg>');
    systems.push(p.join(''));
  }

  win.document.write(`<!DOCTYPE html><html><head><title>${s.metadata.title || 'CadenceLab Score'}</title>
  <style>
    body{font-family:Georgia,serif;color:#111;background:#fff;margin:28px 36px;}
    h1{text-align:center;margin:0;font-size:26px;}
    .sub{text-align:center;color:#444;font-style:italic;margin:4px 0 8px;font-size:13px;}
    .meta{display:flex;justify-content:space-between;font-size:11px;margin-bottom:18px;border-bottom:1px solid #ddd;padding-bottom:8px;}
    .copy{text-align:center;font-size:10px;color:#666;margin-top:20px;}
    .print-btn{position:fixed;top:12px;right:12px;padding:6px 14px;cursor:pointer;}
    @media print{.print-btn{display:none;}body{margin:16px;}}
  </style></head><body>
  <button class="print-btn" onclick="window.print()">Print / Save PDF</button>
  <h1>${s.metadata.title || 'Untitled Composition'}</h1>
  ${s.metadata.subtitle ? `<div class="sub">${s.metadata.subtitle}</div>` : ''}
  <div class="meta"><span>Key: ${s.keyMode} · ${s.concertPitch ? 'Concert Pitch' : 'Transposing Score'}</span><span>${s.metadata.composer || ''}</span></div>
  ${systems.join('')}
  ${s.metadata.copyright ? `<div class="copy">${s.metadata.copyright}</div>` : ''}
  </body></html>`);
  win.document.close();
}
