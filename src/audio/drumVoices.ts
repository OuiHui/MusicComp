import { DRUM_KITS, type DrumKitDef } from '../core/constants';
import type { DrumKitId, DrumPadConfig } from '../core/types';
import { makeDriveCurveByMode } from './fxRack';

export function getDrumKit(id: DrumKitId): DrumKitDef {
  return DRUM_KITS.find((k) => k.id === id) ?? DRUM_KITS[0];
}

// Classic 6-oscillator inharmonic metallic bank for authentic cymbals & hi-hats
const METAL_RATIOS = [205.3, 304.4, 369.6, 522.7, 540.0, 800.0];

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
  filt.frequency.value = Math.max(120, Math.min(15000, freq));
  if (filterType === 'bandpass' || filterType === 'peaking') filt.Q.value = q;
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
  const startOff = Math.random() * Math.max(0, noiseBuffer.duration - decaySec - 0.05);
  n.start(time, startOff);
  n.stop(time + decaySec + 0.03);
}

/**
 * Generates an inharmonic metallic cymbal/hi-hat shimmer using a bank of 6
 * detuned square oscillators through a highpass + bandpass resonator pair.
 */
function triggerMetallicBank(
  ctx: BaseAudioContext,
  dest: AudioNode,
  drive: number,
  pitchMult: number,
  bpFreq: number,
  bpQ: number,
  hpFreq: number,
  decaySec: number,
  amp: number,
  time: number
): void {
  const mix = ctx.createGain();
  mix.gain.value = 1 / METAL_RATIOS.length;
  const bp = ctx.createBiquadFilter();
  bp.type = 'bandpass';
  bp.frequency.setValueAtTime(Math.max(400, Math.min(14000, bpFreq)), time);
  bp.Q.setValueAtTime(bpQ, time);
  const hp = ctx.createBiquadFilter();
  hp.type = 'highpass';
  hp.frequency.setValueAtTime(Math.max(300, Math.min(12000, hpFreq)), time);
  const env = ctx.createGain();
  env.gain.setValueAtTime(0.001, time);
  env.gain.linearRampToValueAtTime(amp, time + 0.002);
  env.gain.exponentialRampToValueAtTime(0.0005, time + decaySec);

  mix.connect(bp);
  bp.connect(hp);
  hp.connect(env);
  connectDriven(ctx, env, dest, drive);

  for (const baseF of METAL_RATIOS) {
    const osc = ctx.createOscillator();
    osc.type = 'square';
    osc.frequency.setValueAtTime(Math.max(80, Math.min(14000, baseF * pitchMult)), time);
    osc.connect(mix);
    osc.start(time);
    osc.stop(time + decaySec + 0.03);
  }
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
  const isAcoustic = kit.id === 'acoustic' || kit.id === 'cinematic';

  if (midi === 36) {
    // Dual-layer kick: sub membrane body + punchy beater click transient
    triggerPitchSweep(ctx, dest, drive, 'sine', kit.kickFreq * pitchMult, kit.kickEnd * pitchMult, 0.095 * decMult, kit.kickDecay * decMult, gVal * 0.92, time);
    triggerPitchSweep(ctx, dest, drive, 'triangle', kit.kickFreq * 1.9 * pitchMult, kit.kickEnd * 1.4 * pitchMult, 0.025, 0.055 * Math.min(1.3, decMult), gVal * (isAcoustic ? 0.32 : 0.2), time);
    // Beater skin snap
    triggerNoiseBurst(ctx, noiseBuffer, dest, drive, 'bandpass', (isAcoustic ? 2400 : 1850) * toneMult, 1.5, 0.022, gVal * (kit.id === '808' ? 0.08 : 0.22), time);
    onKick?.(time);
  } else if (midi === 38) {
    // Snare: dual resonant shell modes (1.0 & 1.59) + snappy snare wires + crack transient
    triggerPitchSweep(ctx, dest, drive, 'triangle', kit.snareFreq * pitchMult, kit.snareFreq * 0.56 * pitchMult, 0.07 * decMult, 0.12 * decMult, gVal * 0.42, time);
    triggerPitchSweep(ctx, dest, drive, 'sine', kit.snareFreq * 1.59 * pitchMult, kit.snareFreq * 1.12 * pitchMult, 0.045 * decMult, 0.085 * decMult, gVal * 0.2, time);
    // Snare wire rattle (mid body + crisp high sizzle)
    triggerNoiseBurst(ctx, noiseBuffer, dest, drive, 'bandpass', kit.snareTone * 1.15 * toneMult, 1.1, 0.16 * decMult, gVal * 0.38, time);
    triggerNoiseBurst(ctx, noiseBuffer, dest, drive, 'highpass', kit.snareTone * 1.55 * toneMult, 0.8, 0.14 * decMult, gVal * 0.34, time);
    // Stick crack transient
    triggerNoiseBurst(ctx, noiseBuffer, dest, drive, 'bandpass', 3600 * toneMult, 2.0, 0.014, gVal * 0.26, time);
  } else if (midi === 39) {
    // Multi-tap micro-flammed handclap + room tail
    [0, 0.009, 0.019, 0.028].forEach((offset, idx) => {
      const isTail = idx === 3;
      triggerNoiseBurst(
        ctx, noiseBuffer, dest, drive, 'bandpass', (1320 + idx * 140) * toneMult, isTail ? 1.1 : 1.9,
        (isTail ? 0.15 : 0.024) * decMult, gVal * (isTail ? 0.52 : 0.36), time + offset
      );
    });
  } else if (midi === 42) {
    // Closed Hi-Hat: 6-oscillator metallic bank + crisp chick noise
    const dt = kit.hatDecay * decMult;
    triggerMetallicBank(ctx, dest, drive, 1.0 * pitchMult, 9200 * toneMult, 1.1, kit.hatCut * 0.82 * toneMult, dt, gVal * 0.34, time);
    triggerNoiseBurst(ctx, noiseBuffer, dest, drive, 'highpass', kit.hatCut * toneMult, 1, dt * 0.9, gVal * 0.14, time);
  } else if (midi === 46) {
    // Open Hi-Hat: metallic sizzle ring with natural decay
    const dt = 0.36 * decMult;
    triggerMetallicBank(ctx, dest, drive, 0.96 * pitchMult, 8400 * toneMult, 0.9, kit.hatCut * 0.72 * toneMult, dt, gVal * 0.36, time);
    triggerNoiseBurst(ctx, noiseBuffer, dest, drive, 'highpass', kit.hatCut * 0.86 * toneMult, 1, dt * 0.88, gVal * 0.14, time);
  } else if (midi === 49) {
    // Crash Cymbal: wide metallic shimmer + explosive stick attack
    const dt = 1.25 * decMult;
    triggerMetallicBank(ctx, dest, drive, 0.86 * pitchMult, 6200 * toneMult, 0.65, 3600 * toneMult, dt, gVal * 0.42, time);
    triggerNoiseBurst(ctx, noiseBuffer, dest, drive, 'highpass', 4600 * toneMult, 0.7, dt * 0.92, gVal * 0.22, time);
    triggerNoiseBurst(ctx, noiseBuffer, dest, drive, 'bandpass', 7200 * toneMult, 1.4, 0.032, gVal * 0.24, time);
  } else if (midi === 51) {
    // Ride Cymbal: clear bell ping harmonic + shimmering metallic wash
    const dt = 0.68 * decMult;
    triggerMetallicBank(ctx, dest, drive, 1.12 * pitchMult, 7400 * toneMult, 1.5, 4200 * toneMult, dt, gVal * 0.24, time);
    // Ride stick ping overtones
    [2480, 3810].forEach((pf, idx) => {
      const osc = ctx.createOscillator();
      osc.type = 'triangle';
      osc.frequency.setValueAtTime(pf * pitchMult, time);
      const og = ctx.createGain();
      og.gain.setValueAtTime(gVal * (idx === 0 ? 0.16 : 0.09), time);
      og.gain.exponentialRampToValueAtTime(0.0005, time + dt * (idx === 0 ? 0.72 : 0.4));
      osc.connect(og); connectDriven(ctx, og, dest, drive);
      osc.start(time); osc.stop(time + dt + 0.02);
    });
    triggerNoiseBurst(ctx, noiseBuffer, dest, drive, 'highpass', 6600 * toneMult, 1, dt * 0.65, gVal * 0.1, time);
  } else if (midi === 56) {
    // Cowbell: classic tuned 540/800 Hz square pair with wooden strike transient
    const dt = 0.2 * decMult;
    [540, 800].forEach((f, idx) => {
      const o = ctx.createOscillator();
      o.type = 'square';
      o.frequency.setValueAtTime(f * pitchMult, time);
      const bp = ctx.createBiquadFilter();
      bp.type = 'bandpass'; bp.frequency.value = 720 * toneMult; bp.Q.value = 2.8;
      const g = ctx.createGain();
      g.gain.setValueAtTime(gVal * (idx === 0 ? 0.28 : 0.22), time);
      g.gain.exponentialRampToValueAtTime(0.001, time + dt * (idx === 0 ? 1 : 0.78));
      o.connect(bp); bp.connect(g); connectDriven(ctx, g, dest, drive);
      o.start(time); o.stop(time + dt + 0.02);
    });
    triggerNoiseBurst(ctx, noiseBuffer, dest, drive, 'bandpass', 2800 * toneMult, 2.2, 0.012, gVal * 0.16, time);
  } else if (midi === 70) {
    // Shaker: soft curved grain envelope (natural forward/back maraca feel)
    triggerNoiseBurst(ctx, noiseBuffer, dest, 0, 'bandpass', 6400 * toneMult, 2.2, 0.088 * decMult, gVal * 0.34, time, 0.018);
  } else if (midi === 45 || midi === 50) {
    // Toms: fundamental membrane pitch drop + 1.59x drumhead overtone + stick click
    const high = midi === 50;
    const fStart = (high ? 235 : 142) * pitchMult;
    const fEnd = (high ? 112 : 66) * pitchMult;
    triggerPitchSweep(ctx, dest, drive, 'sine', fStart, fEnd, 0.14 * decMult, 0.3 * decMult, gVal * 0.68, time);
    triggerPitchSweep(ctx, dest, drive, 'triangle', fStart * 1.59, fEnd * 1.52, 0.08 * decMult, 0.15 * decMult, gVal * 0.22, time);
    triggerNoiseBurst(ctx, noiseBuffer, dest, drive, 'bandpass', (high ? 1900 : 1200) * toneMult, 1.8, 0.018, gVal * 0.22, time);
  } else if (midi === 37) {
    // Sidestick / Rimshot: crisp dual-mode wooden block click
    triggerPitchSweep(ctx, dest, drive, 'triangle', 1120 * pitchMult, 520 * pitchMult, 0.025 * decMult, 0.048 * decMult, gVal * 0.38, time);
    triggerPitchSweep(ctx, dest, drive, 'sine', 2140 * pitchMult, 1480 * pitchMult, 0.016, 0.032 * decMult, gVal * 0.22, time);
    triggerNoiseBurst(ctx, noiseBuffer, dest, drive, 'bandpass', 2800 * toneMult, 2.4, 0.02, gVal * 0.3, time);
  }
}
