import { PPQ, SCALES } from './constants';
import { formatRangeLabel, getInstrumentById, getOutOfRangeNotes } from './instruments';
import { getBarAtTick, getBarDurationTicks, getBarKeyMode, getBarStartTick } from './meter';
import { getAllPitchedTracks, getTotalBars, getTrackKey } from './state';
import { isPitchInKey } from './theory';
import type { AppState, LinterIssue } from './types';

export function runLinter(s: AppState): LinterIssue[] {
  const issues: LinterIssue[] = [];
  const totalBars = getTotalBars(s);

  for (let b = 0; b < totalBars; b++) {
    const start = getBarStartTick(b, s);
    const end = start + getBarDurationTicks(b, s);
    const barKey = getBarKeyMode(b, s);

    // 1. Low-Interval Mud (< 7 semitones below C3 / MIDI 48)
    const low = [...s.tracks.harmony.notes, ...s.tracks.bass.notes]
      .filter((n) => !n.isRest && n.startTick >= start && n.startTick < end && n.pitchMidi < 48)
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
    const mel = s.tracks.melody.notes.filter((n) => !n.isRest && n.startTick >= start && n.startTick < end);
    const harm = s.tracks.harmony.notes.filter((n) => !n.isRest && n.startTick >= start && n.startTick < end);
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
    const nonScaleStrong = mel.find((n) => (n.startTick - start) % PPQ === 0 && !isPitchInKey(n.pitchMidi, barKey));
    if (nonScaleStrong) {
      issues.push({
        type: 'tension',
        severity: 'info',
        bar: b,
        title: `Bar ${b + 1}: Note outside the key`,
        desc: `A main beat note doesn't belong to ${barKey}.`,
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
  const sortedMel = [...s.tracks.melody.notes].filter((n) => !n.isRest).sort((a, b) => a.startTick - b.startTick);
  for (let i = 1; i < sortedMel.length; i++) {
    const prev = sortedMel[i - 1];
    const curr = sortedMel[i];
    if (Math.abs(curr.pitchMidi - prev.pitchMidi) > 12) {
      const b = getBarAtTick(curr.startTick, s);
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
  for (let b = 0; b < totalBars - 1; b++) {
    const sNow = getBarStartTick(b, s);
    const sNext = getBarStartTick(b + 1, s);
    const bNow = s.tracks.bass.notes.find((n) => !n.isRest && n.startTick === sNow);
    const bNext = s.tracks.bass.notes.find((n) => !n.isRest && n.startTick === sNext);
    const mNow = s.tracks.melody.notes.find((n) => !n.isRest && n.startTick === sNow);
    const mNext = s.tracks.melody.notes.find((n) => !n.isRest && n.startTick === sNext);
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

  // 7. Instrument Playable Range Check
  const preferFlats = (SCALES[s.keyMode] ?? SCALES['C Major']).preferFlats;
  getAllPitchedTracks(s).forEach((track) => {
    const inst = getInstrumentById(track.instrumentId, track.role);
    const out = getOutOfRangeNotes(track.notes.filter((n) => !n.isRest), inst);
    if (out.length > 0) {
      const firstBar = getBarAtTick(Math.min(...out.map((n) => n.startTick)), s);
      const rangeStr = formatRangeLabel(inst, preferFlats);
      const label = track.name.charAt(0) + track.name.slice(1).toLowerCase();
      issues.push({
        type: 'range',
        severity: 'warn',
        bar: firstBar,
        role: track.role,
        trackId: getTrackKey(track),
        title: `${label}: ${out.length} note${out.length === 1 ? '' : 's'} outside ${inst.name} range`,
        desc: `${inst.name} plays ${rangeStr}. Shift notes by octave to fit cleanly.`,
        action: 'Fit Range',
      });
    }
  });

  return issues;
}
