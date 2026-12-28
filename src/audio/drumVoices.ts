import { DRUM_KITS, type DrumKitDef } from '../core/constants';
import type { DrumKitId, DrumPadConfig } from '../core/types';
import { makeDriveCurveByMode } from './fxRack';

export function getDrumKit(id: DrumKitId): DrumKitDef {
  return DRUM_KITS.find((k) => k.id === id) ?? DRUM_KITS[0];
}

function connectDriven(ctx: BaseAudioContext, node: AudioNode, dest: AudioNode, driveAmt: number): void {
  if (driveAmt > 1) {
    const ws = ctx.createWaveShaper();
    ws.curve = makeDriveCurveByMode(driveAmt, 'soft');
    node.connect(ws);
    ws.connect(dest);
  } else {
    node.connect(dest);
  }
}

function triggerPitchSweep(
  ctx: BaseAudioContext,
  dest: AudioNode,
  drive: number,
  wave: OscillatorType,
  startFreq: number,
  endFreq: number,
  sweepSec: number,
  decaySec: number,
  amp: number,
  time: number
): void {
  const osc = ctx.createOscillator();
  const g = ctx.createGain();
  osc.type = wave;
  osc.frequency.setValueAtTime(Math.max(20, startFreq), time);
  osc.frequency.exponentialRampToValueAtTime(Math.max(20, endFreq), time + sweepSec);
  g.gain.setValueAtTime(amp, time);
  g.gain.exponentialRampToValueAtTime(0.001, time + decaySec);
  osc.connect(g);
  connectDriven(ctx, g, dest, drive);
  osc.start(time);
  osc.stop(time + decaySec + 0.03);
}

function triggerNoiseBurst(
  ctx: BaseAudioContext,
  noiseBuffer: AudioBuffer,
  dest: AudioNode,
  drive: number,
  filterType: BiquadFilterType,
  freq: number,
  q: number,
  decaySec: number,
  amp: number,
  time: number,
  attackSec = 0
): void {
  const n = ctx.createBufferSource();
  n.buffer = noiseBuffer;
  const filt = ctx.createBiquadFilter();
  filt.type = filterType;
  filt.frequency.value = Math.max(120, Math.min(14000, freq));
  if (filterType === 'bandpass') filt.Q.value = q;
  const g = ctx.createGain();
  if (attackSec > 0) {
    g.gain.setValueAtTime(0.001, time);
    g.gain.linearRampToValueAtTime(amp, time + attackSec);
  } else {
    g.gain.setValueAtTime(amp, time);
  }
  g.gain.exponentialRampToValueAtTime(0.001, time + decaySec);
  n.connect(filt);
  filt.connect(g);
  connectDriven(ctx, g, dest, drive);
  n.start(time);
  n.stop(time + decaySec + 0.03);
}

/** 12-voice synthesized drum kit supporting kit presets + per-pad tuning, decay, tone, drive & gain. */
export function synthesizeDrumVoice(
  ctx: BaseAudioContext,
  noiseBuffer: AudioBuffer,
  dest: AudioNode,
  kit: DrumKitDef,
  midi: number,
  time: number,
  vel: number,
  vol: number,
  onKick?: (when: number) => void,
  padCfg?: DrumPadConfig
): void {
  const pitchMult = padCfg?.pitch ? Math.pow(2, padCfg.pitch / 12) : 1.0;
  const decMult = Math.max(0.25, Math.min(2.5, padCfg?.decay ?? 1.0));
  const toneMult = Math.max(0.4, Math.min(2.2, padCfg?.tone ?? 1.0));
  const padGain = Math.max(0, Math.min(1.6, padCfg?.gain ?? 1.0));
  const drive = Math.max(kit.drive, padCfg?.drive ?? 0);
  const gVal = Math.max(0.001, vel * vol * padGain);

  if (midi === 36) {
    triggerPitchSweep(ctx, dest, drive, 'sine', kit.kickFreq * pitchMult, kit.kickEnd * pitchMult, 0.11 * decMult, kit.kickDecay * decMult, gVal * 0.95, time);
    onKick?.(time);
  } else if (midi === 38) {
    triggerPitchSweep(ctx, dest, drive, 'triangle', kit.snareFreq * pitchMult, kit.snareFreq * 0.56 * pitchMult, 0.085 * decMult, 0.13 * decMult, gVal * 0.44, time);
    triggerNoiseBurst(ctx, noiseBuffer, dest, drive, 'highpass', kit.snareTone * toneMult, 1, 0.15 * decMult, gVal * 0.52, time);
  } else if (midi === 39) {
    [0, 0.011, 0.022].forEach((offset, idx) => {
      triggerNoiseBurst(ctx, noiseBuffer, dest, drive, 'bandpass', (1450 + idx * 180) * toneMult, 1.6, (idx === 2 ? 0.14 : 0.025) * decMult, gVal * (idx === 2 ? 0.55 : 0.4), time + offset);
    });
  } else if (midi === 42) {
    triggerNoiseBurst(ctx, noiseBuffer, dest, drive, 'highpass', kit.hatCut * toneMult, 1, kit.hatDecay * decMult, gVal * 0.28, time);
  } else if (midi === 46) {
    triggerNoiseBurst(ctx, noiseBuffer, dest, drive, 'highpass', kit.hatCut * 0.88 * toneMult, 1, 0.34 * decMult, gVal * 0.28, time);
  } else if (midi === 49) {
    triggerNoiseBurst(ctx, noiseBuffer, dest, drive, 'highpass', 4800 * toneMult, 1, 1.15 * decMult, gVal * 0.36, time);
  } else if (midi === 51) {
    const dt = 0.55 * decMult;
    const osc = ctx.createOscillator();
    osc.type = 'square';
    osc.frequency.setValueAtTime(2480 * pitchMult, time);
    const bp = ctx.createBiquadFilter();
    bp.type = 'bandpass'; bp.frequency.value = 5800 * toneMult; bp.Q.value = 3.2;
    const og = ctx.createGain();
    og.gain.setValueAtTime(gVal * 0.22, time);
    og.gain.exponentialRampToValueAtTime(0.001, time + dt);
    osc.connect(bp); bp.connect(og); connectDriven(ctx, og, dest, drive);
    osc.start(time); osc.stop(time + dt + 0.02);
    triggerNoiseBurst(ctx, noiseBuffer, dest, drive, 'highpass', 6200 * toneMult, 1, dt * 0.7, gVal * 0.16, time);
  } else if (midi === 56) {
    const dt = 0.18 * decMult;
    [540, 800].forEach((f) => {
      const o = ctx.createOscillator();
      o.type = 'square';
      o.frequency.setValueAtTime(f * pitchMult, time);
      const bp = ctx.createBiquadFilter();
      bp.type = 'bandpass'; bp.frequency.value = 720 * toneMult; bp.Q.value = 2.6;
      const g = ctx.createGain();
      g.gain.setValueAtTime(gVal * 0.26, time);
      g.gain.exponentialRampToValueAtTime(0.001, time + dt);
      o.connect(bp); bp.connect(g); connectDriven(ctx, g, dest, drive);
      o.start(time); o.stop(time + dt + 0.02);
    });
  } else if (midi === 70) {
    triggerNoiseBurst(ctx, noiseBuffer, dest, 0, 'bandpass', 6400 * toneMult, 2.4, 0.09 * decMult, gVal * 0.34, time, 0.015);
  } else if (midi === 45 || midi === 50) {
    const high = midi === 50;
    triggerPitchSweep(ctx, dest, drive, 'sine', (high ? 230 : 140) * pitchMult, (high ? 105 : 64) * pitchMult, 0.16 * decMult, 0.28 * decMult, gVal * 0.72, time);
  } else if (midi === 37) {
    triggerPitchSweep(ctx, dest, drive, 'triangle', 880 * pitchMult, 340 * pitchMult, 0.035 * decMult, 0.055 * decMult, gVal * 0.42, time);
  }
}
