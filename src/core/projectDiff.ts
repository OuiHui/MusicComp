import { CHORD_QUALITY_OPTIONS, DRUM_KITS, DRUM_ROWS, PPQ, SCALES } from './constants';
import { makeDefaultArp, makeDefaultMaster, makeDefaultMixer } from './grooves';
import { getInstrumentById } from './instruments';
import {
  classifyDurationTicks,
  formatTimeSig,
  getBarAtTick,
  getBarDurationTicks,
  getBarStartTick,
  normalizeTimeSig,
  tickToBarBeatSub,
  timeSigEquals,
} from './meter';
import { midiToName } from './theory';
import type {
  AppState,
  ArpConfig,
  ChannelMixer,
  ChordEvent,
  CoreRemovableTrackKey,
  MasterBusSettings,
  NoteEvent,
  PitchedTrack,
  SerializedProject,
  SynthPatch,
} from './types';

export type DiffChangeKind = 'added' | 'removed' | 'modified';

export interface FieldDiffItem {
  label: string;
  before?: string;
  after?: string;
  kind: DiffChangeKind;
}

export interface StructureDiffItem {
  kind: DiffChangeKind;
  category: 'meter' | 'key' | 'tempo' | 'section' | 'barline' | 'repeat' | 'volta' | 'nav' | 'text' | 'dynamic' | 'hairpin';
  bar: number; // 0-indexed
  summary: string;
  before?: string;
  after?: string;
}

export interface ChordDiffItem {
  kind: DiffChangeKind;
  bar: number; // 0-indexed
  beatLabel: string;
  before?: string;
  after?: string;
  summary: string;
}

export interface NoteDiffItem {
  kind: DiffChangeKind;
  trackKey: string;
  trackName: string;
  bar: number; // 0-indexed target bar (or source bar if removed)
  fromBar?: number; // set when moved across bars
  posLabel: string; // e.g. "2:1.1"
  noteLabel: string; // e.g. "E4" or "Kick" or "Rest"
  beforeLabel?: string;
  afterLabel?: string;
  details: string[]; // human-readable exact attribute changes
  sortTick: number;
}

export interface TrackDiff {
  trackKey: string;
  trackName: string;
  role: 'melody' | 'harmony' | 'bass' | 'rhythm';
  status: 'unchanged' | 'added' | 'removed' | 'modified';
  metaChanges: FieldDiffItem[];
  noteCounts: { added: number; removed: number; modified: number };
  noteChanges: NoteDiffItem[];
}

export interface BarDiffStats {
  from: number;
  to: number;
  delta: number;
  addedBars: number[];   // 0-indexed
  removedBars: number[]; // 0-indexed
}

export interface ProjectDiff {
  isInitial: boolean;
  isEmpty: boolean;
  totalChangeCount: number;
  headline: string;
  suggestedNote: string;
  bars: BarDiffStats;
  settings: FieldDiffItem[];
  structure: StructureDiffItem[];
  chords: ChordDiffItem[];
  tracks: TrackDiff[];
  masterChanges: FieldDiffItem[];
  otherChanges: FieldDiffItem[];
  counts: {
    barsAdded: number;
    barsRemoved: number;
    notesAdded: number;
    notesRemoved: number;
    notesModified: number;
    chordsChanged: number;
    settingsChanged: number;
    structureChanged: number;
    tracksAdded: number;
    tracksRemoved: number;
    tracksModified: number;
    fxChanged: number;
  };
}

type MeterContext = Pick<AppState, 'totalBars' | 'chords' | 'timeSignature' | 'timeSigChanges'>;

const DRUM_NAME_BY_MIDI = new Map<number, string>(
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

const REMOVABLE_CORE_KEYS: CoreRemovableTrackKey[] = ['harmony', 'bass', 'rhythm'];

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

function getMeterCtx(p: SerializedProject): MeterContext {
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

function formatChord(chord: ChordEvent): string {
  const sym = CHORD_SYMBOL_BY_QUAL.get(chord.quality) ?? chord.quality;
  const slash = chord.bassNote ? `/${chord.bassNote}` : '';
  const extras: string[] = [];
  if (chord.voicing && chord.voicing !== 'close') extras.push(chord.voicing);
  if (chord.inversion && chord.inversion > 0) extras.push(`inv ${chord.inversion}`);
  return `${chord.root}${sym}${slash}${extras.length ? ` (${extras.join(', ')})` : ''}`;
}

function formatBeatOffset(ticks: number): string {
  const beat = ticks / PPQ + 1;
  const rounded = Math.round(beat * 100) / 100;
  return `b${Number.isInteger(rounded) ? rounded : rounded.toFixed(1)}`;
}

function formatPos(tick: number, ctx: MeterContext): { bar: number; posLabel: string } {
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

function isSameDrumPad(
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

function diffScalar(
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

function diffSynthPatches(before?: SynthPatch, after?: SynthPatch): FieldDiffItem[] {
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

function diffMixers(before?: ChannelMixer, after?: ChannelMixer, defaultReverbSend = 24): FieldDiffItem[] {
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

function diffArps(before?: ArpConfig, after?: ArpConfig): FieldDiffItem[] {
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

function diffMaster(before?: MasterBusSettings, after?: MasterBusSettings): FieldDiffItem[] {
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

function diffNotesForTrack(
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

  // Phase 1: exact ID matches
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

  // Phase 2: pair replaced IDs at same bar & local tick (e.g. chord regeneration)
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
    // Prefer exact pitch match first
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

function diffStructure(prev: SerializedProject, next: SerializedProject): StructureDiffItem[] {
  const out: StructureDiffItem[] = [];

  // Mid-piece time signature changes
  const tsKeys = new Set([...Object.keys(prev.timeSigChanges ?? {}), ...Object.keys(next.timeSigChanges ?? {})]);
  for (const k of tsKeys) {
    const bar = Number(k);
    const b = prev.timeSigChanges?.[bar];
    const a = next.timeSigChanges?.[bar];
    if (!b && a) {
      out.push({ kind: 'added', category: 'meter', bar, after: formatTimeSig(a), summary: `Bar ${bar + 1}: Time sig change → ${formatTimeSig(a)}` });
    } else if (b && !a) {
      out.push({ kind: 'removed', category: 'meter', bar, before: formatTimeSig(b), summary: `Bar ${bar + 1}: Removed time sig change (${formatTimeSig(b)})` });
    } else if (b && a && !timeSigEquals(b, a)) {
      out.push({ kind: 'modified', category: 'meter', bar, before: formatTimeSig(b), after: formatTimeSig(a), summary: `Bar ${bar + 1}: Time sig ${formatTimeSig(b)} → ${formatTimeSig(a)}` });
    }
  }

  // Mid-piece key signature changes
  const kcKeys = new Set([...Object.keys(prev.keyChanges ?? {}), ...Object.keys(next.keyChanges ?? {})]);
  for (const k of kcKeys) {
    const bar = Number(k);
    const b = prev.keyChanges?.[bar];
    const a = next.keyChanges?.[bar];
    if (!b && a) {
      out.push({ kind: 'added', category: 'key', bar, after: a, summary: `Bar ${bar + 1}: Key change → ${a}` });
    } else if (b && !a) {
      out.push({ kind: 'removed', category: 'key', bar, before: b, summary: `Bar ${bar + 1}: Removed key change (${b})` });
    } else if (b && a && b !== a) {
      out.push({ kind: 'modified', category: 'key', bar, before: b, after: a, summary: `Bar ${bar + 1}: Key change ${b} → ${a}` });
    }
  }

  // Tempo changes
  const tcKeys = new Set([...Object.keys(prev.tempoChanges ?? {}), ...Object.keys(next.tempoChanges ?? {})]);
  for (const k of tcKeys) {
    const bar = Number(k);
    const b = prev.tempoChanges?.[bar];
    const a = next.tempoChanges?.[bar];
    const fmtT = (t?: { bpm: number; label?: string; ramp?: string }) =>
      t ? `${t.bpm} BPM${t.label ? ` (${t.label})` : ''}${t.ramp ? ` ${t.ramp}.` : ''}` : '';
    if (!b && a) out.push({ kind: 'added', category: 'tempo', bar, after: fmtT(a), summary: `Bar ${bar + 1}: Tempo → ${fmtT(a)}` });
    else if (b && !a) out.push({ kind: 'removed', category: 'tempo', bar, before: fmtT(b), summary: `Bar ${bar + 1}: Removed tempo mark (${fmtT(b)})` });
    else if (b && a && fmtT(b) !== fmtT(a)) out.push({ kind: 'modified', category: 'tempo', bar, before: fmtT(b), after: fmtT(a), summary: `Bar ${bar + 1}: Tempo ${fmtT(b)} → ${fmtT(a)}` });
  }

  // Sections
  const bSec = new Map((prev.sections ?? []).map((s) => [s.bar, s]));
  const aSec = new Map((next.sections ?? []).map((s) => [s.bar, s]));
  const secBars = new Set([...bSec.keys(), ...aSec.keys()]);
  for (const bar of secBars) {
    const b = bSec.get(bar);
    const a = aSec.get(bar);
    if (!b && a) out.push({ kind: 'added', category: 'section', bar, after: a.name, summary: `Bar ${bar + 1}: Added section "${a.name}"` });
    else if (b && !a) out.push({ kind: 'removed', category: 'section', bar, before: b.name, summary: `Bar ${bar + 1}: Removed section "${b.name}"` });
    else if (b && a && b.name !== a.name) out.push({ kind: 'modified', category: 'section', bar, before: b.name, after: a.name, summary: `Bar ${bar + 1}: Section "${b.name}" → "${a.name}"` });
  }

  // Barlines
  const blKeys = new Set([...Object.keys(prev.barlines ?? {}), ...Object.keys(next.barlines ?? {})]);
  for (const k of blKeys) {
    const bar = Number(k);
    const b = prev.barlines?.[bar];
    const a = next.barlines?.[bar];
    if (b === a) continue;
    if (!b && a) out.push({ kind: 'added', category: 'barline', bar, after: a, summary: `Bar ${bar + 1}: Barline → ${a}` });
    else if (b && !a) out.push({ kind: 'removed', category: 'barline', bar, before: b, summary: `Bar ${bar + 1}: Removed ${b} barline` });
    else out.push({ kind: 'modified', category: 'barline', bar, before: b, after: a, summary: `Bar ${bar + 1}: Barline ${b} → ${a}` });
  }

  // Repeat starts
  const bRep = new Set(prev.repeatStarts ?? []);
  const aRep = new Set(next.repeatStarts ?? []);
  for (const bar of aRep) if (!bRep.has(bar)) out.push({ kind: 'added', category: 'repeat', bar, summary: `Bar ${bar + 1}: Added repeat start` });
  for (const bar of bRep) if (!aRep.has(bar)) out.push({ kind: 'removed', category: 'repeat', bar, summary: `Bar ${bar + 1}: Removed repeat start` });

  // Voltas
  const vKeys = new Set([...Object.keys(prev.voltas ?? {}), ...Object.keys(next.voltas ?? {})]);
  for (const k of vKeys) {
    const bar = Number(k);
    const b = prev.voltas?.[bar];
    const a = next.voltas?.[bar];
    if (b === a) continue;
    if (!b && a) out.push({ kind: 'added', category: 'volta', bar, summary: `Bar ${bar + 1}: Added ending ${a}` });
    else if (b && !a) out.push({ kind: 'removed', category: 'volta', bar, summary: `Bar ${bar + 1}: Removed ending ${b}` });
    else out.push({ kind: 'modified', category: 'volta', bar, summary: `Bar ${bar + 1}: Ending ${b} → ${a}` });
  }

  // Nav markers
  const navKeys = new Set([...Object.keys(prev.navMarkers ?? {}), ...Object.keys(next.navMarkers ?? {})]);
  for (const k of navKeys) {
    const bar = Number(k);
    const b = prev.navMarkers?.[bar];
    const a = next.navMarkers?.[bar];
    if (b === a) continue;
    if (!b && a) out.push({ kind: 'added', category: 'nav', bar, summary: `Bar ${bar + 1}: Added ${a}` });
    else if (b && !a) out.push({ kind: 'removed', category: 'nav', bar, summary: `Bar ${bar + 1}: Removed ${b}` });
    else out.push({ kind: 'modified', category: 'nav', bar, summary: `Bar ${bar + 1}: ${b} → ${a}` });
  }

  // Text marks, Dynamics, Hairpins (compare by key string)
  const diffSimpleSet = <T>(
    prevArr: T[] | undefined,
    nextArr: T[] | undefined,
    keyFn: (x: T) => string,
    barFn: (x: T) => number,
    fmt: (x: T) => string,
    category: StructureDiffItem['category']
  ) => {
    const bm = new Map((prevArr ?? []).map((x) => [keyFn(x), x]));
    const am = new Map((nextArr ?? []).map((x) => [keyFn(x), x]));
    for (const [k, v] of am) {
      if (!bm.has(k)) out.push({ kind: 'added', category, bar: barFn(v), after: fmt(v), summary: `Bar ${barFn(v) + 1}: Added ${fmt(v)}` });
    }
    for (const [k, v] of bm) {
      if (!am.has(k)) out.push({ kind: 'removed', category, bar: barFn(v), before: fmt(v), summary: `Bar ${barFn(v) + 1}: Removed ${fmt(v)}` });
    }
  };

  diffSimpleSet(
    prev.textMarks,
    next.textMarks,
    (t) => `${t.bar}:${t.beat}:${t.kind}:${t.text}`,
    (t) => t.bar,
    (t) => `${t.kind} "${t.text}"`,
    'text'
  );
  diffSimpleSet(
    prev.dynamics,
    next.dynamics,
    (d) => `${d.bar}:${d.beat}:${d.trackKey}:${d.level}`,
    (d) => d.bar,
    (d) => `dynamic ${d.level}${d.trackKey !== 'all' ? ` (${d.trackKey})` : ''}`,
    'dynamic'
  );
  diffSimpleSet(
    prev.hairpins,
    next.hairpins,
    (h) => `${h.startBar}:${h.startBeat}-${h.endBar}:${h.endBeat}:${h.trackKey}:${h.type}`,
    (h) => h.startBar,
    (h) => `${h.type} (bars ${h.startBar + 1}–${h.endBar + 1})`,
    'hairpin'
  );

  out.sort((a, b) => a.bar - b.bar || a.category.localeCompare(b.category));
  return out;
}

function diffChords(prev: SerializedProject, next: SerializedProject): ChordDiffItem[] {
  const out: ChordDiffItem[] = [];
  const slotKey = (c: ChordEvent) => `${c.bar}:${c.beatOffsetTicks ?? 0}`;
  const bMap = new Map<string, ChordEvent>();
  const aMap = new Map<string, ChordEvent>();
  for (const c of prev.chords ?? []) bMap.set(slotKey(c), c);
  for (const c of next.chords ?? []) aMap.set(slotKey(c), c);

  const keys = new Set([...bMap.keys(), ...aMap.keys()]);
  for (const k of keys) {
    const b = bMap.get(k);
    const a = aMap.get(k);
    const ref = a ?? b!;
    const beatLbl = (ref.beatOffsetTicks ?? 0) > 0 ? ` ${formatBeatOffset(ref.beatOffsetTicks ?? 0)}` : '';
    if (!b && a) {
      const f = formatChord(a);
      out.push({ kind: 'added', bar: a.bar, beatLabel: beatLbl, after: f, summary: `Bar ${a.bar + 1}${beatLbl}: + ${f}` });
    } else if (b && !a) {
      const f = formatChord(b);
      out.push({ kind: 'removed', bar: b.bar, beatLabel: beatLbl, before: f, summary: `Bar ${b.bar + 1}${beatLbl}: − ${f}` });
    } else if (b && a) {
      const bf = formatChord(b);
      const af = formatChord(a);
      if (bf !== af || (b.strum ?? 18) !== (a.strum ?? 18)) {
        out.push({
          kind: 'modified',
          bar: a.bar,
          beatLabel: beatLbl,
          before: bf,
          after: af,
          summary: bf !== af
            ? `Bar ${a.bar + 1}${beatLbl}: ${bf} → ${af}`
            : `Bar ${a.bar + 1}${beatLbl}: ${af} strum ${b.strum ?? 18} → ${a.strum ?? 18}ms`,
        });
      }
    }
  }
  out.sort((a, b) => a.bar - b.bar || a.beatLabel.localeCompare(b.beatLabel));
  return out;
}

export function diffProjects(prev: SerializedProject | null | undefined, next: SerializedProject): ProjectDiff {
  const nextCtx = getMeterCtx(next);
  const nextBars = nextCtx.totalBars;

  const getCoreTrackLabel = (p: SerializedProject, role: 'melody' | 'harmony' | 'bass' | 'rhythm'): string => {
    const custom = (p.trackNames?.[role] ?? '').trim();
    if (custom) return custom;
    if (role === 'rhythm') return DRUM_KITS.find((k) => k.id === p.drumKit)?.label ?? 'Drum Kit';
    return getInstrumentById(p.instruments?.[role], role).name;
  };
  const getExtraTrackLabel = (et: PitchedTrack): string => {
    const custom = (et.name ?? '').trim();
    if (custom) return custom;
    return getInstrumentById(et.instrumentId, et.role ?? 'melody').name;
  };

  // Initial snapshot (e.g. saving v1 for the very first time)
  if (!prev) {
    const noteCount = getProjectNoteCount(next);
    const addedBars = Array.from({ length: nextBars }, (_, i) => i);
    const removedSet = new Set<string>(next.removedTracks ?? []);
    const activeTracks: TrackDiff[] = [];

    (['melody', 'harmony', 'bass', 'rhythm'] as const).forEach((role) => {
      if (removedSet.has(role)) return;
      const notes = (next.tracks[role] ?? []).filter((n) => !n.isRest);
      const tLabel = getCoreTrackLabel(next, role);
      activeTracks.push({
        trackKey: role,
        trackName: tLabel,
        role,
        status: 'added',
        metaChanges: role === 'rhythm' ? [] : [{ label: 'Instrument', after: next.instruments?.[role] ?? role, kind: 'added' }],
        noteCounts: { added: notes.length, removed: 0, modified: 0 },
        noteChanges: notes.map((n) => {
          const pos = formatPos(n.startTick, nextCtx);
          const lbl = formatNotePitchOrDrum(n, role, next.keyMode);
          const dur = formatDurationShort(n.durationTicks);
          return {
            kind: 'added',
            trackKey: role,
            trackName: tLabel,
            bar: pos.bar,
            posLabel: pos.posLabel,
            noteLabel: lbl,
            afterLabel: `${lbl} (${dur})`,
            details: [`${lbl} · ${dur}`],
            sortTick: n.startTick,
          };
        }),
      });
    });

    for (const et of next.extraTracks ?? []) {
      const notes = (et.notes ?? []).filter((n) => !n.isRest);
      const tLabel = getExtraTrackLabel(et);
      const tKey = et.id ?? tLabel;
      activeTracks.push({
        trackKey: tKey,
        trackName: tLabel,
        role: et.role,
        status: 'added',
        metaChanges: [{ label: 'Instrument', after: et.sub || et.instrumentId, kind: 'added' }],
        noteCounts: { added: notes.length, removed: 0, modified: 0 },
        noteChanges: notes.map((n) => {
          const pos = formatPos(n.startTick, nextCtx);
          const lbl = formatNotePitchOrDrum(n, et.role, next.keyMode);
          const dur = formatDurationShort(n.durationTicks);
          return {
            kind: 'added',
            trackKey: tKey,
            trackName: tLabel,
            bar: pos.bar,
            posLabel: pos.posLabel,
            noteLabel: lbl,
            afterLabel: `${lbl} (${dur})`,
            details: [`${lbl} · ${dur}`],
            sortTick: n.startTick,
          };
        }),
      });
    }

    const headline = `Initial version · ${nextBars} bar${nextBars === 1 ? '' : 's'} · ${noteCount} note${noteCount === 1 ? '' : 's'} · ${next.keyMode} · ${next.bpm} BPM`;
    return {
      isInitial: true,
      isEmpty: false,
      totalChangeCount: nextBars + noteCount,
      headline,
      suggestedNote: `Initial save (${nextBars} bars, ${next.keyMode}, ${next.bpm} BPM)`,
      bars: { from: 0, to: nextBars, delta: nextBars, addedBars, removedBars: [] },
      settings: [
        { label: 'Tempo', after: `${next.bpm} BPM`, kind: 'added' },
        { label: 'Key', after: next.keyMode, kind: 'added' },
        { label: 'Time Sig', after: formatTimeSig(normalizeTimeSig(next.timeSignature)), kind: 'added' },
      ],
      structure: [],
      chords: (next.chords ?? []).map((c) => ({
        kind: 'added',
        bar: c.bar,
        beatLabel: (c.beatOffsetTicks ?? 0) > 0 ? ` ${formatBeatOffset(c.beatOffsetTicks ?? 0)}` : '',
        after: formatChord(c),
        summary: `Bar ${c.bar + 1}: + ${formatChord(c)}`,
      })),
      tracks: activeTracks,
      masterChanges: [],
      otherChanges: [],
      counts: {
        barsAdded: nextBars,
        barsRemoved: 0,
        notesAdded: noteCount,
        notesRemoved: 0,
        notesModified: 0,
        chordsChanged: (next.chords ?? []).length,
        settingsChanged: 3,
        structureChanged: 0,
        tracksAdded: activeTracks.length,
        tracksRemoved: 0,
        tracksModified: 0,
        fxChanged: 0,
      },
    };
  }

  const prevCtx = getMeterCtx(prev);
  const prevBars = prevCtx.totalBars;
  const barDelta = nextBars - prevBars;
  const addedBars = barDelta > 0 ? Array.from({ length: barDelta }, (_, i) => prevBars + i) : [];
  const removedBars = barDelta < 0 ? Array.from({ length: -barDelta }, (_, i) => nextBars + i) : [];

  // Settings & metadata
  const settings: FieldDiffItem[] = [];
  diffScalar(settings, 'Title', prev.metadata?.title ?? '', next.metadata?.title ?? '');
  diffScalar(settings, 'Subtitle', prev.metadata?.subtitle ?? '', next.metadata?.subtitle ?? '');
  diffScalar(settings, 'Composer', prev.metadata?.composer ?? '', next.metadata?.composer ?? '');
  diffScalar(settings, 'Copyright', prev.metadata?.copyright ?? '', next.metadata?.copyright ?? '');
  diffScalar(settings, 'Tempo', prev.bpm, next.bpm, (v) => `${v} BPM`);
  diffScalar(settings, 'Key', prev.keyMode, next.keyMode);
  const pTs = normalizeTimeSig(prev.timeSignature);
  const nTs = normalizeTimeSig(next.timeSignature);
  if (!timeSigEquals(pTs, nTs)) {
    settings.push({ label: 'Time Sig', before: formatTimeSig(pTs), after: formatTimeSig(nTs), kind: 'modified' });
  }
  diffScalar(settings, 'Swing', prev.swing ?? 0, next.swing ?? 0, (v) => `${v}%`);
  diffScalar(settings, 'Sidechain', prev.sidechainDepth ?? 0, next.sidechainDepth ?? 0, (v) => `${v}%`);
  diffScalar(settings, 'Drum Kit', prev.drumKit ?? 'acoustic', next.drumKit ?? 'acoustic');
  diffScalar(settings, 'Concert Pitch', prev.concertPitch ?? true, next.concertPitch ?? true, (v) => (v ? 'Concert' : 'Transposing'));

  // Structure & Chords
  const structure = diffStructure(prev, next);
  const chords = diffChords(prev, next);

  // Tracks & Notes
  const tracks: TrackDiff[] = [];
  const prevRemoved = new Set<string>(prev.removedTracks ?? []);
  const nextRemoved = new Set<string>(next.removedTracks ?? []);

  let notesAdded = 0;
  let notesRemoved = 0;
  let notesModified = 0;
  let tracksAdded = 0;
  let tracksRemoved = 0;
  let tracksModified = 0;
  let fxChanged = 0;

  for (const role of ['melody', 'harmony', 'bass', 'rhythm'] as const) {
    const isRemPrev = REMOVABLE_CORE_KEYS.includes(role as CoreRemovableTrackKey) && prevRemoved.has(role);
    const isRemNext = REMOVABLE_CORE_KEYS.includes(role as CoreRemovableTrackKey) && nextRemoved.has(role);
    const name = getCoreTrackLabel(isRemNext ? prev : next, role);

    if (isRemPrev && isRemNext) continue;

    if (isRemPrev && !isRemNext) {
      const addedNotes = next.tracks[role] ?? [];
      const nd = diffNotesForTrack(role, name, role, [], addedNotes, prev.keyMode, next.keyMode, prevCtx, nextCtx);
      tracksAdded++;
      notesAdded += nd.counts.added;
      tracks.push({
        trackKey: role,
        trackName: name,
        role,
        status: 'added',
        metaChanges: [{ label: 'Track', after: 'Restored', kind: 'added' }],
        noteCounts: nd.counts,
        noteChanges: nd.items,
      });
      continue;
    }

    if (!isRemPrev && isRemNext) {
      const removedNotes = prev.tracks[role] ?? [];
      const nd = diffNotesForTrack(role, name, role, removedNotes, [], prev.keyMode, next.keyMode, prevCtx, nextCtx);
      tracksRemoved++;
      notesRemoved += nd.counts.removed;
      tracks.push({
        trackKey: role,
        trackName: name,
        role,
        status: 'removed',
        metaChanges: [{ label: 'Track', before: 'Active', after: 'Removed', kind: 'removed' }],
        noteCounts: nd.counts,
        noteChanges: nd.items,
      });
      continue;
    }

    const metaChanges: FieldDiffItem[] = [];
    diffScalar(metaChanges, 'Name', (prev.trackNames?.[role] ?? '').trim(), (next.trackNames?.[role] ?? '').trim());
    if (role !== 'rhythm') {
      diffScalar(metaChanges, 'Instrument', prev.instruments?.[role] ?? '', next.instruments?.[role] ?? '');
      const defaultClef = getInstrumentById(prev.instruments?.[role], role).clef ?? (role === 'bass' ? 'bass' : 'treble');
      const nextDefaultClef = getInstrumentById(next.instruments?.[role], role).clef ?? (role === 'bass' ? 'bass' : 'treble');
      diffScalar(metaChanges, 'Clef', prev.clefs?.[role] ?? defaultClef, next.clefs?.[role] ?? nextDefaultClef);
      const synthDiffs = diffSynthPatches(prev.synths?.[role], next.synths?.[role]);
      fxChanged += synthDiffs.length;
      metaChanges.push(...synthDiffs);
      const arpDiffs = diffArps(prev.arps?.[role], next.arps?.[role]);
      fxChanged += arpDiffs.length;
      metaChanges.push(...arpDiffs);
    }
    const defaultRevSend = role === 'rhythm' ? 10 : role === 'bass' ? 8 : role === 'harmony' ? 42 : 30;
    const mixerDiffs = diffMixers(prev.mixers?.[role], next.mixers?.[role], defaultRevSend);
    fxChanged += mixerDiffs.length;
    metaChanges.push(...mixerDiffs);

    const nd = diffNotesForTrack(
      role,
      name,
      role,
      prev.tracks[role] ?? [],
      next.tracks[role] ?? [],
      prev.keyMode,
      next.keyMode,
      prevCtx,
      nextCtx
    );
    notesAdded += nd.counts.added;
    notesRemoved += nd.counts.removed;
    notesModified += nd.counts.modified;

    const changed = metaChanges.length > 0 || nd.items.length > 0;
    if (changed) {
      tracksModified++;
      tracks.push({
        trackKey: role,
        trackName: name,
        role,
        status: 'modified',
        metaChanges,
        noteCounts: nd.counts,
        noteChanges: nd.items,
      });
    }
  }

  // Extra tracks
  const prevExtras = new Map<string, PitchedTrack>((prev.extraTracks ?? []).map((t, i) => [t.id ?? `${t.instrumentId}-${i}`, t]));
  const nextExtras = new Map<string, PitchedTrack>((next.extraTracks ?? []).map((t, i) => [t.id ?? `${t.instrumentId}-${i}`, t]));
  const extraIds = new Set([...prevExtras.keys(), ...nextExtras.keys()]);

  for (const id of extraIds) {
    const bt = prevExtras.get(id);
    const at = nextExtras.get(id);
    if (!bt && at) {
      const aLabel = getExtraTrackLabel(at);
      const nd = diffNotesForTrack(id, aLabel, at.role, [], at.notes ?? [], prev.keyMode, next.keyMode, prevCtx, nextCtx);
      tracksAdded++;
      notesAdded += nd.counts.added;
      tracks.push({
        trackKey: id,
        trackName: aLabel,
        role: at.role,
        status: 'added',
        metaChanges: [{ label: 'Instrument', after: at.sub || at.instrumentId, kind: 'added' }],
        noteCounts: nd.counts,
        noteChanges: nd.items,
      });
    } else if (bt && !at) {
      const bLabel = getExtraTrackLabel(bt);
      const nd = diffNotesForTrack(id, bLabel, bt.role, bt.notes ?? [], [], prev.keyMode, next.keyMode, prevCtx, nextCtx);
      tracksRemoved++;
      notesRemoved += nd.counts.removed;
      tracks.push({
        trackKey: id,
        trackName: bLabel,
        role: bt.role,
        status: 'removed',
        metaChanges: [{ label: 'Instrument', before: bt.sub || bt.instrumentId, kind: 'removed' }],
        noteCounts: nd.counts,
        noteChanges: nd.items,
      });
    } else if (bt && at) {
      const aLabel = getExtraTrackLabel(at);
      const metaChanges: FieldDiffItem[] = [];
      diffScalar(metaChanges, 'Name', (bt.name ?? '').trim(), (at.name ?? '').trim());
      diffScalar(metaChanges, 'Instrument', bt.sub || bt.instrumentId, at.sub || at.instrumentId);
      const bDefaultClef = getInstrumentById(bt.instrumentId, bt.role).clef ?? (bt.role === 'bass' ? 'bass' : 'treble');
      const aDefaultClef = getInstrumentById(at.instrumentId, at.role).clef ?? (at.role === 'bass' ? 'bass' : 'treble');
      diffScalar(metaChanges, 'Clef', bt.clef ?? bDefaultClef, at.clef ?? aDefaultClef);
      diffScalar(metaChanges, 'Volume', Math.round((bt.volume ?? 0.72) * 100), Math.round((at.volume ?? 0.72) * 100), (v) => `${v}%`);
      diffScalar(metaChanges, 'Muted', bt.muted, at.muted, (v) => (v ? 'muted' : 'active'));
      diffScalar(metaChanges, 'Solo', bt.solo, at.solo, (v) => (v ? 'solo' : 'off'));
      const sd = diffSynthPatches(bt.synth, at.synth);
      const extraDefaultRev = at.synth?.macros?.space ?? bt.synth?.macros?.space ?? 24;
      const md = diffMixers(bt.mixer, at.mixer, extraDefaultRev);
      const ad = diffArps(bt.arp, at.arp);
      fxChanged += sd.length + md.length + ad.length;
      metaChanges.push(...sd, ...md, ...ad);

      const nd = diffNotesForTrack(id, aLabel, at.role, bt.notes ?? [], at.notes ?? [], prev.keyMode, next.keyMode, prevCtx, nextCtx);
      notesAdded += nd.counts.added;
      notesRemoved += nd.counts.removed;
      notesModified += nd.counts.modified;

      if (metaChanges.length > 0 || nd.items.length > 0) {
        tracksModified++;
        tracks.push({
          trackKey: id,
          trackName: aLabel,
          role: at.role,
          status: 'modified',
          metaChanges,
          noteCounts: nd.counts,
          noteChanges: nd.items,
        });
      }
    }
  }

  // Master bus FX
  const masterChanges = diffMaster(prev.master, next.master);
  fxChanged += masterChanges.length;

  // Drum pads & automations
  const otherChanges: FieldDiffItem[] = [];
  const padKeys = new Set([...Object.keys(prev.drumPads ?? {}), ...Object.keys(next.drumPads ?? {})]);
  for (const k of padKeys) {
    const midi = Number(k);
    const bp = prev.drumPads?.[midi];
    const ap = next.drumPads?.[midi];
    if (!isSameDrumPad(bp, ap)) {
      const dName = DRUM_NAME_BY_MIDI.get(midi) ?? `Drum ${midi}`;
      otherChanges.push({ label: `${dName} Pad`, before: bp ? 'edited' : 'default', after: ap ? 'edited' : 'default', kind: 'modified' });
      fxChanged++;
    }
  }
  if (JSON.stringify(prev.automations ?? []) !== JSON.stringify(next.automations ?? [])) {
    const bc = (prev.automations ?? []).length;
    const ac = (next.automations ?? []).length;
    otherChanges.push({ label: 'Automations', before: `${bc} lane${bc === 1 ? '' : 's'}`, after: `${ac} lane${ac === 1 ? '' : 's'}`, kind: 'modified' });
    fxChanged++;
  }

  const totalChangeCount =
    Math.abs(barDelta) +
    settings.length +
    structure.length +
    chords.length +
    notesAdded +
    notesRemoved +
    notesModified +
    tracksAdded +
    tracksRemoved +
    tracks.reduce((acc, t) => acc + t.metaChanges.length, 0) +
    masterChanges.length +
    otherChanges.length;

  const isEmpty = totalChangeCount === 0;

  const partial: ProjectDiff = {
    isInitial: false,
    isEmpty,
    totalChangeCount,
    headline: '',
    suggestedNote: '',
    bars: { from: prevBars, to: nextBars, delta: barDelta, addedBars, removedBars },
    settings,
    structure,
    chords,
    tracks,
    masterChanges,
    otherChanges,
    counts: {
      barsAdded: addedBars.length,
      barsRemoved: removedBars.length,
      notesAdded,
      notesRemoved,
      notesModified,
      chordsChanged: chords.length,
      settingsChanged: settings.length,
      structureChanged: structure.length,
      tracksAdded,
      tracksRemoved,
      tracksModified,
      fxChanged,
    },
  };

  partial.headline = formatDiffSummaryLine(partial);
  partial.suggestedNote = formatChangeNoteSuggestion(partial);
  return partial;
}

export function formatDiffSummaryLine(diff: ProjectDiff): string {
  if (diff.isInitial) return diff.headline;
  if (diff.isEmpty) return 'No changes';

  const parts: string[] = [];
  if (diff.bars.delta > 0) parts.push(`+${diff.bars.delta} bar${diff.bars.delta === 1 ? '' : 's'} (${formatBarRanges(diff.bars.addedBars)})`);
  else if (diff.bars.delta < 0) parts.push(`−${Math.abs(diff.bars.delta)} bar${Math.abs(diff.bars.delta) === 1 ? '' : 's'} (${formatBarRanges(diff.bars.removedBars)})`);

  if (diff.counts.notesAdded > 0) parts.push(`+${diff.counts.notesAdded} note${diff.counts.notesAdded === 1 ? '' : 's'}`);
  if (diff.counts.notesRemoved > 0) parts.push(`−${diff.counts.notesRemoved} note${diff.counts.notesRemoved === 1 ? '' : 's'}`);
  if (diff.counts.notesModified > 0) parts.push(`${diff.counts.notesModified} changed`);

  if (diff.counts.chordsChanged > 0) parts.push(`${diff.counts.chordsChanged} chord${diff.counts.chordsChanged === 1 ? '' : 's'}`);
  if (diff.counts.tracksAdded > 0) parts.push(`+${diff.counts.tracksAdded} track${diff.counts.tracksAdded === 1 ? '' : 's'}`);
  if (diff.counts.tracksRemoved > 0) parts.push(`−${diff.counts.tracksRemoved} track${diff.counts.tracksRemoved === 1 ? '' : 's'}`);

  const bpmItem = diff.settings.find((s) => s.label === 'Tempo');
  if (bpmItem) parts.push(`BPM ${bpmItem.before?.replace(' BPM', '')}→${bpmItem.after?.replace(' BPM', '')}`);
  const keyItem = diff.settings.find((s) => s.label === 'Key');
  if (keyItem) parts.push(`Key ${keyItem.after}`);
  const tsItem = diff.settings.find((s) => s.label === 'Time Sig');
  if (tsItem) parts.push(`${tsItem.after}`);

  if (parts.length === 0) {
    if (diff.counts.settingsChanged > 0) parts.push(`${diff.counts.settingsChanged} setting${diff.counts.settingsChanged === 1 ? '' : 's'}`);
    if (diff.counts.structureChanged > 0) parts.push(`${diff.counts.structureChanged} mark${diff.counts.structureChanged === 1 ? '' : 's'}`);
    if (diff.counts.fxChanged > 0) parts.push(`${diff.counts.fxChanged} sound/FX tweak${diff.counts.fxChanged === 1 ? '' : 's'}`);
  }

  return parts.join(' · ') || `${diff.totalChangeCount} change${diff.totalChangeCount === 1 ? '' : 's'}`;
}

export function formatChangeNoteSuggestion(diff: ProjectDiff): string {
  if (diff.isInitial) return diff.suggestedNote;
  if (diff.isEmpty) return 'No changes';

  const bits: string[] = [];
  if (diff.bars.delta > 0) bits.push(`Added ${formatBarRanges(diff.bars.addedBars)}`);
  else if (diff.bars.delta < 0) bits.push(`Removed ${formatBarRanges(diff.bars.removedBars)}`);

  const bpmItem = diff.settings.find((s) => s.label === 'Tempo');
  if (bpmItem) bits.push(`Tempo ${bpmItem.before?.replace(' BPM', '')}→${bpmItem.after?.replace(' BPM', '')}`);
  const keyItem = diff.settings.find((s) => s.label === 'Key');
  if (keyItem) bits.push(`Key ${keyItem.before}→${keyItem.after}`);
  const tsItem = diff.settings.find((s) => s.label === 'Time Sig');
  if (tsItem) bits.push(`Meter ${tsItem.before}→${tsItem.after}`);

  if (diff.counts.tracksAdded > 0) {
    const names = diff.tracks.filter((t) => t.status === 'added').map((t) => t.trackName);
    bits.push(`Added track ${names.join(', ')}`);
  }
  if (diff.counts.tracksRemoved > 0) {
    const names = diff.tracks.filter((t) => t.status === 'removed').map((t) => t.trackName);
    bits.push(`Removed track ${names.join(', ')}`);
  }

  for (const t of diff.tracks) {
    if (t.status !== 'modified') continue;
    const totalN = t.noteCounts.added + t.noteCounts.removed + t.noteCounts.modified;
    if (totalN > 0) {
      const sub: string[] = [];
      if (t.noteCounts.added) sub.push(`+${t.noteCounts.added}`);
      if (t.noteCounts.removed) sub.push(`−${t.noteCounts.removed}`);
      if (t.noteCounts.modified) sub.push(`~${t.noteCounts.modified}`);
      bits.push(`${t.trackName} (${sub.join('/')})`);
    } else if (t.metaChanges.length > 0) {
      bits.push(`${t.trackName} ${t.metaChanges[0].label.toLowerCase()}`);
    }
  }

  if (diff.counts.chordsChanged > 0) {
    bits.push(`${diff.counts.chordsChanged} chord${diff.counts.chordsChanged === 1 ? '' : 's'} updated`);
  }
  if (diff.counts.structureChanged > 0 && bits.length < 3) {
    bits.push(`${diff.counts.structureChanged} score mark${diff.counts.structureChanged === 1 ? '' : 's'}`);
  }
  if (bits.length === 0 && diff.counts.fxChanged > 0) {
    bits.push(`Updated sound/FX (${diff.counts.fxChanged})`);
  }
  if (bits.length === 0 && diff.counts.settingsChanged > 0) {
    bits.push(diff.settings.map((s) => `${s.label}: ${s.after}`).slice(0, 2).join(', '));
  }

  return bits.join(', ').slice(0, 160) || 'Updated composition';
}

export function getBarDurationSummary(p: SerializedProject, bar: number): number {
  return getBarDurationTicks(bar, getMeterCtx(p));
}
