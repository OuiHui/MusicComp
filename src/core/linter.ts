import { BAR_TICKS, PPQ, TOTAL_BARS } from './constants';
import { isPitchInKey } from './theory';
import type { AppState, LinterIssue } from './types';

export function runLinter(s: AppState): LinterIssue[] {
  const issues: LinterIssue[] = [];

  for (let b = 0; b < TOTAL_BARS; b++) {
    const start = b * BAR_TICKS;
    const end = start + BAR_TICKS;

    // 1. Low-Interval Mud (< 7 semitones below C3 / MIDI 48)
    const low = [...s.tracks.harmony.notes, ...s.tracks.bass.notes]
      .filter((n) => n.startTick >= start && n.startTick < end && n.pitchMidi < 48)
      .map((n) => n.pitchMidi)
      .sort((a, z) => a - z);

    for (let i = 0; i < low.length - 1; i++) {
      const diff = low[i + 1] - low[i];
      if (diff > 0 && diff < 7) {
        issues.push({
          type: 'mud',
          severity: 'warn',
          bar: b,
          title: `Bar ${b + 1}: Low notes sound muddy`,
          desc: 'Bass and chord notes are packed too low together.',
          action: 'Move Up',
        });
        break;
      }
    }

    // 2. Register Collision (Harmony top >= Melody bottom)
    const mel = s.tracks.melody.notes.filter((n) => n.startTick >= start && n.startTick < end);
    const harm = s.tracks.harmony.notes.filter((n) => n.startTick >= start && n.startTick < end);
    if (mel.length && harm.length) {
      const minM = Math.min(...mel.map((n) => n.pitchMidi));
      const maxH = Math.max(...harm.map((n) => n.pitchMidi));
      if (maxH >= minM) {
        issues.push({
          type: 'clash',
          severity: 'warn',
          bar: b,
          title: `Bar ${b + 1}: Chords crowd the melody`,
          desc: 'Chord notes overlap the melody’s pitch range.',
          action: 'Make Room',
        });
      }
    }

    // 3. Strong-beat non-scale tension
    const nonScaleStrong = mel.find((n) => n.startTick % PPQ === 0 && !isPitchInKey(n.pitchMidi, s.keyMode));
    if (nonScaleStrong) {
      issues.push({
        type: 'tension',
        severity: 'info',
        bar: b,
        title: `Bar ${b + 1}: Note outside the key`,
        desc: `A main beat note doesn't belong to ${s.keyMode}.`,
        action: 'Fix Note',
        noteId: nonScaleStrong.id,
      });
    }
  }

  // 4. Flat Drum Velocity
  const drums = s.tracks.rhythm.notes;
  if (drums.length >= 8) {
    const vels = drums.map((n) => Math.round(n.velocity * 100));
    const spread = Math.max(...vels) - Math.min(...vels);
    if (spread < 10) {
      issues.push({
        type: 'flat',
        severity: 'info',
        bar: -1,
        title: 'Drums sound robotic',
        desc: 'Every hit has the same loudness. Add natural variety.',
        action: 'Add Feel',
      });
    }
  }

  // 5. Large Melodic Leap (> 12 semitones)
  const sortedMel = [...s.tracks.melody.notes].sort((a, b) => a.startTick - b.startTick);
  for (let i = 1; i < sortedMel.length; i++) {
    const prev = sortedMel[i - 1];
    const curr = sortedMel[i];
    if (Math.abs(curr.pitchMidi - prev.pitchMidi) > 12) {
      const b = Math.min(3, Math.floor(curr.startTick / BAR_TICKS));
      issues.push({
        type: 'leap',
        severity: 'info',
        bar: b,
        title: `Bar ${b + 1}: Big melody jump`,
        desc: 'A wide leap may feel sudden to sing or follow.',
        action: 'Smooth It',
        noteId: curr.id,
      });
      break;
    }
  }

  // 6. Parallel 5ths / Octaves between Bass downbeat and Melody downbeat
  for (let b = 0; b < TOTAL_BARS - 1; b++) {
    const bNow = s.tracks.bass.notes.find((n) => n.startTick === b * BAR_TICKS);
    const bNext = s.tracks.bass.notes.find((n) => n.startTick === (b + 1) * BAR_TICKS);
    const mNow = s.tracks.melody.notes.find((n) => n.startTick === b * BAR_TICKS);
    const mNext = s.tracks.melody.notes.find((n) => n.startTick === (b + 1) * BAR_TICKS);
    if (bNow && bNext && mNow && mNext && bNext.pitchMidi !== bNow.pitchMidi && mNext.pitchMidi !== mNow.pitchMidi) {
      const ivNow = ((mNow.pitchMidi - bNow.pitchMidi) % 12 + 12) % 12;
      const ivNext = ((mNext.pitchMidi - bNext.pitchMidi) % 12 + 12) % 12;
      const sameDir = Math.sign(bNext.pitchMidi - bNow.pitchMidi) === Math.sign(mNext.pitchMidi - mNow.pitchMidi);
      if (sameDir && ivNow === ivNext && (ivNow === 0 || ivNow === 7)) {
        issues.push({
          type: 'parallel',
          severity: 'info',
          bar: b + 1,
          title: `Bars ${b + 1}→${b + 2}: Voices move in lockstep`,
          desc: 'Bass and melody jump together the same way.',
          action: 'Adjust',
        });
        break;
      }
    }
  }

  return issues;
}
