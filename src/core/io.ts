import { audioEngine } from '../audio/engine';
import { MAX_BARS, makeSynthPatch } from './constants';
import { makeDefaultArp, makeDefaultMixer } from './grooves';
import { DEFAULT_INSTRUMENT_IDS } from './instruments';
import { buildMidiBytes, parseMidiBytes, writeVLQ } from './midiIo';
import { buildMusicXml, parseMusicXml } from './musicXmlIo';
import { serializeState } from './state';
import { uid } from './theory';
import type { AppState, ClefType, NoteEvent, PitchedTrack, SerializedProject } from './types';

export { buildMidiBytes, buildMusicXml, parseMidiBytes, parseMusicXml, writeVLQ };

export function fifthsToKeyMode(fifths: number, isMinor: boolean): string {
  const majorKeys: Record<number, string> = {
    [-6]: 'Gb Major', [-5]: 'Db Major', [-4]: 'Ab Major', [-3]: 'Eb Major', [-2]: 'Bb Major', [-1]: 'F Major',
    0: 'C Major', 1: 'G Major', 2: 'D Major', 3: 'A Major', 4: 'E Major', 5: 'B Major', 6: 'F# Major',
  };
  const minorKeys: Record<number, string> = {
    [-6]: 'Eb Minor', [-5]: 'Bb Minor', [-4]: 'F Minor', [-3]: 'C Minor', [-2]: 'G Minor', [-1]: 'D Minor',
    0: 'A Minor', 1: 'E Minor', 2: 'B Minor', 3: 'F# Minor', 4: 'C# Minor', 5: 'G# Minor',
  };
  return (isMinor ? minorKeys[fifths] : majorKeys[fifths]) ?? 'C Major';
}

export function assignImportedTracks(
  items: Array<{ name: string; isDrum: boolean; isBassHint: boolean; notes: NoteEvent[]; clef?: ClefType }>,
  subLabel: string
): {
  tracks: { melody: NoteEvent[]; harmony: NoteEvent[]; bass: NoteEvent[]; rhythm: NoteEvent[] };
  extraTracks: PitchedTrack[];
} {
  const melody: NoteEvent[] = [];
  const harmony: NoteEvent[] = [];
  const bass: NoteEvent[] = [];
  const rhythm: NoteEvent[] = [];
  const extraTracks: PitchedTrack[] = [];

  items.forEach((tr) => {
    if (tr.isDrum) rhythm.push(...tr.notes);
    else if (bass.length === 0 && tr.isBassHint) bass.push(...tr.notes);
    else if (melody.length === 0) melody.push(...tr.notes);
    else if (harmony.length === 0) harmony.push(...tr.notes);
    else {
      extraTracks.push({
        role: 'melody',
        id: `extra-${uid()}`,
        name: /^(track\s*\d+|layer\s*\d+|melody|harmony|bass|drums)$/i.test(tr.name.trim())
          ? ''
          : tr.name.trim().slice(0, 24),
        sub: subLabel,
        instrumentId: DEFAULT_INSTRUMENT_IDS.melody,
        clef: tr.clef,
        muted: false,
        solo: false,
        volume: 0.72,
        notes: tr.notes,
        synth: makeSynthPatch('melody'),
        mixer: makeDefaultMixer(24),
        arp: makeDefaultArp(),
      });
    }
  });

  return { tracks: { melody, harmony, bass, rhythm }, extraTracks };
}

function downloadBlob(s: AppState, content: BlobPart, mime: string, suffix: string): void {
  const blob = new Blob([content], { type: mime });
  const a = document.createElement('a');
  const url = URL.createObjectURL(blob);
  const slug = (s.metadata?.title || 'cadencelab').toLowerCase().replace(/[^a-z0-9]+/g, '-');
  a.href = url;
  a.download = `${slug}${suffix}`;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

export function downloadMIDI(s: AppState): void {
  downloadBlob(s, buildMidiBytes(s).buffer as ArrayBuffer, 'audio/midi', '.mid');
}

export function downloadMusicXml(s: AppState): void {
  downloadBlob(s, buildMusicXml(s), 'application/vnd.recordare.musicxml+xml', '.musicxml');
}

export function downloadScoreSVG(s: AppState): void {
  const sysSvgs = Array.from(document.querySelectorAll<SVGSVGElement>('.score-system-svg'));
  if (!sysSvgs.length) return;

  const ns = 'http://www.w3.org/2000/svg';
  const gap = 18;
  let maxW = 0;
  let y = 12;
  const placed: Array<{ node: SVGSVGElement; w: number; h: number; y: number }> = [];

  sysSvgs.forEach((svg) => {
    const vb = (svg.getAttribute('viewBox') ?? '0 0 900 300').split(/\s+/).map(Number);
    const w = vb[2] || 900;
    const h = vb[3] || 300;
    maxW = Math.max(maxW, w);
    const clone = svg.cloneNode(true) as SVGSVGElement;
    clone.setAttribute('x', '0');
    clone.setAttribute('y', String(y));
    clone.setAttribute('width', String(w));
    clone.setAttribute('height', String(h));
    clone.style.width = '';
    clone.style.height = '';
    placed.push({ node: clone, w, h, y });
    y += h + gap;
  });

  const wrapper = document.createElementNS(ns, 'svg');
  wrapper.setAttribute('xmlns', ns);
  wrapper.setAttribute('viewBox', `0 0 ${maxW + 16} ${y}`);
  wrapper.setAttribute('width', String(maxW + 16));
  wrapper.setAttribute('height', String(y));
  const bg = document.createElementNS(ns, 'rect');
  bg.setAttribute('width', '100%');
  bg.setAttribute('height', '100%');
  bg.setAttribute('fill', '#17191C');
  wrapper.appendChild(bg);
  placed.forEach((p) => {
    p.node.setAttribute('x', '8');
    wrapper.appendChild(p.node);
  });

  downloadBlob(s, new XMLSerializer().serializeToString(wrapper), 'image/svg+xml', '.svg');
}

export async function downloadWAV(s: AppState): Promise<void> {
  const bytes = await audioEngine.renderSongToWav();
  downloadBlob(s, bytes.buffer as ArrayBuffer, 'audio/wav', '.wav');
}

export async function downloadStemWAV(s: AppState, trackKey: string): Promise<void> {
  const bytes = await audioEngine.renderSongToWav(trackKey);
  downloadBlob(s, bytes.buffer as ArrayBuffer, 'audio/wav', `-stem-${trackKey}.wav`);
}

export function downloadJSON(s: AppState): void {
  downloadBlob(s, serializeState(s), 'application/json', '.json');
}

export function validateProjectJSON(raw: string): SerializedProject {
  const parsed = JSON.parse(raw) as Partial<SerializedProject>;
  if (!parsed || typeof parsed !== 'object') throw new Error('Invalid project file format.');
  if (!Array.isArray(parsed.chords) || parsed.chords.length > MAX_BARS * 4) {
    throw new Error(`Project must contain between 0 and ${MAX_BARS} bars of chord symbols.`);
  }
  if (!parsed.tracks || !Array.isArray(parsed.tracks.melody) || !Array.isArray(parsed.tracks.harmony) || !Array.isArray(parsed.tracks.bass) || !Array.isArray(parsed.tracks.rhythm)) {
    throw new Error('Project is missing one or more required tracks.');
  }
  return {
    ...parsed,
    version: parsed.version ?? 1,
    bpm: typeof parsed.bpm === 'number' ? parsed.bpm : 108,
    keyMode: typeof parsed.keyMode === 'string' ? parsed.keyMode : 'C Major',
    swing: typeof parsed.swing === 'number' ? parsed.swing : 12,
    sidechainDepth: typeof parsed.sidechainDepth === 'number' ? parsed.sidechainDepth : 35,
    totalBars: parsed.totalBars ?? parsed.chords.length,
    chords: parsed.chords,
    tracks: parsed.tracks,
  };
}
