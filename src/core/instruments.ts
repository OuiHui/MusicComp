import { INSTRUMENTS } from './instrumentsData';
import { midiToName } from './theory';
import type { InstrumentDef, InstrumentFamily, InstrumentRange, NoteEvent, PitchedRole } from './types';

export { INSTRUMENTS };

interface InstrumentFamilyMeta {
  id: InstrumentFamily;
  label: string;
}

export const INSTRUMENT_FAMILIES: InstrumentFamilyMeta[] = [
  { id: 'keys', label: 'Keys & Mallets' },
  { id: 'plucked', label: 'Guitars & Plucked' },
  { id: 'strings', label: 'Bowed Strings' },
  { id: 'woodwinds', label: 'Woodwinds' },
  { id: 'brass', label: 'Brass' },
  { id: 'voices', label: 'Voices / Choir' },
  { id: 'world', label: 'World & Folk' },
  { id: 'synth', label: 'Synths & Textures' },
];

export const DEFAULT_INSTRUMENT_IDS: Record<PitchedRole, string> = {
  melody: 'electric-piano',
  harmony: 'warm-pad',
  bass: 'synth-bass',
};

const INSTRUMENT_MAP = new Map<string, InstrumentDef>(INSTRUMENTS.map((i) => [i.id, i]));

export function getInstrumentById(id?: string, fallbackRole: PitchedRole = 'melody'): InstrumentDef {
  if (id) {
    const found = INSTRUMENT_MAP.get(id);
    if (found) return found;
  }
  return INSTRUMENT_MAP.get(DEFAULT_INSTRUMENT_IDS[fallbackRole]) ?? INSTRUMENTS[0];
}

export function getInstrumentsByFamily(family: InstrumentFamily): InstrumentDef[] {
  return INSTRUMENTS.filter((i) => i.family === family);
}

export function buildInstrumentSelectOptions(opts: { selectedId?: string; includeRange?: boolean } = {}): string {
  return INSTRUMENT_FAMILIES.map((fam) => {
    const items = getInstrumentsByFamily(fam.id);
    if (!items.length) return '';
    return `<optgroup label="${fam.label}">${items
      .map((inst) => {
        const sel = inst.id === opts.selectedId ? ' selected' : '';
        const rng = opts.includeRange ? ` (${formatRangeLabel(inst, true)})` : '';
        return `<option value="${inst.id}"${sel}>${inst.name}${rng}</option>`;
      })
      .join('')}</optgroup>`;
  }).join('');
}

export function formatRangeLabel(inst: InstrumentDef, preferFlats = true): string {
  return `${midiToName(inst.range.minMidi, preferFlats)}–${midiToName(inst.range.maxMidi, preferFlats)}`;
}

export function formatSweetSpotLabel(inst: InstrumentDef, preferFlats = true): string {
  return `${midiToName(inst.range.sweetMinMidi, preferFlats)}–${midiToName(inst.range.sweetMaxMidi, preferFlats)}`;
}

export function isMidiInRange(midi: number, range: InstrumentRange): boolean {
  return midi >= range.minMidi && midi <= range.maxMidi;
}

export function isMidiInSweetSpot(midi: number, range: InstrumentRange): boolean {
  return midi >= range.sweetMinMidi && midi <= range.sweetMaxMidi;
}

export function getOutOfRangeNotes(notes: NoteEvent[], inst: InstrumentDef): NoteEvent[] {
  return notes.filter((n) => !isMidiInRange(n.pitchMidi, inst.range));
}

/**
 * Shift a MIDI note by whole octaves to land inside the instrument's playable range
 * when possible, preserving its pitch class; otherwise clamp to the nearest playable edge.
 */
export function fitMidiToRange(midi: number, range: InstrumentRange): number {
  if (midi >= range.minMidi && midi <= range.maxMidi) return midi;
  if (range.maxMidi - range.minMidi < 12) {
    return midi < range.minMidi ? range.minMidi : range.maxMidi;
  }
  let m = midi;
  while (m < range.minMidi) m += 12;
  while (m > range.maxMidi) m -= 12;
  if (m < range.minMidi) return range.minMidi;
  if (m > range.maxMidi) return range.maxMidi;
  return m;
}
