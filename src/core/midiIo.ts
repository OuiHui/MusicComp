import { MAX_BARS, NOTE_NAMES, PPQ, SCALES } from './constants';
import { makeDefaultMaster } from './grooves';
import { getInstrumentById } from './instruments';
import { assignImportedTracks, fifthsToKeyMode } from './io';
import {
  getBarKeyMode,
  getBarStartTick,
  getBarTempo,
  getBarTimeSig,
  isKeyChangeBar,
  isTimeSigChangeBar,
  normalizeTimeSig,
} from './meter';
import { getAllTracks, getTotalBars, getTrackDisplayName, getTrackMixer } from './state';
import { uid } from './theory';
import type { AppState, ChordEvent, NoteEvent, SerializedProject, TimeSignature } from './types';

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
  for (const curr of sorted) {
    if (consumed.has(curr.id)) continue;
    let endTick = curr.startTick + curr.durationTicks;
    let chain = curr;
    while (chain.tied) {
      const next = sorted.find(
        (cand) => !consumed.has(cand.id) && cand.pitchMidi === curr.pitchMidi && Math.abs(cand.startTick - endTick) <= 15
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

export function buildMidiBytes(s: AppState): Uint8Array {
  const allTracks = getAllTracks(s);
  const totalBars = getTotalBars(s);
  const pitchedChannels = [0, 1, 2, 3, 4, 5, 6, 7, 8, 10, 11, 12];
  let pitchedIdx = 0;

  const tracks = allTracks.map((track, idx) => {
    const events: Array<{ tick: number; bytes: number[] }> = [];
    if (idx === 0) {
      for (let b = 0; b < totalBars; b++) {
        const tick = getBarStartTick(b, s);
        if (b === 0 || s.tempoChanges?.[b]) {
          const us = Math.round(60_000_000 / Math.max(1, getBarTempo(b, s)));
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
          events.push({ tick, bytes: [0xff, 0x59, 0x02, (sc.fifths + 256) & 255, km.toLowerCase().includes('minor') ? 1 : 0] });
        }
      }
      (s.sections ?? []).forEach((sec) => events.push({ tick: getBarStartTick(sec.bar, s), bytes: encodeMetaText(0x06, sec.name) }));
      (s.textMarks ?? []).forEach((tm) => events.push({ tick: getBarStartTick(tm.bar, s) + Math.round(tm.beat * PPQ), bytes: encodeMetaText(0x01, tm.text) }));
    }
    events.push({ tick: 0, bytes: encodeMetaText(0x03, getTrackDisplayName(track, s)) });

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
      if (n.lyric) events.push({ tick: Math.round(n.startTick), bytes: encodeMetaText(0x05, n.lyric) });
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
    return [0x4d, 0x54, 0x72, 0x6b, (len >> 24) & 255, (len >> 16) & 255, (len >> 8) & 255, len & 255, ...body];
  });

  const header = [0x4d, 0x54, 0x68, 0x64, 0, 0, 0, 6, 0, 1, 0, tracks.length, (PPQ >> 8) & 255, PPQ & 255];
  return new Uint8Array(header.concat(...tracks));
}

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
  const parsedTracks: Array<{ name: string; isDrum: boolean; notes: NoteEvent[] }> = [];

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
    const openNotes = new Map<string, { startTick: number; velocity: number; pitch: number }>();
    const notes: NoteEvent[] = [];

    while (pos < end) {
      const vlq = readVLQ(bytes, pos);
      tick += Math.round(vlq.value * ticksScale);
      pos = vlq.next;
      if (pos >= end) break;

      let status = bytes[pos];
      if (status < 0x80) status = runningStatus;
      else { pos++; if (status < 0xf0) runningStatus = status; }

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
          if (tick === 0) keyMode = fifthsToKeyMode(sf, metaData[1] === 1);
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

        if (hi === 0x90 && d2 > 0) {
          openNotes.set(`${ch}:${d1}`, { startTick: tick, velocity: Math.max(0.12, +(d2 / 127).toFixed(2)), pitch: d1 });
        } else if (hi === 0x80 || (hi === 0x90 && d2 === 0)) {
          const key = `${ch}:${d1}`;
          const open = openNotes.get(key);
          if (open) {
            notes.push({ id: uid(), pitchMidi: open.pitch, startTick: open.startTick, durationTicks: Math.max(60, tick - open.startTick), velocity: open.velocity });
            openNotes.delete(key);
          }
        }
      }
    }

    if (notes.length > 0) parsedTracks.push({ name, isDrum, notes });
    pos = end;
  }

  const maxTick = parsedTracks.reduce((mx, tr) => Math.max(mx, ...tr.notes.map((n) => n.startTick + n.durationTicks)), PPQ * 4);
  const approxBarTicks = timeSignature.numerator * ((PPQ * 4) / timeSignature.denominator);
  const totalBars = Math.max(1, Math.min(MAX_BARS, Math.ceil(maxTick / approxBarTicks)));

  const assigned = assignImportedTracks(
    parsedTracks.map((tr) => ({
      ...tr,
      isDrum: tr.isDrum || /drum|perc|rhythm/i.test(tr.name),
      isBassHint: /bass/i.test(tr.name) || tr.notes.reduce((s, n) => s + n.pitchMidi, 0) / tr.notes.length < 48,
    })),
    'Imported MIDI'
  );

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
    tracks: assigned.tracks,
    master: makeDefaultMaster(),
    extraTracks: assigned.extraTracks,
  };
}
