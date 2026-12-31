import { DRUM_ROWS } from '../core/constants';
import {
  classifyDurationTicks,
  formatKeyShort,
  getBarChangeHeaderMetrics,
  getBarDurationTicks,
  getBarKeyMode,
  getBarStartTick,
  getBarTempo,
  getBarTimeSig,
  isKeyChangeBar,
  isTimeSigChangeBar,
} from '../core/meter';
import { getAllTracks, getChordsForBar, getTotalBars, getTrackClef, getTrackDisplayName, getTrackInstrument, getTrackKey } from '../core/state';
import { formatChordSymbol, getClefRefStep, getScoreTranspositionOffset, spellMidiForKey } from '../core/theory';
import type { AppState, NoteEvent } from '../core/types';
import { accidentalGlyph, drawClef, drawKeySignature, drawKeySignatureChange } from './scoreGlyphs';

/** Render a clean black-on-white publication-ready printable score into a new tab & trigger Print/PDF. */
export function openPrintableScore(s: AppState): void {
  const win = window.open('', '_blank', 'width=980,height=780');
  if (!win) return;

  const totalBars = getTotalBars(s);
  const barsPerSys = 4;
  const tracks = getAllTracks(s);
  const pageW = 900, leftMargin = 98, usableW = pageW - leftMargin - 16;
  const staffH = 32, lineGap = 8, rowStride = 68;

  const systems: string[] = [];
  for (let sb = 0; sb < totalBars; sb += barsPerSys) {
    const eb = Math.min(totalBars - 1, sb + barsPerSys - 1);
    const barW = usableW / (eb - sb + 1);
    const sysH = 30 + tracks.length * rowStride + 14;
    const p: string[] = [`<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${pageW} ${sysH}" style="width:100%;height:auto;display:block;margin-bottom:21px">`];

    for (let b = sb; b <= eb; b++) {
      const bx = leftMargin + (b - sb) * barW;
      p.push(`<text x="${bx + 3}" y="11" font-family="IBM Plex Mono, monospace" font-size="8" fill="#555">${b + 1}</text>`);
      if (b === 0 || s.tempoChanges?.[b]) p.push(`<text x="${bx + 22}" y="11" font-family="Georgia, serif" font-size="9" font-style="italic" font-weight="bold" fill="#111">♩=${getBarTempo(b, s)}</text>`);
      if (b > 0 && isKeyChangeBar(b, s)) p.push(`<text x="${bx + barW - 4}" y="11" text-anchor="end" font-family="IBM Plex Mono, monospace" font-size="7.5" font-weight="bold" fill="#8A5200">Key: ${formatKeyShort(getBarKeyMode(b, s))}</text>`);
      getChordsForBar(b, s).forEach((c) => {
        const cx = bx + ((c.beatOffsetTicks ?? 0) / getBarDurationTicks(b, s)) * barW + 10;
        p.push(`<text x="${cx}" y="23" font-family="Georgia, serif" font-weight="bold" font-size="11" fill="#111">${formatChordSymbol(c)}</text>`);
      });
    }

    tracks.forEach((tr, ti) => {
      const top = 34 + ti * rowStride;
      const clef = getTrackClef(tr);
      const tKey = getTrackKey(tr);
      const escSvg = (t: string) => t.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
      const fullLabel = getTrackDisplayName(tr, s);
      if (fullLabel.length > 13 && fullLabel.includes(' ')) {
        const words = fullLabel.split(/\s+/);
        let l1 = '', l2 = '';
        words.forEach((w) => {
          if (!l1 || (l1 + ' ' + w).length <= 13) l1 = l1 ? `${l1} ${w}` : w;
          else l2 = l2 ? `${l2} ${w}` : w;
        });
        p.push(`<text x="6" y="${top + 14}" font-family="Georgia, serif" font-size="8" font-weight="bold" fill="#222">${escSvg(l1)}</text>`);
        p.push(`<text x="6" y="${top + 24}" font-family="Georgia, serif" font-size="8" font-weight="bold" fill="#222">${escSvg(l2.slice(0, 14))}</text>`);
      } else {
        p.push(`<text x="6" y="${top + 19}" font-family="Georgia, serif" font-size="8.2" font-weight="bold" fill="#222">${escSvg(fullLabel.slice(0, 14))}</text>`);
      }
      for (let li = 0; li < 5; li++) p.push(`<line x1="${leftMargin - 36}" y1="${top + li * lineGap}" x2="${pageW - 16}" y2="${top + li * lineGap}" stroke="#333" stroke-width="0.7"/>`);
      p.push(drawClef(clef, leftMargin - 35, top, '#111', 0.88));
      if (clef !== 'perc') p.push(drawKeySignature(getBarKeyMode(sb, s), leftMargin - 16, top, clef, '#111', 4, 6, 11.5));

      for (let b = sb; b <= eb; b++) {
        const bx = leftMargin + (b - sb) * barW;
        const barStart = getBarStartTick(b, s), barDur = getBarDurationTicks(b, s), barKey = getBarKeyMode(b, s);
        const metrics = getBarChangeHeaderMetrics(b, s);
        const barAlts = new Map<number, number>();
        if (b > sb && metrics.hasKeyChange && clef !== 'perc') {
          p.push(drawKeySignatureChange(metrics.prevKey, metrics.currKey, bx + 3, top, clef, '#111', 4, 5.5, 10.5));
        }
        if (b === 0 || isTimeSigChangeBar(b, s)) {
          const ts = getBarTimeSig(b, s);
          const tsX = b === 0 ? bx + 6 : bx + metrics.timeOffsetX;
          p.push(`<text x="${tsX}" y="${top + 13}" font-family="Georgia, serif" font-size="13" font-weight="bold" text-anchor="middle" fill="#111">${ts.numerator}</text><text x="${tsX}" y="${top + 29}" font-family="Georgia, serif" font-size="13" font-weight="bold" text-anchor="middle" fill="#111">${ts.denominator}</text>`);
        }

        const bl = s.barlines?.[b];
        p.push(`<line x1="${bx}" y1="${top}" x2="${bx}" y2="${top + staffH}" stroke="#222" stroke-width="0.8"/>`);
        if (b === eb) p.push(`<line x1="${bx + barW}" y1="${top}" x2="${bx + barW}" y2="${top + staffH}" stroke="#111" stroke-width="${bl === 'final' || b === totalBars - 1 ? 2.4 : 0.9}"/>`);

        const notes = tr.notes.filter((n) => !n.isRest && n.startTick >= barStart && n.startTick < barStart + barDur).sort((a, b2) => a.startTick - b2.startTick);
        const tOff = tr.role === 'rhythm' ? 0 : getScoreTranspositionOffset(getTrackInstrument(tKey, s), s.concertPitch);
        const ref = getClefRefStep(clef);
        const leftPad = Math.max(18, metrics.padLeft + 4);
        const isCenteredWhole =
          tr.role !== 'rhythm' &&
          notes.length > 0 &&
          notes.every((x) => x.startTick === barStart && classifyDurationTicks(x.durationTicks).type === 'whole' && x.durationTicks >= barDur);

        notes.forEach((n: NoteEvent) => {
          const usableBarW = Math.max(24, barW - leftPad - 8);
          const nx = isCenteredWhole
            ? bx + leftPad + usableBarW / 2
            : bx + leftPad + ((n.startTick - barStart) / barDur) * usableBarW;
          if (tr.role === 'rhythm') {
            const row = DRUM_ROWS.find((r) => r.midi === n.pitchMidi);
            const ny = top + (row ? (row.staffY - 318) * 0.78 : 16);
            p.push(row?.head === 'x'
              ? `<path d="M${nx - 2.5} ${ny - 2.5} L${nx + 2.5} ${ny + 2.5} M${nx + 2.5} ${ny - 2.5} L${nx - 2.5} ${ny + 2.5}" stroke="#111" stroke-width="1.2"/>`
              : `<ellipse cx="${nx}" cy="${ny}" rx="3.5" ry="2.6" fill="#111"/>`);
          } else {
            const sp = spellMidiForKey(n.pitchMidi + tOff, barKey, { explicitAccidental: n.accidental, preferredSpelling: n.preferredSpelling, barAlterations: barAlts });
            const ny = top + 32 - (sp.diatonicStep - ref) * (lineGap / 2);
            const g = accidentalGlyph(sp.accidental);
            if (g) p.push(`<text x="${nx - 10}" y="${ny + 3.5}" font-size="11" font-family="serif" fill="#111">${g}</text>`);
            p.push(`<ellipse cx="${nx}" cy="${ny}" rx="4" ry="2.9" transform="rotate(-18 ${nx} ${ny})" fill="${n.durationTicks >= 960 ? '#fff' : '#111'}" stroke="#111" stroke-width="1.1"/>`);
            if (n.durationTicks < 1920) {
              const up = ny > top + 16;
              const sx = up ? nx + 3.8 : nx - 3.8;
              p.push(`<line x1="${sx}" y1="${ny}" x2="${sx}" y2="${up ? ny - 18 : ny + 18}" stroke="#111" stroke-width="1"/>`);
            }
            if (n.lyric) p.push(`<text x="${nx}" y="${top + 48}" font-size="8" font-family="Georgia, serif" text-anchor="middle" fill="#222">${n.lyric}</text>`);
          }
        });
      }
    });
    p.push('</svg>');
    systems.push(p.join(''));
  }

  win.document.write(`<!DOCTYPE html><html><head><title>${s.metadata.title || 'CadenceLab Score'}</title>
  <style>body{font-family:Georgia,serif;color:#111;background:#fff;margin:28px 36px}h1{text-align:center;margin:0;font-size:26px}.sub{text-align:center;color:#444;font-style:italic;margin:4px 0 8px;font-size:13px}.meta{display:flex;justify-content:space-between;font-size:11px;margin-bottom:18px;border-bottom:1px solid #ddd;padding-bottom:8px}.copy{text-align:center;font-size:10px;color:#666;margin-top:20px}.print-btn{position:fixed;top:12px;right:12px;padding:6px 14px;cursor:pointer}@media print{.print-btn{display:none}body{margin:16px}}</style>
  </head><body><button class="print-btn" onclick="window.print()">Print / Save PDF</button>
  <h1>${s.metadata.title || 'Untitled Composition'}</h1>
  ${s.metadata.subtitle ? `<div class="sub">${s.metadata.subtitle}</div>` : ''}
  <div class="meta"><span>Key: ${s.keyMode} · ${s.concertPitch ? 'Concert Pitch' : 'Transposing Score'}</span><span>${s.metadata.composer || ''}</span></div>
  ${systems.join('')}${s.metadata.copyright ? `<div class="copy">${s.metadata.copyright}</div>` : ''}</body></html>`);
  win.document.close();
}
