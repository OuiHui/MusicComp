import { audioEngine } from '../audio/engine';
import { MAX_BARS, NOTE_NAMES, PPQ, SCALES, makeSynthPatch } from './constants';
import { makeDefaultArp, makeDefaultMaster, makeDefaultMixer } from './grooves';
import { DEFAULT_INSTRUMENT_IDS, getInstrumentById } from './instruments';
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
import { getAllTracks, getChordsForBar, getTotalBars, getTrackClef, getTrackMixer, serializeState } from './state';
import { spellMidiForKey, uid } from './theory';
import type {
  AppState,
  ChordEvent,
  ChordQuality,
  ClefType,
  DynamicLevel,
  NoteEvent,
  PitchedTrack,
  SerializedProject,
  TimeSignature,
} from './types';

export function writeVLQ(value: number): number[] {
  let v = Math.max(0, Math.round(value));
  let buf = v & 0x7f;
  const out: number[] = [];
  while ((v >>= 7) > 0) {
    buf <<= 8;
    buf |= (v & 0x7f) | 0x80;
  }
  while (true) {
    out.push(buf & 0xff);
    if (buf & 0x80) buf >>= 8;
    else break;
  }
  return out;
}

function encodeMetaText(type: number, text: string): number[] {
  const bytes = Array.from(text).map((c) => c.charCodeAt(0) & 0x7f);
  return [0xff, type, ...writeVLQ(bytes.length), ...bytes];
}

function mergeTiedNotes(notes: NoteEvent[]): NoteEvent[] {
  const sorted = [...notes].filter((n) => !n.isRest).sort((a, b) => a.startTick - b.startTick || a.pitchMidi - b.pitchMidi);
  const consumed = new Set<string>();
  const out: NoteEvent[] = [];
  for (let i = 0; i < sorted.length; i++) {
    const curr = sorted[i];
    if (consumed.has(curr.id)) continue;
    let endTick = curr.startTick + curr.durationTicks;
    let chain = curr;
    while (chain.tied) {
      const next = sorted.find(
        (cand) =>
          !consumed.has(cand.id) &&
          cand.pitchMidi === curr.pitchMidi &&
          Math.abs(cand.startTick - endTick) <= 15
      );
      if (!next) break;
      consumed.add(next.id);
      endTick = next.startTick + next.durationTicks;
      chain = next;
    }
    out.push({ ...curr, durationTicks: endTick - curr.startTick });
  }
  return out;
}

// =========================================================================
// STANDARD MIDI FILE EXPORT (.mid)
// =========================================================================

export function buildMidiBytes(s: AppState): Uint8Array {
  const allTracks = getAllTracks(s);
  const totalBars = getTotalBars(s);
  const pitchedChannels = [0, 1, 2, 3, 4, 5, 6, 7, 8, 10, 11, 12];
  let pitchedIdx = 0;

  const tracks = allTracks.map((track, idx) => {
    const events: Array<{ tick: number; bytes: number[] }> = [];
    if (idx === 0) {
      // Bar 0 tempo, time signature, key signature
      for (let b = 0; b < totalBars; b++) {
        const tick = getBarStartTick(b, s);
        if (b === 0 || s.tempoChanges?.[b]) {
          const bpm = getBarTempo(b, s);
          const us = Math.round(60_000_000 / Math.max(1, bpm));
          events.push({ tick, bytes: [0xff, 0x51, 0x03, (us >> 16) & 255, (us >> 8) & 255, us & 255] });
        }
        if (isTimeSigChangeBar(b, s)) {
          const ts = getBarTimeSig(b, s);
          const dd = Math.max(0, Math.round(Math.log2(ts.denominator)));
          events.push({ tick, bytes: [0xff, 0x58, 0x04, ts.numerator & 255, dd & 255, 24, 8] });
        }
        if (isKeyChangeBar(b, s)) {
          const km = getBarKeyMode(b, s);
          const sc = SCALES[km] ?? SCALES['C Major'];
          const mi = km.toLowerCase().includes('minor') ? 1 : 0;
          events.push({ tick, bytes: [0xff, 0x59, 0x02, (sc.fifths + 256) & 255, mi] });
        }
      }
      (s.sections ?? []).forEach((sec) => {
        events.push({ tick: getBarStartTick(sec.bar, s), bytes: encodeMetaText(0x06, sec.name) });
      });
      (s.textMarks ?? []).forEach((tm) => {
        events.push({ tick: getBarStartTick(tm.bar, s) + Math.round(tm.beat * PPQ), bytes: encodeMetaText(0x01, tm.text) });
      });
    }
    events.push({ tick: 0, bytes: encodeMetaText(0x03, track.name) });

    const ch = track.role === 'rhythm' ? 9 : pitchedChannels[pitchedIdx++ % pitchedChannels.length];
    if (track.role !== 'rhythm') {
      const inst = getInstrumentById(track.instrumentId, track.role);
      events.push({ tick: 0, bytes: [0xc0 | ch, Math.max(0, Math.min(127, inst.gmProgram))] });
      const mixer = getTrackMixer(track);
      events.push({ tick: 0, bytes: [0xb0 | ch, 10, Math.max(0, Math.min(127, Math.round((mixer.pan + 1) * 63.5)))] });
    }

    const merged = track.role === 'rhythm' ? track.notes.filter((n) => !n.isRest) : mergeTiedNotes(track.notes);
    merged.forEach((n) => {
      let velMult = 1;
      let durMult = 1;
      const arts = n.articulations ?? [];
      if (arts.includes('staccato')) durMult = 0.45;
      if (arts.includes('staccatissimo')) durMult = 0.25;
      if (arts.includes('tenuto')) durMult = 0.98;
      if (arts.includes('fermata')) durMult = 1.65;
      if (arts.includes('accent')) velMult = 1.2;
      if (arts.includes('marcato')) { velMult = 1.3; durMult = Math.min(durMult, 0.72); }

      const vel = Math.max(1, Math.min(127, Math.round(n.velocity * velMult * 127)));
      const dur = Math.max(15, Math.round(n.durationTicks * durMult));
      if (n.lyric) {
        events.push({ tick: Math.round(n.startTick), bytes: encodeMetaText(0x05, n.lyric) });
      }
      events.push({ tick: Math.round(n.startTick), bytes: [0x90 | ch, n.pitchMidi, vel] });
      events.push({ tick: Math.round(n.startTick + dur), bytes: [0x80 | ch, n.pitchMidi, 0] });
    });
    events.sort((a, b) => a.tick - b.tick);

    const body: number[] = [];
    let lastTick = 0;
    events.forEach((ev) => {
      body.push(...writeVLQ(Math.max(0, ev.tick - lastTick)), ...ev.bytes);
      lastTick = ev.tick;
    });
    body.push(0x00, 0xff, 0x2f, 0x00);

    const len = body.length;
    return [
      0x4d, 0x54, 0x72, 0x6b,
      (len >> 24) & 255, (len >> 16) & 255, (len >> 8) & 255, len & 255,
      ...body,
    ];
  });

  const header = [
    0x4d, 0x54, 0x68, 0x64,
    0, 0, 0, 6,
    0, 1,
    0, tracks.length,
    (PPQ >> 8) & 255, PPQ & 255,
  ];
  return new Uint8Array(header.concat(...tracks));
}

// =========================================================================
// STANDARD MIDI FILE IMPORT (.mid)
// =========================================================================

function readVLQ(bytes: Uint8Array, pos: number): { value: number; next: number } {
  let value = 0;
  let i = pos;
  while (i < bytes.length) {
    const b = bytes[i++];
    value = (value << 7) | (b & 0x7f);
    if ((b & 0x80) === 0) break;
  }
  return { value, next: i };
}

function fifthsToKeyMode(fifths: number, isMinor: boolean): string {
  const majorKeys: Record<number, string> = {
    [-6]: 'Gb Major', [-5]: 'Db Major', [-4]: 'Ab Major', [-3]: 'Eb Major', [-2]: 'Bb Major', [-1]: 'F Major',
    0: 'C Major', 1: 'G Major', 2: 'D Major', 3: 'A Major', 4: 'E Major', 5: 'B Major', 6: 'F# Major',
  };
  const minorKeys: Record<number, string> = {
    [-6]: 'Eb Minor', [-5]: 'Bb Minor', [-4]: 'F Minor', [-3]: 'C Minor', [-2]: 'G Minor', [-1]: 'D Minor',
    0: 'A Minor', 1: 'E Minor', 2: 'B Minor', 3: 'F# Minor', 4: 'C# Minor', 5: 'G# Minor',
  };
  return (isMinor ? minorKeys[fifths] : majorKeys[fifths]) ?? 'C Major';
}

export function parseMidiBytes(bytes: Uint8Array): SerializedProject {
  if (bytes.length < 14 || String.fromCharCode(...bytes.slice(0, 4)) !== 'MThd') {
    throw new Error('Not a valid Standard MIDI (.mid) file.');
  }
  const numTracks = (bytes[10] << 8) | bytes[11];
  const division = (bytes[12] << 8) | bytes[13];
  const ticksScale = division > 0 ? PPQ / division : 1;

  let pos = 14;
  let bpm = 108;
  let timeSignature: TimeSignature = { numerator: 4, denominator: 4 };
  let keyMode = 'C Major';
  const rawTimeSigs: Array<{ tick: number; ts: TimeSignature }> = [];
  const rawTempos: Array<{ tick: number; bpm: number }> = [];
  const parsedTracks: Array<{ name: string; isDrum: boolean; notes: NoteEvent[]; program: number }> = [];

  for (let t = 0; t < numTracks && pos + 8 <= bytes.length; t++) {
    const chunkId = String.fromCharCode(...bytes.slice(pos, pos + 4));
    const chunkLen = (bytes[pos + 4] << 24) | (bytes[pos + 5] << 16) | (bytes[pos + 6] << 8) | bytes[pos + 7];
    pos += 8;
    const end = Math.min(bytes.length, pos + chunkLen);
    if (chunkId !== 'MTrk') { pos = end; continue; }

    let tick = 0;
    let runningStatus = 0;
    let name = `Track ${t + 1}`;
    let isDrum = false;
    let program = 0;
    const openNotes = new Map<string, { startTick: number; velocity: number; pitch: number }>();
    const notes: NoteEvent[] = [];

    while (pos < end) {
      const vlq = readVLQ(bytes, pos);
      tick += Math.round(vlq.value * ticksScale);
      pos = vlq.next;
      if (pos >= end) break;

      let status = bytes[pos];
      if (status < 0x80) {
        status = runningStatus;
      } else {
        pos++;
        if (status < 0xf0) runningStatus = status;
      }

      if (status === 0xff) {
        const metaType = bytes[pos++];
        const lenInfo = readVLQ(bytes, pos);
        pos = lenInfo.next;
        const metaData = bytes.slice(pos, pos + lenInfo.value);
        pos += lenInfo.value;
        if (metaType === 0x03) {
          name = String.fromCharCode(...metaData).trim() || name;
        } else if (metaType === 0x51 && metaData.length === 3) {
          const us = (metaData[0] << 16) | (metaData[1] << 8) | metaData[2];
          const nextBpm = Math.max(40, Math.min(240, Math.round(60_000_000 / Math.max(1, us))));
          rawTempos.push({ tick, bpm: nextBpm });
          if (tick === 0) bpm = nextBpm;
        } else if (metaType === 0x58 && metaData.length >= 2) {
          const ts = normalizeTimeSig({ numerator: metaData[0], denominator: Math.pow(2, metaData[1]) as 2 | 4 | 8 | 16 });
          rawTimeSigs.push({ tick, ts });
          if (tick === 0) timeSignature = ts;
        } else if (metaType === 0x59 && metaData.length >= 2) {
          const sf = metaData[0] > 127 ? metaData[0] - 256 : metaData[0];
          const mi = metaData[1] === 1;
          if (tick === 0) keyMode = fifthsToKeyMode(sf, mi);
        }
      } else if (status === 0xf0 || status === 0xf7) {
        const lenInfo = readVLQ(bytes, pos);
        pos = lenInfo.next + lenInfo.value;
      } else {
        const hi = status & 0xf0;
        const ch = status & 0x0f;
        if (ch === 9) isDrum = true;
        const d1 = bytes[pos++] ?? 0;
        const d2 = hi === 0xc0 || hi === 0xd0 ? 0 : (bytes[pos++] ?? 0);

        if (hi === 0xc0 && ch !== 9) {
          program = d1;
        } else if (hi === 0x90 && d2 > 0) {
          openNotes.set(`${ch}:${d1}`, { startTick: tick, velocity: Math.max(0.12, +(d2 / 127).toFixed(2)), pitch: d1 });
        } else if (hi === 0x80 || (hi === 0x90 && d2 === 0)) {
          const key = `${ch}:${d1}`;
          const open = openNotes.get(key);
          if (open) {
            notes.push({
              id: uid(),
              pitchMidi: open.pitch,
              startTick: open.startTick,
              durationTicks: Math.max(60, tick - open.startTick),
              velocity: open.velocity,
            });
            openNotes.delete(key);
          }
        }
      }
    }

    if (notes.length > 0) parsedTracks.push({ name, isDrum, notes, program });
    pos = end;
  }

  const maxTick = parsedTracks.reduce(
    (mx, tr) => Math.max(mx, ...tr.notes.map((n) => n.startTick + n.durationTicks)),
    PPQ * 4
  );
  const approxBarTicks = timeSignature.numerator * ((PPQ * 4) / timeSignature.denominator);
  const totalBars = Math.max(1, Math.min(MAX_BARS, Math.ceil(maxTick / approxBarTicks)));

  const melodyNotes: NoteEvent[] = [];
  const harmonyNotes: NoteEvent[] = [];
  const bassNotes: NoteEvent[] = [];
  const rhythmNotes: NoteEvent[] = [];
  const extraTracks: PitchedTrack[] = [];

  parsedTracks.forEach((tr) => {
    const lower = tr.name.toLowerCase();
    if (tr.isDrum || lower.includes('drum') || lower.includes('perc') || lower.includes('rhythm')) {
      rhythmNotes.push(...tr.notes);
    } else if (bassNotes.length === 0 && (lower.includes('bass') || tr.notes.reduce((s, n) => s + n.pitchMidi, 0) / tr.notes.length < 48)) {
      bassNotes.push(...tr.notes);
    } else if (melodyNotes.length === 0) {
      melodyNotes.push(...tr.notes);
    } else if (harmonyNotes.length === 0) {
      harmonyNotes.push(...tr.notes);
    } else if (extraTracks.length < 6) {
      extraTracks.push({
        role: 'melody',
        id: `extra-${uid()}`,
        name: tr.name.toUpperCase().slice(0, 14),
        sub: 'Imported MIDI',
        instrumentId: DEFAULT_INSTRUMENT_IDS.melody,
        muted: false,
        solo: false,
        volume: 0.72,
        notes: tr.notes,
        synth: makeSynthPatch('melody'),
        mixer: makeDefaultMixer(24),
        arp: makeDefaultArp(),
      });
    }
  });

  const timeSigChanges: Record<number, TimeSignature> = {};
  rawTimeSigs.forEach(({ tick, ts }) => {
    if (tick > 0) {
      const b = Math.min(totalBars - 1, Math.floor(tick / approxBarTicks));
      if (b > 0) timeSigChanges[b] = ts;
    }
  });

  const tempoChanges: Record<number, { bpm: number }> = {};
  rawTempos.forEach(({ tick, bpm: tb }) => {
    if (tick > 0) {
      const b = Math.min(totalBars - 1, Math.floor(tick / approxBarTicks));
      if (b > 0) tempoChanges[b] = { bpm: tb };
    }
  });

  const chords: ChordEvent[] = Array.from({ length: totalBars }, (_, b) => ({
    id: uid(),
    bar: b,
    beatOffsetTicks: 0,
    root: NOTE_NAMES[(SCALES[keyMode] ?? SCALES['C Major']).root] ?? 'C',
    quality: keyMode.toLowerCase().includes('minor') ? 'min' : 'maj',
    voicing: 'close',
    inversion: 0,
    strum: 16,
  }));

  return {
    version: 3,
    bpm,
    keyMode,
    timeSignature,
    timeSigChanges,
    tempoChanges,
    swing: 0,
    sidechainDepth: 0,
    totalBars,
    chords,
    tracks: { melody: melodyNotes, harmony: harmonyNotes, bass: bassNotes, rhythm: rhythmNotes },
    master: makeDefaultMaster(),
    extraTracks,
  };
}

// =========================================================================
// MUSICXML 3.1 EXPORT (.musicxml)
// =========================================================================

function xmlEsc(text: string): string {
  return text
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;');
}

const STEP_LETTERS = ['C', 'D', 'E', 'F', 'G', 'A', 'B'];
const QUALITY_TO_XML_KIND: Record<ChordQuality, string> = {
  maj: 'major',
  min: 'minor',
  aug: 'augmented',
  dim: 'diminished',
  maj7: 'major-seventh',
  min7: 'minor-seventh',
  dom7: 'dominant',
  dim7: 'diminished-seventh',
  m7b5: 'half-diminished',
  mMaj7: 'major-minor',
  maj9: 'major-ninth',
  min9: 'minor-ninth',
  dom9: 'dominant-ninth',
  '6': 'major-sixth',
  min6: 'minor-sixth',
  add9: 'major-ninth',
  sus2: 'suspended-second',
  sus4: 'suspended-fourth',
  '7sus4': 'suspended-fourth',
  '5': 'power',
};

const XML_KIND_TO_QUALITY: Record<string, ChordQuality> = {
  major: 'maj',
  minor: 'min',
  augmented: 'aug',
  diminished: 'dim',
  'major-seventh': 'maj7',
  'minor-seventh': 'min7',
  dominant: 'dom7',
  'diminished-seventh': 'dim7',
  'half-diminished': 'm7b5',
  'major-minor': 'mMaj7',
  'major-ninth': 'maj9',
  'minor-ninth': 'min9',
  'dominant-ninth': 'dom9',
  'major-sixth': '6',
  'minor-sixth': 'min6',
  'suspended-second': 'sus2',
  'suspended-fourth': 'sus4',
  power: '5',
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
    '  <work>',
    `    <work-title>${xmlEsc(s.metadata?.title || 'Untitled Composition')}</work-title>`,
    '  </work>',
    '  <identification>',
    `    <creator type="composer">${xmlEsc(s.metadata?.composer || 'CadenceLab User')}</creator>`,
    `    <rights>${xmlEsc(s.metadata?.copyright || '')}</rights>`,
    '  </identification>',
    '  <part-list>',
  ];

  tracks.forEach((tr, i) => {
    lines.push(`    <score-part id="P${i + 1}">`);
    lines.push(`      <part-name>${xmlEsc(tr.name)}</part-name>`);
    if (tr.role !== 'rhythm') {
      const inst = getInstrumentById(tr.instrumentId, tr.role);
      lines.push(`      <midi-instrument id="P${i + 1}-I1"><midi-program>${inst.gmProgram + 1}</midi-program></midi-instrument>`);
    }
    lines.push('    </score-part>');
  });
  lines.push('  </part-list>');

  tracks.forEach((tr, i) => {
    lines.push(`  <part id="P${i + 1}">`);
    const clef = getTrackClef(tr);
    const clefInfo = clefToXml(clef);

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
        if (b === 0 || isKeyChangeBar(b, s)) {
          lines.push(`        <key><fifths>${sc.fifths}</fifths><mode>${barKey.toLowerCase().includes('minor') ? 'minor' : 'major'}</mode></key>`);
        }
        if (b === 0 || isTimeSigChangeBar(b, s)) {
          lines.push(`        <time><beats>${ts.numerator}</beats><beat-type>${ts.denominator}</beat-type></time>`);
        }
        if (b === 0) {
          lines.push(`        <clef><sign>${clefInfo.sign}</sign><line>${clefInfo.line}</line>${clefInfo.octChange ? `<clef-octave-change>${clefInfo.octChange}</clef-octave-change>` : ''}</clef>`);
        }
        lines.push('      </attributes>');
      }

      if (i === 0 && (b === 0 || s.tempoChanges?.[b])) {
        const bpm = getBarTempo(b, s);
        lines.push(`      <direction placement="above"><direction-type><metronome><beat-unit>quarter</beat-unit><per-minute>${bpm}</per-minute></metronome></direction-type><sound tempo="${bpm}"/></direction>`);
      }

      // Repeat start barline
      if ((s.repeatStarts ?? []).includes(b) || (b === 0 && s.barlines?.[b] === 'repeat-start')) {
        lines.push('      <barline location="left"><bar-style>heavy-light</bar-style><repeat direction="forward"/></barline>');
      }

      // Dynamics at this bar on track 0 or matching track
      (s.dynamics ?? [])
        .filter((d) => d.bar === b && (d.trackKey === 'all' || (i === 0 && d.trackKey === 'melody')))
        .forEach((d) => {
          lines.push(`      <direction placement="below"><direction-type><dynamics><${d.level}/></dynamics></direction-type></direction>`);
        });

      // Chords on part 1
      if (i === 0) {
        getChordsForBar(b, s).forEach((ch) => {
          const step = ch.root[0].toUpperCase();
          const alter = ch.root.includes('#') ? 1 : ch.root.includes('b') ? -1 : 0;
          lines.push('      <harmony>');
          lines.push(`        <root><root-step>${step}</root-step>${alter ? `<root-alter>${alter}</root-alter>` : ''}</root>`);
          lines.push(`        <kind>${QUALITY_TO_XML_KIND[ch.quality] ?? 'major'}</kind>`);
          if (ch.bassNote) {
            const bStep = ch.bassNote[0].toUpperCase();
            const bAlt = ch.bassNote.includes('#') ? 1 : ch.bassNote.includes('b') ? -1 : 0;
            lines.push(`        <bass><bass-step>${bStep}</bass-step>${bAlt ? `<bass-alter>${bAlt}</bass-alter>` : ''}</bass>`);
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
            const sp = spellMidiForKey(n.pitchMidi, barKey, {
              explicitAccidental: n.accidental,
              preferredSpelling: n.preferredSpelling,
              barAlterations: barAlter,
            });
            lines.push(`        <pitch><step>${STEP_LETTERS[sp.deg]}</step>${sp.alter ? `<alter>${sp.alter}</alter>` : ''}<octave>${sp.octave}</octave></pitch>`);
          }
          lines.push(`        <duration>${dur}</duration>`);
          if (n.tied) lines.push('        <tie type="start"/>');
          lines.push(`        <voice>${n.voice ?? 1}</voice>`);
          lines.push(`        <type>${cls.type}</type>`);
          if (cls.dotted) lines.push('        <dot/>');
          if (n.tuplet) {
            lines.push(`        <time-modification><actual-notes>${n.tuplet.actual}</actual-notes><normal-notes>${n.tuplet.normal}</normal-notes></time-modification>`);
          }
          if (n.articulations?.length || n.ornament || n.tied || n.slurStart || n.slurEnd) {
            lines.push('        <notations>');
            if (n.tied) lines.push('          <tied type="start"/>');
            if (n.slurStart) lines.push('          <slur type="start"/>');
            if (n.slurEnd) lines.push('          <slur type="stop"/>');
            if (n.articulations?.length) {
              lines.push('          <articulations>');
              n.articulations.forEach((a) => {
                if (a === 'staccato') lines.push('            <staccato/>');
                if (a === 'staccatissimo') lines.push('            <staccatissimo/>');
                if (a === 'tenuto') lines.push('            <tenuto/>');
                if (a === 'accent') lines.push('            <accent/>');
                if (a === 'marcato') lines.push('            <strong-accent type="up"/>');
              });
              lines.push('          </articulations>');
              if (n.articulations.includes('fermata')) lines.push('          <fermata type="upright"/>');
            }
            if (n.ornament) {
              lines.push('          <ornaments>');
              if (n.ornament === 'trill') lines.push('            <trill-mark/>');
              if (n.ornament === 'mordent') lines.push('            <mordent/>');
              if (n.ornament === 'turn') lines.push('            <turn/>');
              lines.push('          </ornaments>');
            }
            lines.push('        </notations>');
          }
          if (n.lyric) {
            lines.push(`        <lyric number="1"><text>${xmlEsc(n.lyric)}</text></lyric>`);
          }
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
        const style = bl === 'double' ? 'light-light' : bl === 'repeat-end' || bl === 'repeat-both' || bl === 'final' || b === totalBars - 1 ? 'light-heavy' : 'regular';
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

// =========================================================================
// MUSICXML IMPORT (.musicxml / .xml)
// =========================================================================

const STEP_TO_PC: Record<string, number> = { C: 0, D: 2, E: 4, F: 5, G: 7, A: 9, B: 11 };

export function parseMusicXml(xmlText: string): SerializedProject {
  if (typeof DOMParser === 'undefined') {
    throw new Error('MusicXML import requires a browser DOMParser.');
  }
  const doc = new DOMParser().parseFromString(xmlText, 'application/xml');
  if (doc.querySelector('parsererror')) {
    throw new Error('Invalid MusicXML file.');
  }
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
        const beats = Number(timeEl.querySelector('beats')?.textContent) || 4;
        const bt = Number(timeEl.querySelector('beat-type')?.textContent) || 4;
        const ts = normalizeTimeSig({ numerator: beats, denominator: bt as 2 | 4 | 8 | 16 });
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
        if (['ppp', 'pp', 'p', 'mp', 'mf', 'f', 'ff', 'fff'].includes(lv)) {
          dynamics.push({ id: uid(), bar: b, beat: 0, trackKey: 'all', level: lv });
        }
      });

      if (pIdx === 0) {
        meas.querySelectorAll('harmony').forEach((hEl) => {
          const rs = hEl.querySelector('root > root-step')?.textContent || 'C';
          const ra = Number(hEl.querySelector('root > root-alter')?.textContent) || 0;
          const root = ra === 1 ? `${rs}#` : ra === -1 ? `${rs}b` : rs;
          const kind = hEl.querySelector('kind')?.textContent?.trim() || 'major';
          const quality: ChordQuality = XML_KIND_TO_QUALITY[kind] ?? 'maj';
          const bs = hEl.querySelector('bass > bass-step')?.textContent;
          const ba = Number(hEl.querySelector('bass > bass-alter')?.textContent) || 0;
          const bassNote = bs ? (ba === 1 ? `${bs}#` : ba === -1 ? `${bs}b` : bs) : undefined;
          chords.push({ id: uid(), bar: b, beatOffsetTicks: 0, root, quality, voicing: 'close', inversion: 0, strum: 16, bassNote });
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
            let midi = 60;
            if (pitchEl) {
              const step = pitchEl.querySelector('step')?.textContent || 'C';
              const oct = Number(pitchEl.querySelector('octave')?.textContent) || 4;
              const alt = Number(pitchEl.querySelector('alter')?.textContent) || 0;
              midi = Math.max(21, Math.min(108, (oct + 1) * 12 + (STEP_TO_PC[step] ?? 0) + alt));
            } else if (isDrum) {
              midi = 38;
            }
            const lyric = child.querySelector('lyric > text')?.textContent?.trim() || undefined;
            const tied = Boolean(child.querySelector('tie[type="start"]'));
            notes.push({
              id: uid(),
              pitchMidi: midi,
              startTick: start,
              durationTicks: durTicks,
              velocity: 0.8,
              lyric,
              tied,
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

  const melodyNotes: NoteEvent[] = [];
  const harmonyNotes: NoteEvent[] = [];
  const bassNotes: NoteEvent[] = [];
  const rhythmNotes: NoteEvent[] = [];
  const extraTracks: PitchedTrack[] = [];

  tracksOut.forEach((tr) => {
    if (tr.isDrum) rhythmNotes.push(...tr.notes);
    else if (bassNotes.length === 0 && tr.clef === 'bass') bassNotes.push(...tr.notes);
    else if (melodyNotes.length === 0) melodyNotes.push(...tr.notes);
    else if (harmonyNotes.length === 0) harmonyNotes.push(...tr.notes);
    else if (extraTracks.length < 6) {
      extraTracks.push({
        role: 'melody',
        id: `extra-${uid()}`,
        name: tr.name.toUpperCase().slice(0, 14),
        sub: 'Imported MusicXML',
        instrumentId: DEFAULT_INSTRUMENT_IDS.melody,
        clef: tr.clef,
        muted: false,
        solo: false,
        volume: 0.72,
        notes: tr.notes,
        synth: makeSynthPatch('melody'),
        mixer: makeDefaultMixer(24),
        arp: makeDefaultArp(),
      });
    }
  });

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
    tracks: { melody: melodyNotes, harmony: harmonyNotes, bass: bassNotes, rhythm: rhythmNotes },
    master: makeDefaultMaster(),
    extraTracks,
  };
}

// =========================================================================
// DOWNLOAD HELPERS
// =========================================================================

export function downloadMIDI(s: AppState): void {
  const bytes = buildMidiBytes(s);
  const blob = new Blob([bytes.buffer as ArrayBuffer], { type: 'audio/midi' });
  const a = document.createElement('a');
  const url = URL.createObjectURL(blob);
  a.href = url;
  a.download = `${(s.metadata?.title || 'cadencelab').toLowerCase().replace(/[^a-z0-9]+/g, '-')}.mid`;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

export function downloadMusicXml(s: AppState): void {
  const xml = buildMusicXml(s);
  const blob = new Blob([xml], { type: 'application/vnd.recordare.musicxml+xml' });
  const a = document.createElement('a');
  const url = URL.createObjectURL(blob);
  a.href = url;
  a.download = `${(s.metadata?.title || 'cadencelab').toLowerCase().replace(/[^a-z0-9]+/g, '-')}.musicxml`;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

export function downloadScoreSVG(s: AppState): void {
  const svg = document.getElementById('score-svg');
  if (!(svg instanceof SVGSVGElement)) return;
  const clone = svg.cloneNode(true) as SVGSVGElement;
  clone.setAttribute('xmlns', 'http://www.w3.org/2000/svg');
  const bg = document.createElementNS('http://www.w3.org/2000/svg', 'rect');
  bg.setAttribute('width', '100%');
  bg.setAttribute('height', '100%');
  bg.setAttribute('fill', '#17191C');
  clone.insertBefore(bg, clone.firstChild);
  const blob = new Blob([new XMLSerializer().serializeToString(clone)], { type: 'image/svg+xml' });
  const a = document.createElement('a');
  const url = URL.createObjectURL(blob);
  a.href = url;
  a.download = `${(s.metadata?.title || 'cadencelab').toLowerCase().replace(/[^a-z0-9]+/g, '-')}.svg`;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

export async function downloadWAV(s: AppState): Promise<void> {
  const bytes = await audioEngine.renderSongToWav();
  const blob = new Blob([bytes.buffer as ArrayBuffer], { type: 'audio/wav' });
  const a = document.createElement('a');
  const url = URL.createObjectURL(blob);
  a.href = url;
  a.download = `${(s.metadata?.title || 'cadencelab').toLowerCase().replace(/[^a-z0-9]+/g, '-')}.wav`;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

export async function downloadStemWAV(s: AppState, trackKey: string): Promise<void> {
  const bytes = await audioEngine.renderSongToWav(trackKey);
  const blob = new Blob([bytes.buffer as ArrayBuffer], { type: 'audio/wav' });
  const a = document.createElement('a');
  const url = URL.createObjectURL(blob);
  a.href = url;
  a.download = `${(s.metadata?.title || 'cadencelab').toLowerCase().replace(/[^a-z0-9]+/g, '-')}-stem-${trackKey}.wav`;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

export function downloadJSON(s: AppState): void {
  const blob = new Blob([serializeState(s)], { type: 'application/json' });
  const a = document.createElement('a');
  const url = URL.createObjectURL(blob);
  a.href = url;
  a.download = `${(s.metadata?.title || 'cadencelab').toLowerCase().replace(/[^a-z0-9]+/g, '-')}.json`;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

export function validateProjectJSON(raw: string): SerializedProject {
  const parsed = JSON.parse(raw) as Partial<SerializedProject>;
  if (!parsed || typeof parsed !== 'object') {
    throw new Error('Invalid project file format.');
  }
  if (!Array.isArray(parsed.chords) || parsed.chords.length < 1 || parsed.chords.length > MAX_BARS * 4) {
    throw new Error(`Project must contain between 1 and ${MAX_BARS} bars of chords.`);
  }
  if (
    !parsed.tracks ||
    !Array.isArray(parsed.tracks.melody) ||
    !Array.isArray(parsed.tracks.harmony) ||
    !Array.isArray(parsed.tracks.bass) ||
    !Array.isArray(parsed.tracks.rhythm)
  ) {
    throw new Error('Project is missing one or more required tracks.');
  }
  return {
    version: parsed.version ?? 1,
    bpm: typeof parsed.bpm === 'number' ? parsed.bpm : 108,
    keyMode: typeof parsed.keyMode === 'string' ? parsed.keyMode : 'C Major',
    swing: typeof parsed.swing === 'number' ? parsed.swing : 12,
    sidechainDepth: typeof parsed.sidechainDepth === 'number' ? parsed.sidechainDepth : 35,
    activeBlueprint: parsed.activeBlueprint,
    totalBars: parsed.totalBars ?? parsed.chords.length,
    loopEnabled: parsed.loopEnabled,
    loopStartBar: parsed.loopStartBar,
    loopEndBar: parsed.loopEndBar,
    drumKit: parsed.drumKit,
    drumPads: parsed.drumPads,
    automations: parsed.automations,
    timeSignature: parsed.timeSignature,
    timeSigChanges: parsed.timeSigChanges,
    keyChanges: parsed.keyChanges,
    tempoChanges: parsed.tempoChanges,
    metadata: parsed.metadata,
    dynamics: parsed.dynamics,
    hairpins: parsed.hairpins,
    barlines: parsed.barlines,
    repeatStarts: parsed.repeatStarts,
    voltas: parsed.voltas,
    navMarkers: parsed.navMarkers,
    textMarks: parsed.textMarks,
    concertPitch: parsed.concertPitch,
    sections: parsed.sections,
    master: parsed.master,
    chords: parsed.chords,
    tracks: parsed.tracks,
    synths: parsed.synths,
    instruments: parsed.instruments,
    clefs: parsed.clefs,
    mixers: parsed.mixers,
    arps: parsed.arps,
    extraTracks: parsed.extraTracks,
  };
}
