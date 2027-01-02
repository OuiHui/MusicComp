/**
 * Zero-dependency SoundFont 2 (RIFF sfbk) parser supporting both ArrayBuffer
 * and lazy Blob/File slicing so large banks (150–850 MB) only parse metadata
 * into RAM and stream individual sample slices on demand.
 */

export interface Sf2Preset {
  name: string;
  bank: number;
  program: number;
  bagIndex: number;
  bagCount: number;
}

export interface Sf2SampleHeader {
  name: string;
  start: number;
  end: number;
  startLoop: number;
  endLoop: number;
  sampleRate: number;
  originalPitch: number;
  pitchCorrection: number; // cents (-128..127)
  sampleLink: number;
  sampleType: number; // 1=mono, 2=right, 4=left, 8=linked (0x8000 = ROM)
}

interface Sf2Bag {
  genIndex: number;
  genCount: number;
}

interface Sf2Gen {
  oper: number;
  u16: number;
  i16: number;
  lo: number;
  hi: number;
}

interface Sf2Inst {
  name: string;
  bagIndex: number;
  bagCount: number;
}

export interface Sf2ParsedBank {
  name: string;
  smplOffset: number;
  smplLength: number; // in bytes
  sm24Offset: number;
  sm24Length: number; // in bytes
  presets: Sf2Preset[];
  samples: Sf2SampleHeader[];
  // Internal tables kept for lazy preset/instrument zone resolution
  pbags: Sf2Bag[];
  pgens: Sf2Gen[];
  insts: Sf2Inst[];
  ibags: Sf2Bag[];
  igens: Sf2Gen[];
}

export interface Sf2ResolvedZone {
  sampleIndex: number;
  sample: Sf2SampleHeader;
  start: number;
  end: number;
  startLoop: number;
  endLoop: number;
  rootKey: number;
  coarseTune: number;
  fineTune: number;
  scaleTuning: number;
  attenuationCb: number;
  pan: number; // -1..+1
  sampleMode: 0 | 1 | 3;
  attackSec: number;
  holdSec: number;
  decaySec: number;
  sustainGain: number; // 0..1
  releaseSec: number;
  filterFcHz: number;
  filterQDb: number;
  keyLo: number;
  keyHi: number;
  velLo: number;
  velHi: number;
}

// SF2 Generator Operator IDs (SF2.01 §8.1.2)
const GEN_START_ADDRS_OFFSET = 0;
const GEN_END_ADDRS_OFFSET = 1;
const GEN_STARTLOOP_ADDRS_OFFSET = 2;
const GEN_ENDLOOP_ADDRS_OFFSET = 3;
const GEN_START_ADDRS_COARSE_OFFSET = 4;
const GEN_INITIAL_FILTER_FC = 8;
const GEN_INITIAL_FILTER_Q = 9;
const GEN_END_ADDRS_COARSE_OFFSET = 12;
const GEN_PAN = 17;
const GEN_ATTACK_VOL_ENV = 34;
const GEN_HOLD_VOL_ENV = 35;
const GEN_DECAY_VOL_ENV = 36;
const GEN_SUSTAIN_VOL_ENV = 37;
const GEN_RELEASE_VOL_ENV = 38;
const GEN_INSTRUMENT = 41;
const GEN_KEY_RANGE = 43;
const GEN_VEL_RANGE = 44;
const GEN_STARTLOOP_ADDRS_COARSE_OFFSET = 45;
const GEN_INITIAL_ATTENUATION = 48;
const GEN_ENDLOOP_ADDRS_COARSE_OFFSET = 50;
const GEN_COARSE_TUNE = 51;
const GEN_FINE_TUNE = 52;
const GEN_SAMPLE_ID = 53;
const GEN_SAMPLE_MODES = 54;
const GEN_SCALE_TUNING = 56;
const GEN_OVERRIDING_ROOT_KEY = 58;

const INST_ONLY_GENS = new Set([
  GEN_START_ADDRS_OFFSET,
  GEN_END_ADDRS_OFFSET,
  GEN_STARTLOOP_ADDRS_OFFSET,
  GEN_ENDLOOP_ADDRS_OFFSET,
  GEN_START_ADDRS_COARSE_OFFSET,
  GEN_END_ADDRS_COARSE_OFFSET,
  GEN_STARTLOOP_ADDRS_COARSE_OFFSET,
  GEN_ENDLOOP_ADDRS_COARSE_OFFSET,
  GEN_SAMPLE_ID,
  GEN_SAMPLE_MODES,
  GEN_OVERRIDING_ROOT_KEY,
  GEN_KEY_RANGE,
  GEN_VEL_RANGE,
  GEN_INSTRUMENT,
]);

export function timecentsToSec(tc: number): number {
  if (!Number.isFinite(tc) || tc <= -12000) return 0.001;
  return Math.max(0.001, Math.min(20, Math.pow(2, tc / 1200)));
}

export function centsToHz(cents: number): number {
  return Math.max(20, Math.min(22050, 8.176 * Math.pow(2, cents / 1200)));
}

export function centibelsToGain(cb: number): number {
  if (!Number.isFinite(cb) || cb <= 0) return 1.0;
  return Math.pow(10, -Math.min(1440, cb) / 200);
}

function readAscii(view: DataView, offset: number, length: number): string {
  let out = '';
  for (let i = 0; i < length && offset + i < view.byteLength; i++) {
    const c = view.getUint8(offset + i);
    if (c === 0) break;
    out += String.fromCharCode(c);
  }
  return out.trim();
}

function parseGens(view: DataView, start: number, len: number): Sf2Gen[] {
  const count = Math.floor(len / 4);
  const out: Sf2Gen[] = new Array(count);
  for (let i = 0; i < count; i++) {
    const off = start + i * 4;
    out[i] = {
      oper: view.getUint16(off, true),
      u16: view.getUint16(off + 2, true),
      i16: view.getInt16(off + 2, true),
      lo: view.getUint8(off + 2),
      hi: view.getUint8(off + 3),
    };
  }
  return out;
}

function parseBags(view: DataView, start: number, len: number, totalGens: number): Sf2Bag[] {
  const rawCount = Math.floor(len / 4);
  if (rawCount === 0) return [];
  const rawIdx: number[] = new Array(rawCount);
  for (let i = 0; i < rawCount; i++) {
    rawIdx[i] = view.getUint16(start + i * 4, true);
  }
  const out: Sf2Bag[] = [];
  for (let i = 0; i < rawCount - 1; i++) {
    const g0 = rawIdx[i];
    const g1 = Math.min(totalGens, rawIdx[i + 1]);
    out.push({ genIndex: g0, genCount: Math.max(0, g1 - g0) });
  }
  return out;
}

interface SubChunk {
  id: string;
  offset: number;
  length: number;
}

function scanSubChunks(view: DataView, start: number, end: number): SubChunk[] {
  const chunks: SubChunk[] = [];
  let pos = start;
  while (pos + 8 <= end) {
    const id = readAscii(view, pos, 4);
    const len = view.getUint32(pos + 4, true);
    const dataOffset = pos + 8;
    if (dataOffset > end) break;
    chunks.push({ id, offset: dataOffset, length: Math.min(len, end - dataOffset) });
    pos = dataOffset + len + (len & 1);
  }
  return chunks;
}

function parsePdtaAndInfo(
  infoView: DataView | null,
  pdtaView: DataView,
  smplOffset: number,
  smplLength: number,
  sm24Offset: number,
  sm24Length: number
): Sf2ParsedBank {
  let name = 'Custom SoundFont';
  if (infoView) {
    for (const c of scanSubChunks(infoView, 0, infoView.byteLength)) {
      if (c.id === 'INAM') {
        const parsed = readAscii(infoView, c.offset, c.length);
        if (parsed) name = parsed;
      }
    }
  }

  let phdrC: SubChunk | null = null;
  let pbagC: SubChunk | null = null;
  let pgenC: SubChunk | null = null;
  let instC: SubChunk | null = null;
  let ibagC: SubChunk | null = null;
  let igenC: SubChunk | null = null;
  let shdrC: SubChunk | null = null;

  for (const c of scanSubChunks(pdtaView, 0, pdtaView.byteLength)) {
    if (c.id === 'phdr') phdrC = c;
    else if (c.id === 'pbag') pbagC = c;
    else if (c.id === 'pgen') pgenC = c;
    else if (c.id === 'inst') instC = c;
    else if (c.id === 'ibag') ibagC = c;
    else if (c.id === 'igen') igenC = c;
    else if (c.id === 'shdr') shdrC = c;
  }

  if (!phdrC || !pbagC || !pgenC || !instC || !ibagC || !igenC || !shdrC) {
    throw new Error('Invalid SF2 file: missing required pdta sub-chunks.');
  }

  const pgens = parseGens(pdtaView, pgenC.offset, pgenC.length);
  const pbags = parseBags(pdtaView, pbagC.offset, pbagC.length, pgens.length);
  const igens = parseGens(pdtaView, igenC.offset, igenC.length);
  const ibags = parseBags(pdtaView, ibagC.offset, ibagC.length, igens.length);

  // Presets (38 bytes per record, final record is EOP sentinel)
  const rawPhdrCount = Math.floor(phdrC.length / 38);
  const presets: Sf2Preset[] = [];
  for (let i = 0; i < rawPhdrCount - 1; i++) {
    const off = phdrC.offset + i * 38;
    const pname = readAscii(pdtaView, off, 20);
    const program = pdtaView.getUint16(off + 20, true);
    const bank = pdtaView.getUint16(off + 22, true);
    const bagIndex = pdtaView.getUint16(off + 24, true);
    const nextBagIndex = pdtaView.getUint16(off + 38 + 24, true);
    if (pname === 'EOP') break;
    presets.push({
      name: pname || `Preset ${bank}:${program}`,
      bank,
      program,
      bagIndex,
      bagCount: Math.max(0, Math.min(pbags.length, nextBagIndex) - bagIndex),
    });
  }
  presets.sort((a, b) => a.bank - b.bank || a.program - b.program);

  // Instruments (22 bytes per record, final record is EOI sentinel)
  const rawInstCount = Math.floor(instC.length / 22);
  const insts: Sf2Inst[] = [];
  for (let i = 0; i < rawInstCount - 1; i++) {
    const off = instC.offset + i * 22;
    const iname = readAscii(pdtaView, off, 20);
    const bagIndex = pdtaView.getUint16(off + 20, true);
    const nextBagIndex = pdtaView.getUint16(off + 22 + 20, true);
    insts.push({
      name: iname,
      bagIndex,
      bagCount: Math.max(0, Math.min(ibags.length, nextBagIndex) - bagIndex),
    });
  }

  // Samples (46 bytes per record, final record is EOS sentinel)
  const rawShdrCount = Math.floor(shdrC.length / 46);
  const samples: Sf2SampleHeader[] = [];
  for (let i = 0; i < rawShdrCount - 1; i++) {
    const off = shdrC.offset + i * 46;
    const sname = readAscii(pdtaView, off, 20);
    if (sname === 'EOS') break;
    samples.push({
      name: sname,
      start: pdtaView.getUint32(off + 20, true),
      end: pdtaView.getUint32(off + 24, true),
      startLoop: pdtaView.getUint32(off + 28, true),
      endLoop: pdtaView.getUint32(off + 32, true),
      sampleRate: pdtaView.getUint32(off + 36, true) || 44100,
      originalPitch: pdtaView.getUint8(off + 40),
      pitchCorrection: pdtaView.getInt8(off + 41),
      sampleLink: pdtaView.getUint16(off + 42, true),
      sampleType: pdtaView.getUint16(off + 44, true),
    });
  }

  return {
    name,
    smplOffset,
    smplLength,
    sm24Offset,
    sm24Length,
    presets,
    samples,
    pbags,
    pgens,
    insts,
    ibags,
    igens,
  };
}

/** Parse a complete SF2 ArrayBuffer synchronously (great for unit tests & small banks). */
export function parseSf2ArrayBuffer(buf: ArrayBuffer): Sf2ParsedBank {
  const view = new DataView(buf);
  if (view.byteLength < 12 || readAscii(view, 0, 4) !== 'RIFF' || readAscii(view, 8, 4) !== 'sfbk') {
    throw new Error('Not a valid SoundFont 2 (.sf2) file.');
  }

  let infoView: DataView | null = null;
  let pdtaView: DataView | null = null;
  let smplOffset = 0;
  let smplLength = 0;
  let sm24Offset = 0;
  let sm24Length = 0;

  let pos = 12;
  while (pos + 8 <= view.byteLength) {
    const id = readAscii(view, pos, 4);
    const len = view.getUint32(pos + 4, true);
    const dataStart = pos + 8;
    const dataEnd = Math.min(view.byteLength, dataStart + len);
    if (id === 'LIST' && len >= 4) {
      const listType = readAscii(view, dataStart, 4);
      if (listType === 'INFO') {
        infoView = new DataView(buf, dataStart + 4, dataEnd - (dataStart + 4));
      } else if (listType === 'pdta') {
        pdtaView = new DataView(buf, dataStart + 4, dataEnd - (dataStart + 4));
      } else if (listType === 'sdta') {
        for (const c of scanSubChunks(view, dataStart + 4, dataEnd)) {
          if (c.id === 'smpl') { smplOffset = c.offset; smplLength = c.length; }
          else if (c.id === 'sm24') { sm24Offset = c.offset; sm24Length = c.length; }
        }
      }
    }
    pos = dataStart + len + (len & 1);
  }

  if (!pdtaView || smplLength === 0) {
    throw new Error('Invalid SF2 file: missing pdta or smpl data.');
  }
  return parsePdtaAndInfo(infoView, pdtaView, smplOffset, smplLength, sm24Offset, sm24Length);
}

/**
 * Lazily parse a File/Blob SF2 by reading only chunk headers, INFO, and pdta.
 * Leaves the multi-hundred-MB smpl chunk on disk until individual samples are played.
 */
export async function parseSf2Blob(blob: Blob): Promise<Sf2ParsedBank> {
  if (blob.size < 12) throw new Error('File is too small to be a valid .sf2 SoundFont.');
  const hdrView = new DataView(await blob.slice(0, 12).arrayBuffer());
  if (readAscii(hdrView, 0, 4) !== 'RIFF' || readAscii(hdrView, 8, 4) !== 'sfbk') {
    throw new Error('Not a valid SoundFont 2 (.sf2) file.');
  }

  let infoView: DataView | null = null;
  let pdtaView: DataView | null = null;
  let smplOffset = 0;
  let smplLength = 0;
  let sm24Offset = 0;
  let sm24Length = 0;

  let pos = 12;
  while (pos + 8 <= blob.size) {
    const chView = new DataView(await blob.slice(pos, pos + 12).arrayBuffer());
    const id = readAscii(chView, 0, 4);
    const len = chView.getUint32(4, true);
    const dataStart = pos + 8;
    const dataEnd = Math.min(blob.size, dataStart + len);
    if (id === 'LIST' && len >= 4) {
      const listType = readAscii(chView, 8, 4);
      if (listType === 'INFO') {
        const infoBuf = await blob.slice(dataStart + 4, dataEnd).arrayBuffer();
        infoView = new DataView(infoBuf);
      } else if (listType === 'pdta') {
        const pdtaBuf = await blob.slice(dataStart + 4, dataEnd).arrayBuffer();
        pdtaView = new DataView(pdtaBuf);
      } else if (listType === 'sdta') {
        let sp = dataStart + 4;
        while (sp + 8 <= dataEnd) {
          const sh = new DataView(await blob.slice(sp, sp + 8).arrayBuffer());
          const sid = readAscii(sh, 0, 4);
          const slen = sh.getUint32(4, true);
          if (sid === 'smpl') { smplOffset = sp + 8; smplLength = Math.min(slen, dataEnd - (sp + 8)); }
          else if (sid === 'sm24') { sm24Offset = sp + 8; sm24Length = Math.min(slen, dataEnd - (sp + 8)); }
          sp += 8 + slen + (slen & 1);
        }
      }
    }
    pos = dataStart + len + (len & 1);
  }

  if (!pdtaView || smplLength === 0) {
    throw new Error('Invalid SF2 file: missing pdta or smpl data.');
  }
  return parsePdtaAndInfo(infoView, pdtaView, smplOffset, smplLength, sm24Offset, sm24Length);
}

/** Find a preset matching (bank, program), falling back to bank 0 if requested bank is absent. */
export function findSf2Preset(parsed: Sf2ParsedBank, bank: number, program: number): Sf2Preset | null {
  const exact = parsed.presets.find((p) => p.bank === bank && p.program === program);
  if (exact) return exact;
  if (bank !== 0) {
    const gmFallback = parsed.presets.find((p) => p.bank === 0 && p.program === program);
    if (gmFallback) return gmFallback;
  }
  return null;
}

function collectZoneGens(bags: Sf2Bag[], gens: Sf2Gen[], bagIndex: number, bagCount: number, termOper: number): Array<{ map: Map<number, number>; keyLo: number; keyHi: number; velLo: number; velHi: number; targetIdx: number }> {
  const zones: Array<{ map: Map<number, number>; keyLo: number; keyHi: number; velLo: number; velHi: number; targetIdx: number }> = [];
  if (bagCount <= 0) return zones;

  let globalMap = new Map<number, number>();
  let gKeyLo = 0, gKeyHi = 127, gVelLo = 0, gVelHi = 127;

  for (let i = 0; i < bagCount; i++) {
    const bag = bags[bagIndex + i];
    if (!bag) continue;
    const localMap = new Map<number, number>();
    let keyLo: number | null = null, keyHi: number | null = null;
    let velLo: number | null = null, velHi: number | null = null;
    let targetIdx: number | null = null;

    for (let g = 0; g < bag.genCount; g++) {
      const gen = gens[bag.genIndex + g];
      if (!gen) continue;
      if (gen.oper === GEN_KEY_RANGE) { keyLo = gen.lo; keyHi = gen.hi; }
      else if (gen.oper === GEN_VEL_RANGE) { velLo = gen.lo; velHi = gen.hi; }
      else if (gen.oper === termOper) { targetIdx = gen.u16; break; }
      else {
        localMap.set(gen.oper, gen.i16);
      }
    }

    if (targetIdx === null) {
      if (i === 0) {
        globalMap = localMap;
        if (keyLo !== null && keyHi !== null) { gKeyLo = keyLo; gKeyHi = keyHi; }
        if (velLo !== null && velHi !== null) { gVelLo = velLo; gVelHi = velHi; }
      }
      continue;
    }

    const merged = new Map(globalMap);
    localMap.forEach((v, k) => merged.set(k, v));
    zones.push({
      map: merged,
      keyLo: keyLo ?? gKeyLo,
      keyHi: keyHi ?? gKeyHi,
      velLo: velLo ?? gVelLo,
      velHi: velHi ?? gVelHi,
      targetIdx,
    });
  }
  return zones;
}

/**
 * Resolve every playable sample zone for (preset, midi, velocity01..127).
 * Applies SF2 preset-zone relative offsets on top of instrument-zone parameters.
 */
export function resolveSf2Zones(
  parsed: Sf2ParsedBank,
  preset: Sf2Preset,
  midi: number,
  velocityMidi: number
): Sf2ResolvedZone[] {
  const vel = Math.max(0, Math.min(127, Math.round(velocityMidi)));
  const out: Sf2ResolvedZone[] = [];
  const totalFrames = Math.floor(parsed.smplLength / 2);
  const pZones = collectZoneGens(parsed.pbags, parsed.pgens, preset.bagIndex, preset.bagCount, GEN_INSTRUMENT);

  for (const pz of pZones) {
    if (midi < pz.keyLo || midi > pz.keyHi || vel < pz.velLo || vel > pz.velHi) continue;
    const inst = parsed.insts[pz.targetIdx];
    if (!inst) continue;

    const iZones = collectZoneGens(parsed.ibags, parsed.igens, inst.bagIndex, inst.bagCount, GEN_SAMPLE_ID);
    for (const iz of iZones) {
      const keyLo = Math.max(pz.keyLo, iz.keyLo);
      const keyHi = Math.min(pz.keyHi, iz.keyHi);
      const velLo = Math.max(pz.velLo, iz.velLo);
      const velHi = Math.min(pz.velHi, iz.velHi);
      if (midi < keyLo || midi > keyHi || vel < velLo || vel > velHi) continue;

      const sample = parsed.samples[iz.targetIdx];
      if (!sample) continue;
      // Skip ROM samples (bit 15 set) — not embedded in smpl chunk
      if (sample.sampleType & 0x8000) continue;

      const getInstVal = (oper: number, def = 0): number => iz.map.get(oper) ?? def;
      const getSum = (oper: number, def = 0): number => {
        const base = iz.map.get(oper) ?? def;
        const delta = INST_ONLY_GENS.has(oper) ? 0 : (pz.map.get(oper) ?? 0);
        return base + delta;
      };

      const startOff = getInstVal(GEN_START_ADDRS_OFFSET) + getInstVal(GEN_START_ADDRS_COARSE_OFFSET) * 32768;
      const endOff = getInstVal(GEN_END_ADDRS_OFFSET) + getInstVal(GEN_END_ADDRS_COARSE_OFFSET) * 32768;
      const lStartOff = getInstVal(GEN_STARTLOOP_ADDRS_OFFSET) + getInstVal(GEN_STARTLOOP_ADDRS_COARSE_OFFSET) * 32768;
      const lEndOff = getInstVal(GEN_ENDLOOP_ADDRS_OFFSET) + getInstVal(GEN_ENDLOOP_ADDRS_COARSE_OFFSET) * 32768;

      const start = Math.max(0, Math.min(totalFrames, sample.start + startOff));
      const end = Math.max(start, Math.min(totalFrames, sample.end + endOff));
      if (end - start < 8) continue;

      const startLoop = Math.max(start, Math.min(end, sample.startLoop + lStartOff));
      const endLoop = Math.max(startLoop, Math.min(end, sample.endLoop + lEndOff));

      const rawRoot = getInstVal(GEN_OVERRIDING_ROOT_KEY, -1);
      const rootKey = rawRoot >= 0 && rawRoot <= 127
        ? rawRoot
        : (sample.originalPitch >= 0 && sample.originalPitch <= 127 ? sample.originalPitch : 60);

      const rawMode = getInstVal(GEN_SAMPLE_MODES, 0) & 3;
      const sampleMode: 0 | 1 | 3 = (rawMode === 1 || rawMode === 3) && endLoop - startLoop > 8 ? rawMode : 0;

      const rawPan = getSum(GEN_PAN, 0);
      const pan = Math.max(-1, Math.min(1, rawPan / 500));

      const sustainCb = Math.max(0, Math.min(1440, getSum(GEN_SUSTAIN_VOL_ENV, 0)));
      const filterFcCents = getSum(GEN_INITIAL_FILTER_FC, 13500);
      const filterQCb = Math.max(0, Math.min(960, getSum(GEN_INITIAL_FILTER_Q, 0)));

      out.push({
        sampleIndex: iz.targetIdx,
        sample,
        start,
        end,
        startLoop,
        endLoop,
        rootKey,
        coarseTune: getSum(GEN_COARSE_TUNE, 0),
        fineTune: getSum(GEN_FINE_TUNE, 0),
        scaleTuning: Math.max(0, Math.min(1200, getSum(GEN_SCALE_TUNING, 100))),
        attenuationCb: Math.max(0, getSum(GEN_INITIAL_ATTENUATION, 0)),
        pan,
        sampleMode,
        attackSec: timecentsToSec(getSum(GEN_ATTACK_VOL_ENV, -12000)),
        holdSec: timecentsToSec(getSum(GEN_HOLD_VOL_ENV, -12000)),
        decaySec: timecentsToSec(getSum(GEN_DECAY_VOL_ENV, -12000)),
        sustainGain: centibelsToGain(sustainCb),
        releaseSec: timecentsToSec(getSum(GEN_RELEASE_VOL_ENV, -12000)),
        filterFcHz: centsToHz(filterFcCents),
        filterQDb: filterQCb / 10,
        keyLo,
        keyHi,
        velLo,
        velHi,
      });
    }
  }

  return out;
}

/** Collect every unique sample zone across the whole MIDI range for a preset (used for preloading). */
export function resolveAllPresetZones(parsed: Sf2ParsedBank, preset: Sf2Preset, midis?: number[]): Sf2ResolvedZone[] {
  const seen = new Set<string>();
  const out: Sf2ResolvedZone[] = [];
  const keyList = midis?.length ? [...new Set(midis)] : Array.from({ length: 128 }, (_, i) => i);
  const velProbes = [40, 80, 115];
  for (const m of keyList) {
    for (const v of velProbes) {
      for (const z of resolveSf2Zones(parsed, preset, m, v)) {
        const k = `${z.sampleIndex}:${z.start}:${z.end}`;
        if (!seen.has(k)) {
          seen.add(k);
          out.push(z);
        }
      }
    }
  }
  return out;
}

/** Decode a single mono 16-bit (or 24-bit with sm24) SF2 sample slice to Float32Array. */
export async function readSf2SampleSlice(
  source: Blob | ArrayBuffer,
  parsed: Sf2ParsedBank,
  startFrame: number,
  endFrame: number
): Promise<Float32Array> {
  const frameCount = Math.max(0, endFrame - startFrame);
  const out = new Float32Array(frameCount);
  if (frameCount === 0) return out;

  const byteStart = parsed.smplOffset + startFrame * 2;
  const byteEnd = byteStart + frameCount * 2;
  const raw16 = source instanceof ArrayBuffer
    ? new DataView(source, byteStart, frameCount * 2)
    : new DataView(await source.slice(byteStart, byteEnd).arrayBuffer());

  const has24 = parsed.sm24Length >= Math.floor(parsed.smplLength / 2) && parsed.sm24Offset > 0;
  let raw24: Uint8Array | null = null;
  if (has24) {
    const b24Start = parsed.sm24Offset + startFrame;
    const b24End = b24Start + frameCount;
    raw24 = source instanceof ArrayBuffer
      ? new Uint8Array(source, b24Start, frameCount)
      : new Uint8Array(await source.slice(b24Start, b24End).arrayBuffer());
  }

  for (let i = 0; i < frameCount; i++) {
    const s16 = raw16.getInt16(i * 2, true);
    if (raw24) {
      const s24 = (s16 << 8) | raw24[i];
      out[i] = s24 / 8388608;
    } else {
      out[i] = s16 / 32768;
    }
  }
  return out;
}
