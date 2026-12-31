#!/usr/bin/env node
/**
 * CadenceLab Direct Score CLI
 * Zero-dependency tool for inspecting, checking clashes, and surgically editing
 * both CadenceLab project `.json` files and Standard MIDI `.mid` files.
 *
 * Usage:
 *   node scripts/score-cli.mjs inspect <file> [--json]
 *   node scripts/score-cli.mjs transpose <file> --track <name> --semitones <n> [--bars 1-2] [-o <out>]
 *   node scripts/score-cli.mjs replace <file> --track <name> --from <pitch> --to <pitch> [--bars 1-2] [-o <out>]
 *   node scripts/score-cli.mjs patch <file> <patch.json|-> [-o <out>]
 */

import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';

const NOTE_NAMES = ['C', 'C#', 'D', 'D#', 'E', 'F', 'F#', 'G', 'G#', 'A', 'A#', 'B'];
const FLAT_MAP = { Cb: -1, Db: 1, Eb: 3, Fb: 4, Gb: 6, Ab: 8, Bb: 10 };
const SHARP_MAP = {
  C: 0, 'C#': 1, D: 2, 'D#': 3, E: 4, 'E#': 5,
  F: 5, 'F#': 6, G: 7, 'G#': 8, A: 9, 'A#': 10, B: 11, 'B#': 12,
};

export function midiToName(n) {
  const clamped = Math.max(0, Math.min(127, Math.round(n)));
  return `${NOTE_NAMES[clamped % 12]}${Math.floor(clamped / 12) - 1}`;
}

export function nameToMidi(input) {
  if (typeof input === 'number' && Number.isFinite(input)) {
    return Math.max(0, Math.min(127, Math.round(input)));
  }
  const s = String(input).trim();
  if (/^\d+$/.test(s)) return Math.max(0, Math.min(127, Number(s)));
  const m = s.match(/^([A-Ga-g])([#b]?)(-?\d+)$/);
  if (!m) throw new Error(`Invalid pitch name: "${input}" (expected e.g. E4, G#4, Bb3, or MIDI 0-127)`);
  const letter = m[1].toUpperCase();
  const acc = m[2];
  const oct = Number(m[3]);
  const key = `${letter}${acc}`;
  const pc = key in FLAT_MAP ? FLAT_MAP[key] : SHARP_MAP[key];
  if (pc === undefined) throw new Error(`Invalid pitch class in "${input}"`);
  const midi = (oct + 1) * 12 + pc;
  if (midi < 0 || midi > 127) throw new Error(`Pitch out of MIDI range (0-127): "${input}"`);
  return midi;
}

function parseBarRange(rangeStr) {
  if (!rangeStr) return null;
  const s = String(rangeStr).trim();
  const m = s.match(/^(\d+)(?:\s*-\s*(\d+))?$/);
  if (!m) throw new Error(`Invalid bar range "${rangeStr}" (expected e.g. 1 or 1-2)`);
  const start = Number(m[1]);
  const end = m[2] ? Number(m[2]) : start;
  if (start < 1 || end < start) throw new Error(`Invalid bar range "${rangeStr}"`);
  return [start, end];
}

function barContainsTick(barRange, tick, barTicks) {
  if (!barRange) return true;
  const bar = Math.floor(tick / barTicks) + 1;
  return bar >= barRange[0] && bar <= barRange[1];
}

function trackMatches(candidateName, query) {
  if (!query || query === '*' || query.toLowerCase() === 'all') return true;
  const c = String(candidateName).trim().toLowerCase();
  const q = String(query).trim().toLowerCase();
  return c === q || c.includes(q);
}

// =========================================================================
// MIDI PARSER & WRITER (SMF Format 0 / 1, lossless event preservation)
// =========================================================================

function readVLQ(buf, pos) {
  let val = 0;
  while (true) {
    const b = buf[pos++];
    val = (val << 7) | (b & 0x7f);
    if ((b & 0x80) === 0) return [val, pos];
  }
}

function writeVLQ(value) {
  let v = Math.max(0, Math.round(value));
  let buf = v & 0x7f;
  const out = [];
  while ((v >>= 7) > 0) {
    buf = (buf << 8) | (v & 0x7f) | 0x80;
  }
  while (true) {
    out.push(buf & 0xff);
    if (buf & 0x80) buf >>= 8;
    else break;
  }
  return out;
}

export function parseMidi(buf) {
  const data = buf instanceof Uint8Array ? buf : new Uint8Array(buf);
  const view = new DataView(data.buffer, data.byteOffset, data.byteLength);
  if (String.fromCharCode(data[0], data[1], data[2], data[3]) !== 'MThd') {
    throw new Error('Not a valid MIDI file (missing MThd header).');
  }
  const hdrLen = view.getUint32(4, false);
  const format = view.getUint16(8, false);
  const numTracks = view.getUint16(10, false);
  const ppq = view.getUint16(12, false);
  let pos = 8 + hdrLen;

  const tracks = [];
  let bpm = 120;
  let timeSig = { numerator: 4, denominator: 4 };
  let keySig = { fifths: 0, minor: 0 };

  for (let t = 0; t < numTracks; t++) {
    if (String.fromCharCode(data[pos], data[pos + 1], data[pos + 2], data[pos + 3]) !== 'MTrk') {
      throw new Error(`Expected MTrk chunk at offset ${pos}.`);
    }
    const tlen = view.getUint32(pos + 4, false);
    const tdata = data.subarray(pos + 8, pos + 8 + tlen);
    pos += 8 + tlen;

    let tp = 0;
    let tick = 0;
    let runningStatus = null;
    let name = `Track ${t}`;
    let defaultChannel = 0;
    const otherEvents = [];
    const notes = [];
    const active = new Map();

    while (tp < tdata.length) {
      let delta;
      [delta, tp] = readVLQ(tdata, tp);
      tick += delta;
      if (tp >= tdata.length) break;

      let status = tdata[tp];
      if (status < 0x80) {
        status = runningStatus;
      } else {
        tp++;
        if (status < 0xf0) runningStatus = status;
      }

      if (status === 0xff) {
        const mtype = tdata[tp++];
        let mlen;
        [mlen, tp] = readVLQ(tdata, tp);
        const mdata = tdata.slice(tp, tp + mlen);
        tp += mlen;
        if (mtype === 0x2f) continue; // End of track re-emitted on write
        if (mtype === 0x03) {
          name = new TextDecoder('latin1').decode(mdata);
        } else if (mtype === 0x51 && mdata.length === 3) {
          const us = (mdata[0] << 16) | (mdata[1] << 8) | mdata[2];
          if (us > 0) bpm = Math.round((60_000_000 / us) * 100) / 100;
        } else if (mtype === 0x58 && mdata.length >= 2) {
          timeSig = { numerator: mdata[0], denominator: 2 ** mdata[1] };
        } else if (mtype === 0x59 && mdata.length >= 2) {
          const sf = mdata[0] > 127 ? mdata[0] - 256 : mdata[0];
          keySig = { fifths: sf, minor: mdata[1] };
        }
        otherEvents.push({ tick, bytes: [0xff, mtype, ...writeVLQ(mdata.length), ...mdata], metaType: mtype });
      } else if (status === 0xf0 || status === 0xf7) {
        let slen;
        [slen, tp] = readVLQ(tdata, tp);
        const sdata = tdata.slice(tp, tp + slen);
        tp += slen;
        otherEvents.push({ tick, bytes: [status, ...writeVLQ(sdata.length), ...sdata] });
      } else {
        const etype = status & 0xf0;
        const ch = status & 0x0f;
        defaultChannel = ch;
        if (etype === 0xc0 || etype === 0xd0) {
          const d1 = tdata[tp++];
          otherEvents.push({ tick, bytes: [status, d1] });
        } else {
          const d1 = tdata[tp++];
          const d2 = tdata[tp++];
          if (etype === 0x90 && d2 > 0) {
            const k = `${ch}:${d1}`;
            if (!active.has(k)) active.set(k, []);
            active.get(k).push({ startTick: tick, velocity: d2, channel: ch, pitch: d1 });
          } else if (etype === 0x80 || (etype === 0x90 && d2 === 0)) {
            const k = `${ch}:${d1}`;
            const list = active.get(k);
            if (list && list.length > 0) {
              const n = list.shift();
              notes.push({
                startTick: n.startTick,
                durationTicks: Math.max(1, tick - n.startTick),
                pitch: n.pitch,
                velocity: n.velocity,
                channel: n.channel,
              });
            }
          } else {
            otherEvents.push({ tick, bytes: [status, d1, d2] });
          }
        }
      }
    }

    for (const list of active.values()) {
      for (const n of list) {
        notes.push({
          startTick: n.startTick,
          durationTicks: ppq,
          pitch: n.pitch,
          velocity: n.velocity,
          channel: n.channel,
        });
      }
    }
    notes.sort((a, b) => a.startTick - b.startTick || a.pitch - b.pitch);
    tracks.push({ index: t, name, channel: defaultChannel, otherEvents, notes });
  }

  return { kind: 'midi', format, ppq, bpm, timeSig, keySig, tracks };
}

export function writeMidi(doc) {
  const chunks = [];
  const hdr = new Uint8Array(14);
  const hv = new DataView(hdr.buffer);
  hdr.set([0x4d, 0x54, 0x68, 0x64], 0);
  hv.setUint32(4, 6, false);
  hv.setUint16(8, doc.format ?? 1, false);
  hv.setUint16(10, doc.tracks.length, false);
  hv.setUint16(12, doc.ppq, false);
  chunks.push(hdr);

  for (const track of doc.tracks) {
    const events = [];
    for (const ev of track.otherEvents) {
      events.push({ tick: Math.round(ev.tick), order: 0, bytes: ev.bytes });
    }
    for (const n of track.notes) {
      const ch = n.channel ?? track.channel ?? 0;
      const pitch = Math.max(0, Math.min(127, Math.round(n.pitch)));
      const vel = Math.max(1, Math.min(127, Math.round(n.velocity)));
      const start = Math.max(0, Math.round(n.startTick));
      const end = start + Math.max(1, Math.round(n.durationTicks));
      events.push({ tick: start, order: 2, bytes: [0x90 | ch, pitch, vel] });
      events.push({ tick: end, order: 1, bytes: [0x80 | ch, pitch, 0] });
    }
    events.sort((a, b) => a.tick - b.tick || a.order - b.order);

    const body = [];
    let prevTick = 0;
    for (const ev of events) {
      body.push(...writeVLQ(ev.tick - prevTick));
      body.push(...ev.bytes);
      prevTick = ev.tick;
    }
    body.push(0x00, 0xff, 0x2f, 0x00);

    const trk = new Uint8Array(8 + body.length);
    const tv = new DataView(trk.buffer);
    trk.set([0x4d, 0x54, 0x72, 0x6b], 0);
    tv.setUint32(4, body.length, false);
    trk.set(body, 8);
    chunks.push(trk);
  }

  const total = chunks.reduce((s, c) => s + c.length, 0);
  const out = new Uint8Array(total);
  let off = 0;
  for (const c of chunks) {
    out.set(c, off);
    off += c.length;
  }
  return out;
}

// =========================================================================
// UNIFIED LOADER / SAVER (.mid and CadenceLab .json)
// =========================================================================

function loadScoreFile(filePath) {
  const ext = path.extname(filePath).toLowerCase();
  if (ext === '.mid' || ext === '.midi') {
    return parseMidi(fs.readFileSync(filePath));
  }
  if (ext === '.json') {
    const raw = JSON.parse(fs.readFileSync(filePath, 'utf8'));
    if (!raw?.tracks || !Array.isArray(raw.tracks.melody)) {
      throw new Error('JSON file is not a valid CadenceLab project (missing tracks).');
    }
    return { kind: 'json', raw };
  }
  throw new Error(`Unsupported file extension "${ext}". Expected .mid, .midi, or .json.`);
}

function saveScoreFile(doc, outPath) {
  if (doc.kind === 'midi') {
    fs.writeFileSync(outPath, writeMidi(doc));
  } else {
    fs.writeFileSync(outPath, JSON.stringify(doc.raw, null, 2) + '\n', 'utf8');
  }
}

function getNormalizedTracks(doc) {
  if (doc.kind === 'midi') {
    return {
      ppq: doc.ppq,
      bpm: doc.bpm,
      timeSig: doc.timeSig,
      keyLabel: `fifths=${doc.keySig.fifths} ${doc.keySig.minor ? 'minor' : 'major'}`,
      tracks: doc.tracks.map((t) => ({
        key: t.name,
        label: t.name,
        notes: t.notes,
        isMidi: true,
        ref: t,
      })),
    };
  }
  const s = doc.raw;
  const ppq = 480;
  const bpm = s.bpm ?? 108;
  const ts = s.timeSig ?? { numerator: 4, denominator: 4 };
  const tracks = [];
  for (const role of ['melody', 'harmony', 'bass', 'rhythm']) {
    const arr = s.tracks[role] ?? [];
    const customName = s.trackMeta?.[role]?.name;
    tracks.push({
      key: role,
      label: customName || role,
      notes: arr.filter((n) => !n.isRest),
      isMidi: false,
      ref: arr,
    });
  }
  for (const extra of s.extraTracks ?? []) {
    tracks.push({
      key: extra.id,
      label: extra.name || extra.instrumentId || extra.id,
      notes: (extra.notes ?? []).filter((n) => !n.isRest),
      isMidi: false,
      ref: extra.notes,
    });
  }
  return { ppq, bpm, timeSig: ts, keyLabel: s.keyMode ?? 'C Major', tracks };
}

function barTicksOf(meta) {
  return Math.round(meta.ppq * meta.timeSig.numerator * (4 / meta.timeSig.denominator));
}

function getPitch(n, isMidi) {
  return isMidi ? n.pitch : n.pitchMidi;
}

function setPitch(n, isMidi, val) {
  const clamped = Math.max(0, Math.min(127, Math.round(val)));
  if (isMidi) n.pitch = clamped;
  else n.pitchMidi = clamped;
}

// =========================================================================
// ANALYSIS: INSPECT & CLASH DETECTION
// =========================================================================

export function detectClashes(doc) {
  const meta = getNormalizedTracks(doc);
  const bt = barTicksOf(meta);
  const all = [];
  for (const tr of meta.tracks) {
    if (tr.key === 'rhythm' || tr.ref?.channel === 9) continue;
    for (const n of tr.notes) {
      all.push({
        start: n.startTick,
        end: n.startTick + n.durationTicks,
        pitch: getPitch(n, tr.isMidi),
        track: tr.label,
      });
    }
  }
  if (!all.length) return [];
  const maxTick = Math.max(...all.map((n) => n.end));
  const totalBars = Math.ceil(maxTick / bt);
  const beatsPerBar = Math.max(1, Math.round(bt / meta.ppq));
  const clashes = [];

  for (let b = 0; b < totalBars; b++) {
    for (let beat = 0; beat < beatsPerBar; beat++) {
      const t0 = b * bt + beat * meta.ppq;
      const t1 = t0 + meta.ppq;
      const sounding = all.filter((n) => n.start < t1 && n.end > t0);
      if (sounding.length < 2) continue;
      const pcs = [...new Set(sounding.map((n) => n.pitch % 12))].sort((a, c) => a - c);
      const pairs = [];
      for (let i = 0; i < pcs.length; i++) {
        for (let j = i + 1; j < pcs.length; j++) {
          const d = pcs[j] - pcs[i];
          if (d === 1 || d === 11) {
            pairs.push(`${NOTE_NAMES[pcs[i]]}/${NOTE_NAMES[pcs[j]]}`);
          }
        }
      }
      if (pairs.length) {
        clashes.push({
          bar: b + 1,
          beat: beat + 1,
          pitchClasses: pcs.map((p) => NOTE_NAMES[p]),
          pairs,
        });
      }
    }
  }
  return clashes;
}

function inspectDoc(doc, asJson) {
  const meta = getNormalizedTracks(doc);
  const bt = barTicksOf(meta);
  const clashes = detectClashes(doc);

  if (asJson) {
    console.log(JSON.stringify({
      kind: doc.kind,
      ppq: meta.ppq,
      bpm: meta.bpm,
      timeSig: `${meta.timeSig.numerator}/${meta.timeSig.denominator}`,
      key: meta.keyLabel,
      tracks: meta.tracks.map((t) => ({
        key: t.key,
        label: t.label,
        noteCount: t.notes.length,
        notes: t.notes.map((n) => ({
          bar: Math.floor(n.startTick / bt) + 1,
          beat: Math.round(((n.startTick % bt) / meta.ppq + 1) * 100) / 100,
          pitch: midiToName(getPitch(n, t.isMidi)),
          midi: getPitch(n, t.isMidi),
          durationBeats: Math.round((n.durationTicks / meta.ppq) * 100) / 100,
        })),
      })),
      clashes,
    }, null, 2));
    return;
  }

  console.log(`${doc.kind.toUpperCase()} | ${meta.bpm} BPM | ${meta.timeSig.numerator}/${meta.timeSig.denominator} | ${meta.keyLabel} | PPQ=${meta.ppq}`);
  for (const tr of meta.tracks) {
    console.log(`\n[${tr.label}] (${tr.notes.length} notes)`);
    if (!tr.notes.length) continue;
    const byBar = new Map();
    for (const n of tr.notes) {
      const b = Math.floor(n.startTick / bt) + 1;
      if (!byBar.has(b)) byBar.set(b, []);
      byBar.get(b).push(n);
    }
    for (const [b, list] of [...byBar.entries()].sort((a, c) => a[0] - c[0])) {
      const byBeat = new Map();
      for (const n of list) {
        const beatKey = Math.round(((n.startTick % bt) / meta.ppq + 1) * 100) / 100;
        if (!byBeat.has(beatKey)) byBeat.set(beatKey, []);
        byBeat.get(beatKey).push(n);
      }
      const parts = [...byBeat.entries()].sort((a, c) => a[0] - c[0]).map(([beat, ns]) => {
        const nstr = ns
          .sort((a, c) => getPitch(a, tr.isMidi) - getPitch(c, tr.isMidi))
          .map((n) => `${midiToName(getPitch(n, tr.isMidi))}(${(n.durationTicks / meta.ppq).toFixed(2)}b)`)
          .join(',');
        return `@${beat}:[${nstr}]`;
      });
      console.log(`  Bar ${b}: ${parts.join('  ')}`);
    }
  }

  if (clashes.length) {
    console.log(`\nSemitone clashes (${clashes.length}):`);
    for (const c of clashes) {
      console.log(`  Bar ${c.bar} Beat ${c.beat}: ${c.pairs.join(', ')}  (pcs: ${c.pitchClasses.join(' ')})`);
    }
  } else {
    console.log('\nSemitone clashes: none');
  }
}

// =========================================================================
// MUTATIONS
// =========================================================================

export function applyPatchOps(doc, ops) {
  const meta = getNormalizedTracks(doc);
  const bt = barTicksOf(meta);
  const summary = [];

  for (const op of ops) {
    if (op.op === 'setTempo') {
      const bpm = Number(op.bpm);
      if (!Number.isFinite(bpm) || bpm <= 0) throw new Error(`Invalid bpm: ${op.bpm}`);
      if (doc.kind === 'json') {
        doc.raw.bpm = bpm;
      } else {
        const us = Math.round(60_000_000 / bpm);
        const bytes = [0xff, 0x51, 0x03, (us >> 16) & 255, (us >> 8) & 255, us & 255];
        const t0 = doc.tracks[0];
        const existing = t0.otherEvents.find((e) => e.metaType === 0x51 && e.tick === 0);
        if (existing) existing.bytes = bytes;
        else t0.otherEvents.unshift({ tick: 0, metaType: 0x51, bytes });
        doc.bpm = bpm;
      }
      summary.push(`setTempo -> ${bpm} BPM`);
      continue;
    }

    if (op.op === 'setKey') {
      if (doc.kind === 'json') {
        doc.raw.keyMode = String(op.keyMode);
        summary.push(`setKey -> ${doc.raw.keyMode}`);
      } else {
        summary.push(`setKey skipped (MIDI key signature change not requested as fifths)`);
      }
      continue;
    }

    const barRange = parseBarRange(op.bars);
    const targets = meta.tracks.filter((t) => trackMatches(t.label, op.track) || trackMatches(t.key, op.track));
    if (!targets.length) throw new Error(`No track matched "${op.track}".`);

    if (op.op === 'transpose') {
      const semi = Number(op.semitones);
      if (!Number.isFinite(semi)) throw new Error(`Invalid semitones: ${op.semitones}`);
      let count = 0;
      for (const tr of targets) {
        for (const n of tr.notes) {
          if (!barContainsTick(barRange, n.startTick, bt)) continue;
          setPitch(n, tr.isMidi, getPitch(n, tr.isMidi) + semi);
          count++;
        }
      }
      summary.push(`transpose "${op.track}" by ${semi >= 0 ? '+' : ''}${semi} semitones (${count} notes)`);
    } else if (op.op === 'replace') {
      const fromMidi = nameToMidi(op.from);
      const toMidi = nameToMidi(op.to);
      let count = 0;
      for (const tr of targets) {
        for (const n of tr.notes) {
          if (!barContainsTick(barRange, n.startTick, bt)) continue;
          if (getPitch(n, tr.isMidi) === fromMidi) {
            setPitch(n, tr.isMidi, toMidi);
            count++;
          }
        }
      }
      summary.push(`replace "${op.track}" ${midiToName(fromMidi)} -> ${midiToName(toMidi)} (${count} notes)`);
    } else if (op.op === 'clearTrack') {
      let removed = 0;
      for (const tr of targets) {
        const arr = tr.isMidi ? tr.ref.notes : tr.ref;
        for (let i = arr.length - 1; i >= 0; i--) {
          if (barContainsTick(barRange, arr[i].startTick, bt)) {
            arr.splice(i, 1);
            removed++;
          }
        }
      }
      summary.push(`clearTrack "${op.track}" (${removed} notes removed)`);
    } else if (op.op === 'setBarNotes') {
      const bar = Number(op.bar);
      if (!Number.isFinite(bar) || bar < 1) throw new Error(`Invalid bar number: ${op.bar}`);
      const barStart = (bar - 1) * bt;
      for (const tr of targets) {
        const arr = tr.isMidi ? tr.ref.notes : tr.ref;
        for (let i = arr.length - 1; i >= 0; i--) {
          const st = arr[i].startTick;
          if (st >= barStart && st < barStart + bt) arr.splice(i, 1);
        }
        for (const item of op.notes ?? []) {
          const beat = Number(item.beat ?? 1);
          const durBeats = Number(item.duration ?? 1);
          const pitch = nameToMidi(item.pitch);
          const st = Math.round(barStart + (beat - 1) * meta.ppq);
          const dur = Math.max(15, Math.round(durBeats * meta.ppq));
          if (tr.isMidi) {
            const vel = Math.max(1, Math.min(127, Math.round((item.velocity ?? 0.85) * 127)));
            arr.push({ startTick: st, durationTicks: dur, pitch, velocity: vel, channel: tr.ref.channel });
          } else {
            arr.push({
              id: `cli-${st}-${pitch}-${Math.random().toString(36).slice(2, 7)}`,
              pitchMidi: pitch,
              startTick: st,
              durationTicks: dur,
              velocity: Math.max(0.05, Math.min(1, Number(item.velocity ?? 0.85))),
            });
          }
        }
        arr.sort((a, b) => a.startTick - b.startTick || (tr.isMidi ? a.pitch - b.pitch : a.pitchMidi - b.pitchMidi));
      }
      summary.push(`setBarNotes "${op.track}" bar ${bar} (${(op.notes ?? []).length} notes)`);
    } else {
      throw new Error(`Unknown patch op: "${op.op}"`);
    }
  }

  return summary;
}

// =========================================================================
// CLI ARGUMENT PARSING
// =========================================================================

function parseFlags(args) {
  const pos = [];
  const flags = {};
  for (let i = 0; i < args.length; i++) {
    const a = args[i];
    if (a.startsWith('--')) {
      const k = a.slice(2);
      const next = args[i + 1];
      if (next !== undefined && !next.startsWith('-')) {
        flags[k] = next;
        i++;
      } else {
        flags[k] = true;
      }
    } else if (a === '-o' && args[i + 1] !== undefined) {
      flags.out = args[++i];
    } else {
      pos.push(a);
    }
  }
  return { pos, flags };
}

function main() {
  const [cmd, ...rest] = process.argv.slice(2);
  if (!cmd || cmd === '--help' || cmd === '-h') {
    console.log(`CadenceLab Score CLI
Commands:
  inspect <file> [--json]
  transpose <file> --track <name> --semitones <n> [--bars 1-2] [-o <out>]
  replace <file> --track <name> --from <pitch> --to <pitch> [--bars 1-2] [-o <out>]
  patch <file> <patch.json|-> [-o <out>]`);
    process.exit(cmd ? 0 : 1);
  }

  const { pos, flags } = parseFlags(rest);
  const filePath = pos[0];
  if (!filePath) throw new Error('Missing input file path.');

  const doc = loadScoreFile(filePath);
  const outPath = flags.out || filePath;

  if (cmd === 'inspect') {
    inspectDoc(doc, Boolean(flags.json));
    return;
  }

  let ops = [];
  if (cmd === 'transpose') {
    ops = [{ op: 'transpose', track: flags.track ?? '*', semitones: Number(flags.semitones), bars: flags.bars }];
  } else if (cmd === 'replace') {
    ops = [{ op: 'replace', track: flags.track ?? '*', from: flags.from, to: flags.to, bars: flags.bars }];
  } else if (cmd === 'patch') {
    const patchSrc = pos[1];
    if (!patchSrc) throw new Error('Missing patch JSON file path (or "-" for stdin).');
    const rawPatch = patchSrc === '-' ? fs.readFileSync(0, 'utf8') : fs.readFileSync(patchSrc, 'utf8');
    const parsed = JSON.parse(rawPatch);
    ops = Array.isArray(parsed) ? parsed : parsed.ops;
    if (!Array.isArray(ops)) throw new Error('Patch JSON must be an array of ops or { "ops": [...] }.');
  } else {
    throw new Error(`Unknown command "${cmd}".`);
  }

  const summary = applyPatchOps(doc, ops);
  saveScoreFile(doc, outPath);
  for (const line of summary) console.log(`OK: ${line}`);
  console.log(`Saved: ${outPath}`);
}

if (process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href) {
  try {
    main();
  } catch (err) {
    console.error(`Error: ${err.message}`);
    process.exit(1);
  }
}
