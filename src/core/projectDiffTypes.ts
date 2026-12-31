import type { AppState } from './types';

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

export type MeterContext = Pick<AppState, 'totalBars' | 'chords' | 'timeSignature' | 'timeSigChanges'>;
