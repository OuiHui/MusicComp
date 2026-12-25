import { PPQ } from './constants';
import { serializeState } from './state';
import type { AppState, SerializedProject, TrackRole } from './types';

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

export function buildMidiBytes(s: AppState): Uint8Array {
  const roles: TrackRole[] = ['melody', 'harmony', 'bass', 'rhythm'];
  const chMap: Record<TrackRole, number> = { melody: 0, harmony: 1, bass: 2, rhythm: 9 };

  const tracks = roles.map((role, idx) => {
    const events: Array<{ tick: number; bytes: number[] }> = [];
    if (idx === 0) {
      const us = Math.round(60_000_000 / Math.max(1, s.bpm));
      events.push({ tick: 0, bytes: [0xff, 0x51, 0x03, (us >> 16) & 255, (us >> 8) & 255, us & 255] });
    }
    const ch = chMap[role];
    s.tracks[role].notes.forEach((n) => {
      const vel = Math.max(1, Math.min(127, Math.round(n.velocity * 127)));
      events.push({ tick: Math.round(n.startTick), bytes: [0x90 | ch, n.pitchMidi, vel] });
      events.push({ tick: Math.round(n.startTick + n.durationTicks), bytes: [0x80 | ch, n.pitchMidi, 0] });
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

export function downloadMIDI(s: AppState): void {
  const bytes = buildMidiBytes(s);
  const blob = new Blob([bytes.buffer as ArrayBuffer], { type: 'audio/midi' });
  const a = document.createElement('a');
  const url = URL.createObjectURL(blob);
  a.href = url;
  a.download = `cadencelab-${s.activeBlueprint}.mid`;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

export function downloadJSON(s: AppState): void {
  const blob = new Blob([serializeState(s)], { type: 'application/json' });
  const a = document.createElement('a');
  const url = URL.createObjectURL(blob);
  a.href = url;
  a.download = `cadencelab-${s.activeBlueprint}.json`;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

export function validateProjectJSON(raw: string): SerializedProject {
  const parsed = JSON.parse(raw) as Partial<SerializedProject>;
  if (!parsed || typeof parsed !== 'object') {
    throw new Error('Invalid project file format.');
  }
  if (!Array.isArray(parsed.chords) || parsed.chords.length !== 4) {
    throw new Error('Project must contain 4 bars of chords.');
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
    chords: parsed.chords,
    tracks: parsed.tracks,
    synths: parsed.synths,
  };
}
