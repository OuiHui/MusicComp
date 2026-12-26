import { audioEngine } from '../audio/engine';
import { SCALES } from '../core/constants';
import { generateRandomSynthPatch } from '../core/grooves';
import {
  INSTRUMENT_FAMILIES,
  formatRangeLabel,
  formatSweetSpotLabel,
  getInstrumentsByFamily,
  getOutOfRangeNotes,
  isMidiInRange,
} from '../core/instruments';
import {
  addExtraTrack,
  clonePatch,
  fitTrackNotesToRange,
  getAllPitchedTracks,
  getPitchedTrackById,
  getTrackArp,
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
  FilterMode,
  LfoTarget,
  SynthEngineType,
  SynthPatch,
  VowelType,
  WaveformType,
} from '../core/types';
import { showToast } from '../ui/toast';

const WHITE_KEYS = [
  { semi: 0, key: 'A' },
  { semi: 2, key: 'S' },
  { semi: 4, key: 'D' },
  { semi: 5, key: 'F' },
  { semi: 7, key: 'G' },
  { semi: 9, key: 'H' },
  { semi: 11, key: 'J' },
  { semi: 12, key: 'K' },
];

const BLACK_KEYS = [
  { semi: 1, key: 'W', leftPct: 12.5 },
  { semi: 3, key: 'E', leftPct: 25 },
  { semi: 6, key: 'T', leftPct: 50 },
  { semi: 8, key: 'Y', leftPct: 62.5 },
  { semi: 10, key: 'U', leftPct: 75 },
];

const ENGINE_LABELS: Record<SynthEngineType, string> = {
  analog: 'Analog',
  fm: 'FM Bell',
  additive: 'Additive',
  pluck: 'Pluck',
  formant: 'Formant',
  pad: 'Shimmer',
};

const laneOctaveOverrides: Record<string, number> = {};

export function getMiniPianoBaseMidi(trackId: string = state.soundLabLane): number {
  const override = laneOctaveOverrides[trackId];
  if (typeof override === 'number') return override;
  const inst = getTrackInstrument(trackId);
  const sweetMid = (inst.range.sweetMinMidi + inst.range.sweetMaxMidi) / 2;
  return Math.max(24, Math.min(96, Math.round((sweetMid - 6) / 12) * 12));
}

function getTestAuditionMidi(trackId: string): number {
  const inst = getTrackInstrument(trackId);
  const mid = Math.round((inst.range.sweetMinMidi + inst.range.sweetMaxMidi) / 2);
  return Math.max(inst.range.minMidi, Math.min(inst.range.maxMidi, mid));
}

function buildGroupedInstrumentOptions(): string {
  return INSTRUMENT_FAMILIES.map((fam) => {
    const items = getInstrumentsByFamily(fam.id);
    if (!items.length) return '';
    return `<optgroup label="${fam.label}">${items
      .map((inst) => `<option value="${inst.id}">${inst.name} (${formatRangeLabel(inst, true)})</option>`)
      .join('')}</optgroup>`;
  }).join('');
}

function renderLaneTabs(onLaneSwitch: () => void): void {
  const el = document.getElementById('sl-lane-tabs');
  if (!el) return;
  el.innerHTML = getAllPitchedTracks(state)
    .map((t) => {
      const key = getTrackKey(t);
      const active = key === state.soundLabLane;
      return `<button data-sl-lane="${key}" class="sl-lane-btn hw-btn py-0.5 px-2 text-[10px]${active ? ' active' : ''}">${t.name}</button>`;
    })
    .join('');

  el.querySelectorAll<HTMLButtonElement>('.sl-lane-btn').forEach((b) =>
    b.addEventListener('click', () => {
      state.soundLabLane = b.dataset.slLane!;
      onLaneSwitch();
    })
  );
}

function renderEngineParams(p: SynthPatch, onSynthChange: () => void): void {
  const box = document.getElementById('sl-engine-params');
  if (!box) return;
  const eng = p.engine ?? 'analog';
  const badge = document.getElementById('sl-engine-badge');
  if (badge) badge.textContent = ENGINE_LABELS[eng] ?? eng;

  if (eng === 'fm') {
    box.innerHTML = `
      <div class="grid grid-cols-3 gap-1.5 text-[9.5px]">
        <label><div class="flex justify-between"><span>Ratio</span><span id="val-fm-ratio" class="font-mono-tech">${p.fmRatio ?? 2}x</span></div>
          <input id="sl-fm-ratio" type="range" min="0.5" max="8" step="0.5" value="${p.fmRatio ?? 2}" class="hw-slider w-full" /></label>
        <label><div class="flex justify-between"><span>Depth</span><span id="val-fm-depth" class="font-mono-tech">${Math.round(p.fmDepth ?? 320)}</span></div>
          <input id="sl-fm-depth" type="range" min="0" max="1200" step="10" value="${p.fmDepth ?? 320}" class="hw-slider w-full" /></label>
        <label><div class="flex justify-between"><span>Decay</span><span id="val-fm-dec" class="font-mono-tech">${(p.fmDecay ?? 0.35).toFixed(2)}s</span></div>
          <input id="sl-fm-dec" type="range" min="0.05" max="2.0" step="0.02" value="${p.fmDecay ?? 0.35}" class="hw-slider w-full" /></label>
      </div>`;
    box.querySelector('#sl-fm-ratio')?.addEventListener('input', (e) => {
      p.fmRatio = Number((e.target as HTMLInputElement).value);
      const l = box.querySelector('#val-fm-ratio');
      if (l) l.textContent = `${p.fmRatio}x`;
      onSynthChange();
    });
    box.querySelector('#sl-fm-depth')?.addEventListener('input', (e) => {
      p.fmDepth = Number((e.target as HTMLInputElement).value);
      const l = box.querySelector('#val-fm-depth');
      if (l) l.textContent = `${Math.round(p.fmDepth)}`;
      onSynthChange();
    });
    box.querySelector('#sl-fm-dec')?.addEventListener('input', (e) => {
      p.fmDecay = Number((e.target as HTMLInputElement).value);
      const l = box.querySelector('#val-fm-dec');
      if (l) l.textContent = `${p.fmDecay.toFixed(2)}s`;
      onSynthChange();
    });
  } else if (eng === 'additive') {
    const db = p.drawbars ?? [1, 0.55, 0.4, 0.2, 0.15, 0.08];
    const labels = ['1x', '2x', '3x', '4x', '6x', '8x'];
    box.innerHTML = `<div class="flex items-center justify-around py-1 bg-[#101114] border border-[#252830] rounded-[3px] h-[64px]">
      ${labels.map((lbl, i) => `<div class="drawbar-col"><input data-db="${i}" type="range" min="0" max="1" step="0.02" value="${db[i] ?? 0}" class="hw-slider" /><span>${lbl}</span></div>`).join('')}
    </div>`;
    box.querySelectorAll<HTMLInputElement>('[data-db]').forEach((inp) =>
      inp.addEventListener('input', () => {
        if (!p.drawbars) p.drawbars = [1, 0.55, 0.4, 0.2, 0.15, 0.08];
        p.drawbars[Number(inp.dataset.db)] = Number(inp.value);
        onSynthChange();
      })
    );
  } else if (eng === 'pluck') {
    const damp = p.pluckDamping ?? 0.55;
    box.innerHTML = `<div><div class="flex justify-between text-[9.5px]"><span>String Damping / Brightness</span><span id="val-pluck-damp" class="font-mono-tech">${Math.round(damp * 100)}%</span></div>
      <input id="sl-pluck-damp" type="range" min="0" max="1" step="0.02" value="${damp}" class="hw-slider w-full" /></div>`;
    box.querySelector('#sl-pluck-damp')?.addEventListener('input', (e) => {
      p.pluckDamping = Number((e.target as HTMLInputElement).value);
      const l = box.querySelector('#val-pluck-damp');
      if (l) l.textContent = `${Math.round(p.pluckDamping * 100)}%`;
      onSynthChange();
    });
  } else if (eng === 'formant') {
    const cur = p.formantVowel ?? 'a';
    const vowels: VowelType[] = ['a', 'e', 'i', 'o', 'u'];
    box.innerHTML = `<div class="flex items-center gap-1"><span class="text-[9.5px] text-[#A6A196] mr-1">Vowel:</span>
      ${vowels.map((v) => `<button type="button" data-vowel="${v}" class="hw-btn py-0.5 px-2 text-[10px] uppercase${cur === v ? ' active' : ''}">${v}</button>`).join('')}
    </div>`;
    box.querySelectorAll<HTMLButtonElement>('[data-vowel]').forEach((b) =>
      b.addEventListener('click', () => {
        p.formantVowel = b.dataset.vowel as VowelType;
        renderEngineParams(p, onSynthChange);
        onSynthChange();
        audioEngine.auditionNote(state.soundLabLane, getTestAuditionMidi(state.soundLabLane), 0.55, 0.82);
      })
    );
  } else if (eng === 'pad') {
    const w2 = p.wave2 ?? 'triangle';
    box.innerHTML = `<div class="flex items-center justify-between text-[9.5px]">
      <span class="text-[#A6A196]">Harmonic Shimmer Wave (Root + 5th + Oct)</span>
      <select id="sl-pad-w2" class="hw-select py-0.5 text-[9.5px]">
        <option value="sine"${w2 === 'sine' ? ' selected' : ''}>Sine</option>
        <option value="triangle"${w2 === 'triangle' ? ' selected' : ''}>Tri</option>
        <option value="sawtooth"${w2 === 'sawtooth' ? ' selected' : ''}>Saw</option>
        <option value="square"${w2 === 'square' ? ' selected' : ''}>Square</option>
      </select>
    </div>`;
    box.querySelector('#sl-pad-w2')?.addEventListener('change', (e) => {
      p.wave2 = (e.target as HTMLSelectElement).value as WaveformType;
      onSynthChange();
    });
  } else {
    // Analog controls: Unison voices, Osc 2 semitone offset, Sub mix
    const uni = p.unisonVoices ?? 2;
    const sub = Math.round((p.subMix ?? 0) * 100);
    const o2s = p.o2Semitones ?? 0;
    box.innerHTML = `
      <div class="grid grid-cols-3 gap-1.5 text-[9.5px]">
        <label><div class="flex justify-between"><span>Unison</span><span id="val-uni" class="font-mono-tech">${uni}v</span></div>
          <input id="sl-uni" type="range" min="1" max="5" step="1" value="${uni}" class="hw-slider w-full" /></label>
        <label><div class="flex justify-between"><span>O2 Pitch</span><span id="val-o2s" class="font-mono-tech">${o2s > 0 ? '+' : ''}${o2s}st</span></div>
          <input id="sl-o2s" type="range" min="-12" max="12" step="1" value="${o2s}" class="hw-slider w-full" /></label>
        <label><div class="flex justify-between"><span>Sub</span><span id="val-sub" class="font-mono-tech">${sub}%</span></div>
          <input id="sl-sub" type="range" min="0" max="100" step="2" value="${sub}" class="hw-slider w-full" /></label>
      </div>`;
    box.querySelector('#sl-uni')?.addEventListener('input', (e) => {
      p.unisonVoices = Number((e.target as HTMLInputElement).value);
      const l = box.querySelector('#val-uni');
      if (l) l.textContent = `${p.unisonVoices}v`;
      onSynthChange();
    });
    box.querySelector('#sl-o2s')?.addEventListener('input', (e) => {
      p.o2Semitones = Number((e.target as HTMLInputElement).value);
      const l = box.querySelector('#val-o2s');
      if (l) l.textContent = `${p.o2Semitones > 0 ? '+' : ''}${p.o2Semitones}st`;
      onSynthChange();
    });
    box.querySelector('#sl-sub')?.addEventListener('input', (e) => {
      const v = Number((e.target as HTMLInputElement).value);
      p.subMix = v / 100;
      const l = box.querySelector('#val-sub');
      if (l) l.textContent = `${v}%`;
      onSynthChange();
    });
  }
}

function renderRangeCard(): void {
  const track = getPitchedTrackById(state.soundLabLane);
  const key = getTrackKey(track);
  const inst = getTrackInstrument(key);
  const preferFlats = (SCALES[state.keyMode] ?? SCALES['C Major']).preferFlats;
  const famMeta = INSTRUMENT_FAMILIES.find((f) => f.id === inst.family);
  const outNotes = getOutOfRangeNotes(track.notes, inst);

  const nameEl = document.getElementById('sl-inst-name');
  const famEl = document.getElementById('sl-inst-family');
  const transEl = document.getElementById('sl-inst-trans');
  const descEl = document.getElementById('sl-inst-desc');
  const rangeTextEl = document.getElementById('sl-inst-range-text');
  const fitBtn = document.getElementById('btn-sl-fit-range');
  const barEl = document.getElementById('sl-range-bar');

  if (nameEl) nameEl.textContent = inst.name;
  if (famEl) famEl.textContent = famMeta?.label ?? inst.family;
  if (transEl) {
    if (inst.transpositionLabel) {
      transEl.textContent = inst.transpositionLabel;
      transEl.classList.remove('hidden');
    } else {
      transEl.classList.add('hidden');
    }
  }
  if (descEl) descEl.textContent = inst.description;

  const fullStr = formatRangeLabel(inst, preferFlats);
  const sweetStr = formatSweetSpotLabel(inst, preferFlats);
  if (rangeTextEl) {
    rangeTextEl.innerHTML =
      `<span class="text-[#7CC4FA]">Range: ${fullStr}</span>` +
      `<span class="mx-1 opacity-40">·</span>` +
      `<span class="text-[#6FD1AE]">Sweet: ${sweetStr}</span>` +
      (outNotes.length ? `<span class="ml-1 text-[#E05A3A] font-semibold">(${outNotes.length} out)</span>` : '');
  }
  if (fitBtn) {
    fitBtn.classList.toggle('hidden', outNotes.length === 0);
    fitBtn.textContent = `Fit ${outNotes.length}`;
  }
  if (barEl) {
    const MIN_BAR = 21;
    const SPAN = 108 - MIN_BAR;
    const pct = (m: number) => Math.max(0, Math.min(100, ((m - MIN_BAR) / SPAN) * 100));
    const ticks = [24, 36, 48, 60, 72, 84, 96, 108]
      .map((m) => `<div class="range-bar-oct" style="left:${pct(m).toFixed(2)}%"><span class="range-bar-oct-lbl">C${m / 12 - 1}</span></div>`)
      .join('');
    const pL = pct(inst.range.minMidi);
    const pW = Math.max(1.2, pct(inst.range.maxMidi) - pL);
    const sL = pct(inst.range.sweetMinMidi);
    const sW = Math.max(1, pct(inst.range.sweetMaxMidi) - sL);
    const dots = [...new Set(track.notes.map((n) => n.pitchMidi))]
      .map((m) => `<div class="range-bar-note ${isMidiInRange(m, inst.range) ? 'in-range' : 'out-range'}" style="left:${pct(m).toFixed(2)}%" title="${midiToName(m, preferFlats)}"></div>`)
      .join('');
    barEl.innerHTML = `${ticks}<div class="range-bar-playable" style="left:${pL.toFixed(2)}%; width:${pW.toFixed(2)}%"></div><div class="range-bar-sweet" style="left:${sL.toFixed(2)}%; width:${sW.toFixed(2)}%"></div>${dots}`;
  }
}

function renderMiniPiano(): void {
  const el = document.getElementById('soundlab-piano');
  const rangeEl = document.getElementById('sl-piano-range');
  if (!el) return;

  const track = getPitchedTrackById(state.soundLabLane);
  const key = getTrackKey(track);
  const inst = getTrackInstrument(key);
  const preferFlats = (SCALES[state.keyMode] ?? SCALES['C Major']).preferFlats;
  const base = getMiniPianoBaseMidi(key);
  if (rangeEl) rangeEl.textContent = `${track.name} · ${inst.name} (${midiToName(base, preferFlats)}–${midiToName(base + 12, preferFlats)})`;

  const whites = WHITE_KEYS.map((k) => {
    const midi = base + k.semi;
    const inR = isMidiInRange(midi, inst.range);
    const label = midiToName(midi, preferFlats).replace(/\d+$/, '');
    return `<button type="button" data-piano-midi="${midi}" class="mini-key-white ${inR ? '' : 'is-oor'}" title="${midiToName(midi, preferFlats)} (${k.key})">
      <span class="font-mono-tech text-[9.5px] font-semibold">${label}</span><span class="text-[8px] opacity-55">${k.key}</span></button>`;
  }).join('');
  const blacks = BLACK_KEYS.map((k) => {
    const midi = base + k.semi;
    const inR = isMidiInRange(midi, inst.range);
    return `<button type="button" data-piano-midi="${midi}" class="mini-key-black ${inR ? '' : 'is-oor'}" style="left:${k.leftPct}%" title="${midiToName(midi, preferFlats)} (${k.key})">
      <span class="font-mono-tech text-[8.5px]">${k.key}</span></button>`;
  }).join('');

  el.innerHTML = whites + blacks;
  el.querySelectorAll<HTMLButtonElement>('[data-piano-midi]').forEach((btn) => {
    const midi = Number(btn.dataset.pianoMidi);
    const play = (e: Event) => {
      e.preventDefault();
      btn.classList.add('is-down');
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
  const ax = 4 + (Math.min(1.2, p.att) / 1.2) * 40;
  const dx = ax + (Math.min(2.0, p.dec) / 2.0) * 46;
  const sy = 32 - p.sus * 26;
  const sx = dx + 38;
  const rx = Math.min(176, sx + (Math.min(2.2, p.rel) / 2.2) * 46);
  svg.innerHTML = `<path d="M 4 32 L ${ax.toFixed(1)} 5 L ${dx.toFixed(1)} ${sy.toFixed(1)} L ${sx.toFixed(1)} ${sy.toFixed(1)} L ${rx.toFixed(1)} 32" fill="rgba(229,155,56,0.16)" stroke="#E59B38" stroke-width="1.5" />`;
}

function syncDerivedMacros(p: SynthPatch): void {
  p.macros.warmth = Math.round(Math.max(0, Math.min(100, (p.detune / 26) * 100)));
  p.macros.motion = Math.round(Math.max(0, Math.min(100, p.lfoDepth)));
  p.macros.brightness = Math.round(Math.max(0, Math.min(100, (Math.log(Math.max(200, p.cutoff) / 200) / Math.log(55)) * 100)));
  p.macros.tightness = Math.round(Math.max(0, Math.min(100, ((0.24 - Math.min(0.24, p.att)) / 0.23) * 100)));
}

let cachedSynthChange: () => void = () => {};

export function syncSoundLabUI(): void {
  const track = getPitchedTrackById(state.soundLabLane);
  const key = getTrackKey(track);
  state.soundLabLane = key;
  const p = track.synth;
  const m = getTrackMixer(track);
  const arp = getTrackArp(track);
  const inst = getTrackInstrument(key);

  renderLaneTabs(() => syncSoundLabUI());
  document.querySelectorAll<HTMLButtonElement>('.wave-btn').forEach((b) =>
    b.classList.toggle('active', b.dataset.wave === p.wave)
  );
  const eng = p.engine ?? 'analog';
  document.querySelectorAll<HTMLButtonElement>('.eng-btn').forEach((b) =>
    b.classList.toggle('active', b.dataset.engine === eng)
  );

  const presetSelect = document.getElementById('synth-preset') as HTMLSelectElement | null;
  if (presetSelect && presetSelect.value !== inst.id) presetSelect.value = inst.id;

  const cursor = document.getElementById('xy-cursor');
  const cv = document.getElementById('xy-cross-v');
  const ch = document.getElementById('xy-cross-h');
  if (cursor) { cursor.style.left = `${p.macros.brightness}%`; cursor.style.top = `${100 - p.macros.tightness}%`; }
  if (cv) cv.style.left = `${p.macros.brightness}%`;
  if (ch) ch.style.top = `${100 - p.macros.tightness}%`;

  const setR = (id: string, val: number, lid: string, txt: string) => {
    const inp = document.getElementById(id) as HTMLInputElement | null;
    const lbl = document.getElementById(lid);
    if (inp) inp.value = String(val);
    if (lbl) lbl.textContent = txt;
  };
  setR('macro-warmth', p.macros.warmth, 'val-warmth', `${p.macros.warmth}%`);
  setR('macro-motion', p.macros.motion, 'val-motion', `${p.macros.motion}%`);
  setR('macro-space', m.reverbSend, 'val-space', `${Math.round(m.reverbSend)}%`);
  setR('synth-drive', m.drive, 'val-sl-drive', `${Math.round(m.drive)}%`);
  setR('synth-chorus', m.chorusSend, 'val-sl-chorus', `${Math.round(m.chorusSend)}%`);
  setR('macro-sidechain', state.sidechainDepth, 'val-sidechain', `${state.sidechainDepth}%`);

  setR('synth-detune', p.detune, 'val-detune', `${Math.round(p.detune)}ct`);
  setR('synth-glide', p.glide ?? 0, 'val-glide', `${(p.glide ?? 0).toFixed(2)}s`);
  setR('synth-cutoff', p.cutoff, 'val-cutoff', `${Math.round(p.cutoff)} Hz`);
  setR('synth-res', p.res, 'val-res', Number(p.res).toFixed(1));
  setR('synth-fenv', p.filterEnvAmt ?? 0, 'val-fenv', (p.filterEnvAmt ?? 0).toFixed(1));
  setR('synth-penv', p.pitchEnvAmt ?? 0, 'val-penv', `${p.pitchEnvAmt ?? 0}st`);
  setR('synth-att', p.att, 'val-att', `${Number(p.att).toFixed(2)}s`);
  setR('synth-dec', p.dec, 'val-dec', `${Number(p.dec).toFixed(2)}s`);
  setR('synth-sus', p.sus, 'val-sus', Number(p.sus).toFixed(2));
  setR('synth-rel', p.rel, 'val-rel', `${Number(p.rel).toFixed(2)}s`);
  setR('synth-lfo-rate', p.lfoRate, 'val-lfo-rate', `${Number(p.lfoRate).toFixed(1)} Hz`);
  setR('synth-lfo-depth', p.lfoDepth, 'val-lfo-depth', `${Math.round(p.lfoDepth)}%`);
  setR('synth-noise', Math.round((p.noiseAmount ?? 0) * 100), 'val-noise', `${Math.round((p.noiseAmount ?? 0) * 100)}%`);
  setR('arp-gate', arp.gate, 'val-arp-gate', `${arp.gate}%`);

  const ft = document.getElementById('synth-filter-type') as HTMLSelectElement | null;
  if (ft) ft.value = p.filterType ?? 'lowpass';
  const lw = document.getElementById('synth-lfo-wave') as HTMLSelectElement | null;
  if (lw) lw.value = p.lfoWave || 'sine';
  const lt = document.getElementById('synth-lfo-target') as HTMLSelectElement | null;
  if (lt) lt.value = p.lfoTarget;
  const am = document.getElementById('arp-mode') as HTMLSelectElement | null;
  if (am) am.value = arp.mode;
  const ar = document.getElementById('arp-rate') as HTMLSelectElement | null;
  if (ar) ar.value = arp.rate;
  const ao = document.getElementById('arp-oct') as HTMLSelectElement | null;
  if (ao) ao.value = String(arp.octaves);

  renderEngineParams(p, cachedSynthChange);
  renderRangeCard();
  renderMiniPiano();
  renderADSR(p);
}

export interface SoundLabCallbacks {
  onSynthChange: () => void;
  onInstrumentChange: () => void;
}

export function bindSoundLabEvents(callbacks: SoundLabCallbacks): void {
  const { onSynthChange, onInstrumentChange } = callbacks;
  cachedSynthChange = onSynthChange;

  const presetSelect = document.getElementById('synth-preset') as HTMLSelectElement | null;
  if (presetSelect) {
    presetSelect.innerHTML = buildGroupedInstrumentOptions();
    presetSelect.value = getTrackInstrument(state.soundLabLane).id;
    presetSelect.addEventListener('change', () => {
      const key = state.soundLabLane;
      const inst = setTrackInstrument(key, presetSelect.value, true);
      delete laneOctaveOverrides[key];
      audioEngine.syncChannelStrip(key);
      onInstrumentChange();
      audioEngine.auditionNote(key, getTestAuditionMidi(key), 0.55, 0.8);
      showToast(`${key.toUpperCase()} → ${inst.name} (${formatRangeLabel(inst, true)}).`);
    });
  }

  document.getElementById('btn-sl-add-layer')?.addEventListener('click', () => {
    const t = addExtraTrack('fm-dx-ep');
    if (!t) {
      showToast('Max 6 extra layers reached.', true);
      return;
    }
    state.soundLabLane = getTrackKey(t);
    audioEngine.syncAllChannelStrips();
    onInstrumentChange();
    showToast(`Added "${t.name}" (${t.sub})!`);
  });

  document.getElementById('btn-sl-random')?.addEventListener('click', () => {
    const track = getPitchedTrackById(state.soundLabLane);
    saveSnapshot();
    const patch = generateRandomSynthPatch();
    track.synth = patch;
    const m = getTrackMixer(track);
    m.reverbSend = patch.macros.space;
    m.drive = patch.drive ?? 0;
    m.chorusSend = patch.chorus ?? 0;
    m.delaySend = patch.delaySend ?? 0;
    audioEngine.syncChannelStrip(getTrackKey(track));
    syncSoundLabUI();
    onSynthChange();
    audioEngine.auditionNote(state.soundLabLane, getTestAuditionMidi(state.soundLabLane), 0.72, 0.84);
    showToast(`🎲 Random ${ENGINE_LABELS[patch.engine ?? 'analog']} patch generated!`);
  });

  document.getElementById('btn-sl-fit-range')?.addEventListener('click', () => {
    const moved = fitTrackNotesToRange(state.soundLabLane, true);
    if (moved > 0) {
      onInstrumentChange();
      showToast(`Shifted ${moved} notes into range.`);
    }
  });

  document.getElementById('btn-sl-oct-down')?.addEventListener('click', () => {
    laneOctaveOverrides[state.soundLabLane] = Math.max(24, getMiniPianoBaseMidi(state.soundLabLane) - 12);
    renderMiniPiano();
  });
  document.getElementById('btn-sl-oct-up')?.addEventListener('click', () => {
    laneOctaveOverrides[state.soundLabLane] = Math.min(96, getMiniPianoBaseMidi(state.soundLabLane) + 12);
    renderMiniPiano();
  });

  document.getElementById('btn-reset-patch')?.addEventListener('click', () => {
    const track = getPitchedTrackById(state.soundLabLane);
    const inst = getTrackInstrument(getTrackKey(track));
    saveSnapshot();
    track.synth = clonePatch(inst.patch);
    audioEngine.syncChannelStrip(getTrackKey(track));
    syncSoundLabUI();
    onSynthChange();
    showToast(`Reset ${inst.name} tone.`);
  });

  document.querySelectorAll<HTMLButtonElement>('.eng-btn').forEach((b) =>
    b.addEventListener('click', () => {
      const track = getPitchedTrackById(state.soundLabLane);
      track.synth.engine = b.dataset.engine as SynthEngineType;
      syncSoundLabUI();
      onSynthChange();
      audioEngine.auditionNote(state.soundLabLane, getTestAuditionMidi(state.soundLabLane), 0.5, 0.8);
    })
  );

  document.querySelectorAll<HTMLButtonElement>('.wave-btn').forEach((b) =>
    b.addEventListener('click', () => {
      getPitchedTrackById(state.soundLabLane).synth.wave = b.dataset.wave as WaveformType;
      syncSoundLabUI();
      onSynthChange();
      audioEngine.auditionNote(state.soundLabLane, getTestAuditionMidi(state.soundLabLane), 0.4, 0.78);
    })
  );

  document.getElementById('btn-audition-synth')?.addEventListener('click', () => {
    audioEngine.auditionNote(state.soundLabLane, getTestAuditionMidi(state.soundLabLane), 0.72, 0.85);
  });

  const xyPad = document.getElementById('xy-pad');
  if (xyPad) {
    let dragging = false;
    const apply = (cx: number, cy: number) => {
      const r = xyPad.getBoundingClientRect();
      const xPct = Math.max(0, Math.min(100, ((cx - r.left) / r.width) * 100));
      const yPct = Math.max(0, Math.min(100, 100 - ((cy - r.top) / r.height) * 100));
      const p = getPitchedTrackById(state.soundLabLane).synth;
      p.macros.brightness = Math.round(xPct);
      p.macros.tightness = Math.round(yPct);
      p.cutoff = Math.round(200 * Math.pow(55, xPct / 100));
      p.res = +(1.0 + (xPct / 100) * 4.2).toFixed(1);
      p.att = +(0.24 - (yPct / 100) * 0.23).toFixed(3);
      p.dec = +(0.85 - (yPct / 100) * 0.68).toFixed(2);
      p.rel = +(1.0 - (yPct / 100) * 0.82).toFixed(2);
      syncSoundLabUI();
    };
    xyPad.addEventListener('mousedown', (e) => { dragging = true; apply(e.clientX, e.clientY); });
    window.addEventListener('mousemove', (e) => { if (dragging) apply(e.clientX, e.clientY); });
    window.addEventListener('mouseup', () => { if (dragging) { dragging = false; onSynthChange(); } });
  }

  document.getElementById('macro-warmth')?.addEventListener('input', (e) => {
    const v = Number((e.target as HTMLInputElement).value);
    const p = getPitchedTrackById(state.soundLabLane).synth;
    p.macros.warmth = v; p.detune = Math.round((v / 100) * 26);
    syncSoundLabUI(); onSynthChange();
  });
  document.getElementById('macro-motion')?.addEventListener('input', (e) => {
    const v = Number((e.target as HTMLInputElement).value);
    const p = getPitchedTrackById(state.soundLabLane).synth;
    p.macros.motion = v; p.lfoDepth = v; p.lfoRate = +(1.0 + (v / 100) * 6.5).toFixed(1);
    syncSoundLabUI(); onSynthChange();
  });
  document.getElementById('macro-space')?.addEventListener('input', (e) => {
    const v = Number((e.target as HTMLInputElement).value);
    const t = getPitchedTrackById(state.soundLabLane);
    t.synth.macros.space = v; getTrackMixer(t).reverbSend = v;
    audioEngine.syncChannelStrip(getTrackKey(t)); syncSoundLabUI(); onSynthChange();
  });
  document.getElementById('synth-drive')?.addEventListener('input', (e) => {
    const v = Number((e.target as HTMLInputElement).value);
    const t = getPitchedTrackById(state.soundLabLane);
    t.synth.drive = v; getTrackMixer(t).drive = v;
    audioEngine.syncChannelStrip(getTrackKey(t)); syncSoundLabUI(); onSynthChange();
  });
  document.getElementById('synth-chorus')?.addEventListener('input', (e) => {
    const v = Number((e.target as HTMLInputElement).value);
    const t = getPitchedTrackById(state.soundLabLane);
    t.synth.chorus = v; getTrackMixer(t).chorusSend = v;
    audioEngine.syncChannelStrip(getTrackKey(t)); syncSoundLabUI(); onSynthChange();
  });
  document.getElementById('macro-sidechain')?.addEventListener('input', (e) => {
    state.sidechainDepth = Number((e.target as HTMLInputElement).value);
    syncSoundLabUI(); onSynthChange();
  });

  const bindS = (id: string, fn: (p: SynthPatch, val: number) => void) => {
    document.getElementById(id)?.addEventListener('input', (e) => {
      const p = getPitchedTrackById(state.soundLabLane).synth;
      fn(p, Number((e.target as HTMLInputElement).value));
      syncDerivedMacros(p);
      syncSoundLabUI();
      onSynthChange();
    });
  };
  bindS('synth-detune', (p, v) => { p.detune = v; });
  bindS('synth-glide', (p, v) => { p.glide = v; });
  bindS('synth-cutoff', (p, v) => { p.cutoff = v; });
  bindS('synth-res', (p, v) => { p.res = v; });
  bindS('synth-fenv', (p, v) => { p.filterEnvAmt = v; });
  bindS('synth-penv', (p, v) => { p.pitchEnvAmt = v; });
  bindS('synth-att', (p, v) => { p.att = v; });
  bindS('synth-dec', (p, v) => { p.dec = v; });
  bindS('synth-sus', (p, v) => { p.sus = v; });
  bindS('synth-rel', (p, v) => { p.rel = v; });
  bindS('synth-lfo-rate', (p, v) => { p.lfoRate = v; });
  bindS('synth-lfo-depth', (p, v) => { p.lfoDepth = v; });
  bindS('synth-noise', (p, v) => { p.noiseAmount = v / 100; });

  document.getElementById('synth-filter-type')?.addEventListener('change', (e) => {
    getPitchedTrackById(state.soundLabLane).synth.filterType = (e.target as HTMLSelectElement).value as FilterMode;
    onSynthChange();
  });
  document.getElementById('synth-lfo-wave')?.addEventListener('change', (e) => {
    getPitchedTrackById(state.soundLabLane).synth.lfoWave = (e.target as HTMLSelectElement).value as WaveformType;
    onSynthChange();
  });
  document.getElementById('synth-lfo-target')?.addEventListener('change', (e) => {
    getPitchedTrackById(state.soundLabLane).synth.lfoTarget = (e.target as HTMLSelectElement).value as LfoTarget;
    onSynthChange();
  });

  // Arpeggiator bindings
  document.getElementById('arp-mode')?.addEventListener('change', (e) => {
    getTrackArp(getPitchedTrackById(state.soundLabLane)).mode = (e.target as HTMLSelectElement).value as ArpMode;
    onSynthChange();
    showToast(`Arpeggiator: ${(e.target as HTMLSelectElement).value.toUpperCase()}`);
  });
  document.getElementById('arp-rate')?.addEventListener('change', (e) => {
    getTrackArp(getPitchedTrackById(state.soundLabLane)).rate = (e.target as HTMLSelectElement).value as ArpRate;
    onSynthChange();
  });
  document.getElementById('arp-oct')?.addEventListener('change', (e) => {
    getTrackArp(getPitchedTrackById(state.soundLabLane)).octaves = Number((e.target as HTMLSelectElement).value);
    onSynthChange();
  });
  document.getElementById('arp-gate')?.addEventListener('input', (e) => {
    const v = Number((e.target as HTMLInputElement).value);
    getTrackArp(getPitchedTrackById(state.soundLabLane)).gate = v;
    const lbl = document.getElementById('val-arp-gate');
    if (lbl) lbl.textContent = `${v}%`;
    onSynthChange();
  });
}
