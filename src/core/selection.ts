import { DRUM_ROWS } from './constants';
import { state } from './state';
import type { NoteEvent, TrackRole } from './types';

export type PointerTool = 'draw' | 'select';
export type SelectionSource = 'score' | 'pr';

export interface BarRange {
  start: number;
  end: number;
}

export const selectedNoteIds = new Set<string>();
let pointerTool: PointerTool = 'select';
let shiftDrawActive = false;
let selectionSource: SelectionSource = 'score';
let activeScoreTrackKey: string | null = null;
let selectedBarRange: BarRange | null = null;
let barSelectionAnchor: number | null = null;

export function getActiveScoreTrackKey(): string | null {
  return activeScoreTrackKey;
}

export function setActiveScoreTrackKey(key: string | null): void {
  activeScoreTrackKey = key;
}

export function getSelectionSource(): SelectionSource {
  return selectionSource;
}

export function setSelectionSource(source: SelectionSource): void {
  selectionSource = source;
}

export function getSelectedBarRange(): BarRange | null {
  return selectedBarRange ? { ...selectedBarRange } : null;
}

export function getBarSelectionAnchor(): number | null {
  return barSelectionAnchor;
}

export function setSelectedBarRange(start: number, end: number, anchor?: number): void {
  const s = Math.max(0, Math.min(start, end));
  const e = Math.max(0, Math.max(start, end));
  selectedBarRange = { start: s, end: e };
  if (anchor !== undefined) barSelectionAnchor = Math.max(0, anchor);
  else if (barSelectionAnchor === null) barSelectionAnchor = s;
}

export function clearSelectedBarRange(): void {
  selectedBarRange = null;
  barSelectionAnchor = null;
}

export function isBarSelected(bar: number): boolean {
  return selectedBarRange !== null && bar >= selectedBarRange.start && bar <= selectedBarRange.end;
}

export function pruneBarSelection(totalBars: number): void {
  if (!selectedBarRange) return;
  if (totalBars <= 0) {
    clearSelectedBarRange();
    return;
  }
  const max = totalBars - 1;
  if (selectedBarRange.start > max) {
    clearSelectedBarRange();
    return;
  }
  selectedBarRange = {
    start: Math.max(0, selectedBarRange.start),
    end: Math.min(max, Math.max(selectedBarRange.start, selectedBarRange.end)),
  };
  if (barSelectionAnchor !== null) {
    barSelectionAnchor = Math.max(0, Math.min(max, barSelectionAnchor));
  }
}

export function getPlaybackBarRange(
  loopFallback: { startBar: number; endBar: number },
  totalBars: number
): { startBar: number; endBar: number; isSelection: boolean } {
  const maxBar = Math.max(0, totalBars - 1);
  if (selectedBarRange) {
    const startBar = Math.max(0, Math.min(maxBar, selectedBarRange.start));
    const endBar = Math.max(startBar, Math.min(maxBar, selectedBarRange.end));
    return { startBar, endBar, isSelection: true };
  }
  const startBar = Math.max(0, Math.min(maxBar, loopFallback.startBar));
  const endBar = Math.max(startBar, Math.min(maxBar, loopFallback.endBar));
  return { startBar, endBar, isSelection: false };
}

export function getPointerTool(): PointerTool {
  return pointerTool;
}

export function setPointerTool(tool: PointerTool): void {
  pointerTool = tool;
}

export function isShiftDrawActive(): boolean {
  return shiftDrawActive;
}

export function setShiftDrawActive(active: boolean): void {
  shiftDrawActive = active;
}

export function getEffectivePointerTool(shiftKey?: boolean): PointerTool {
  if (pointerTool === 'select' && (shiftKey ?? shiftDrawActive)) return 'draw';
  return pointerTool;
}

export function clearSelection(): void {
  selectedNoteIds.clear();
}

export function setSelection(ids: Iterable<string>): void {
  selectedNoteIds.clear();
  for (const id of ids) selectedNoteIds.add(id);
}

export function toggleSelection(id: string): void {
  if (selectedNoteIds.has(id)) {
    selectedNoteIds.delete(id);
  } else {
    selectedNoteIds.add(id);
  }
}

export function isNoteSelected(id: string): boolean {
  return selectedNoteIds.has(id);
}

export function pruneSelection(): void {
  const alive = new Set<string>();
  (['melody', 'harmony', 'bass', 'rhythm'] as TrackRole[]).forEach((role) => {
    state.tracks[role].notes.forEach((n) => alive.add(n.id));
  });
  state.extraTracks.forEach((t) => {
    t.notes.forEach((n) => alive.add(n.id));
  });
  for (const id of [...selectedNoteIds]) {
    if (!alive.has(id)) selectedNoteIds.delete(id);
  }
}

export function getSelectedNotes(): Array<{ role: TrackRole; trackId: string; note: NoteEvent }> {
  const out: Array<{ role: TrackRole; trackId: string; note: NoteEvent }> = [];
  (['melody', 'harmony', 'bass', 'rhythm'] as TrackRole[]).forEach((role) => {
    state.tracks[role].notes.forEach((note) => {
      if (selectedNoteIds.has(note.id)) out.push({ role, trackId: role, note });
    });
  });
  state.extraTracks.forEach((t) => {
    const tid = t.id ?? t.role;
    t.notes.forEach((note) => {
      if (selectedNoteIds.has(note.id)) out.push({ role: t.role, trackId: tid, note });
    });
  });
  return out;
}

export function getNextDrumMidi(midi: number, delta: number): number {
  const idx = DRUM_ROWS.findIndex((r) => r.midi === midi);
  if (idx < 0) return midi;
  // DRUM_ROWS is ordered top-to-bottom (hat, perc, snare, kick), so delta>0 moves UP visually
  const nextIdx = Math.max(0, Math.min(DRUM_ROWS.length - 1, idx - delta));
  return DRUM_ROWS[nextIdx].midi;
}
