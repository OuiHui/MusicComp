export type TrackRole = 'melody' | 'harmony' | 'bass' | 'rhythm';
export type PitchedRole = 'melody' | 'harmony' | 'bass';

export type InstrumentFamily =
  | 'keys'
  | 'plucked'
  | 'strings'
  | 'woodwinds'
  | 'brass'
  | 'voices'
  | 'world'
  | 'synth';

export interface InstrumentRange {
  minMidi: number;
  maxMidi: number;
  sweetMinMidi: number;
  sweetMaxMidi: number;
}

export interface InstrumentDef {
  id: string;
  name: string;
  family: InstrumentFamily;
  clef: 'treble' | 'bass';
  recommendedRoles: PitchedRole[];
  range: InstrumentRange;
  /** Concert-minus-written semitones (e.g. -2 for Bb Clarinet/Trumpet, -12 for Guitar/Contrabass, +12 for Piccolo) */
  transpositionSemitones?: number;
  transpositionLabel?: string;
  /** General MIDI program number (0..127) used on MIDI export */
  gmProgram: number;
  description: string;
  patch: SynthPatch;
}

export type ChordQuality =
  | 'maj'
  | 'min'
  | 'aug'
  | 'dim'
  | 'maj7'
  | 'min7'
  | 'dom7'
  | 'dim7'
  | 'm7b5'
  | 'mMaj7'
  | 'maj9'
  | 'min9'
  | 'dom9'
  | '6'
  | 'min6'
  | 'add9'
  | 'sus2'
  | 'sus4'
  | '7sus4'
  | '5';

export type VoicingLayout = 'close' | 'open' | 'spread' | 'drop2';

export type WaveformType = 'sine' | 'triangle' | 'sawtooth' | 'square';
export type LfoTarget = 'filter' | 'pitch' | 'amp';
export type SynthEngineType = 'analog' | 'fm' | 'additive' | 'pluck' | 'formant' | 'pad';
export type FilterMode = 'lowpass' | 'highpass' | 'bandpass' | 'notch' | 'peaking';
export type VowelType = 'a' | 'e' | 'i' | 'o' | 'u';
export type ArpMode = 'off' | 'up' | 'down' | 'updown' | 'random' | 'chord';
export type ArpRate = '1/4' | '1/8' | '1/16' | '1/8t';
export type ReverbType = 'room' | 'hall' | 'cathedral' | 'plate';
export type DelayDivision = '1/8' | '1/8d' | '1/4' | '1/4d' | '3/16';
export type DrumKitId = 'acoustic' | '808' | 'lofi' | 'pop' | 'cinematic';

export type TimingMode = 'zero-delay' | 'expressive';
export type AppMode = 'sketch' | 'soundlab' | 'mixer' | 'decompose';
export type DrawerTab = 'grid' | 'pr';

export type BlueprintName = 'bright' | 'melancholic' | 'dorian' | 'lydian' | 'bach';

// =========================================================================
// NOTATION, METER, EXPRESSION & STRUCTURE TYPES
// =========================================================================

export interface TimeSignature {
  numerator: number;   // 1..16
  denominator: 2 | 4 | 8 | 16;
}

export type AccidentalType = 'auto' | 'bb' | 'b' | 'n' | '#' | '##';
export type ArticulationType = 'staccato' | 'staccatissimo' | 'tenuto' | 'accent' | 'marcato' | 'fermata';
export type OrnamentType = 'trill' | 'mordent' | 'turn' | 'grace';
export type DynamicLevel = 'ppp' | 'pp' | 'p' | 'mp' | 'mf' | 'f' | 'ff' | 'fff';
export type ClefType = 'treble' | 'bass' | 'alto' | 'tenor' | 'treble8va' | 'treble8vb' | 'perc';
export type BarlineType = 'single' | 'double' | 'final' | 'repeat-start' | 'repeat-end' | 'repeat-both';
export type NavMarker = 'segno' | 'coda' | 'fine' | 'dc-al-fine' | 'ds-al-coda';
export type HairpinType = 'crescendo' | 'diminuendo';

export interface ScoreMetadata {
  title: string;
  subtitle: string;
  composer: string;
  copyright: string;
}

export interface TempoChange {
  bpm: number;
  label?: string;
  ramp?: 'rit' | 'accel';
}

export interface DynamicMark {
  id: string;
  bar: number;
  beat: number;       // 0-indexed beat in bar (in quarter-note or metric beats; stored as quarter-note offset ticks/480)
  trackKey: string;   // 'all' or specific track key
  level: DynamicLevel;
}

export interface HairpinMark {
  id: string;
  startBar: number;
  startBeat: number;
  endBar: number;
  endBeat: number;
  trackKey: string;   // 'all' or specific track key
  type: HairpinType;
}

export interface TextMark {
  id: string;
  bar: number;
  beat: number;
  text: string;
  kind: 'expression' | 'rehearsal';
}

export interface NoteEvent {
  id: string;
  pitchMidi: number;
  startTick: number;
  durationTicks: number;
  velocity: number; // 0..1
  isGhostNote?: boolean;
  /** Explicit accidental override for notation display ('auto' uses key signature spelling) */
  accidental?: AccidentalType;
  /** Preferred enharmonic spelling when note is chromatic */
  preferredSpelling?: 'sharp' | 'flat';
  /** Rest event (silences playback & renders engraved rest symbol) */
  isRest?: boolean;
  /** Tie forward to next note of the same pitch on the same track */
  tied?: boolean;
  /** Slur phrase markers */
  slurStart?: boolean;
  slurEnd?: boolean;
  /** Playback & engraved articulations */
  articulations?: ArticulationType[];
  /** Ornamental figure realized in playback & engraved above note */
  ornament?: OrnamentType | null;
  /** Tuplet metadata (e.g. { actual: 3, normal: 2 } for triplet) */
  tuplet?: { actual: number; normal: number } | null;
  /** Polyphonic voice number for stem direction (1 = up, 2 = down) */
  voice?: 1 | 2;
  /** Lyric syllable drawn beneath the note */
  lyric?: string;
  /** Optional inline dynamic marking attached to note */
  dynamic?: DynamicLevel;
}

export interface ChordEvent {
  id: string;
  bar: number;
  /** Optional tick offset within the bar (0 = downbeat), allowing multiple chords per bar */
  beatOffsetTicks?: number;
  root: string;
  quality: ChordQuality;
  voicing: VoicingLayout;
  inversion: number; // 0..3
  strum: number;     // 0..40 ms
  /** Optional explicit slash-chord bass note name (e.g. 'E' for C/E) */
  bassNote?: string;
}

export interface SynthMacros {
  brightness: number; // 0..100
  tightness: number;  // 0..100
  warmth: number;     // 0..100
  motion: number;     // 0..100
  space: number;      // 0..100
}

export interface SynthPatch {
  engine?: SynthEngineType; // defaults to 'analog'
  wave: WaveformType;
  wave2?: WaveformType;     // defaults to wave
  o2Mix?: number;           // 0..1 (defaults to 1 when unison, 0.45 when offset)
  unisonVoices?: number;    // 1..5
  subMix?: number;          // 0..1 (-1 octave sine sub)
  detune: number;           // 0..45 cents
  glide?: number;           // 0..0.35 s portamento
  velSens?: number;         // 0..100 % velocity sensitivity
  filterType?: FilterMode;  // defaults to 'lowpass'
  cutoff: number;           // 120..16000 Hz
  res: number;              // 0.5..16 Q
  filterEnvAmt?: number;    // 0..4 attack cutoff sweep multiplier
  filterEnvDec?: number;    // 0.04..1.5 s
  pitchEnvAmt?: number;     // -24..+24 semitones pitch punch
  pitchEnvDec?: number;     // 0.01..0.4 s
  att: number;              // 0.005..1.5 s
  dec: number;              // 0.03..2.0 s
  sus: number;              // 0.0..1.0
  rel: number;              // 0.04..2.5 s
  lfoWave: WaveformType;
  lfoTarget: LfoTarget;
  lfoRate: number;          // 0.2..16 Hz
  lfoDepth: number;         // 0..100 %
  o2Semitones?: number;
  noiseAmount?: number;
  noiseContinuous?: boolean;
  fmRatio?: number;
  fmDepth?: number;
  fmDecay?: number;
  drawbars?: [number, number, number, number, number, number];
  pluckDamping?: number;
  formantVowel?: VowelType;
  drive?: number;
  chorus?: number;
  delaySend?: number;
  macros: SynthMacros;
}

export interface ChannelMixer {
  pan: number;        // -1..1
  eqLow: number;      // -12..12 dB
  eqMid: number;      // -12..12 dB
  eqHigh: number;     // -12..12 dB
  reverbSend: number; // 0..100
  delaySend: number;  // 0..100
  chorusSend: number; // 0..100
  drive: number;      // 0..100
}

export interface ArpConfig {
  mode: ArpMode;
  rate: ArpRate;
  octaves: number; // 1..3
  gate: number;    // 20..100 %
}

export interface MasterBusSettings {
  eqLow: number;
  eqMid: number;
  eqHigh: number;
  compThreshold: number;
  compRatio: number;
  reverbType: ReverbType;
  reverbReturn: number;
  delayDivision: DelayDivision;
  delayFeedback: number;
  delayTone: number;
  delayReturn: number;
  limiterCeiling: number;
}

export interface SongSection {
  id: string;
  name: string;
  bar: number;
  color: string;
}

export interface PitchedTrack {
  role: PitchedRole;
  id?: string;
  name: string;
  sub: string;
  instrumentId: string;
  color?: string;
  /** Optional explicit clef override (otherwise defaults to bass for bass role, treble for others) */
  clef?: ClefType;
  muted: boolean;
  solo: boolean;
  volume: number;
  notes: NoteEvent[];
  synth: SynthPatch;
  mixer?: ChannelMixer;
  arp?: ArpConfig;
}

export interface RhythmTrack {
  role: 'rhythm';
  name: string;
  sub: string;
  muted: boolean;
  solo: boolean;
  volume: number;
  notes: NoteEvent[];
  mixer?: ChannelMixer;
}

export type Track = PitchedTrack | RhythmTrack;

export interface TracksMap {
  melody: PitchedTrack;
  harmony: PitchedTrack;
  bass: PitchedTrack;
  rhythm: RhythmTrack;
}

export interface AppState {
  bpm: number;
  keyMode: string;
  timeSignature: TimeSignature;
  timeSigChanges: Record<number, TimeSignature>;
  keyChanges: Record<number, string>;
  tempoChanges: Record<number, TempoChange>;
  metadata: ScoreMetadata;
  dynamics: DynamicMark[];
  hairpins: HairpinMark[];
  barlines: Record<number, BarlineType>;
  repeatStarts: number[];
  voltas: Record<number, 1 | 2>;
  navMarkers: Record<number, NavMarker>;
  textMarks: TextMark[];
  concertPitch: boolean;
  entryAccidental: AccidentalType;
  entryDotted: boolean;
  entryTriplet: boolean;
  entryRest: boolean;
  entryVoice: 1 | 2;
  entryArticulation: ArticulationType | null;
  countIn: boolean;
  swing: number;
  masterVolume: number;
  timingMode: TimingMode;
  metronome: boolean;
  mode: AppMode;
  drawerTab: DrawerTab;
  totalBars: number;        // 1..64
  loopEnabled: boolean;
  loopStartBar: number;     // 0-indexed inclusive
  loopEndBar: number;       // 0-indexed inclusive
  scoreZoom: number;        // px per 4/4 bar (110..280)
  prZoom: number;           // px per 4/4 bar in piano roll (160..420)
  prSnapTicks: number;      // 30 | 60 | 80 | 120 | 160 | 240 | 480
  drumKit: DrumKitId;
  recording: boolean;
  activeBar: number;        // 0..totalBars-1 or -1 (ALL)
  activePrLane: string;
  activeBlueprint: BlueprintName;
  selectedChordBar: number;
  selectedChordId?: string;
  drawDuration: number;     // base ticks (before dot/triplet)
  mentorOverlay: boolean;
  soundLabLane: string;
  sidechainDepth: number;
  sections: SongSection[];
  master: MasterBusSettings;
  chords: ChordEvent[];
  tracks: TracksMap;
  extraTracks: PitchedTrack[];
  history: string[];
  future: string[];
}

export interface SerializedProject {
  version: number;
  bpm: number;
  keyMode: string;
  swing: number;
  sidechainDepth: number;
  activeBlueprint?: BlueprintName;
  totalBars?: number;
  loopEnabled?: boolean;
  loopStartBar?: number;
  loopEndBar?: number;
  drumKit?: DrumKitId;
  timeSignature?: TimeSignature;
  timeSigChanges?: Record<number, TimeSignature>;
  keyChanges?: Record<number, string>;
  tempoChanges?: Record<number, TempoChange>;
  metadata?: ScoreMetadata;
  dynamics?: DynamicMark[];
  hairpins?: HairpinMark[];
  barlines?: Record<number, BarlineType>;
  repeatStarts?: number[];
  voltas?: Record<number, 1 | 2>;
  navMarkers?: Record<number, NavMarker>;
  textMarks?: TextMark[];
  concertPitch?: boolean;
  sections?: SongSection[];
  master?: MasterBusSettings;
  chords: ChordEvent[];
  tracks: {
    melody: NoteEvent[];
    harmony: NoteEvent[];
    bass: NoteEvent[];
    rhythm: NoteEvent[];
  };
  synths?: {
    melody: SynthPatch;
    harmony: SynthPatch;
    bass: SynthPatch;
  };
  instruments?: {
    melody: string;
    harmony: string;
    bass: string;
  };
  clefs?: {
    melody?: ClefType;
    harmony?: ClefType;
    bass?: ClefType;
  };
  mixers?: {
    melody?: ChannelMixer;
    harmony?: ChannelMixer;
    bass?: ChannelMixer;
    rhythm?: ChannelMixer;
  };
  arps?: {
    melody?: ArpConfig;
    harmony?: ArpConfig;
    bass?: ArpConfig;
  };
  extraTracks?: PitchedTrack[];
}

export type LinterIssueType = 'mud' | 'clash' | 'flat' | 'parallel' | 'tension' | 'leap' | 'range';

export interface LinterIssue {
  type: LinterIssueType;
  severity: 'warn' | 'info';
  bar: number;
  title: string;
  desc: string;
  action: string;
  noteId?: string;
  role?: PitchedRole;
  trackId?: string;
}

export interface DrumRowDef {
  id: 'hat' | 'openhat' | 'clap' | 'perc' | 'hightom' | 'lowtom' | 'snare' | 'kick';
  label: string;
  midi: number;
  staffY: number;
  head: 'x' | 'o';
}

export interface ScaleDef {
  root: number;
  intervals: number[];
  /** Number of sharps (positive) or flats (negative) for key signature rendering */
  fifths: number;
  /** Prefer flat spellings when true */
  preferFlats: boolean;
  /** Optional UI category for grouped key pickers */
  category?: 'Major' | 'Minor' | 'Mode' | 'Pentatonic / Blues';
}
