export type TrackRole = 'melody' | 'harmony' | 'bass' | 'rhythm';
export type PitchedRole = 'melody' | 'harmony' | 'bass';

export type ChordQuality = 'maj' | 'min' | 'maj7' | 'min7' | 'dom7' | 'sus2' | 'sus4' | 'dim';
export type VoicingLayout = 'close' | 'open' | 'spread' | 'drop2';

export type WaveformType = 'sine' | 'triangle' | 'sawtooth' | 'square';
export type LfoTarget = 'filter' | 'pitch' | 'amp';

export type TimingMode = 'zero-delay' | 'expressive';
export type AppMode = 'sketch' | 'soundlab' | 'decompose';
export type DrawerTab = 'grid' | 'pr';

export type BlueprintName = 'bright' | 'melancholic' | 'dorian' | 'lydian' | 'bach';

export interface NoteEvent {
  id: string;
  pitchMidi: number;
  startTick: number;
  durationTicks: number;
  velocity: number; // 0..1
  isGhostNote?: boolean;
}

export interface ChordEvent {
  id: string;
  bar: number;
  root: string;
  quality: ChordQuality;
  voicing: VoicingLayout;
  inversion: number; // 0..3
  strum: number;     // 0..40 ms
}

export interface SynthMacros {
  brightness: number; // 0..100
  tightness: number;  // 0..100
  warmth: number;     // 0..100
  motion: number;     // 0..100
  space: number;      // 0..100
}

export interface SynthPatch {
  wave: WaveformType;
  detune: number;     // 0..30 cents
  cutoff: number;     // 180..12000 Hz
  res: number;        // 0.5..12 Q
  att: number;        // 0.005..0.45 s
  dec: number;        // 0.05..1.0 s
  sus: number;        // 0.05..1.0
  rel: number;        // 0.05..1.2 s
  lfoWave: WaveformType;
  lfoTarget: LfoTarget;
  lfoRate: number;    // 0.5..12 Hz
  lfoDepth: number;   // 0..100 %
  macros: SynthMacros;
}

export interface PitchedTrack {
  role: PitchedRole;
  name: string;
  sub: string;
  muted: boolean;
  solo: boolean;
  volume: number;
  notes: NoteEvent[];
  synth: SynthPatch;
}

export interface RhythmTrack {
  role: 'rhythm';
  name: string;
  sub: string;
  muted: boolean;
  solo: boolean;
  volume: number;
  notes: NoteEvent[];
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
  swing: number;
  masterVolume: number;
  timingMode: TimingMode;
  metronome: boolean;
  mode: AppMode;
  drawerTab: DrawerTab;
  activeBar: number;        // 0..3 or -1 (ALL)
  activePrLane: PitchedRole;
  activeBlueprint: BlueprintName;
  selectedChordBar: number; // 0..3
  drawDuration: number;     // ticks
  mentorOverlay: boolean;
  soundLabLane: PitchedRole;
  sidechainDepth: number;   // 0..100
  chords: ChordEvent[];
  tracks: TracksMap;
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
}

export type LinterIssueType = 'mud' | 'clash' | 'flat' | 'parallel' | 'tension' | 'leap';

export interface LinterIssue {
  type: LinterIssueType;
  severity: 'warn' | 'info';
  bar: number; // 0..3 or -1 for global
  title: string;
  desc: string;
  action: string;
  noteId?: string;
}

export interface DrumRowDef {
  id: 'hat' | 'snare' | 'kick' | 'perc';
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
}
