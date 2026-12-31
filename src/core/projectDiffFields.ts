import { CHORD_QUALITY_OPTIONS, DRUM_ROWS, PPQ, SCALES } from './constants';
import { makeDefaultArp, makeDefaultMaster, makeDefaultMixer } from './grooves';
import {
  classifyDurationTicks,
  getBarAtTick,
  getBarStartTick,
  normalizeTimeSig,
  tickToBarBeatSub,
} from './meter';
import type { FieldDiffItem, MeterContext, NoteDiffItem } from './projectDiffTypes';
import { midiToName } from './theory';
import type {
  ArpConfig,
  ChannelMixer,
  ChordEvent,
  MasterBusSettings,
  NoteEvent,
  SerializedProject,
  SynthPatch,
} from './types';

export const DRUM_NAME_BY_MIDI = new Map<number, string>(
  DRUM_ROWS.map((d) => [d.midi, d.label.charAt(0) + d.label.slice(1).toLowerCase()])
);

const CHORD_SYMBOL_BY_QUAL = new Map<string, string>(
  CHORD_QUALITY_OPTIONS.map((o) => [o.value, o.symbol])
);

const DUR_SYMBOL: Record<string, string> = {
  whole: '1',
  half: '½',
  quarter: '¼',
  eighth: '⅛',
  '16th': '1/16',
  '32nd': '1/32',
};

export function parseProjectSnapshot(raw: string | SerializedProject | null | undefined): SerializedProject | null {
  if (!raw) return null;
  if (typeof raw !== 'string') return raw;
  try {
    const parsed = JSON.parse(raw) as SerializedProject;
    if (!parsed || typeof parsed !== 'object' || !parsed.tracks || !Array.isArray(parsed.chords)) {
      return null;
    }
    return parsed;
  } catch {
    return null;
  }
}

export function getMeterCtx(p: SerializedProject): MeterContext {
  const maxChordBar = p.chords.length ? Math.max(...p.chords.map((c) => (typeof c.bar === 'number' ? c.bar : 0))) + 1 : 4;
  return {
    totalBars: Math.max(1, p.totalBars || maxChordBar || 4),
    chords: p.chords,
    timeSignature: normalizeTimeSig(p.timeSignature),
    timeSigChanges: p.timeSigChanges ?? {},
  };
}

function preferFlatsForKey(keyMode?: string): boolean {
  if (!keyMode) return true;
  return SCALES[keyMode]?.preferFlats ?? true;
}

export function formatDurationShort(ticks: number): string {
  const cls = classifyDurationTicks(ticks);
  const sym = DUR_SYMBOL[cls.type] ?? `${ticks}t`;
  return `${sym}${cls.dotted ? '.' : ''}${cls.triplet ? '³' : ''}`;
}

export function formatNotePitchOrDrum(note: NoteEvent, role: string, keyMode: string): string {
  if (note.isRest) return 'Rest';
  if (role === 'rhythm') {
    return DRUM_NAME_BY_MIDI.get(note.pitchMidi) ?? `Drum ${note.pitchMidi}`;
  }
  const preferFlats = note.preferredSpelling ? note.preferredSpelling === 'flat' : preferFlatsForKey(keyMode);
  return midiToName(note.pitchMidi, preferFlats);
}

export function formatChord(chord: ChordEvent): string {
  const sym = CHORD_SYMBOL_BY_QUAL.get(chord.quality) ?? chord.quality;
  const slash = chord.bassNote ? `/${chord.bassNote}` : '';
  const extras: string[] = [];
  if (chord.voicing && chord.voicing !== 'close') extras.push(chord.voicing);
  if (chord.inversion && chord.inversion > 0) extras.push(`inv ${chord.inversion}`);
  return `${chord.root}${sym}${slash}${extras.length ? ` (${extras.join(', ')})` : ''}`;
}

export function formatBeatOffset(ticks: number): string {
  const beat = ticks / PPQ + 1;
  const rounded = Math.round(beat * 100) / 100;
  return `b${Number.isInteger(rounded) ? rounded : rounded.toFixed(1)}`;
}

export function formatPos(tick: number, ctx: MeterContext): { bar: number; posLabel: string } {
  const info = tickToBarBeatSub(Math.max(0, tick), ctx);
  return {
    bar: info.bar - 1,
    posLabel: `${info.bar}:${info.beat}.${info.sub}`,
  };
}

export function formatBarRanges(bars0Indexed: number[]): string {
  if (!bars0Indexed.length) return '';
  const sorted = [...new Set(bars0Indexed)].sort((a, b) => a - b);
  const ranges: string[] = [];
  let start = sorted[0];
  let end = sorted[0];
  for (let i = 1; i < sorted.length; i++) {
    if (sorted[i] === end + 1) {
      end = sorted[i];
    } else {
      ranges.push(start === end ? `${start + 1}` : `${start + 1}–${end + 1}`);
      start = sorted[i];
      end = sorted[i];
    }
  }
  ranges.push(start === end ? `${start + 1}` : `${start + 1}–${end + 1}`);
  const prefix = sorted.length === 1 ? 'Bar ' : 'Bars ';
  return `${prefix}${ranges.join(', ')}`;
}

export function getProjectNoteCount(p: SerializedProject): number {
  const removed = new Set<string>(p.removedTracks ?? []);
  let total = 0;
  (['melody', 'harmony', 'bass', 'rhythm'] as const).forEach((role) => {
    if (!removed.has(role)) {
      total += (p.tracks[role] ?? []).filter((n) => !n.isRest).length;
    }
  });
  for (const et of p.extraTracks ?? []) {
    total += (et.notes ?? []).filter((n) => !n.isRest).length;
  }
  return total;
}

function normalizeVal(v: unknown): string {
  if (v === undefined || v === null) return '';
  if (typeof v === 'number') {
    const rounded = Math.round(v * 1000) / 1000;
    return Object.is(rounded, -0) ? '0' : String(rounded);
  }
  if (typeof v === 'boolean') return v ? 'on' : 'off';
  if (Array.isArray(v)) return JSON.stringify(v);
  if (typeof v === 'object') return JSON.stringify(v);
  return String(v);
}

const SYNTH_DEFAULTS: Partial<SynthPatch> = {
  engine: 'analog',
  o2Semitones: 0,
  unisonVoices: 1,
  subMix: 0,
  glide: 0,
  voiceMode: 'poly',
  filterType: 'lowpass',
  filterSlope: 12,
  noiseAmount: 0,
  drive: 0,
  chorus: 0,
  delaySend: 0,
  wavefold: 0,
  ringModMix: 0,
  filterEnvAmt: 0,
  pitchEnvAmt: 0,
  lfoSync: false,
  samplerLoop: false,
  samplerReverse: false,
};

const DEFAULT_DRUM_PAD = { pitch: 0, decay: 1.0, tone: 1.0, drive: 0, gain: 1.0 };

export function isSameDrumPad(
  a?: { pitch: number; decay: number; tone: number; drive: number; gain: number },
  b?: { pitch: number; decay: number; tone: number; drive: number; gain: number }
): boolean {
  const pa = { ...DEFAULT_DRUM_PAD, ...(a ?? {}) };
  const pb = { ...DEFAULT_DRUM_PAD, ...(b ?? {}) };
  return (
    normalizeVal(pa.pitch) === normalizeVal(pb.pitch) &&
    normalizeVal(pa.decay) === normalizeVal(pb.decay) &&
    normalizeVal(pa.tone) === normalizeVal(pb.tone) &&
    normalizeVal(pa.drive) === normalizeVal(pb.drive) &&
    normalizeVal(pa.gain) === normalizeVal(pb.gain)
  );
}

export function diffScalar(
  list: FieldDiffItem[],
  label: string,
  before: unknown,
  after: unknown,
  fmt: (v: unknown) => string = (v) => String(v ?? 'none')
): void {
  if (normalizeVal(before) === normalizeVal(after)) return;
  list.push({
    label,
    before: fmt(before),
    after: fmt(after),
    kind: before === undefined || before === null || before === ''
      ? 'added'
      : after === undefined || after === null || after === ''
        ? 'removed'
        : 'modified',
  });
}

const SYNTH_LABELS: Partial<Record<keyof SynthPatch, string>> = {
  engine: 'Engine',
  wave: 'Osc 1 Wave',
  wave2: 'Osc 2 Wave',
  o2Mix: 'Osc 2 Mix',
  o2Semitones: 'Osc 2 Pitch',
  unisonVoices: 'Unison',
  unisonSpread: 'Spread',
  pulseWidth: 'Pulse Width',
  subMix: 'Sub Mix',
  detune: 'Detune',
  glide: 'Glide',
  voiceMode: 'Voice Mode',
  velSens: 'Velocity Sens',
  filterType: 'Filter Type',
  filterSlope: 'Filter Slope',
  cutoff: 'Cutoff',
  res: 'Resonance',
  filterEnvAmt: 'Filter Env',
  filterEnvDec: 'Filter Decay',
  pitchEnvAmt: 'Pitch Env',
  pitchEnvDec: 'Pitch Decay',
  att: 'Attack',
  dec: 'Decay',
  sus: 'Sustain',
  rel: 'Release',
  lfoWave: 'LFO Wave',
  lfoTarget: 'LFO Target',
  lfoRate: 'LFO Rate',
  lfoDepth: 'LFO Depth',
  lfoSync: 'LFO Sync',
  lfoDivision: 'LFO Div',
  noiseAmount: 'Noise',
  noiseColor: 'Noise Color',
  fmRatio: 'FM Ratio',
  fmDepth: 'FM Depth',
  fmDecay: 'FM Decay',
  wtTable: 'Wavetable',
  wtPosition: 'WT Position',
  wavefold: 'Wavefold',
  ringModMix: 'Ring Mod',
  ringModRatio: 'Ring Ratio',
  pluckDamping: 'Damping',
  formantVowel: 'Vowel',
  vowelMorph: 'Vowel Morph',
  drive: 'Synth Drive',
  chorus: 'Synth Chorus',
  delaySend: 'Synth Delay',
  samplerName: 'Sample',
  samplerRootMidi: 'Sample Root',
  samplerLoop: 'Sample Loop',
  samplerReverse: 'Sample Reverse',
};

function fmtSynthVal(key: keyof SynthPatch, v: unknown): string {
  if (v === undefined || v === null) return 'default';
  if (typeof v === 'boolean') return v ? 'on' : 'off';
  if (typeof v === 'number') {
    if (key === 'cutoff') return `${Math.round(v)} Hz`;
    if (key === 'att' || key === 'dec' || key === 'rel' || key === 'glide' || key === 'filterEnvDec' || key === 'pitchEnvDec' || key === 'fmDecay') {
      return `${v < 0.1 ? (v * 1000).toFixed(0) + ' ms' : v.toFixed(2) + ' s'}`;
    }
    if (key === 'detune') return `${Math.round(v)} ct`;
    if (key === 'lfoRate') return `${v.toFixed(1)} Hz`;
    if (key === 'sus' || key === 'o2Mix' || key === 'subMix' || key === 'wtPosition' || key === 'noiseAmount') {
      return `${Math.round(v * 100)}%`;
    }
    if (key === 'res') return v.toFixed(1);
    return `${Math.round(v * 100) / 100}`;
  }
  return String(v);
}

export function diffSynthPatches(before?: SynthPatch, after?: SynthPatch): FieldDiffItem[] {
  const out: FieldDiffItem[] = [];
  if (!before && !after) return out;
  const b = before ?? ({} as SynthPatch);
  const a = after ?? ({} as SynthPatch);
  const keys = Object.keys(SYNTH_LABELS) as Array<keyof SynthPatch>;
  for (const key of keys) {
    const def = SYNTH_DEFAULTS[key];
    const bv = b[key] !== undefined ? b[key] : def;
    const av = a[key] !== undefined ? a[key] : def;
    if (normalizeVal(bv) === normalizeVal(av)) continue;
    if (bv === undefined && av === undefined) continue;
    out.push({
      label: SYNTH_LABELS[key]!,
      before: fmtSynthVal(key, bv),
      after: fmtSynthVal(key, av),
      kind: 'modified',
    });
  }
  if (JSON.stringify(b.drawbars ?? null) !== JSON.stringify(a.drawbars ?? null)) {
    out.push({ label: 'Drawbars', before: (b.drawbars ?? []).join(','), after: (a.drawbars ?? []).join(','), kind: 'modified' });
  }
  if (JSON.stringify(b.fm4Ops ?? null) !== JSON.stringify(a.fm4Ops ?? null) || b.fm4Algorithm !== a.fm4Algorithm) {
    out.push({ label: '4-Op FM', before: b.fm4Algorithm ?? 'default', after: a.fm4Algorithm ?? 'default', kind: 'modified' });
  }
  if (JSON.stringify(b.modMatrix ?? null) !== JSON.stringify(a.modMatrix ?? null)) {
    const bc = (b.modMatrix ?? []).length;
    const ac = (a.modMatrix ?? []).length;
    out.push({ label: 'Mod Matrix', before: `${bc} route${bc === 1 ? '' : 's'}`, after: `${ac} route${ac === 1 ? '' : 's'}`, kind: 'modified' });
  }
  return out;
}

const MIXER_LABELS: Partial<Record<keyof ChannelMixer, string>> = {
  pan: 'Pan',
  eqHpf: 'HPF',
  eqLow: 'EQ Low',
  eqMid: 'EQ Mid',
  eqMidFreq: 'EQ Mid Freq',
  eqMidQ: 'EQ Mid Q',
  eqHigh: 'EQ High',
  reverbSend: 'Reverb Send',
  delaySend: 'Delay Send',
  chorusSend: 'Chorus Send',
  drive: 'Drive',
  driveMode: 'Drive Mode',
  bitcrushBits: 'Bitcrush',
  bitcrushMix: 'Bitcrush Mix',
  phaserMix: 'Phaser Mix',
  flangerMix: 'Flanger Mix',
  tremoloDepth: 'Tremolo',
  autoPanDepth: 'Auto-Pan',
  stereoWidth: 'Stereo Width',
  compThreshold: 'Comp Thresh',
  compRatio: 'Comp Ratio',
  sidechainEnabled: 'Sidechain',
};

function fmtMixerVal(key: keyof ChannelMixer, v: unknown): string {
  if (v === undefined || v === null) return 'default';
  if (typeof v === 'boolean') return v ? 'on' : 'off';
  if (typeof v === 'number') {
    if (key === 'pan') {
      if (Math.abs(v) < 0.03) return 'Center';
      return v < 0 ? `L${Math.round(Math.abs(v) * 100)}` : `R${Math.round(v * 100)}`;
    }
    if (key === 'eqLow' || key === 'eqMid' || key === 'eqHigh' || key === 'compThreshold') {
      return `${v > 0 && key !== 'compThreshold' ? '+' : ''}${Math.round(v * 10) / 10} dB`;
    }
    if (key === 'eqHpf' || key === 'eqMidFreq') return `${Math.round(v)} Hz`;
    if (key === 'reverbSend' || key === 'delaySend' || key === 'chorusSend' || key === 'drive' || key === 'bitcrushMix' || key === 'phaserMix' || key === 'flangerMix' || key === 'tremoloDepth' || key === 'autoPanDepth' || key === 'stereoWidth') {
      return `${Math.round(v)}%`;
    }
    if (key === 'compRatio') return `${Math.round(v * 10) / 10}:1`;
    return `${Math.round(v * 100) / 100}`;
  }
  return String(v);
}

export function diffMixers(before?: ChannelMixer, after?: ChannelMixer, defaultReverbSend = 24): FieldDiffItem[] {
  const out: FieldDiffItem[] = [];
  if (!before && !after) return out;
  const def = makeDefaultMixer(defaultReverbSend);
  const b: ChannelMixer = { ...def, ...(before ?? {}) };
  const a: ChannelMixer = { ...def, ...(after ?? {}) };
  for (const key of Object.keys(MIXER_LABELS) as Array<keyof ChannelMixer>) {
    if (normalizeVal(b[key]) === normalizeVal(a[key])) continue;
    if (b[key] === undefined && a[key] === undefined) continue;
    out.push({
      label: MIXER_LABELS[key]!,
      before: fmtMixerVal(key, b[key]),
      after: fmtMixerVal(key, a[key]),
      kind: 'modified',
    });
  }
  return out;
}

export function diffArps(before?: ArpConfig, after?: ArpConfig): FieldDiffItem[] {
  const out: FieldDiffItem[] = [];
  if (!before && !after) return out;
  const def = makeDefaultArp();
  const b = { ...def, ...(before ?? {}) };
  const a = { ...def, ...(after ?? {}) };
  diffScalar(out, 'Arp Mode', b.mode, a.mode);
  diffScalar(out, 'Arp Rate', b.rate, a.rate);
  diffScalar(out, 'Arp Octaves', b.octaves, a.octaves);
  diffScalar(out, 'Arp Gate', b.gate, a.gate, (v) => `${v}%`);
  return out;
}

export function diffMaster(before?: MasterBusSettings, after?: MasterBusSettings): FieldDiffItem[] {
  const out: FieldDiffItem[] = [];
  if (!before && !after) return out;
  const def = makeDefaultMaster();
  const b: MasterBusSettings = { ...def, ...(before ?? {}) };
  const a: MasterBusSettings = { ...def, ...(after ?? {}) };
  diffScalar(out, 'Master EQ Low', b.eqLow, a.eqLow, (v) => `${v} dB`);
  diffScalar(out, 'Master EQ Mid', b.eqMid, a.eqMid, (v) => `${v} dB`);
  diffScalar(out, 'Master EQ High', b.eqHigh, a.eqHigh, (v) => `${v} dB`);
  diffScalar(out, 'Master Comp Thresh', b.compThreshold, a.compThreshold, (v) => `${v} dB`);
  diffScalar(out, 'Master Comp Ratio', b.compRatio, a.compRatio, (v) => `${v}:1`);
  diffScalar(out, 'Reverb Type', b.reverbType, a.reverbType);
  diffScalar(out, 'Reverb Decay', b.reverbDecay, a.reverbDecay, (v) => `${v}s`);
  diffScalar(out, 'Reverb Return', b.reverbReturn, a.reverbReturn, (v) => `${v}%`);
  diffScalar(out, 'Delay Div', b.delayDivision, a.delayDivision);
  diffScalar(out, 'Delay Feedback', b.delayFeedback, a.delayFeedback, (v) => `${v}%`);
  diffScalar(out, 'Delay Return', b.delayReturn, a.delayReturn, (v) => `${v}%`);
  diffScalar(out, 'Delay Ping-Pong', b.delayPingPong, a.delayPingPong, (v) => (v ? 'on' : 'off'));
  diffScalar(out, 'Limiter Ceiling', b.limiterCeiling, a.limiterCeiling, (v) => `${v} dB`);
  diffScalar(out, 'Sidechain Release', b.sidechainRelease, a.sidechainRelease, (v) => `${v}s`);
  return out;
}

function describeNoteDifferences(
  b: NoteEvent,
  a: NoteEvent,
  role: string,
  prevKey: string,
  nextKey: string,
  prevCtx: MeterContext,
  nextCtx: MeterContext
): { details: string[]; fromBar?: number } {
  const details: string[] = [];
  const prevPos = formatPos(b.startTick, prevCtx);
  const nextPos = formatPos(a.startTick, nextCtx);
  let fromBar: number | undefined;

  if (Boolean(b.isRest) !== Boolean(a.isRest)) {
    details.push(a.isRest ? `Note ${formatNotePitchOrDrum(b, role, prevKey)} → Rest` : `Rest → ${formatNotePitchOrDrum(a, role, nextKey)}`);
  } else if (!a.isRest && b.pitchMidi !== a.pitchMidi) {
    details.push(`Pitch ${formatNotePitchOrDrum(b, role, prevKey)} → ${formatNotePitchOrDrum(a, role, nextKey)}`);
  }

  if (prevPos.bar !== nextPos.bar) {
    fromBar = prevPos.bar;
    details.push(`Moved Bar ${prevPos.bar + 1} → Bar ${nextPos.bar + 1} (${prevPos.posLabel} → ${nextPos.posLabel})`);
  } else if (b.startTick !== a.startTick) {
    details.push(`Beat ${prevPos.posLabel} → ${nextPos.posLabel}`);
  }

  if (b.durationTicks !== a.durationTicks) {
    const bd = formatDurationShort(b.durationTicks);
    const ad = formatDurationShort(a.durationTicks);
    details.push(bd !== ad ? `Len ${bd} → ${ad}` : `Len ${b.durationTicks} → ${a.durationTicks}t`);
  }

  if (Math.abs((b.velocity ?? 0.8) - (a.velocity ?? 0.8)) >= 0.02) {
    details.push(`Vel ${Math.round((b.velocity ?? 0.8) * 100)}% → ${Math.round((a.velocity ?? 0.8) * 100)}%`);
  }

  if (Boolean(b.tied) !== Boolean(a.tied)) details.push(a.tied ? 'Tie on' : 'Tie off');
  if (Boolean(b.slurStart) !== Boolean(a.slurStart)) details.push(a.slurStart ? 'Slur start' : 'Slur start removed');
  if (Boolean(b.slurEnd) !== Boolean(a.slurEnd)) details.push(a.slurEnd ? 'Slur end' : 'Slur end removed');
  if (Boolean(b.isGhostNote) !== Boolean(a.isGhostNote)) details.push(a.isGhostNote ? 'Ghost note' : 'Ghost removed');

  const bArt = [...(b.articulations ?? [])].sort().join(',');
  const aArt = [...(a.articulations ?? [])].sort().join(',');
  if (bArt !== aArt) details.push(`Artic ${bArt || 'none'} → ${aArt || 'none'}`);

  if ((b.ornament ?? null) !== (a.ornament ?? null)) {
    details.push(`Orn ${b.ornament ?? 'none'} → ${a.ornament ?? 'none'}`);
  }
  if (JSON.stringify(b.tuplet ?? null) !== JSON.stringify(a.tuplet ?? null)) {
    const bt = b.tuplet ? `${b.tuplet.actual}:${b.tuplet.normal}` : 'none';
    const at = a.tuplet ? `${a.tuplet.actual}:${a.tuplet.normal}` : 'none';
    details.push(`Tuplet ${bt} → ${at}`);
  }
  if ((b.voice ?? 1) !== (a.voice ?? 1)) details.push(`Voice ${b.voice ?? 1} → ${a.voice ?? 1}`);
  if ((b.lyric ?? '') !== (a.lyric ?? '')) details.push(`Lyric "${b.lyric ?? ''}" → "${a.lyric ?? ''}"`);
  if ((b.accidental ?? 'auto') !== (a.accidental ?? 'auto')) details.push(`Acc ${b.accidental ?? 'auto'} → ${a.accidental ?? 'auto'}`);
  if ((b.preferredSpelling ?? '') !== (a.preferredSpelling ?? '')) {
    details.push(`Spelling ${b.preferredSpelling ?? 'auto'} → ${a.preferredSpelling ?? 'auto'}`);
  }
  if ((b.dynamic ?? '') !== (a.dynamic ?? '')) details.push(`Dyn ${b.dynamic ?? 'none'} → ${a.dynamic ?? 'none'}`);

  return { details, fromBar };
}

export function diffNotesForTrack(
  trackKey: string,
  trackName: string,
  role: 'melody' | 'harmony' | 'bass' | 'rhythm',
  prevNotes: NoteEvent[],
  nextNotes: NoteEvent[],
  prevKey: string,
  nextKey: string,
  prevCtx: MeterContext,
  nextCtx: MeterContext
): { counts: { added: number; removed: number; modified: number }; items: NoteDiffItem[] } {
  const items: NoteDiffItem[] = [];
  const counts = { added: 0, removed: 0, modified: 0 };

  const prevById = new Map<string, NoteEvent>();
  const nextById = new Map<string, NoteEvent>();
  const unmatchedPrev: NoteEvent[] = [];
  const unmatchedNext: NoteEvent[] = [];

  for (const n of prevNotes) {
    if (n.id) prevById.set(n.id, n);
    else unmatchedPrev.push(n);
  }
  for (const n of nextNotes) {
    if (n.id) nextById.set(n.id, n);
    else unmatchedNext.push(n);
  }

  for (const [id, pn] of prevById.entries()) {
    const nn = nextById.get(id);
    if (!nn) {
      unmatchedPrev.push(pn);
      continue;
    }
    const { details, fromBar } = describeNoteDifferences(pn, nn, role, prevKey, nextKey, prevCtx, nextCtx);
    if (details.length > 0) {
      const nPos = formatPos(nn.startTick, nextCtx);
      counts.modified++;
      items.push({
        kind: 'modified',
        trackKey,
        trackName,
        bar: nPos.bar,
        fromBar,
        posLabel: nPos.posLabel,
        noteLabel: formatNotePitchOrDrum(nn, role, nextKey),
        beforeLabel: `${formatNotePitchOrDrum(pn, role, prevKey)} ${formatDurationShort(pn.durationTicks)}`,
        afterLabel: `${formatNotePitchOrDrum(nn, role, nextKey)} ${formatDurationShort(nn.durationTicks)}`,
        details,
        sortTick: nn.startTick,
      });
    }
  }
  for (const [id, nn] of nextById.entries()) {
    if (!prevById.has(id)) unmatchedNext.push(nn);
  }

  const localKey = (n: NoteEvent, ctx: MeterContext) => {
    const b = getBarAtTick(n.startTick, ctx);
    const local = n.startTick - getBarStartTick(b, ctx);
    return `${b}:${local}:${Boolean(n.isRest)}`;
  };
  const nextBuckets = new Map<string, NoteEvent[]>();
  for (const nn of unmatchedNext) {
    const k = localKey(nn, nextCtx);
    const arr = nextBuckets.get(k);
    if (arr) arr.push(nn);
    else nextBuckets.set(k, [nn]);
  }
  const pairedNextSet = new Set<NoteEvent>();
  const stillPrev: NoteEvent[] = [];

  for (const pn of unmatchedPrev) {
    const k = localKey(pn, prevCtx);
    const bucket = nextBuckets.get(k);
    if (!bucket || !bucket.length) {
      stillPrev.push(pn);
      continue;
    }
    const exactPitchIdx = bucket.findIndex((cand) => !pairedNextSet.has(cand) && cand.pitchMidi === pn.pitchMidi);
    const fallbackIdx =
      exactPitchIdx >= 0
        ? exactPitchIdx
        : bucket.findIndex((cand) => !pairedNextSet.has(cand) && cand.durationTicks === pn.durationTicks);
    if (fallbackIdx >= 0) {
      const nn = bucket[fallbackIdx];
      pairedNextSet.add(nn);
      const { details, fromBar } = describeNoteDifferences(pn, nn, role, prevKey, nextKey, prevCtx, nextCtx);
      if (details.length > 0) {
        const nPos = formatPos(nn.startTick, nextCtx);
        counts.modified++;
        items.push({
          kind: 'modified',
          trackKey,
          trackName,
          bar: nPos.bar,
          fromBar,
          posLabel: nPos.posLabel,
          noteLabel: formatNotePitchOrDrum(nn, role, nextKey),
          beforeLabel: `${formatNotePitchOrDrum(pn, role, prevKey)} ${formatDurationShort(pn.durationTicks)}`,
          afterLabel: `${formatNotePitchOrDrum(nn, role, nextKey)} ${formatDurationShort(nn.durationTicks)}`,
          details,
          sortTick: nn.startTick,
        });
      }
    } else {
      stillPrev.push(pn);
    }
  }

  for (const pn of stillPrev) {
    const pos = formatPos(pn.startTick, prevCtx);
    const lbl = formatNotePitchOrDrum(pn, role, prevKey);
    const dur = formatDurationShort(pn.durationTicks);
    counts.removed++;
    items.push({
      kind: 'removed',
      trackKey,
      trackName,
      bar: pos.bar,
      posLabel: pos.posLabel,
      noteLabel: lbl,
      beforeLabel: `${lbl} (${dur})`,
      details: [`Removed ${lbl} · ${dur} · vel ${Math.round((pn.velocity ?? 0.8) * 100)}%`],
      sortTick: pn.startTick,
    });
  }

  for (const nn of unmatchedNext) {
    if (pairedNextSet.has(nn)) continue;
    const pos = formatPos(nn.startTick, nextCtx);
    const lbl = formatNotePitchOrDrum(nn, role, nextKey);
    const dur = formatDurationShort(nn.durationTicks);
    counts.added++;
    items.push({
      kind: 'added',
      trackKey,
      trackName,
      bar: pos.bar,
      posLabel: pos.posLabel,
      noteLabel: lbl,
      afterLabel: `${lbl} (${dur})`,
      details: [`Added ${lbl} · ${dur} · vel ${Math.round((nn.velocity ?? 0.8) * 100)}%`],
      sortTick: nn.startTick,
    });
  }

  items.sort((a, b) => a.bar - b.bar || a.sortTick - b.sortTick || a.kind.localeCompare(b.kind));
  return { counts, items };
}
