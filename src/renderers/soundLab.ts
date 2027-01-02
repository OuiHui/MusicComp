import { audioEngine } from '../audio/engine';
import { sf2Store } from '../audio/sf2Store';
import { soundfontStore, type SoundfontBankId } from '../audio/soundfontStore';
import { DEFAULT_FM4_OPS } from '../audio/wavetables';
import { bindSf2Modal, openSf2Modal } from '../ui/sf2Modal';
import { SCALES, computeMacrosFromPatch } from '../core/constants';
import { generateRandomSynthPatch } from '../core/grooves';
import {
  INSTRUMENT_FAMILIES,
  buildInstrumentSelectOptions,
  formatRangeLabel,
  formatSweetSpotLabel,
  getOutOfRangeNotes,
  isMidiInRange,
} from '../core/instruments';
import { addUserPatch, deleteUserPatch, exportPatchBankJson, importPatchBankJson, loadUserPatches } from '../core/patchLibrary';
import {
  addExtraTrack,
  clonePatch,
  fitTrackNotesToRange,
  getAllPitchedTracks,
  getPitchedTrackById,
  getTrackArp,
  getTrackCustomName,
  getTrackDisplayName,
  getTrackInstrument,
  getTrackKey,
  getTrackMixer,
  saveSnapshot,
  setTrackInstrument,
  state,
} from '../core/state';
import { midiToName } from '../core/theory';
import type {
  ArpMode,
  ArpRate,
  ChannelMixer,
  DrivePosition,
  FilterMode,
  FilterSlope,
  LfoDivision,
  LfoTarget,
  LfoWaveType,
  ModSource,
  ModTarget,
  NoiseColor,
  SynthEngineType,
  SynthPatch,
  VoiceMode,
  WaveformType,
} from '../core/types';
import { showToast } from '../ui/toast';
import { ENGINE_LABELS, getTestAuditionMidi, renderEngineParams } from './soundLabEngines';

const WHITE_KEYS = [{ semi: 0, key: 'A' }, { semi: 2, key: 'S' }, { semi: 4, key: 'D' }, { semi: 5, key: 'F' }, { semi: 7, key: 'G' }, { semi: 9, key: 'H' }, { semi: 11, key: 'J' }, { semi: 12, key: 'K' }];
const BLACK_KEYS = [{ semi: 1, key: 'W', leftPct: 12.5 }, { semi: 3, key: 'E', leftPct: 25 }, { semi: 6, key: 'T', leftPct: 50 }, { semi: 8, key: 'Y', leftPct: 62.5 }, { semi: 10, key: 'U', leftPct: 75 }];
const MOD_SOURCES: Array<{ id: ModSource; label: string }> = [{ id: 'lfo1', label: 'LFO 1' }, { id: 'lfo2', label: 'LFO 2' }, { id: 'velocity', label: 'Velocity' }, { id: 'keytrack', label: 'Keytrack' }];
const MOD_TARGETS: Array<{ id: ModTarget; label: string }> = [
  { id: 'cutoff', label: 'Cutoff' }, { id: 'res', label: 'Resonance' }, { id: 'pitch', label: 'Pitch' },
  { id: 'amp', label: 'Amp' }, { id: 'pan', label: 'Pan' }, { id: 'wtPos', label: 'WT Pos' },
  { id: 'fmDepth', label: 'FM Depth' }, { id: 'pwm', label: 'PWM' }, { id: 'vowel', label: 'Vowel' },
];

interface SliderSpec {
  id: string;
  lid: string;
  get: (p: SynthPatch, m: ChannelMixer) => number;
  set: (p: SynthPatch, m: ChannelMixer, v: number, trackKey: string) => void;
  fmt: (v: number, p: SynthPatch) => string;
  syncMacros?: boolean;
}

const SLIDER_SPECS: SliderSpec[] = [
  { id: 'macro-warmth', lid: 'val-warmth', get: (p) => p.macros.warmth, set: (p, _m, v) => { p.macros.warmth = v; p.detune = Math.round((v / 100) * 26); }, fmt: (v) => `${Math.round(v)}%` },
  { id: 'macro-motion', lid: 'val-motion', get: (p) => p.macros.motion, set: (p, _m, v) => { p.macros.motion = v; p.lfoDepth = v; p.lfoRate = +(1.0 + (v / 100) * 6.5).toFixed(1); }, fmt: (v) => `${Math.round(v)}%` },
  { id: 'macro-space', lid: 'val-space', get: (_p, m) => m.reverbSend, set: (p, m, v, key) => { p.macros.space = v; m.reverbSend = v; audioEngine.syncChannelStrip(key); }, fmt: (v) => `${Math.round(v)}%` },
  { id: 'synth-drive', lid: 'val-sl-drive', get: (_p, m) => m.drive, set: (p, m, v, key) => { p.drive = v; m.drive = v; audioEngine.syncChannelStrip(key); }, fmt: (v) => `${Math.round(v)}%` },
  { id: 'synth-chorus', lid: 'val-sl-chorus', get: (_p, m) => m.chorusSend, set: (p, m, v, key) => { p.chorus = v; m.chorusSend = v; audioEngine.syncChannelStrip(key); }, fmt: (v) => `${Math.round(v)}%` },
  { id: 'macro-sidechain', lid: 'val-sidechain', get: () => state.sidechainDepth, set: (_p, _m, v) => { state.sidechainDepth = v; }, fmt: (v) => `${Math.round(v)}%` },
  { id: 'synth-detune', lid: 'val-detune', get: (p) => p.detune, set: (p, _m, v) => { p.detune = v; }, fmt: (v) => `${Math.round(v)}ct`, syncMacros: true },
  { id: 'synth-glide', lid: 'val-glide', get: (p) => p.glide ?? 0, set: (p, _m, v) => { p.glide = v; }, fmt: (v) => `${v.toFixed(2)}s`, syncMacros: true },
  { id: 'synth-wavefold', lid: 'val-wavefold', get: (p) => p.wavefold ?? 0, set: (p, _m, v) => { p.wavefold = v; }, fmt: (v) => `${Math.round(v)}%`, syncMacros: true },
  { id: 'synth-ringmod', lid: 'val-ringmod', get: (p) => p.ringModMix ?? 0, set: (p, _m, v) => { p.ringModMix = v; }, fmt: (v) => `${Math.round(v)}%`, syncMacros: true },
  { id: 'synth-rmratio', lid: 'val-rmratio', get: (p) => p.ringModRatio ?? 2, set: (p, _m, v) => { p.ringModRatio = v; }, fmt: (v) => `${v.toFixed(1)}x`, syncMacros: true },
  { id: 'synth-velsens', lid: 'val-velsens', get: (p) => p.velSens ?? 85, set: (p, _m, v) => { p.velSens = v; }, fmt: (v) => `${Math.round(v)}%`, syncMacros: true },
  { id: 'synth-cutoff', lid: 'val-cutoff', get: (p) => p.cutoff, set: (p, _m, v) => { p.cutoff = v; }, fmt: (v) => `${Math.round(v)} Hz`, syncMacros: true },
  { id: 'synth-res', lid: 'val-res', get: (p) => p.res, set: (p, _m, v) => { p.res = v; }, fmt: (v) => v.toFixed(1), syncMacros: true },
  { id: 'synth-fenv', lid: 'val-fenv', get: (p) => p.filterEnvAmt ?? 0, set: (p, _m, v) => { p.filterEnvAmt = v; }, fmt: (v) => `${v > 0 ? '+' : ''}${v.toFixed(1)}`, syncMacros: true },
  { id: 'synth-fenv-dec', lid: 'val-fenv-dec', get: (p) => p.filterEnvDec ?? p.dec, set: (p, _m, v) => { p.filterEnvDec = v; }, fmt: (v) => `${v.toFixed(2)}s`, syncMacros: true },
  { id: 'synth-penv', lid: 'val-penv', get: (p) => p.pitchEnvAmt ?? 0, set: (p, _m, v) => { p.pitchEnvAmt = v; }, fmt: (v) => `${v}st`, syncMacros: true },
  { id: 'synth-penv-dec', lid: 'val-penv-dec', get: (p) => p.pitchEnvDec ?? 0.05, set: (p, _m, v) => { p.pitchEnvDec = v; }, fmt: (v) => `${v.toFixed(2)}s`, syncMacros: true },
  { id: 'synth-att', lid: 'val-att', get: (p) => p.att, set: (p, _m, v) => { p.att = v; }, fmt: (v) => `${v.toFixed(2)}s`, syncMacros: true },
  { id: 'synth-dec', lid: 'val-dec', get: (p) => p.dec, set: (p, _m, v) => { p.dec = v; }, fmt: (v) => `${v.toFixed(2)}s`, syncMacros: true },
  { id: 'synth-sus', lid: 'val-sus', get: (p) => p.sus, set: (p, _m, v) => { p.sus = v; }, fmt: (v) => v.toFixed(2), syncMacros: true },
  { id: 'synth-rel', lid: 'val-rel', get: (p) => p.rel, set: (p, _m, v) => { p.rel = v; }, fmt: (v) => `${v.toFixed(2)}s`, syncMacros: true },
  { id: 'synth-lfo-rate', lid: 'val-lfo-rate', get: (p) => p.lfoRate, set: (p, _m, v) => { p.lfoRate = v; }, fmt: (v, p) => p.lfoSync ? (p.lfoDivision ?? '1/4') : `${v.toFixed(1)}Hz`, syncMacros: true },
  { id: 'synth-lfo-depth', lid: 'val-lfo-depth', get: (p) => p.lfoDepth, set: (p, _m, v) => { p.lfoDepth = v; }, fmt: (v) => `${Math.round(v)}%`, syncMacros: true },
  { id: 'synth-lfo2-rate', lid: 'val-lfo2-rate', get: (p) => p.lfo2Rate ?? 1.5, set: (p, _m, v) => { p.lfo2Rate = v; }, fmt: (v, p) => p.lfo2Sync ? (p.lfo2Division ?? '1/4') : `${v.toFixed(1)}Hz`, syncMacros: true },
  { id: 'synth-lfo2-depth', lid: 'val-lfo2-depth', get: (p) => p.lfo2Depth ?? 0, set: (p, _m, v) => { p.lfo2Depth = v; }, fmt: (v) => `${Math.round(v)}%`, syncMacros: true },
  { id: 'synth-noise', lid: 'val-noise', get: (p) => Math.round((p.noiseAmount ?? 0) * 100), set: (p, _m, v) => { p.noiseAmount = v / 100; }, fmt: (v) => `${Math.round(v)}%`, syncMacros: true },
];

interface SelectSpec {
  id: string;
  get: (p: SynthPatch, trackId: string) => string;
  set: (p: SynthPatch, val: string, trackId: string) => void;
  resync?: boolean;
}

const SELECT_SPECS: SelectSpec[] = [
  { id: 'synth-voice-mode', get: (p) => p.voiceMode ?? 'poly', set: (p, v) => { p.voiceMode = v as VoiceMode; } },
  { id: 'synth-filter-type', get: (p) => p.filterType ?? 'lowpass', set: (p, v) => { p.filterType = v as FilterMode; } },
  { id: 'synth-filter-slope', get: (p) => String(p.filterSlope ?? 12), set: (p, v) => { p.filterSlope = Number(v) as FilterSlope; } },
  { id: 'synth-drive-pos', get: (p) => p.drivePosition ?? 'post', set: (p, v) => { p.drivePosition = v as DrivePosition; } },
  { id: 'synth-lfo-wave', get: (p) => p.lfoWave || 'sine', set: (p, v) => { p.lfoWave = v as LfoWaveType; } },
  { id: 'synth-lfo-target', get: (p) => p.lfoTarget, set: (p, v) => { p.lfoTarget = v as LfoTarget; } },
  { id: 'synth-lfo-div', get: (p) => p.lfoDivision ?? '1/4', set: (p, v) => { p.lfoDivision = v as LfoDivision; }, resync: true },
  { id: 'synth-lfo2-wave', get: (p) => p.lfo2Wave ?? 'sine', set: (p, v) => { p.lfo2Wave = v as LfoWaveType; } },
  { id: 'synth-lfo2-div', get: (p) => p.lfo2Division ?? '1/4', set: (p, v) => { p.lfo2Division = v as LfoDivision; }, resync: true },
  { id: 'synth-noise-color', get: (p) => p.noiseColor ?? 'white', set: (p, v) => { p.noiseColor = v as NoiseColor; } },
  { id: 'arp-mode', get: (_p, k) => getTrackArp(getPitchedTrackById(k)).mode, set: (_p, v, k) => { getTrackArp(getPitchedTrackById(k)).mode = v as ArpMode; showToast(`Arpeggiator: ${v.toUpperCase()}`); } },
  { id: 'arp-rate', get: (_p, k) => getTrackArp(getPitchedTrackById(k)).rate, set: (_p, v, k) => { getTrackArp(getPitchedTrackById(k)).rate = v as ArpRate; } },
  { id: 'arp-oct', get: (_p, k) => String(getTrackArp(getPitchedTrackById(k)).octaves), set: (_p, v, k) => { getTrackArp(getPitchedTrackById(k)).octaves = Number(v); } },
];

const laneOctaveOverrides: Record<string, number> = {};
let cachedSynthChange: () => void = () => {};

export function getMiniPianoBaseMidi(trackId: string = state.soundLabLane): number {
  const override = laneOctaveOverrides[trackId];
  if (typeof override === 'number') return override;
  const inst = getTrackInstrument(trackId);
  const sweetMid = (inst.range.sweetMinMidi + inst.range.sweetMaxMidi) / 2;
  return Math.max(24, Math.min(96, Math.round((sweetMid - 6) / 12) * 12));
}

function renderLaneTabs(onLaneSwitch: () => void): void {
  const el = document.getElementById('sl-lane-tabs');
  if (!el) return;
  el.innerHTML = getAllPitchedTracks(state)
    .map((t) => {
      const key = getTrackKey(t);
      return `<button data-sl-lane="${key}" class="sl-lane-btn hw-btn py-1 px-2.5 text-[12px]${key === state.soundLabLane ? ' active' : ''}">${getTrackDisplayName(t, state).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')}</button>`;
    })
    .join('');
  el.querySelectorAll<HTMLButtonElement>('.sl-lane-btn').forEach((b) =>
    b.addEventListener('click', () => { state.soundLabLane = b.dataset.slLane!; onLaneSwitch(); })
  );
}

function renderPatchLibrary(onSynthChange: () => void): void {
  const listEl = document.getElementById('sl-patch-list'), countEl = document.getElementById('sl-patch-count');
  if (!listEl) return;
  const patches = loadUserPatches();
  if (countEl) countEl.textContent = `${patches.length} saved`;
  if (!patches.length) {
    listEl.innerHTML = `<span class="text-[#787C86]">No custom patches yet — tweak a sound and click <strong class="text-[#C8C3B8]">Save Patch</strong>.</span>`;
    return;
  }
  listEl.innerHTML = patches.map((entry) => `<div class="flex items-center gap-1 bg-[#141517] border border-[#2C2F35] rounded-[3px] pl-2 pr-1 py-0.5">
    <button type="button" data-patch-load="${entry.id}" class="text-[#E8E4DA] hover:text-[#7CC4FA] font-medium cursor-pointer" title="Load ${entry.name} (${entry.engine})">${entry.name}</button>
    <span class="font-mono-tech text-[8.5px] text-[#787C86] uppercase">${entry.engine}</span>
    <button type="button" data-patch-del="${entry.id}" class="text-[#8C8880] hover:text-[#E05A3A] px-0.5 cursor-pointer" title="Delete patch">×</button>
  </div>`).join('');

  listEl.querySelectorAll<HTMLButtonElement>('[data-patch-load]').forEach((btn) => btn.addEventListener('click', () => {
    const entry = loadUserPatches().find((x) => x.id === btn.dataset.patchLoad);
    if (!entry) return;
    const track = getPitchedTrackById(state.soundLabLane);
    saveSnapshot();
    track.synth = clonePatch(entry.patch);
    const m = getTrackMixer(track);
    if (typeof entry.patch.drive === 'number') m.drive = entry.patch.drive;
    if (typeof entry.patch.chorus === 'number') m.chorusSend = entry.patch.chorus;
    if (typeof entry.patch.delaySend === 'number') m.delaySend = entry.patch.delaySend;
    audioEngine.syncChannelStrip(getTrackKey(track));
    syncSoundLabUI(); onSynthChange();
    audioEngine.auditionNote(state.soundLabLane, getTestAuditionMidi(state.soundLabLane), 0.55, 0.82);
    showToast(`Loaded patch "${entry.name}"!`);
  }));
  listEl.querySelectorAll<HTMLButtonElement>('[data-patch-del]').forEach((btn) => btn.addEventListener('click', () => {
    deleteUserPatch(btn.dataset.patchDel!); renderPatchLibrary(onSynthChange); showToast('Deleted patch.');
  }));
}

function renderModMatrix(p: SynthPatch, onSynthChange: () => void): void {
  const el = document.getElementById('sl-mod-matrix');
  if (!el) return;
  const routes = p.modMatrix ?? [];
  if (!routes.length) {
    el.innerHTML = `<div class="text-[11px] text-[#787C86]">No routes yet — click <strong class="text-[#C8C3B8]">+ Route</strong> to patch LFOs, Velocity, or Keytrack to any target.</div>`;
    return;
  }
  el.innerHTML = routes.map((r, i) => `
    <div class="grid grid-cols-[100px_14px_100px_1fr_38px_24px] gap-1.5 items-center">
      <select data-mod-src="${i}" class="hw-select py-0.5 text-[11px] min-h-[26px]">${MOD_SOURCES.map((s) => `<option value="${s.id}"${s.id === r.source ? ' selected' : ''}>${s.label}</option>`).join('')}</select>
      <span class="text-center text-[#7CC4FA]">→</span>
      <select data-mod-tgt="${i}" class="hw-select py-0.5 text-[11px] min-h-[26px]">${MOD_TARGETS.map((t) => `<option value="${t.id}"${t.id === r.target ? ' selected' : ''}>${t.label}</option>`).join('')}</select>
      <input data-mod-amt="${i}" type="range" min="-100" max="100" value="${r.amount}" class="hw-slider w-full" />
      <span class="font-mono-tech text-[10.5px] text-right">${r.amount > 0 ? '+' : ''}${r.amount}</span>
      <button data-mod-del="${i}" type="button" class="text-[#A6A196] hover:text-white cursor-pointer text-[14px]">×</button>
    </div>`).join('');

  el.querySelectorAll<HTMLSelectElement>('[data-mod-src]').forEach((s) => s.addEventListener('change', () => { routes[Number(s.dataset.modSrc)].source = s.value as ModSource; onSynthChange(); }));
  el.querySelectorAll<HTMLSelectElement>('[data-mod-tgt]').forEach((s) => s.addEventListener('change', () => { routes[Number(s.dataset.modTgt)].target = s.value as ModTarget; onSynthChange(); }));
  el.querySelectorAll<HTMLInputElement>('[data-mod-amt]').forEach((inp) => inp.addEventListener('input', () => {
    const idx = Number(inp.dataset.modAmt); routes[idx].amount = Number(inp.value);
    if (inp.nextElementSibling) inp.nextElementSibling.textContent = `${routes[idx].amount > 0 ? '+' : ''}${routes[idx].amount}`;
    onSynthChange();
  }));
  el.querySelectorAll<HTMLButtonElement>('[data-mod-del]').forEach((b) => b.addEventListener('click', () => {
    routes.splice(Number(b.dataset.modDel), 1); renderModMatrix(p, onSynthChange); onSynthChange();
  }));
}

function renderRangeCard(): void {
  const track = getPitchedTrackById(state.soundLabLane), inst = getTrackInstrument(getTrackKey(track));
  const preferFlats = (SCALES[state.keyMode] ?? SCALES['C Major']).preferFlats;
  const outNotes = getOutOfRangeNotes(track.notes, inst);

  const setTxt = (id: string, v: string) => { const el = document.getElementById(id); if (el) el.textContent = v; };
  setTxt('sl-inst-name', inst.name);
  setTxt('sl-inst-family', INSTRUMENT_FAMILIES.find((f) => f.id === inst.family)?.label ?? inst.family);
  setTxt('sl-inst-desc', inst.description);
  const transEl = document.getElementById('sl-inst-trans');
  if (transEl) {
    if (inst.transpositionLabel) { transEl.textContent = inst.transpositionLabel; transEl.classList.remove('hidden'); }
    else transEl.classList.add('hidden');
  }
  const rangeTextEl = document.getElementById('sl-inst-range-text');
  if (rangeTextEl) {
    rangeTextEl.innerHTML = `<span class="text-[#7CC4FA]">Range: ${formatRangeLabel(inst, preferFlats)}</span><span class="mx-1 opacity-40">·</span><span class="text-[#6FD1AE]">Sweet: ${formatSweetSpotLabel(inst, preferFlats)}</span>` +
      (outNotes.length ? `<span class="ml-1 text-[#E05A3A] font-semibold">(${outNotes.length} out)</span>` : '');
  }
  const fitBtn = document.getElementById('btn-sl-fit-range');
  if (fitBtn) { fitBtn.classList.toggle('hidden', outNotes.length === 0); fitBtn.textContent = `Fit ${outNotes.length}`; }

  const barEl = document.getElementById('sl-range-bar');
  if (barEl) {
    const pct = (m: number) => Math.max(0, Math.min(100, ((m - 21) / 87) * 100));
    const ticks = [24, 36, 48, 60, 72, 84, 96, 108].map((m) => `<div class="range-bar-oct" style="left:${pct(m).toFixed(2)}%"><span class="range-bar-oct-lbl">C${m / 12 - 1}</span></div>`).join('');
    const pL = pct(inst.range.minMidi), pW = Math.max(1.2, pct(inst.range.maxMidi) - pL);
    const sL = pct(inst.range.sweetMinMidi), sW = Math.max(1, pct(inst.range.sweetMaxMidi) - sL);
    const dots = [...new Set(track.notes.map((n) => n.pitchMidi))].map((m) => `<div class="range-bar-note ${isMidiInRange(m, inst.range) ? 'in-range' : 'out-range'}" style="left:${pct(m).toFixed(2)}%" title="${midiToName(m, preferFlats)}"></div>`).join('');
    barEl.innerHTML = `${ticks}<div class="range-bar-playable" style="left:${pL.toFixed(2)}%; width:${pW.toFixed(2)}%"></div><div class="range-bar-sweet" style="left:${sL.toFixed(2)}%; width:${sW.toFixed(2)}%"></div>${dots}`;
  }
}

function renderMiniPiano(): void {
  const el = document.getElementById('soundlab-piano'), rangeEl = document.getElementById('sl-piano-range');
  if (!el) return;
  const track = getPitchedTrackById(state.soundLabLane), key = getTrackKey(track), inst = getTrackInstrument(key);
  const preferFlats = (SCALES[state.keyMode] ?? SCALES['C Major']).preferFlats;
  const base = getMiniPianoBaseMidi(key);
  if (rangeEl) {
    const custom = getTrackCustomName(track);
    const label = custom ? `${custom} · ${inst.name}` : inst.name;
    rangeEl.textContent = `${label} (${midiToName(base, preferFlats)}–${midiToName(base + 12, preferFlats)})`;
  }

  el.innerHTML =
    WHITE_KEYS.map((k) => {
      const midi = base + k.semi, label = midiToName(midi, preferFlats).replace(/\d+$/, '');
      return `<button type="button" data-piano-midi="${midi}" class="mini-key-white ${isMidiInRange(midi, inst.range) ? '' : 'is-oor'}" title="${midiToName(midi, preferFlats)} (${k.key})"><span class="font-mono-tech text-[9.5px] font-semibold">${label}</span><span class="text-[8px] opacity-55">${k.key}</span></button>`;
    }).join('') +
    BLACK_KEYS.map((k) => `<button type="button" data-piano-midi="${base + k.semi}" class="mini-key-black ${isMidiInRange(base + k.semi, inst.range) ? '' : 'is-oor'}" style="left:${k.leftPct}%" title="${midiToName(base + k.semi, preferFlats)} (${k.key})"><span class="font-mono-tech text-[8.5px]">${k.key}</span></button>`).join('');

  el.querySelectorAll<HTMLButtonElement>('[data-piano-midi]').forEach((btn) => {
    const midi = Number(btn.dataset.pianoMidi);
    const play = (e: Event) => {
      e.preventDefault(); btn.classList.add('is-down');
      audioEngine.auditionNote(state.soundLabLane, midi, 0.55, 0.85);
      window.setTimeout(() => btn.classList.remove('is-down'), 240);
    };
    btn.addEventListener('mousedown', play);
    btn.addEventListener('touchstart', play, { passive: false });
  });
}

export function highlightMiniPianoKey(midi: number, isDown: boolean): void {
  document.querySelector<HTMLElement>(`#soundlab-piano [data-piano-midi="${midi}"]`)?.classList.toggle('is-down', isDown);
}

function renderADSR(p: SynthPatch): void {
  const svg = document.getElementById('adsr-svg');
  if (!svg) return;
  const ax = 4 + (Math.min(1.2, p.att) / 1.2) * 40, dx = ax + (Math.min(2.0, p.dec) / 2.0) * 46;
  const sy = 32 - p.sus * 26, sx = dx + 38, rx = Math.min(176, sx + (Math.min(2.2, p.rel) / 2.2) * 46);
  svg.innerHTML = `<path d="M 4 32 L ${ax.toFixed(1)} 5 L ${dx.toFixed(1)} ${sy.toFixed(1)} L ${sx.toFixed(1)} ${sy.toFixed(1)} L ${rx.toFixed(1)} 32" fill="rgba(229,155,56,0.16)" stroke="#E59B38" stroke-width="1.5" />`;
}

function syncSoundfontBankOptions(): void {
  const bankSel = document.getElementById('sl-sf-bank') as HTMLSelectElement | null;
  if (!bankSel) return;
  const localBanks = sf2Store.listBanks();
  const baseHtml = `<option value="MusyngKite">MusyngKite SF</option><option value="FluidR3_GM">FluidR3 SF</option><option value="off">Synth Only</option>`;
  const localHtml = localBanks.length
    ? `<optgroup label="Local .sf2">${localBanks
        .map((b) => `<option value="sf2:${b.id.replace(/"/g, '&quot;')}">${b.fileName.replace(/</g, '&lt;')}</option>`)
        .join('')}</optgroup>`
    : '';
  const nextSig = baseHtml + localHtml;
  if (bankSel.dataset.sfSig !== nextSig) {
    bankSel.innerHTML = nextSig;
    bankSel.dataset.sfSig = nextSig;
  }
  const activeSf2 = sf2Store.getActiveBankId();
  const desired = activeSf2 && localBanks.some((b) => b.id === activeSf2) ? `sf2:${activeSf2}` : soundfontStore.getBank();
  if (bankSel.value !== desired) bankSel.value = desired;
}

function renderSoundfontStatus(): void {
  syncSoundfontBankOptions();
  const statusEl = document.getElementById('sl-sf-status');
  if (!statusEl) return;
  const track = getPitchedTrackById(state.soundLabLane);
  const sf2Status = sf2Store.getStatusLabel(track.instrumentId, track.synth.engine);
  if (sf2Status) {
    statusEl.textContent = sf2Status.label;
    statusEl.className = 'px-1.5 py-0.5 rounded-[2px] bg-[#141517] border font-mono-tech text-[9.5px] uppercase text-[#6FD1AE] border-[#2C5949]';
    return;
  }
  const st = soundfontStore.getStatusForInstrument(track.instrumentId, track.synth.engine);
  const meta: Record<typeof st, { text: string; cls: string }> = {
    ready:   { text: 'SF Ready', cls: 'text-[#6FD1AE] border-[#2C5949]' },
    loading: { text: 'Loading…', cls: 'text-[#F6CB7A] border-[#6A5122]' },
    error:   { text: 'Fallback', cls: 'text-[#FFB4A2] border-[#6B3228]' },
    idle:    { text: 'SF Idle',  cls: 'text-[#8AC4F7] border-[#2D4A66]' },
    synth:   { text: 'Synth',    cls: 'text-[#A6A196] border-[#2C2F35]' },
  };
  const info = meta[st];
  statusEl.textContent = info.text;
  statusEl.className = `px-1.5 py-0.5 rounded-[2px] bg-[#141517] border font-mono-tech text-[9.5px] uppercase ${info.cls}`;
}

export function syncSoundLabUI(): void {
  const track = getPitchedTrackById(state.soundLabLane), key = getTrackKey(track);
  state.soundLabLane = key;
  const p = track.synth, m = getTrackMixer(track), arp = getTrackArp(track), inst = getTrackInstrument(key);

  if (sf2Store.resolveBinding(track.instrumentId, p.engine) || soundfontStore.shouldUseSoundfont(track.instrumentId, p.engine)) {
    audioEngine.preloadInstrumentSoundfont(track.instrumentId, p.engine);
  }
  renderSoundfontStatus();

  renderLaneTabs(() => syncSoundLabUI());
  document.querySelectorAll<HTMLButtonElement>('.wave-btn').forEach((b) => b.classList.toggle('active', b.dataset.wave === p.wave));
  document.querySelectorAll<HTMLButtonElement>('.eng-btn').forEach((b) => b.classList.toggle('active', b.dataset.engine === (p.engine ?? 'analog')));

  const presetSelect = document.getElementById('synth-preset') as HTMLSelectElement | null;
  if (presetSelect && presetSelect.value !== inst.id) presetSelect.value = inst.id;

  const cursor = document.getElementById('xy-cursor'), cv = document.getElementById('xy-cross-v'), ch = document.getElementById('xy-cross-h');
  if (cursor) { cursor.style.left = `${p.macros.brightness}%`; cursor.style.top = `${100 - p.macros.tightness}%`; }
  if (cv) cv.style.left = `${p.macros.brightness}%`;
  if (ch) ch.style.top = `${100 - p.macros.tightness}%`;

  SLIDER_SPECS.forEach((s) => {
    const val = s.get(p, m);
    const inp = document.getElementById(s.id) as HTMLInputElement | null;
    const lbl = document.getElementById(s.lid);
    if (inp) inp.value = String(val);
    if (lbl) lbl.textContent = s.fmt(val, p);
  });

  const arpGateInp = document.getElementById('arp-gate') as HTMLInputElement | null;
  if (arpGateInp) arpGateInp.value = String(arp.gate);
  const arpGateLbl = document.getElementById('val-arp-gate');
  if (arpGateLbl) arpGateLbl.textContent = `${arp.gate}%`;

  SELECT_SPECS.forEach((s) => {
    const el = document.getElementById(s.id) as HTMLSelectElement | null;
    if (el) el.value = s.get(p, key);
  });

  document.getElementById('btn-lfo1-sync')?.classList.toggle('active', Boolean(p.lfoSync));
  document.getElementById('synth-lfo-div')?.classList.toggle('hidden', !p.lfoSync);
  document.getElementById('btn-lfo2-sync')?.classList.toggle('active', Boolean(p.lfo2Sync));

  const ncBtn = document.getElementById('btn-noise-cont');
  if (ncBtn) { ncBtn.classList.toggle('active', Boolean(p.noiseContinuous)); ncBtn.textContent = p.noiseContinuous ? 'Cont.' : 'Burst'; }

  renderEngineParams(p, cachedSynthChange);
  renderModMatrix(p, cachedSynthChange);
  renderPatchLibrary(cachedSynthChange);
  renderRangeCard();
  renderMiniPiano();
  renderADSR(p);
}

export function bindSoundLabEvents(callbacks: { onSynthChange: () => void; onInstrumentChange: () => void }): void {
  const { onSynthChange, onInstrumentChange } = callbacks;
  cachedSynthChange = onSynthChange;

  const presetSelect = document.getElementById('synth-preset') as HTMLSelectElement | null;
  if (presetSelect) {
    presetSelect.innerHTML = buildInstrumentSelectOptions({ includeRange: true, selectedId: getTrackInstrument(state.soundLabLane).id });
    presetSelect.addEventListener('change', () => {
      const key = state.soundLabLane, inst = setTrackInstrument(key, presetSelect.value, true);
      delete laneOctaveOverrides[key];
      audioEngine.syncChannelStrip(key);
      audioEngine.preloadInstrumentSoundfont(inst.id, inst.patch.engine);
      onInstrumentChange();
      audioEngine.auditionNote(key, getTestAuditionMidi(key), 0.55, 0.8);
      const custom = getTrackCustomName(getPitchedTrackById(key));
      showToast(`${custom ? `${custom} → ` : ''}${inst.name} (${formatRangeLabel(inst, true)}).`);
    });
  }

  const sfBankSelect = document.getElementById('sl-sf-bank') as HTMLSelectElement | null;
  if (sfBankSelect) {
    syncSoundfontBankOptions();
    sfBankSelect.addEventListener('change', () => {
      const val = sfBankSelect.value;
      if (val.startsWith('sf2:')) {
        const bankId = val.slice(4);
        sf2Store.setActiveBankId(bankId);
        audioEngine.ensureInit();
        audioEngine.preloadActiveSoundfonts();
        renderSoundfontStatus();
        showToast(`Local SoundFont: ${sf2Store.getBank(bankId)?.fileName ?? bankId}`);
      } else {
        const next = val as SoundfontBankId;
        sf2Store.setActiveBankId(null);
        soundfontStore.setBank(next);
        if (next !== 'off') {
          audioEngine.ensureInit();
          audioEngine.preloadActiveSoundfonts();
        }
        renderSoundfontStatus();
        showToast(next === 'off' ? 'Sound source: Built-in Synth' : `SoundFont bank: ${next}`);
      }
    });
  }
  bindSf2Modal();
  document.getElementById('btn-sl-sf2-manager')?.addEventListener('click', () => {
    void openSf2Modal();
  });
  void sf2Store.hydrateFromDb().then(() => renderSoundfontStatus());
  soundfontStore.onChange(() => renderSoundfontStatus());
  sf2Store.onChange(() => renderSoundfontStatus());

  document.getElementById('btn-sl-add-layer')?.addEventListener('click', () => {
    const t = addExtraTrack('fm-dx-ep');
    if (!t) return;
    state.soundLabLane = getTrackKey(t);
    audioEngine.syncAllChannelStrips(); onInstrumentChange();
    showToast(`Added ${getTrackDisplayName(t, state)}!`);
  });

  document.getElementById('btn-sl-random')?.addEventListener('click', () => {
    const track = getPitchedTrackById(state.soundLabLane);
    saveSnapshot();
    const patch = generateRandomSynthPatch();
    track.synth = patch;
    const m = getTrackMixer(track);
    m.reverbSend = patch.macros.space; m.drive = patch.drive ?? 0; m.chorusSend = patch.chorus ?? 0; m.delaySend = patch.delaySend ?? 0;
    audioEngine.syncChannelStrip(getTrackKey(track));
    syncSoundLabUI(); onSynthChange();
    audioEngine.auditionNote(state.soundLabLane, getTestAuditionMidi(state.soundLabLane), 0.72, 0.84);
    showToast(`🎲 Random ${ENGINE_LABELS[patch.engine ?? 'analog']} patch generated!`);
  });

  document.getElementById('btn-sl-fit-range')?.addEventListener('click', () => {
    const moved = fitTrackNotesToRange(state.soundLabLane, true);
    if (moved > 0) { onInstrumentChange(); showToast(`Shifted ${moved} notes into range.`); }
  });
  document.getElementById('btn-sl-oct-down')?.addEventListener('click', () => { laneOctaveOverrides[state.soundLabLane] = Math.max(24, getMiniPianoBaseMidi(state.soundLabLane) - 12); renderMiniPiano(); });
  document.getElementById('btn-sl-oct-up')?.addEventListener('click', () => { laneOctaveOverrides[state.soundLabLane] = Math.min(96, getMiniPianoBaseMidi(state.soundLabLane) + 12); renderMiniPiano(); });
  document.getElementById('btn-reset-patch')?.addEventListener('click', () => {
    const track = getPitchedTrackById(state.soundLabLane), inst = getTrackInstrument(getTrackKey(track));
    saveSnapshot(); track.synth = clonePatch(inst.patch);
    audioEngine.syncChannelStrip(getTrackKey(track)); syncSoundLabUI(); onSynthChange();
    showToast(`Reset ${inst.name} tone.`);
  });

  document.querySelectorAll<HTMLButtonElement>('.eng-btn').forEach((b) => b.addEventListener('click', () => {
    const p = getPitchedTrackById(state.soundLabLane).synth, next = b.dataset.engine as SynthEngineType;
    p.engine = next;
    if (next === 'wavetable' && !p.wtTable) { p.wtTable = 'vocal'; p.wtPosition = 0.35; }
    if (next === 'fm4' && !p.fm4Ops) { p.fm4Algorithm = 'serial'; p.fm4Feedback = 0.15; p.fm4Ops = DEFAULT_FM4_OPS.map((o) => ({ ...o })) as SynthPatch['fm4Ops']; }
    syncSoundLabUI(); onSynthChange();
    audioEngine.auditionNote(state.soundLabLane, getTestAuditionMidi(state.soundLabLane), 0.55, 0.8);
  }));
  document.querySelectorAll<HTMLButtonElement>('.wave-btn').forEach((b) => b.addEventListener('click', () => {
    getPitchedTrackById(state.soundLabLane).synth.wave = b.dataset.wave as WaveformType;
    syncSoundLabUI(); onSynthChange();
    audioEngine.auditionNote(state.soundLabLane, getTestAuditionMidi(state.soundLabLane), 0.4, 0.78);
  }));
  document.getElementById('btn-audition-synth')?.addEventListener('click', () => audioEngine.auditionNote(state.soundLabLane, getTestAuditionMidi(state.soundLabLane), 0.72, 0.85));

  const xyPad = document.getElementById('xy-pad');
  if (xyPad) {
    let dragging = false;
    const apply = (cx: number, cy: number) => {
      const r = xyPad.getBoundingClientRect();
      const xPct = Math.max(0, Math.min(100, ((cx - r.left) / r.width) * 100));
      const yPct = Math.max(0, Math.min(100, 100 - ((cy - r.top) / r.height) * 100));
      const p = getPitchedTrackById(state.soundLabLane).synth;
      p.macros.brightness = Math.round(xPct); p.macros.tightness = Math.round(yPct);
      p.cutoff = Math.round(200 * Math.pow(55, xPct / 100)); p.res = +(1.0 + (xPct / 100) * 4.2).toFixed(1);
      p.att = +(0.24 - (yPct / 100) * 0.23).toFixed(3); p.dec = +(0.85 - (yPct / 100) * 0.68).toFixed(2); p.rel = +(1.0 - (yPct / 100) * 0.82).toFixed(2);
      syncSoundLabUI();
    };
    xyPad.addEventListener('mousedown', (e) => { dragging = true; apply(e.clientX, e.clientY); });
    window.addEventListener('mousemove', (e) => { if (dragging) apply(e.clientX, e.clientY); });
    window.addEventListener('mouseup', () => { if (dragging) { dragging = false; onSynthChange(); } });
  }

  SLIDER_SPECS.forEach((s) => {
    document.getElementById(s.id)?.addEventListener('input', (e) => {
      const track = getPitchedTrackById(state.soundLabLane), p = track.synth, m = getTrackMixer(track);
      s.set(p, m, Number((e.target as HTMLInputElement).value), getTrackKey(track));
      if (s.syncMacros) p.macros = computeMacrosFromPatch(p, p.macros.space);
      syncSoundLabUI(); onSynthChange();
    });
  });

  SELECT_SPECS.forEach((s) => {
    document.getElementById(s.id)?.addEventListener('change', (e) => {
      const track = getPitchedTrackById(state.soundLabLane);
      s.set(track.synth, (e.target as HTMLSelectElement).value, getTrackKey(track));
      if (s.resync) syncSoundLabUI();
      onSynthChange();
    });
  });

  document.getElementById('btn-lfo1-sync')?.addEventListener('click', () => { const p = getPitchedTrackById(state.soundLabLane).synth; p.lfoSync = !p.lfoSync; syncSoundLabUI(); onSynthChange(); });
  document.getElementById('btn-lfo2-sync')?.addEventListener('click', () => { const p = getPitchedTrackById(state.soundLabLane).synth; p.lfo2Sync = !p.lfo2Sync; syncSoundLabUI(); onSynthChange(); });
  document.getElementById('btn-noise-cont')?.addEventListener('click', () => { const p = getPitchedTrackById(state.soundLabLane).synth; p.noiseContinuous = !p.noiseContinuous; syncSoundLabUI(); onSynthChange(); });

  document.getElementById('btn-mod-add')?.addEventListener('click', () => {
    const p = getPitchedTrackById(state.soundLabLane).synth;
    if (!p.modMatrix) p.modMatrix = [];
    if (p.modMatrix.length >= 4) { showToast('Max 4 mod routes per track.', true); return; }
    p.modMatrix.push({ source: 'lfo2', target: 'cutoff', amount: 35 });
    renderModMatrix(p, onSynthChange); onSynthChange();
  });

  document.getElementById('arp-gate')?.addEventListener('input', (e) => {
    const v = Number((e.target as HTMLInputElement).value);
    getTrackArp(getPitchedTrackById(state.soundLabLane)).gate = v;
    const lbl = document.getElementById('val-arp-gate'); if (lbl) lbl.textContent = `${v}%`;
    onSynthChange();
  });

  document.getElementById('btn-patch-save')?.addEventListener('click', () => {
    const nameInp = document.getElementById('sl-patch-name') as HTMLInputElement | null, track = getPitchedTrackById(state.soundLabLane);
    const saved = addUserPatch(nameInp?.value || `${getTrackDisplayName(track, state)} Patch`, track.synth);
    if (nameInp) nameInp.value = '';
    renderPatchLibrary(onSynthChange);
    showToast(`Saved "${saved.name}" to User Patch Library!`);
  });
  document.getElementById('btn-patch-export')?.addEventListener('click', () => {
    const patches = loadUserPatches();
    if (!patches.length) { showToast('Save at least one patch before exporting.', true); return; }
    const blob = new Blob([exportPatchBankJson(patches)], { type: 'application/json' });
    const a = document.createElement('a'), url = URL.createObjectURL(blob);
    a.href = url; a.download = 'cadencelab-patch-bank.json'; a.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
    showToast(`Exported ${patches.length} patch(es)!`);
  });
  const bankInp = document.getElementById('input-import-patchbank') as HTMLInputElement | null;
  document.getElementById('btn-patch-import')?.addEventListener('click', () => bankInp?.click());
  bankInp?.addEventListener('change', async () => {
    const f = bankInp.files?.[0];
    if (!f) return;
    try {
      const added = importPatchBankJson(await f.text());
      renderPatchLibrary(onSynthChange);
      showToast(`Imported ${added} patch(es) from ${f.name}!`);
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Invalid patch bank file.', true);
    } finally { bankInp.value = ''; }
  });
}
