import { DRUM_ROWS } from './constants';
import { state } from './state';
import type { NoteEvent, TrackRole } from './types';

export type PointerTool = 'draw' | 'select';

export const selectedNoteIds = new Set<string>();
let pointerTool: PointerTool = 'draw';

export function getPointerTool(): PointerTool {
  return pointerTool;
}

export function setPointerTool(tool: PointerTool): void {
  pointerTool = tool;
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
