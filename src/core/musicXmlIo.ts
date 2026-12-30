import { MAX_BARS, PPQ, SCALES } from './constants';
import { makeDefaultMaster } from './grooves';
import { getInstrumentById } from './instruments';
import { assignImportedTracks, fifthsToKeyMode } from './io';
import {
  classifyDurationTicks,
  getBarDurationTicks,
  getBarKeyMode,
  getBarStartTick,
  getBarTempo,
  getBarTimeSig,
  isKeyChangeBar,
  isTimeSigChangeBar,
  normalizeTimeSig,
} from './meter';
import { getAllTracks, getChordsForBar, getTotalBars, getTrackClef, getTrackDisplayName } from './state';
import { spellMidiForKey, uid } from './theory';
import type { AppState, ChordEvent, ChordQuality, ClefType, DynamicLevel, NoteEvent, SerializedProject, TimeSignature } from './types';

function xmlEsc(text: string): string {
  return text.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&apos;');
}

const STEP_LETTERS = ['C', 'D', 'E', 'F', 'G', 'A', 'B'];
const STEP_TO_PC: Record<string, number> = { C: 0, D: 2, E: 4, F: 5, G: 7, A: 9, B: 11 };

const QUALITY_TO_XML_KIND: Record<ChordQuality, string> = {
  maj: 'major', min: 'minor', aug: 'augmented', dim: 'diminished',
  maj7: 'major-seventh', min7: 'minor-seventh', dom7: 'dominant', dim7: 'diminished-seventh',
  m7b5: 'half-diminished', mMaj7: 'major-minor', maj9: 'major-ninth', min9: 'minor-ninth',
  dom9: 'dominant-ninth', '6': 'major-sixth', min6: 'minor-sixth', add9: 'major-ninth',
  sus2: 'suspended-second', sus4: 'suspended-fourth', '7sus4': 'suspended-fourth', '5': 'power',
};

const XML_KIND_TO_QUALITY: Record<string, ChordQuality> = {
  major: 'maj', minor: 'min', augmented: 'aug', diminished: 'dim',
  'major-seventh': 'maj7', 'minor-seventh': 'min7', dominant: 'dom7', 'diminished-seventh': 'dim7',
  'half-diminished': 'm7b5', 'major-minor': 'mMaj7', 'major-ninth': 'maj9', 'minor-ninth': 'min9',
  'dominant-ninth': 'dom9', 'major-sixth': '6', 'minor-sixth': 'min6',
  'suspended-second': 'sus2', 'suspended-fourth': 'sus4', power: '5',
};

function clefToXml(clef: ClefType): { sign: string; line: number; octChange?: number } {
  switch (clef) {
    case 'bass':      return { sign: 'F', line: 4 };
    case 'alto':      return { sign: 'C', line: 3 };
    case 'tenor':     return { sign: 'C', line: 4 };
    case 'treble8va': return { sign: 'G', line: 2, octChange: 1 };
    case 'treble8vb': return { sign: 'G', line: 2, octChange: -1 };
    case 'perc':      return { sign: 'percussion', line: 2 };
    default:          return { sign: 'G', line: 2 };
  }
}

export function buildMusicXml(s: AppState): string {
  const totalBars = getTotalBars(s);
  const tracks = getAllTracks(s);
  const lines: string[] = [
    '<?xml version="1.0" encoding="UTF-8"?>',
    '<!DOCTYPE score-partwise PUBLIC "-//Recordare//DTD MusicXML 3.1 Partwise//EN" "http://www.musicxml.org/dtds/partwise.dtd">',
    '<score-partwise version="3.1">',
    `  <work><work-title>${xmlEsc(s.metadata?.title || 'Untitled Composition')}</work-title></work>`,
    `  <identification><creator type="composer">${xmlEsc(s.metadata?.composer || 'CadenceLab User')}</creator><rights>${xmlEsc(s.metadata?.copyright || '')}</rights></identification>`,
    '  <part-list>',
  ];

  tracks.forEach((tr, i) => {
    lines.push(`    <score-part id="P${i + 1}">`);
    lines.push(`      <part-name>${xmlEsc(getTrackDisplayName(tr, s))}</part-name>`);
    if (tr.role !== 'rhythm') {
      const inst = getInstrumentById(tr.instrumentId, tr.role);
      lines.push(`      <midi-instrument id="P${i + 1}-I1"><midi-program>${inst.gmProgram + 1}</midi-program></midi-instrument>`);
    }
    lines.push('    </score-part>');
  });
  lines.push('  </part-list>');

  tracks.forEach((tr, i) => {
    lines.push(`  <part id="P${i + 1}">`);
    const clefInfo = clefToXml(getTrackClef(tr));

    for (let b = 0; b < totalBars; b++) {
      lines.push(`    <measure number="${b + 1}">`);
      const barStart = getBarStartTick(b, s);
      const barDur = getBarDurationTicks(b, s);
      const barEnd = barStart + barDur;
      const barKey = getBarKeyMode(b, s);
      const sc = SCALES[barKey] ?? SCALES['C Major'];
      const ts = getBarTimeSig(b, s);

      if (b === 0 || isKeyChangeBar(b, s) || isTimeSigChangeBar(b, s)) {
        lines.push('      <attributes>');
        if (b === 0) lines.push(`        <divisions>${PPQ}</divisions>`);
        if (b === 0 || isKeyChangeBar(b, s)) lines.push(`        <key><fifths>${sc.fifths}</fifths><mode>${barKey.toLowerCase().includes('minor') ? 'minor' : 'major'}</mode></key>`);
        if (b === 0 || isTimeSigChangeBar(b, s)) lines.push(`        <time><beats>${ts.numerator}</beats><beat-type>${ts.denominator}</beat-type></time>`);
        if (b === 0) lines.push(`        <clef><sign>${clefInfo.sign}</sign><line>${clefInfo.line}</line>${clefInfo.octChange ? `<clef-octave-change>${clefInfo.octChange}</clef-octave-change>` : ''}</clef>`);
        lines.push('      </attributes>');
      }

      if (i === 0 && (b === 0 || s.tempoChanges?.[b])) {
        const bpm = getBarTempo(b, s);
        lines.push(`      <direction placement="above"><direction-type><metronome><beat-unit>quarter</beat-unit><per-minute>${bpm}</per-minute></metronome></direction-type><sound tempo="${bpm}"/></direction>`);
      }
      if ((s.repeatStarts ?? []).includes(b) || (b === 0 && s.barlines?.[b] === 'repeat-start')) {
        lines.push('      <barline location="left"><bar-style>heavy-light</bar-style><repeat direction="forward"/></barline>');
      }

      (s.dynamics ?? [])
        .filter((d) => d.bar === b && (d.trackKey === 'all' || (i === 0 && d.trackKey === 'melody')))
        .forEach((d) => lines.push(`      <direction placement="below"><direction-type><dynamics><${d.level}/></dynamics></direction-type></direction>`));

      if (i === 0) {
        getChordsForBar(b, s).forEach((ch) => {
          const alter = ch.root.includes('#') ? 1 : ch.root.includes('b') ? -1 : 0;
          lines.push('      <harmony>');
          lines.push(`        <root><root-step>${ch.root[0].toUpperCase()}</root-step>${alter ? `<root-alter>${alter}</root-alter>` : ''}</root>`);
          lines.push(`        <kind>${QUALITY_TO_XML_KIND[ch.quality] ?? 'major'}</kind>`);
          if (ch.bassNote) {
            const bAlt = ch.bassNote.includes('#') ? 1 : ch.bassNote.includes('b') ? -1 : 0;
            lines.push(`        <bass><bass-step>${ch.bassNote[0].toUpperCase()}</bass-step>${bAlt ? `<bass-alter>${bAlt}</bass-alter>` : ''}</bass>`);
          }
          lines.push('      </harmony>');
        });
      }

      const barNotes = tr.notes
        .filter((n) => n.startTick >= barStart && n.startTick < barEnd)
        .sort((a, b) => a.startTick - b.startTick || a.pitchMidi - b.pitchMidi);

      if (!barNotes.length) {
        lines.push(`      <note><rest/><duration>${barDur}</duration><type>whole</type></note>`);
      } else {
        let cursor = barStart;
        const barAlter = new Map<number, number>();
        for (let ni = 0; ni < barNotes.length; ni++) {
          const n = barNotes[ni];
          if (n.startTick > cursor) {
            const gap = n.startTick - cursor;
            const cls = classifyDurationTicks(gap);
            lines.push(`      <note><rest/><duration>${gap}</duration><type>${cls.type}</type>${cls.dotted ? '<dot/>' : ''}</note>`);
            cursor = n.startTick;
          }
          const isChord = ni > 0 && n.startTick === barNotes[ni - 1].startTick;
          const dur = Math.max(30, Math.min(barEnd - n.startTick, n.durationTicks));
          const cls = classifyDurationTicks(dur);
          lines.push('      <note>');
          if (isChord) lines.push('        <chord/>');
          if (n.isRest) {
            lines.push('        <rest/>');
          } else if (tr.role === 'rhythm') {
            lines.push('        <unpitched><display-step>B</display-step><display-octave>4</display-octave></unpitched>');
          } else {
            const sp = spellMidiForKey(n.pitchMidi, barKey, { explicitAccidental: n.accidental, preferredSpelling: n.preferredSpelling, barAlterations: barAlter });
            lines.push(`        <pitch><step>${STEP_LETTERS[sp.deg]}</step>${sp.alter ? `<alter>${sp.alter}</alter>` : ''}<octave>${sp.octave}</octave></pitch>`);
          }
          lines.push(`        <duration>${dur}</duration>`);
          if (n.tied) lines.push('        <tie type="start"/>');
          lines.push(`        <voice>${n.voice ?? 1}</voice>`);
          lines.push(`        <type>${cls.type}</type>`);
          if (cls.dotted) lines.push('        <dot/>');
          if (n.tuplet) lines.push(`        <time-modification><actual-notes>${n.tuplet.actual}</actual-notes><normal-notes>${n.tuplet.normal}</normal-notes></time-modification>`);
          if (n.articulations?.length || n.ornament || n.tied || n.slurStart || n.slurEnd) {
            lines.push('        <notations>');
            if (n.tied) lines.push('          <tied type="start"/>');
            if (n.slurStart) lines.push('          <slur type="start"/>');
            if (n.slurEnd) lines.push('          <slur type="stop"/>');
            if (n.articulations?.length) {
              lines.push('          <articulations>');
              n.articulations.forEach((a) => {
                const tag = a === 'marcato' ? 'strong-accent type="up"' : a !== 'fermata' ? a : '';
                if (tag) lines.push(`            <${tag}/>`);
              });
              lines.push('          </articulations>');
              if (n.articulations.includes('fermata')) lines.push('          <fermata type="upright"/>');
            }
            if (n.ornament && n.ornament !== 'grace') {
              const oTag = n.ornament === 'trill' ? 'trill-mark' : n.ornament;
              lines.push(`          <ornaments><${oTag}/></ornaments>`);
            }
            lines.push('        </notations>');
          }
          if (n.lyric) lines.push(`        <lyric number="1"><text>${xmlEsc(n.lyric)}</text></lyric>`);
          lines.push('      </note>');
          if (!isChord) cursor = Math.max(cursor, n.startTick + dur);
        }
        if (cursor < barEnd) {
          const gap = barEnd - cursor;
          const cls = classifyDurationTicks(gap);
          lines.push(`      <note><rest/><duration>${gap}</duration><type>${cls.type}</type>${cls.dotted ? '<dot/>' : ''}</note>`);
        }
      }

      const bl = s.barlines?.[b];
      if (bl === 'repeat-end' || bl === 'repeat-both' || bl === 'double' || bl === 'final' || b === totalBars - 1) {
        const style = bl === 'double' ? 'light-light' : 'light-heavy';
        const rep = bl === 'repeat-end' || bl === 'repeat-both' ? '<repeat direction="backward"/>' : '';
        lines.push(`      <barline location="right"><bar-style>${style}</bar-style>${rep}</barline>`);
      }
      lines.push('    </measure>');
    }
    lines.push('  </part>');
  });

  lines.push('</score-partwise>');
  return lines.join('\n');
}

export function parseMusicXml(xmlText: string): SerializedProject {
  if (typeof DOMParser === 'undefined') throw new Error('MusicXML import requires a browser DOMParser.');
  const doc = new DOMParser().parseFromString(xmlText, 'application/xml');
  if (doc.querySelector('parsererror')) throw new Error('Invalid MusicXML file.');
  const title = doc.querySelector('work > work-title')?.textContent?.trim() || 'Imported Score';
  const composer = doc.querySelector('identification > creator[type="composer"]')?.textContent?.trim() || '';
  const partEls = Array.from(doc.querySelectorAll('part'));
  if (!partEls.length) throw new Error('MusicXML contains no parts.');

  const partNames = new Map<string, string>();
  doc.querySelectorAll('part-list > score-part').forEach((sp) => {
    const id = sp.getAttribute('id') || '';
    partNames.set(id, sp.querySelector('part-name')?.textContent?.trim() || id);
  });

  let bpm = 108;
  let timeSignature: TimeSignature = { numerator: 4, denominator: 4 };
  let keyMode = 'C Major';
  const timeSigChanges: Record<number, TimeSignature> = {};
  const keyChanges: Record<number, string> = {};
  const tempoChanges: Record<number, { bpm: number }> = {};
  const dynamics: Array<{ id: string; bar: number; beat: number; trackKey: string; level: DynamicLevel }> = [];
  const chords: ChordEvent[] = [];
  const tracksOut: Array<{ name: string; isDrum: boolean; notes: NoteEvent[]; clef?: ClefType }> = [];
  let maxBars = 1;

  partEls.forEach((partEl, pIdx) => {
    const pid = partEl.getAttribute('id') || `P${pIdx + 1}`;
    const name = partNames.get(pid) || `Part ${pIdx + 1}`;
    let divisions = PPQ;
    let absTick = 0;
    const notes: NoteEvent[] = [];
    let isDrum = false;
    let clef: ClefType | undefined;

    const measures = Array.from(partEl.querySelectorAll('measure'));
    maxBars = Math.max(maxBars, Math.min(MAX_BARS, measures.length));

    measures.slice(0, MAX_BARS).forEach((meas, b) => {
      const divEl = meas.querySelector('attributes > divisions');
      if (divEl?.textContent) divisions = Math.max(1, Number(divEl.textContent) || PPQ);
      const scale = PPQ / divisions;

      const timeEl = meas.querySelector('attributes > time');
      if (timeEl && pIdx === 0) {
        const ts = normalizeTimeSig({
          numerator: Number(timeEl.querySelector('beats')?.textContent) || 4,
          denominator: (Number(timeEl.querySelector('beat-type')?.textContent) || 4) as 2 | 4 | 8 | 16,
        });
        if (b === 0) timeSignature = ts;
        else timeSigChanges[b] = ts;
      }

      const keyEl = meas.querySelector('attributes > key');
      if (keyEl && pIdx === 0) {
        const fifths = Number(keyEl.querySelector('fifths')?.textContent) || 0;
        const minor = (keyEl.querySelector('mode')?.textContent || '').toLowerCase() === 'minor';
        const km = fifthsToKeyMode(fifths, minor);
        if (b === 0) keyMode = km;
        else keyChanges[b] = km;
      }

      const clefEl = meas.querySelector('attributes > clef');
      if (clefEl) {
        const sign = clefEl.querySelector('sign')?.textContent || 'G';
        const line = Number(clefEl.querySelector('line')?.textContent) || 2;
        if (sign === 'percussion') { isDrum = true; clef = 'perc'; }
        else if (sign === 'F') clef = 'bass';
        else if (sign === 'C' && line === 3) clef = 'alto';
        else if (sign === 'C' && line === 4) clef = 'tenor';
        else clef = 'treble';
      }

      const soundTempo = meas.querySelector('direction sound[tempo]');
      if (soundTempo && pIdx === 0) {
        const tBpm = Math.max(40, Math.min(240, Math.round(Number(soundTempo.getAttribute('tempo')) || 108)));
        if (b === 0) bpm = tBpm;
        else tempoChanges[b] = { bpm: tBpm };
      }

      meas.querySelectorAll('direction dynamics > *').forEach((dEl) => {
        const lv = dEl.tagName.toLowerCase() as DynamicLevel;
        if (['ppp', 'pp', 'p', 'mp', 'mf', 'f', 'ff', 'fff'].includes(lv)) dynamics.push({ id: uid(), bar: b, beat: 0, trackKey: 'all', level: lv });
      });

      if (pIdx === 0) {
        meas.querySelectorAll('harmony').forEach((hEl) => {
          const rs = hEl.querySelector('root > root-step')?.textContent || 'C';
          const ra = Number(hEl.querySelector('root > root-alter')?.textContent) || 0;
          const bs = hEl.querySelector('bass > bass-step')?.textContent;
          const ba = Number(hEl.querySelector('bass > bass-alter')?.textContent) || 0;
          chords.push({
            id: uid(),
            bar: b,
            beatOffsetTicks: 0,
            root: ra === 1 ? `${rs}#` : ra === -1 ? `${rs}b` : rs,
            quality: XML_KIND_TO_QUALITY[hEl.querySelector('kind')?.textContent?.trim() || 'major'] ?? 'maj',
            voicing: 'close',
            inversion: 0,
            strum: 16,
            bassNote: bs ? (ba === 1 ? `${bs}#` : ba === -1 ? `${bs}b` : bs) : undefined,
          });
        });
      }

      let measCursor = absTick;
      let lastNoteStart = absTick;
      let maxMeasTick = absTick;
      Array.from(meas.children).forEach((child) => {
        if (child.tagName === 'backup') {
          measCursor = Math.max(absTick, measCursor - Math.round((Number(child.querySelector('duration')?.textContent) || 0) * scale));
        } else if (child.tagName === 'forward') {
          measCursor += Math.round((Number(child.querySelector('duration')?.textContent) || 0) * scale);
        } else if (child.tagName === 'note') {
          const isChord = Boolean(child.querySelector('chord'));
          const isRest = Boolean(child.querySelector('rest'));
          const durTicks = Math.max(30, Math.round((Number(child.querySelector('duration')?.textContent) || 480) * scale));
          const start = isChord ? lastNoteStart : measCursor;
          if (!isRest) {
            const pitchEl = child.querySelector('pitch');
            let midi = isDrum ? 38 : 60;
            if (pitchEl) {
              const step = pitchEl.querySelector('step')?.textContent || 'C';
              const oct = Number(pitchEl.querySelector('octave')?.textContent) || 4;
              const alt = Number(pitchEl.querySelector('alter')?.textContent) || 0;
              midi = Math.max(21, Math.min(108, (oct + 1) * 12 + (STEP_TO_PC[step] ?? 0) + alt));
            }
            notes.push({
              id: uid(),
              pitchMidi: midi,
              startTick: start,
              durationTicks: durTicks,
              velocity: 0.8,
              lyric: child.querySelector('lyric > text')?.textContent?.trim() || undefined,
              tied: Boolean(child.querySelector('tie[type="start"]')),
            });
          }
          if (!isChord) {
            lastNoteStart = measCursor;
            measCursor += durTicks;
            maxMeasTick = Math.max(maxMeasTick, measCursor);
          }
        }
      });
      absTick = maxMeasTick > absTick ? maxMeasTick : absTick + Math.round(timeSignature.numerator * (PPQ * 4 / timeSignature.denominator));
    });
    tracksOut.push({ name, isDrum, notes, clef });
  });

  const assigned = assignImportedTracks(
    tracksOut.map((tr) => ({ ...tr, isBassHint: tr.clef === 'bass' })),
    'Imported MusicXML'
  );

  for (let b = 0; b < maxBars; b++) {
    if (!chords.some((c) => c.bar === b)) {
      chords.push({ id: uid(), bar: b, beatOffsetTicks: 0, root: 'C', quality: 'maj', voicing: 'close', inversion: 0, strum: 16 });
    }
  }
  chords.sort((a, b) => a.bar - b.bar);

  return {
    version: 3,
    bpm,
    keyMode,
    timeSignature,
    timeSigChanges,
    keyChanges,
    tempoChanges,
    metadata: { title, subtitle: '', composer, copyright: '' },
    dynamics,
    swing: 0,
    sidechainDepth: 0,
    totalBars: maxBars,
    chords,
    tracks: assigned.tracks,
    master: makeDefaultMaster(),
    extraTracks: assigned.extraTracks,
  };
}
