import { describe, expect, it } from 'vitest';
import {
  applyPatchOps,
  detectClashes,
  midiToName,
  nameToMidi,
  parseMidi,
  writeMidi,
  // @ts-expect-error ESM helper script without .d.ts
} from '../scripts/score-cli.mjs';

describe('score-cli', () => {
  it('converts pitch names and MIDI numbers bidirectionally', () => {
    expect(nameToMidi('C4')).toBe(60);
    expect(nameToMidi('G#4')).toBe(68);
    expect(nameToMidi('Bb3')).toBe(58);
    expect(nameToMidi('F#3')).toBe(54);
    expect(midiToName(64)).toBe('E4');
    expect(midiToName(67)).toBe('G4');
    expect(midiToName(59)).toBe('B3');
  });

  it('detects semitone clashes and fixes them via patch ops on JSON projects', () => {
    const doc = {
      kind: 'json',
      raw: {
        bpm: 108,
        keyMode: 'E Minor',
        timeSig: { numerator: 4, denominator: 4 },
        tracks: {
          melody: [
            { id: '1', pitchMidi: 64, startTick: 480, durationTicks: 480, velocity: 0.8 },
            { id: '2', pitchMidi: 68, startTick: 480, durationTicks: 480, velocity: 0.8 }, // G#4 clash
          ],
          harmony: [{ id: '3', pitchMidi: 55, startTick: 480, durationTicks: 480, velocity: 0.8 }], // G3
          bass: [{ id: '4', pitchMidi: 40, startTick: 0, durationTicks: 480, velocity: 0.8 }], // E2
          rhythm: [],
        },
        extraTracks: [
          {
            id: 'horn2',
            name: 'Horn 2',
            notes: [{ id: '5', pitchMidi: 54, startTick: 480, durationTicks: 480, velocity: 0.8 }], // F#3 written
          },
        ],
      },
    };

    const before = detectClashes(doc);
    expect(before.length).toBeGreaterThan(0);
    expect(before[0].pairs).toContain('G/G#');
    expect(before[0].pairs).toContain('F#/G');

    applyPatchOps(doc, [
      { op: 'replace', track: 'melody', from: 'G#4', to: 'G4' },
      { op: 'transpose', track: 'Horn 2', semitones: -7 },
      { op: 'setTempo', bpm: 125 },
    ]);

    expect(doc.raw.bpm).toBe(125);
    expect(doc.raw.tracks.melody[1].pitchMidi).toBe(67);
    expect(doc.raw.extraTracks[0].notes[0].pitchMidi).toBe(47); // B2
    expect(detectClashes(doc)).toEqual([]);
  });

  it('round-trips MIDI bytes while preserving tempo, track name, and transposed notes', () => {
    const original = {
      kind: 'midi',
      format: 1,
      ppq: 480,
      bpm: 108,
      timeSig: { numerator: 4, denominator: 4 },
      keySig: { fifths: 1, minor: 0 },
      tracks: [
        {
          index: 0,
          name: 'Horn 2',
          channel: 1,
          otherEvents: [
            { tick: 0, metaType: 0x03, bytes: [0xff, 0x03, 6, 72, 111, 114, 110, 32, 50] },
            { tick: 0, metaType: 0x51, bytes: [0xff, 0x51, 0x03, 0x08, 0x7a, 0x24] },
          ],
          notes: [{ startTick: 480, durationTicks: 480, pitch: 54, velocity: 108, channel: 1 }], // F#3
        },
      ],
    };

    applyPatchOps(original, [{ op: 'transpose', track: 'Horn 2', semitones: -7 }]);
    const bytes = writeMidi(original);
    const parsed = parseMidi(bytes);

    expect(parsed.ppq).toBe(480);
    expect(parsed.tracks[0].name).toBe('Horn 2');
    expect(parsed.tracks[0].notes[0].pitch).toBe(47); // B2
    expect(parsed.tracks[0].notes[0].startTick).toBe(480);
    expect(parsed.tracks[0].notes[0].durationTicks).toBe(480);
  });
});
