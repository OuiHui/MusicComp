import type { ChannelMixer, DriveMode } from '../core/types';

/** Multi-mode waveshaper curve: soft clip, tube warmth, hard fuzz, or West-Coast sine fold */
export function makeDriveCurveByMode(amountPct: number, mode: DriveMode = 'soft'): Float32Array<ArrayBuffer> {
  const samples = 512;
  const curve = new Float32Array(new ArrayBuffer(samples * 4));
  const amt = Math.max(0, Math.min(100, amountPct));
  if (amt <= 0.5) {
    for (let i = 0; i < samples; i++) curve[i] = (i * 2) / samples - 1;
    return curve;
  }
  const k = 1 + amt * 0.45;
  for (let i = 0; i < samples; i++) {
    const x = (i * 2) / samples - 1;
    if (mode === 'tube') {
      // Asymmetric soft saturation adding warm even harmonics
      const shifted = x + 0.08 * (amt / 100);
      curve[i] = Math.tanh(shifted * (1 + amt * 0.06)) - Math.tanh(0.08 * (amt / 100) * (1 + amt * 0.06));
    } else if (mode === 'fuzz') {
      const gain = 1 + amt * 0.22;
      curve[i] = Math.max(-0.85, Math.min(0.85, Math.sign(x) * Math.pow(Math.abs(x * gain), 0.52))) * 1.1;
    } else if (mode === 'fold') {
      curve[i] = Math.sin(x * (1 + (amt / 100) * 6.0) * Math.PI * 0.5);
    } else {
      curve[i] = ((1 + k) * x) / (1 + k * Math.abs(x));
    }
  }
  return curve;
}

/** Staircase bit-depth quantization curve for zero-latency live + offline bitcrushing */
export function makeBitcrushCurve(bits: number): Float32Array<ArrayBuffer> {
  const samples = 1024;
  const curve = new Float32Array(new ArrayBuffer(samples * 4));
  const b = Math.max(2, Math.min(16, Math.round(bits)));
  if (b >= 16) {
    for (let i = 0; i < samples; i++) curve[i] = (i * 2) / samples - 1;
    return curve;
  }
  const levels = Math.pow(2, b - 1);
  for (let i = 0; i < samples; i++) {
    const x = (i * 2) / samples - 1;
    curve[i] = Math.round(x * levels) / levels;
  }
  return curve;
}

export interface ChannelFXNodes {
  input: GainNode;
  output: GainNode;
  drive: WaveShaperNode;
  crushDry: GainNode;
  crushWet: GainNode;
  crushWs: WaveShaperNode;
  phaserDry: GainNode;
  phaserWet: GainNode;
  phaserLfo: OscillatorNode;
  phaserLfoGain: GainNode;
  flangerDry: GainNode;
  flangerWet: GainNode;
  flangerFb: GainNode;
  flangerLfo: OscillatorNode;
  flangerLfoGain: GainNode;
  hpf: BiquadFilterNode;
  eqLow: BiquadFilterNode;
  eqMid: BiquadFilterNode;
  eqHigh: BiquadFilterNode;
  comp: DynamicsCompressorNode;
  tremGain: GainNode;
  tremLfo: OscillatorNode;
  tremLfoGain: GainNode;
  autoPan: StereoPannerNode;
  autoPanLfo: OscillatorNode;
  autoPanLfoGain: GainNode;
  haasDelayR: DelayNode;
  pan: StereoPannerNode;
}

/**
 * Build a complete per-channel insert FX chain compatible with both live AudioContext
 * and OfflineAudioContext:
 * Drive -> Bitcrusher -> 4-stage Phaser -> Flanger -> HPF + 3-Band EQ -> Compressor
 * -> Tremolo -> Auto-Pan -> Stereo Widener (Haas) -> Main Pan -> output
 */
export function buildChannelFXRack(ctx: BaseAudioContext, isLive: boolean): ChannelFXNodes {
  const input = ctx.createGain();
  const drive = ctx.createWaveShaper();

  // Bitcrusher parallel blend
  const crushDry = ctx.createGain();
  const crushWet = ctx.createGain();
  const crushWs = ctx.createWaveShaper();
  const crushMerge = ctx.createGain();
  input.connect(drive);
  drive.connect(crushDry);
  drive.connect(crushWs);
  crushWs.connect(crushWet);
  crushDry.connect(crushMerge);
  crushWet.connect(crushMerge);

  // 4-stage Allpass Phaser
  const phaserDry = ctx.createGain();
  const phaserWet = ctx.createGain();
  const phaserMerge = ctx.createGain();
  const apFreqs = [340, 720, 1480, 2900];
  const apStages = apFreqs.map((f) => {
    const ap = ctx.createBiquadFilter();
    ap.type = 'allpass';
    ap.frequency.value = f;
    ap.Q.value = 1.6;
    return ap;
  });
  apStages[0].connect(apStages[1]);
  apStages[1].connect(apStages[2]);
  apStages[2].connect(apStages[3]);
  const phaserLfo = ctx.createOscillator();
  phaserLfo.type = 'sine';
  phaserLfo.frequency.value = 0.7;
  const phaserLfoGain = ctx.createGain();
  phaserLfoGain.gain.value = 0;
  phaserLfo.connect(phaserLfoGain);
  apStages.forEach((ap) => phaserLfoGain.connect(ap.frequency));
  phaserLfo.start(0);

  crushMerge.connect(phaserDry);
  crushMerge.connect(apStages[0]);
  apStages[3].connect(phaserWet);
  phaserDry.connect(phaserMerge);
  phaserWet.connect(phaserMerge);

  // Short-Delay Flanger
  const flangerDry = ctx.createGain();
  const flangerWet = ctx.createGain();
  const flangerMerge = ctx.createGain();
  const flangerDly = ctx.createDelay(0.05);
  flangerDly.delayTime.value = 0.003;
  const flangerFb = ctx.createGain();
  flangerFb.gain.value = 0.4;
  const flangerLfo = ctx.createOscillator();
  flangerLfo.type = 'sine';
  flangerLfo.frequency.value = 0.4;
  const flangerLfoGain = ctx.createGain();
  flangerLfoGain.gain.value = 0;
  flangerLfo.connect(flangerLfoGain);
  flangerLfoGain.connect(flangerDly.delayTime);
  flangerLfo.start(0);
  flangerDly.connect(flangerFb);
  flangerFb.connect(flangerDly);

  phaserMerge.connect(flangerDry);
  phaserMerge.connect(flangerDly);
  flangerDly.connect(flangerWet);
  flangerDry.connect(flangerMerge);
  flangerWet.connect(flangerMerge);

  // HPF + 3-Band Parametric EQ
  const hpf = ctx.createBiquadFilter();
  hpf.type = 'highpass';
  hpf.frequency.value = 20;
  hpf.Q.value = 0.7;

  const eqLow = ctx.createBiquadFilter();
  eqLow.type = 'lowshelf';
  eqLow.frequency.value = 180;

  const eqMid = ctx.createBiquadFilter();
  eqMid.type = 'peaking';
  eqMid.frequency.value = 1200;
  eqMid.Q.value = 1.0;

  const eqHigh = ctx.createBiquadFilter();
  eqHigh.type = 'highshelf';
  eqHigh.frequency.value = 4500;

  flangerMerge.connect(hpf);
  hpf.connect(eqLow);
  eqLow.connect(eqMid);
  eqMid.connect(eqHigh);

  // Per-channel Compressor
  const comp = ctx.createDynamicsCompressor();
  comp.knee.value = 12;
  comp.attack.value = 0.008;
  comp.release.value = 0.14;
  comp.threshold.value = -18;
  comp.ratio.value = 1;
  eqHigh.connect(comp);

  // Tremolo
  const tremGain = ctx.createGain();
  tremGain.gain.value = 1.0;
  const tremLfo = ctx.createOscillator();
  tremLfo.type = 'sine';
  tremLfo.frequency.value = 4.5;
  const tremLfoGain = ctx.createGain();
  tremLfoGain.gain.value = 0;
  tremLfo.connect(tremLfoGain);
  tremLfoGain.connect(tremGain.gain);
  tremLfo.start(0);
  comp.connect(tremGain);

  // Auto-Pan
  const autoPan = ctx.createStereoPanner();
  autoPan.pan.value = 0;
  const autoPanLfo = ctx.createOscillator();
  autoPanLfo.type = 'sine';
  autoPanLfo.frequency.value = 1.2;
  const autoPanLfoGain = ctx.createGain();
  autoPanLfoGain.gain.value = 0;
  autoPanLfo.connect(autoPanLfoGain);
  autoPanLfoGain.connect(autoPan.pan);
  autoPanLfo.start(0);
  tremGain.connect(autoPan);

  // Stereo Widener (Haas short R-delay via ChannelSplitter -> Merger)
  const splitter = ctx.createChannelSplitter(2);
  const merger = ctx.createChannelMerger(2);
  const haasDelayR = ctx.createDelay(0.05);
  haasDelayR.delayTime.value = 0;
  autoPan.connect(splitter);
  splitter.connect(merger, 0, 0);
  splitter.connect(haasDelayR, 1);
  haasDelayR.connect(merger, 0, 1);

  const pan = ctx.createStereoPanner();
  const output = ctx.createGain();
  merger.connect(pan);
  pan.connect(output);

  void isLive;
  return {
    input, output, drive, crushDry, crushWet, crushWs,
    phaserDry, phaserWet, phaserLfo, phaserLfoGain,
    flangerDry, flangerWet, flangerFb, flangerLfo, flangerLfoGain,
    hpf, eqLow, eqMid, eqHigh, comp,
    tremGain, tremLfo, tremLfoGain,
    autoPan, autoPanLfo, autoPanLfoGain,
    haasDelayR, pan,
  };
}

export function applyChannelFXSettings(nodes: ChannelFXNodes, m: ChannelMixer, now: number, instant = false): void {
  const setP = (param: AudioParam, val: number) => {
    if (instant) param.setValueAtTime(val, now);
    else param.setTargetAtTime(val, now, 0.02);
  };

  nodes.drive.curve = makeDriveCurveByMode(m.drive, m.driveMode ?? 'soft');

  const cMix = Math.max(0, Math.min(1, (m.bitcrushMix ?? 0) / 100));
  nodes.crushWs.curve = makeBitcrushCurve(m.bitcrushBits ?? 16);
  setP(nodes.crushDry.gain, 1 - cMix);
  setP(nodes.crushWet.gain, cMix);

  const pMix = Math.max(0, Math.min(1, (m.phaserMix ?? 0) / 100));
  setP(nodes.phaserDry.gain, 1 - pMix * 0.5);
  setP(nodes.phaserWet.gain, pMix * 0.78);
  setP(nodes.phaserLfo.frequency, Math.max(0.1, m.phaserRate ?? 0.7));
  setP(nodes.phaserLfoGain.gain, pMix > 0.01 ? 650 : 0);

  const fMix = Math.max(0, Math.min(1, (m.flangerMix ?? 0) / 100));
  setP(nodes.flangerDry.gain, 1 - fMix * 0.45);
  setP(nodes.flangerWet.gain, fMix * 0.75);
  setP(nodes.flangerFb.gain, Math.min(0.85, (m.flangerFeedback ?? 45) / 100));
  setP(nodes.flangerLfo.frequency, Math.max(0.08, m.flangerRate ?? 0.4));
  setP(nodes.flangerLfoGain.gain, fMix > 0.01 ? 0.0022 : 0);

  setP(nodes.hpf.frequency, Math.max(20, Math.min(400, m.eqHpf ?? 20)));
  setP(nodes.eqLow.gain, m.eqLow);
  setP(nodes.eqMid.frequency, Math.max(250, Math.min(5000, m.eqMidFreq ?? 1200)));
  setP(nodes.eqMid.Q, Math.max(0.4, Math.min(6, m.eqMidQ ?? 1.0)));
  setP(nodes.eqMid.gain, m.eqMid);
  setP(nodes.eqHigh.gain, m.eqHigh);

  setP(nodes.comp.threshold, Math.max(-40, Math.min(0, m.compThreshold ?? -18)));
  setP(nodes.comp.ratio, Math.max(1, Math.min(12, m.compRatio ?? 1)));

  const tDepth = Math.max(0, Math.min(1, (m.tremoloDepth ?? 0) / 100));
  setP(nodes.tremLfo.frequency, Math.max(0.4, m.tremoloRate ?? 4.5));
  setP(nodes.tremLfoGain.gain, tDepth * 0.48);

  const apDepth = Math.max(0, Math.min(1, (m.autoPanDepth ?? 0) / 100));
  setP(nodes.autoPanLfo.frequency, Math.max(0.15, m.autoPanRate ?? 1.2));
  setP(nodes.autoPanLfoGain.gain, apDepth * 0.85);

  setP(nodes.haasDelayR.delayTime, ((m.stereoWidth ?? 0) / 100) * 0.018);
  setP(nodes.pan.pan, Math.max(-1, Math.min(1, m.pan)));
}

/**
 * Pure-JS approximate dB magnitude response for rendering live Parametric EQ SVG curves
 * (20 Hz to 20 kHz, log-spaced).
 */
export function computeEqCurvePoints(
  eq: { hpf?: number; low: number; mid: number; midFreq?: number; midQ?: number; high: number },
  width = 200,
  height = 54
): string {
  const numPts = 48;
  const fMin = 20;
  const fMax = 20000;
  const midF = eq.midFreq ?? 1200;
  const midQ = eq.midQ ?? 1.0;
  const hpfF = eq.hpf ?? 20;
  const pts: string[] = [];

  for (let i = 0; i <= numPts; i++) {
    const t = i / numPts;
    const f = fMin * Math.pow(fMax / fMin, t);
    let db = 0;
    // HPF roll-off
    if (hpfF > 22) {
      const r = hpfF / f;
      db -= 10 * Math.log10(1 + Math.pow(r, 4));
    }
    // Low shelf ~180Hz
    const lowBlend = 1 / (1 + Math.pow(f / 180, 2));
    db += eq.low * lowBlend;
    // Mid bell
    const logDist = Math.log2(f / midF);
    const bellW = 1 / Math.max(0.25, midQ);
    db += eq.mid * Math.exp(-(logDist * logDist) / (2 * bellW * bellW));
    // High shelf ~4500Hz
    const highBlend = 1 / (1 + Math.pow(4500 / f, 2));
    db += eq.high * highBlend;

    const clamped = Math.max(-15, Math.min(15, db));
    const x = t * width;
    const y = height / 2 - (clamped / 16) * (height / 2 - 4);
    pts.push(`${x.toFixed(1)},${y.toFixed(1)}`);
  }
  return pts.join(' ');
}
