import { audioEngine } from '../audio/engine';
import { samplerStore } from '../audio/samplerStore';
import { DEFAULT_FM4_OPS, WAVETABLE_IDS } from '../audio/wavetables';
import { SCALES } from '../core/constants';
import { generateRandomSynthPatch } from '../core/grooves';
import {
  addUserPatch,
  deleteUserPatch,
  exportPatchBankJson,
  importPatchBankJson,
  loadUserPatches,
} from '../core/patchLibrary';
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
import { midiToName, uid } from '../core/theory';
import type {
  ArpMode,
  ArpRate,
  DrivePosition,
  FilterMode,
  FilterSlope,
  Fm4Algorithm,
  LfoDivision,
  LfoTarget,
  LfoWaveType,
  ModSource,
  ModTarget,
  NoiseColor,
  SynthEngineType,
  SynthPatch,
  VoiceMode,
  VowelType,
  WavetableId,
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
  wavetable: 'Wavetable',
  fm4: 'FM 4-Op',
  fm: 'FM Bell',
  additive: 'Additive',
  pluck: 'Pluck',
  formant: 'Formant',
  pad: 'Shimmer',
  sampler: 'Sampler',
};

const MOD_SOURCES: Array<{ id: ModSource; label: string }> = [
  { id: 'lfo1',     label: 'LFO 1' },
  { id: 'lfo2',     label: 'LFO 2' },
  { id: 'velocity', label: 'Velocity' },
  { id: 'keytrack', label: 'Keytrack' },
];

const MOD_TARGETS: Array<{ id: ModTarget; label: string }> = [
  { id: 'cutoff',  label: 'Cutoff' },
  { id: 'res',     label: 'Resonance' },
  { id: 'pitch',   label: 'Pitch' },
  { id: 'amp',     label: 'Amp' },
  { id: 'pan',     label: 'Pan' },
  { id: 'wtPos',   label: 'WT Pos' },
  { id: 'fmDepth', label: 'FM Depth' },
  { id: 'pwm',     label: 'PWM' },
  { id: 'vowel',   label: 'Vowel' },
];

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

function drawSamplerWaveform(canvas: HTMLCanvasElement, p: SynthPatch): void {
  const ctx2d = canvas.getContext('2d');
  if (!ctx2d) return;
  const w = canvas.width;
  const h = canvas.height;
  ctx2d.fillStyle = '#0F1013';
  ctx2d.fillRect(0, 0, w, h);

  const buf = samplerStore.getBuffer(p.samplerId, Boolean(p.samplerReverse));
  if (!buf) {
    ctx2d.fillStyle = '#6E727C';
    ctx2d.font = '10px monospace';
    ctx2d.textAlign = 'center';
    ctx2d.fillText('Drop or load a WAV / MP3 / OGG sample', w / 2, h / 2 + 3);
    return;
  }

  const data = buf.getChannelData(0);
  const step = Math.max(1, Math.floor(data.length / w));
  const mid = h / 2;
  ctx2d.fillStyle = '#5A9BD4';
  for (let x = 0; x < w; x++) {
    let min = 1;
    let max = -1;
    const base = x * step;
    for (let i = 0; i < step && base + i < data.length; i++) {
      const v = data[base + i];
      if (v < min) min = v;
      if (v > max) max = v;
    }
    const y1 = mid + min * (mid - 2);
    const y2 = mid + max * (mid - 2);
    ctx2d.fillRect(x, y1, 1, Math.max(1, y2 - y1));
  }

  const sx = Math.max(0, Math.min(1, p.samplerStart01 ?? 0)) * w;
  const ex = Math.max(0, Math.min(1, p.samplerEnd01 ?? 1)) * w;
  ctx2d.fillStyle = 'rgba(0,0,0,0.58)';
  ctx2d.fillRect(0, 0, sx, h);
  ctx2d.fillRect(ex, 0, w - ex, h);
  ctx2d.strokeStyle = '#E5A23A';
  ctx2d.lineWidth = 1.5;
  ctx2d.beginPath();
  ctx2d.moveTo(sx, 0); ctx2d.lineTo(sx, h);
  ctx2d.moveTo(ex, 0); ctx2d.lineTo(ex, h);
  ctx2d.stroke();
}

function renderPatchLibrary(onSynthChange: () => void): void {
  const listEl = document.getElementById('sl-patch-list');
  const countEl = document.getElementById('sl-patch-count');
  if (!listEl) return;
  const patches = loadUserPatches();
  if (countEl) countEl.textContent = `${patches.length} saved`;
  if (!patches.length) {
    listEl.innerHTML = `<span class="text-[#787C86]">No custom patches yet — tweak a sound and click <strong class="text-[#C8C3B8]">Save Patch</strong>. Saved locally and exportable as a JSON bank.</span>`;
    return;
  }
  listEl.innerHTML = patches
    .map(
      (entry) => `<div class="flex items-center gap-1 bg-[#141517] border border-[#2C2F35] rounded-[3px] pl-2 pr-1 py-0.5">
        <button type="button" data-patch-load="${entry.id}" class="text-[#E8E4DA] hover:text-[#7CC4FA] font-medium cursor-pointer" title="Load ${entry.name} (${entry.engine})">${entry.name}</button>
        <span class="font-mono-tech text-[8.5px] text-[#787C86] uppercase">${entry.engine}</span>
        <button type="button" data-patch-del="${entry.id}" class="text-[#8C8880] hover:text-[#E05A3A] px-0.5 cursor-pointer" title="Delete patch">×</button>
      </div>`
    )
    .join('');

  listEl.querySelectorAll<HTMLButtonElement>('[data-patch-load]').forEach((btn) =>
    btn.addEventListener('click', () => {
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
      syncSoundLabUI();
      onSynthChange();
      if (entry.patch.engine === 'sampler' && !samplerStore.hasSample(entry.patch.samplerId)) {
        showToast(`Loaded "${entry.name}" metadata — re-upload audio file "${entry.patch.samplerName || 'sample'}" to hear it.`);
      } else {
        audioEngine.auditionNote(state.soundLabLane, getTestAuditionMidi(state.soundLabLane), 0.55, 0.82);
        showToast(`Loaded patch "${entry.name}"!`);
      }
    })
  );

  listEl.querySelectorAll<HTMLButtonElement>('[data-patch-del]').forEach((btn) =>
    btn.addEventListener('click', () => {
      deleteUserPatch(btn.dataset.patchDel!);
      renderPatchLibrary(onSynthChange);
      showToast('Deleted patch.');
    })
  );
}

function renderEngineParams(p: SynthPatch, onSynthChange: () => void): void {
  const box = document.getElementById('sl-engine-params');
  if (!box) return;
  const eng = p.engine ?? 'analog';
  const badge = document.getElementById('sl-engine-badge');
  if (badge) badge.textContent = ENGINE_LABELS[eng] ?? eng;

  if (eng === 'wavetable') {
    const tbl = p.wtTable ?? 'vocal';
    const pos = Math.round((p.wtPosition ?? 0.35) * 100);
    const uni = p.unisonVoices ?? 2;
    const spread = Math.round(p.unisonSpread ?? 45);
    box.innerHTML = `
      <div class="flex items-center gap-1.5 text-[9.5px]">
        <span class="text-[#A6A196]">Table</span>
        <select id="sl-wt-table" class="hw-select py-0.5 text-[9.5px] flex-1">
          ${WAVETABLE_IDS.map((w) => `<option value="${w.id}"${w.id === tbl ? ' selected' : ''}>${w.label}</option>`).join('')}
        </select>
      </div>
      <div class="grid grid-cols-3 gap-1.5 text-[9px]">
        <label><div class="flex justify-between"><span>Pos</span><span id="val-wt-pos" class="font-mono-tech">${pos}%</span></div>
          <input id="sl-wt-pos" type="range" min="0" max="100" value="${pos}" class="hw-slider w-full" /></label>
        <label><div class="flex justify-between"><span>Unison</span><span id="val-wt-uni" class="font-mono-tech">${uni}v</span></div>
          <input id="sl-wt-uni" type="range" min="1" max="5" step="1" value="${uni}" class="hw-slider w-full" /></label>
        <label><div class="flex justify-between"><span>Spread</span><span id="val-wt-spr" class="font-mono-tech">${spread}%</span></div>
          <input id="sl-wt-spr" type="range" min="0" max="100" value="${spread}" class="hw-slider w-full" /></label>
      </div>`;
    box.querySelector('#sl-wt-table')?.addEventListener('change', (e) => {
      p.wtTable = (e.target as HTMLSelectElement).value as WavetableId;
      onSynthChange();
    });
    box.querySelector('#sl-wt-pos')?.addEventListener('input', (e) => {
      const v = Number((e.target as HTMLInputElement).value);
      p.wtPosition = v / 100;
      const l = box.querySelector('#val-wt-pos'); if (l) l.textContent = `${v}%`;
      onSynthChange();
    });
    box.querySelector('#sl-wt-uni')?.addEventListener('input', (e) => {
      p.unisonVoices = Number((e.target as HTMLInputElement).value);
      const l = box.querySelector('#val-wt-uni'); if (l) l.textContent = `${p.unisonVoices}v`;
      onSynthChange();
    });
    box.querySelector('#sl-wt-spr')?.addEventListener('input', (e) => {
      const v = Number((e.target as HTMLInputElement).value);
      p.unisonSpread = v;
      const l = box.querySelector('#val-wt-spr'); if (l) l.textContent = `${v}%`;
      onSynthChange();
    });
  } else if (eng === 'fm4') {
    if (!p.fm4Ops) p.fm4Ops = DEFAULT_FM4_OPS.map((o) => ({ ...o })) as SynthPatch['fm4Ops'];
    const ops = p.fm4Ops!;
    const alg = p.fm4Algorithm ?? 'serial';
    const fb = Math.round((p.fm4Feedback ?? 0) * 100);
    box.innerHTML = `
      <div class="flex items-center gap-1.5 text-[9px]">
        <select id="sl-fm4-alg" class="hw-select py-0 text-[9px]">
          <option value="serial"${alg === 'serial' ? ' selected' : ''}>4→3→2→1</option>
          <option value="stack2x2"${alg === 'stack2x2' ? ' selected' : ''}>(4→3)+(2→1)</option>
          <option value="branched"${alg === 'branched' ? ' selected' : ''}>(4+3+2)→1</option>
          <option value="parallel"${alg === 'parallel' ? ' selected' : ''}>4+3+2+1</option>
        </select>
        <span class="text-[#A6A196]">FB <span id="val-fm4-fb" class="font-mono-tech">${fb}%</span></span>
        <input id="sl-fm4-fb" type="range" min="0" max="100" value="${fb}" class="hw-slider flex-1" />
      </div>
      <div class="grid grid-cols-4 gap-1 text-[8.5px]">
        ${ops.map((op, i) => `
          <div class="bg-[#0F1013] border border-[#252830] rounded p-1 flex flex-col gap-0.5">
            <span class="font-mono-tech text-[#E5A23A] font-semibold">OP${i + 1}</span>
            <label>R ${op.ratio}x<input data-op="${i}" data-f="ratio" type="range" min="0.5" max="8" step="0.5" value="${op.ratio}" class="hw-slider w-full"/></label>
            <label>L ${Math.round(op.level * 100)}<input data-op="${i}" data-f="level" type="range" min="0" max="1" step="0.05" value="${op.level}" class="hw-slider w-full"/></label>
            <label>D ${op.decay.toFixed(1)}s<input data-op="${i}" data-f="decay" type="range" min="0.05" max="2" step="0.05" value="${op.decay}" class="hw-slider w-full"/></label>
          </div>`).join('')}
      </div>`;
    box.querySelector('#sl-fm4-alg')?.addEventListener('change', (e) => {
      p.fm4Algorithm = (e.target as HTMLSelectElement).value as Fm4Algorithm;
      onSynthChange();
    });
    box.querySelector('#sl-fm4-fb')?.addEventListener('input', (e) => {
      const v = Number((e.target as HTMLInputElement).value);
      p.fm4Feedback = v / 100;
      const l = box.querySelector('#val-fm4-fb'); if (l) l.textContent = `${v}%`;
      onSynthChange();
    });
    box.querySelectorAll<HTMLInputElement>('[data-op]').forEach((inp) =>
      inp.addEventListener('input', () => {
        const idx = Number(inp.dataset.op);
        const f = inp.dataset.f as 'ratio' | 'level' | 'decay';
        ops[idx][f] = Number(inp.value);
        renderEngineParams(p, onSynthChange);
        onSynthChange();
      })
    );
  } else if (eng === 'fm') {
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
      const l = box.querySelector('#val-fm-ratio'); if (l) l.textContent = `${p.fmRatio}x`;
      onSynthChange();
    });
    box.querySelector('#sl-fm-depth')?.addEventListener('input', (e) => {
      p.fmDepth = Number((e.target as HTMLInputElement).value);
      const l = box.querySelector('#val-fm-depth'); if (l) l.textContent = `${Math.round(p.fmDepth)}`;
      onSynthChange();
    });
    box.querySelector('#sl-fm-dec')?.addEventListener('input', (e) => {
      p.fmDecay = Number((e.target as HTMLInputElement).value);
      const l = box.querySelector('#val-fm-dec'); if (l) l.textContent = `${p.fmDecay.toFixed(2)}s`;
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
    box.innerHTML = `<div><div class="flex justify-between text-[9.5px]"><span>String Damping</span><span id="val-pluck-damp" class="font-mono-tech">${Math.round(damp * 100)}%</span></div>
      <input id="sl-pluck-damp" type="range" min="0" max="1" step="0.02" value="${damp}" class="hw-slider w-full" /></div>`;
    box.querySelector('#sl-pluck-damp')?.addEventListener('input', (e) => {
      p.pluckDamping = Number((e.target as HTMLInputElement).value);
      const l = box.querySelector('#val-pluck-damp'); if (l) l.textContent = `${Math.round(p.pluckDamping * 100)}%`;
      onSynthChange();
    });
  } else if (eng === 'formant') {
    const cur = p.formantVowel ?? 'a';
    const morph = Math.round(p.vowelMorph ?? (['a', 'e', 'i', 'o', 'u'].indexOf(cur) * 25));
    const vowels: VowelType[] = ['a', 'e', 'i', 'o', 'u'];
    box.innerHTML = `
      <div class="flex items-center gap-1"><span class="text-[9px] text-[#A6A196]">Vowel:</span>
        ${vowels.map((v) => `<button type="button" data-vowel="${v}" class="hw-btn py-0 px-1.5 text-[9.5px] uppercase${cur === v ? ' active' : ''}">${v}</button>`).join('')}
      </div>
      <div><div class="flex justify-between text-[9px]"><span>Morph (A→E→I→O→U)</span><span id="val-vmorph" class="font-mono-tech">${morph}%</span></div>
        <input id="sl-vmorph" type="range" min="0" max="100" value="${morph}" class="hw-slider w-full" /></div>`;
    box.querySelectorAll<HTMLButtonElement>('[data-vowel]').forEach((b) =>
      b.addEventListener('click', () => {
        p.formantVowel = b.dataset.vowel as VowelType;
        p.vowelMorph = undefined;
        renderEngineParams(p, onSynthChange);
        onSynthChange();
        audioEngine.auditionNote(state.soundLabLane, getTestAuditionMidi(state.soundLabLane), 0.55, 0.82);
      })
    );
    box.querySelector('#sl-vmorph')?.addEventListener('input', (e) => {
      const v = Number((e.target as HTMLInputElement).value);
      p.vowelMorph = v;
      const l = box.querySelector('#val-vmorph'); if (l) l.textContent = `${v}%`;
      onSynthChange();
    });
  } else if (eng === 'pad') {
    const w2 = p.wave2 ?? 'triangle';
    const spread = Math.round(p.unisonSpread ?? 65);
    box.innerHTML = `
      <div class="grid grid-cols-2 gap-1.5 text-[9px]">
        <label class="flex items-center justify-between gap-1"><span class="text-[#A6A196]">Layer</span>
          <select id="sl-pad-w2" class="hw-select py-0 text-[9px]">
            <option value="sine"${w2 === 'sine' ? ' selected' : ''}>Sine</option>
            <option value="triangle"${w2 === 'triangle' ? ' selected' : ''}>Tri</option>
            <option value="sawtooth"${w2 === 'sawtooth' ? ' selected' : ''}>Saw</option>
            <option value="square"${w2 === 'square' ? ' selected' : ''}>Square</option>
          </select>
        </label>
        <label><div class="flex justify-between"><span>Spread</span><span id="val-pad-spr" class="font-mono-tech">${spread}%</span></div>
          <input id="sl-pad-spr" type="range" min="0" max="100" value="${spread}" class="hw-slider w-full" /></label>
      </div>`;
    box.querySelector('#sl-pad-w2')?.addEventListener('change', (e) => {
      p.wave2 = (e.target as HTMLSelectElement).value as WaveformType;
      onSynthChange();
    });
    box.querySelector('#sl-pad-spr')?.addEventListener('input', (e) => {
      const v = Number((e.target as HTMLInputElement).value);
      p.unisonSpread = v;
      const l = box.querySelector('#val-pad-spr'); if (l) l.textContent = `${v}%`;
      onSynthChange();
    });
  } else if (eng === 'sampler') {
    const hasBuf = samplerStore.hasSample(p.samplerId);
    const loadedName = p.samplerName || samplerStore.getName(p.samplerId) || 'No sample loaded';
    const rootMidi = p.samplerRootMidi ?? 60;
    const startPct = Math.round((p.samplerStart01 ?? 0) * 100);
    const endPct = Math.round((p.samplerEnd01 ?? 1) * 100);
    const preferFlats = (SCALES[state.keyMode] ?? SCALES['C Major']).preferFlats;
    const rootLabel = midiToName(rootMidi, preferFlats);

    box.innerHTML = `
      <div id="sl-sampler-drop" class="flex items-center justify-between gap-1.5 bg-[#101114] border border-dashed border-[#3B3F47] rounded-[3px] px-2 py-1 text-[9px]">
        <span class="truncate text-[#C8C3B8]" title="${loadedName}">${hasBuf ? `♪ ${loadedName}` : loadedName}</span>
        <label class="hw-btn py-0 px-2 text-[9px] shrink-0 cursor-pointer">
          Load Audio
          <input id="sl-sampler-file" type="file" accept="audio/*,.wav,.mp3,.ogg,.m4a" class="hidden" />
        </label>
      </div>
      <canvas id="sl-sampler-canvas" width="280" height="44" class="w-full h-[44px] rounded-[2px] border border-[#252830] block"></canvas>
      <div class="grid grid-cols-3 gap-1.5 text-[9px]">
        <label><div class="flex justify-between"><span>Root</span><span id="val-smp-root" class="font-mono-tech">${rootLabel}</span></div>
          <input id="sl-smp-root" type="range" min="24" max="96" step="1" value="${rootMidi}" class="hw-slider w-full" /></label>
        <label><div class="flex justify-between"><span>Start</span><span id="val-smp-start" class="font-mono-tech">${startPct}%</span></div>
          <input id="sl-smp-start" type="range" min="0" max="95" value="${startPct}" class="hw-slider w-full" /></label>
        <label><div class="flex justify-between"><span>End</span><span id="val-smp-end" class="font-mono-tech">${endPct}%</span></div>
          <input id="sl-smp-end" type="range" min="5" max="100" value="${endPct}" class="hw-slider w-full" /></label>
      </div>
      <div class="flex gap-1.5">
        <button id="btn-smp-loop" type="button" class="hw-btn py-0.5 px-2 text-[9px] flex-1${p.samplerLoop ? ' active' : ''}">Loop: ${p.samplerLoop ? 'ON' : 'OFF'}</button>
        <button id="btn-smp-rev" type="button" class="hw-btn py-0.5 px-2 text-[9px] flex-1${p.samplerReverse ? ' active' : ''}">Reverse: ${p.samplerReverse ? 'ON' : 'OFF'}</button>
      </div>`;

    const canvas = box.querySelector('#sl-sampler-canvas') as HTMLCanvasElement | null;
    if (canvas) drawSamplerWaveform(canvas, p);

    const handleFile = async (file: File) => {
      try {
        audioEngine.ensureInit();
        const ctx = audioEngine.audioContext;
        if (!ctx) { showToast('Audio engine unavailable.', true); return; }
        if (!p.samplerId) p.samplerId = `smp-${uid()}`;
        const info = await samplerStore.loadFile(p.samplerId, file, ctx);
        p.samplerName = info.name;
        p.samplerStart01 = 0;
        p.samplerEnd01 = 1;
        renderEngineParams(p, onSynthChange);
        onSynthChange();
        audioEngine.auditionNote(state.soundLabLane, rootMidi, 0.7, 0.85);
        showToast(`Loaded "${info.name}" (${info.duration.toFixed(2)}s)!`);
      } catch (err) {
        showToast(err instanceof Error ? err.message : 'Failed to decode audio file.', true);
      }
    };

    box.querySelector('#sl-sampler-file')?.addEventListener('change', (e) => {
      const f = (e.target as HTMLInputElement).files?.[0];
      if (f) void handleFile(f);
    });

    const dropEl = box.querySelector('#sl-sampler-drop') as HTMLElement | null;
    dropEl?.addEventListener('dragover', (e) => { e.preventDefault(); dropEl.classList.add('border-[#5A9BD4]'); });
    dropEl?.addEventListener('dragleave', () => dropEl.classList.remove('border-[#5A9BD4]'));
    dropEl?.addEventListener('drop', (e) => {
      e.preventDefault();
      dropEl.classList.remove('border-[#5A9BD4]');
      const f = e.dataTransfer?.files?.[0];
      if (f) void handleFile(f);
    });

    box.querySelector('#sl-smp-root')?.addEventListener('input', (e) => {
      const v = Number((e.target as HTMLInputElement).value);
      p.samplerRootMidi = v;
      const lbl = box.querySelector('#val-smp-root');
      if (lbl) lbl.textContent = midiToName(v, preferFlats);
      onSynthChange();
    });
    box.querySelector('#sl-smp-start')?.addEventListener('input', (e) => {
      const inp = e.target as HTMLInputElement;
      const v = Math.max(0, Math.min(Math.round((p.samplerEnd01 ?? 1) * 100) - 2, Number(inp.value)));
      inp.value = String(v);
      p.samplerStart01 = v / 100;
      const lbl = box.querySelector('#val-smp-start');
      if (lbl) lbl.textContent = `${v}%`;
      if (canvas) drawSamplerWaveform(canvas, p);
      onSynthChange();
    });
    box.querySelector('#sl-smp-end')?.addEventListener('input', (e) => {
      const inp = e.target as HTMLInputElement;
      const v = Math.min(100, Math.max(Math.round((p.samplerStart01 ?? 0) * 100) + 2, Number(inp.value)));
      inp.value = String(v);
      p.samplerEnd01 = v / 100;
      const lbl = box.querySelector('#val-smp-end');
      if (lbl) lbl.textContent = `${v}%`;
      if (canvas) drawSamplerWaveform(canvas, p);
      onSynthChange();
    });
    box.querySelector('#btn-smp-loop')?.addEventListener('click', () => {
      p.samplerLoop = !p.samplerLoop;
      renderEngineParams(p, onSynthChange);
      onSynthChange();
    });
    box.querySelector('#btn-smp-rev')?.addEventListener('click', () => {
      p.samplerReverse = !p.samplerReverse;
      renderEngineParams(p, onSynthChange);
      onSynthChange();
    });
  } else {
    const uni = p.unisonVoices ?? 2;
    const spread = Math.round(p.unisonSpread ?? 0);
    const pw = Math.round((p.pulseWidth ?? 0.5) * 100);
    const sub = Math.round((p.subMix ?? 0) * 100);
    const o2s = p.o2Semitones ?? 0;
    box.innerHTML = `
      <div class="grid grid-cols-3 gap-1.5 text-[9px]">
        <label><div class="flex justify-between"><span>Unison</span><span id="val-uni" class="font-mono-tech">${uni}v</span></div>
          <input id="sl-uni" type="range" min="1" max="5" step="1" value="${uni}" class="hw-slider w-full" /></label>
        <label><div class="flex justify-between"><span>Spread</span><span id="val-spr" class="font-mono-tech">${spread}%</span></div>
          <input id="sl-spr" type="range" min="0" max="100" value="${spread}" class="hw-slider w-full" /></label>
        <label><div class="flex justify-between"><span>PWM</span><span id="val-pw" class="font-mono-tech">${pw}%</span></div>
          <input id="sl-pw" type="range" min="5" max="95" value="${pw}" class="hw-slider w-full" /></label>
      </div>
      <div class="grid grid-cols-2 gap-1.5 text-[9px]">
        <label><div class="flex justify-between"><span>O2 Pitch</span><span id="val-o2s" class="font-mono-tech">${o2s > 0 ? '+' : ''}${o2s}st</span></div>
          <input id="sl-o2s" type="range" min="-12" max="12" step="1" value="${o2s}" class="hw-slider w-full" /></label>
        <label><div class="flex justify-between"><span>Sub Osc</span><span id="val-sub" class="font-mono-tech">${sub}%</span></div>
          <input id="sl-sub" type="range" min="0" max="100" step="2" value="${sub}" class="hw-slider w-full" /></label>
      </div>`;
    box.querySelector('#sl-uni')?.addEventListener('input', (e) => {
      p.unisonVoices = Number((e.target as HTMLInputElement).value);
      const l = box.querySelector('#val-uni'); if (l) l.textContent = `${p.unisonVoices}v`;
      onSynthChange();
    });
    box.querySelector('#sl-spr')?.addEventListener('input', (e) => {
      const v = Number((e.target as HTMLInputElement).value);
      p.unisonSpread = v;
      const l = box.querySelector('#val-spr'); if (l) l.textContent = `${v}%`;
      onSynthChange();
    });
    box.querySelector('#sl-pw')?.addEventListener('input', (e) => {
      const v = Number((e.target as HTMLInputElement).value);
      p.pulseWidth = v / 100;
      const l = box.querySelector('#val-pw'); if (l) l.textContent = `${v}%`;
      onSynthChange();
    });
    box.querySelector('#sl-o2s')?.addEventListener('input', (e) => {
      p.o2Semitones = Number((e.target as HTMLInputElement).value);
      const l = box.querySelector('#val-o2s'); if (l) l.textContent = `${p.o2Semitones > 0 ? '+' : ''}${p.o2Semitones}st`;
      onSynthChange();
    });
    box.querySelector('#sl-sub')?.addEventListener('input', (e) => {
      const v = Number((e.target as HTMLInputElement).value);
      p.subMix = v / 100;
      const l = box.querySelector('#val-sub'); if (l) l.textContent = `${v}%`;
      onSynthChange();
    });
  }
}

function renderModMatrix(p: SynthPatch, onSynthChange: () => void): void {
  const el = document.getElementById('sl-mod-matrix');
  if (!el) return;
  const routes = p.modMatrix ?? [];
  if (!routes.length) {
    el.innerHTML = `<div class="text-[9.5px] text-[#787C86]">No routes yet — click <strong class="text-[#C8C3B8]">+ Route</strong> to patch LFOs, Velocity, or Keytrack to any target.</div>`;
    return;
  }
  el.innerHTML = routes
    .map((r, i) => `
      <div class="grid grid-cols-[84px_14px_86px_1fr_34px_20px] gap-1 items-center">
        <select data-mod-src="${i}" class="hw-select py-0 text-[9px]">
          ${MOD_SOURCES.map((s) => `<option value="${s.id}"${s.id === r.source ? ' selected' : ''}>${s.label}</option>`).join('')}
        </select>
        <span class="text-center text-[#7CC4FA]">→</span>
        <select data-mod-tgt="${i}" class="hw-select py-0 text-[9px]">
          ${MOD_TARGETS.map((t) => `<option value="${t.id}"${t.id === r.target ? ' selected' : ''}>${t.label}</option>`).join('')}
        </select>
        <input data-mod-amt="${i}" type="range" min="-100" max="100" value="${r.amount}" class="hw-slider w-full" />
        <span class="font-mono-tech text-[9px] text-right">${r.amount > 0 ? '+' : ''}${r.amount}</span>
        <button data-mod-del="${i}" type="button" class="text-[#A6A196] hover:text-white cursor-pointer">×</button>
      </div>`)
    .join('');

  el.querySelectorAll<HTMLSelectElement>('[data-mod-src]').forEach((s) =>
    s.addEventListener('change', () => {
      routes[Number(s.dataset.modSrc)].source = s.value as ModSource;
      onSynthChange();
    })
  );
  el.querySelectorAll<HTMLSelectElement>('[data-mod-tgt]').forEach((s) =>
    s.addEventListener('change', () => {
      routes[Number(s.dataset.modTgt)].target = s.value as ModTarget;
      onSynthChange();
    })
  );
  el.querySelectorAll<HTMLInputElement>('[data-mod-amt]').forEach((inp) =>
    inp.addEventListener('input', () => {
      const idx = Number(inp.dataset.modAmt);
      routes[idx].amount = Number(inp.value);
      const lbl = inp.nextElementSibling;
      if (lbl) lbl.textContent = `${routes[idx].amount > 0 ? '+' : ''}${routes[idx].amount}`;
      onSynthChange();
    })
  );
  el.querySelectorAll<HTMLButtonElement>('[data-mod-del]').forEach((b) =>
    b.addEventListener('click', () => {
      routes.splice(Number(b.dataset.modDel), 1);
      renderModMatrix(p, onSynthChange);
      onSynthChange();
    })
  );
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
    if (inst.transpositionLabel) { transEl.textContent = inst.transpositionLabel; transEl.classList.remove('hidden'); }
    else transEl.classList.add('hidden');
  }
  if (descEl) descEl.textContent = inst.description;

  const fullStr = formatRangeLabel(inst, preferFlats);
  const sweetStr = formatSweetSpotLabel(inst, preferFlats);
  if (rangeTextEl) {
    rangeTextEl.innerHTML =
      `<span class="text-[#7CC4FA]">Range: ${fullStr}</span><span class="mx-1 opacity-40">·</span><span class="text-[#6FD1AE]">Sweet: ${sweetStr}</span>` +
      (outNotes.length ? `<span class="ml-1 text-[#E05A3A] font-semibold">(${outNotes.length} out)</span>` : '');
  }
  if (fitBtn) { fitBtn.classList.toggle('hidden', outNotes.length === 0); fitBtn.textContent = `Fit ${outNotes.length}`; }
  if (barEl) {
    const MIN_BAR = 21, SPAN = 108 - MIN_BAR;
    const pct = (m: number) => Math.max(0, Math.min(100, ((m - MIN_BAR) / SPAN) * 100));
    const ticks = [24, 36, 48, 60, 72, 84, 96, 108].map((m) => `<div class="range-bar-oct" style="left:${pct(m).toFixed(2)}%"><span class="range-bar-oct-lbl">C${m / 12 - 1}</span></div>`).join('');
    const pL = pct(inst.range.minMidi), pW = Math.max(1.2, pct(inst.range.maxMidi) - pL);
    const sL = pct(inst.range.sweetMinMidi), sW = Math.max(1, pct(inst.range.sweetMaxMidi) - sL);
    const dots = [...new Set(track.notes.map((n) => n.pitchMidi))].map((m) => `<div class="range-bar-note ${isMidiInRange(m, inst.range) ? 'in-range' : 'out-range'}" style="left:${pct(m).toFixed(2)}%" title="${midiToName(m, preferFlats)}"></div>`).join('');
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
  document.querySelectorAll<HTMLButtonElement>('.wave-btn').forEach((b) => b.classList.toggle('active', b.dataset.wave === p.wave));
  const eng = p.engine ?? 'analog';
  document.querySelectorAll<HTMLButtonElement>('.eng-btn').forEach((b) => b.classList.toggle('active', b.dataset.engine === eng));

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
  setR('synth-wavefold', p.wavefold ?? 0, 'val-wavefold', `${Math.round(p.wavefold ?? 0)}%`);
  setR('synth-ringmod', p.ringModMix ?? 0, 'val-ringmod', `${Math.round(p.ringModMix ?? 0)}%`);
  setR('synth-rmratio', p.ringModRatio ?? 2, 'val-rmratio', `${(p.ringModRatio ?? 2).toFixed(1)}x`);
  setR('synth-velsens', p.velSens ?? 85, 'val-velsens', `${Math.round(p.velSens ?? 85)}%`);

  setR('synth-cutoff', p.cutoff, 'val-cutoff', `${Math.round(p.cutoff)} Hz`);
  setR('synth-res', p.res, 'val-res', Number(p.res).toFixed(1));
  setR('synth-fenv', p.filterEnvAmt ?? 0, 'val-fenv', `${(p.filterEnvAmt ?? 0) > 0 ? '+' : ''}${(p.filterEnvAmt ?? 0).toFixed(1)}`);
  setR('synth-fenv-dec', p.filterEnvDec ?? p.dec, 'val-fenv-dec', `${(p.filterEnvDec ?? p.dec).toFixed(2)}s`);
  setR('synth-penv', p.pitchEnvAmt ?? 0, 'val-penv', `${p.pitchEnvAmt ?? 0}st`);
  setR('synth-penv-dec', p.pitchEnvDec ?? 0.05, 'val-penv-dec', `${(p.pitchEnvDec ?? 0.05).toFixed(2)}s`);

  setR('synth-att', p.att, 'val-att', `${Number(p.att).toFixed(2)}s`);
  setR('synth-dec', p.dec, 'val-dec', `${Number(p.dec).toFixed(2)}s`);
  setR('synth-sus', p.sus, 'val-sus', Number(p.sus).toFixed(2));
  setR('synth-rel', p.rel, 'val-rel', `${Number(p.rel).toFixed(2)}s`);

  setR('synth-lfo-rate', p.lfoRate, 'val-lfo-rate', p.lfoSync ? (p.lfoDivision ?? '1/4') : `${Number(p.lfoRate).toFixed(1)}Hz`);
  setR('synth-lfo-depth', p.lfoDepth, 'val-lfo-depth', `${Math.round(p.lfoDepth)}%`);
  setR('synth-lfo2-rate', p.lfo2Rate ?? 1.5, 'val-lfo2-rate', p.lfo2Sync ? (p.lfo2Division ?? '1/4') : `${(p.lfo2Rate ?? 1.5).toFixed(1)}Hz`);
  setR('synth-lfo2-depth', p.lfo2Depth ?? 0, 'val-lfo2-depth', `${Math.round(p.lfo2Depth ?? 0)}%`);
  setR('synth-noise', Math.round((p.noiseAmount ?? 0) * 100), 'val-noise', `${Math.round((p.noiseAmount ?? 0) * 100)}%`);
  setR('arp-gate', arp.gate, 'val-arp-gate', `${arp.gate}%`);

  const setSel = (id: string, val: string) => { const el = document.getElementById(id) as HTMLSelectElement | null; if (el) el.value = val; };
  setSel('synth-voice-mode', p.voiceMode ?? 'poly');
  setSel('synth-filter-type', p.filterType ?? 'lowpass');
  setSel('synth-filter-slope', String(p.filterSlope ?? 12));
  setSel('synth-drive-pos', p.drivePosition ?? 'post');
  setSel('synth-lfo-wave', p.lfoWave || 'sine');
  setSel('synth-lfo-target', p.lfoTarget);
  setSel('synth-lfo-div', p.lfoDivision ?? '1/4');
  setSel('synth-lfo2-wave', p.lfo2Wave ?? 'sine');
  setSel('synth-lfo2-div', p.lfo2Division ?? '1/4');
  setSel('synth-noise-color', p.noiseColor ?? 'white');
  setSel('arp-mode', arp.mode);
  setSel('arp-rate', arp.rate);
  setSel('arp-oct', String(arp.octaves));

  document.getElementById('btn-lfo1-sync')?.classList.toggle('active', Boolean(p.lfoSync));
  document.getElementById('synth-lfo-div')?.classList.toggle('hidden', !p.lfoSync);
  document.getElementById('btn-lfo2-sync')?.classList.toggle('active', Boolean(p.lfo2Sync));

  const ncBtn = document.getElementById('btn-noise-cont');
  if (ncBtn) {
    ncBtn.classList.toggle('active', Boolean(p.noiseContinuous));
    ncBtn.textContent = p.noiseContinuous ? 'Cont.' : 'Burst';
  }

  renderEngineParams(p, cachedSynthChange);
  renderModMatrix(p, cachedSynthChange);
  renderPatchLibrary(cachedSynthChange);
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
    if (!t) { showToast('Max 6 extra layers reached.', true); return; }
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
    if (moved > 0) { onInstrumentChange(); showToast(`Shifted ${moved} notes into range.`); }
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
      const next = b.dataset.engine as SynthEngineType;
      track.synth.engine = next;
      if (next === 'wavetable' && !track.synth.wtTable) { track.synth.wtTable = 'vocal'; track.synth.wtPosition = 0.35; }
      if (next === 'fm4' && !track.synth.fm4Ops) {
        track.synth.fm4Algorithm = 'serial';
        track.synth.fm4Feedback = 0.15;
        track.synth.fm4Ops = DEFAULT_FM4_OPS.map((o) => ({ ...o })) as SynthPatch['fm4Ops'];
      }
      syncSoundLabUI();
      onSynthChange();
      audioEngine.auditionNote(state.soundLabLane, getTestAuditionMidi(state.soundLabLane), 0.55, 0.8);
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
  bindS('synth-wavefold', (p, v) => { p.wavefold = v; });
  bindS('synth-ringmod', (p, v) => { p.ringModMix = v; });
  bindS('synth-rmratio', (p, v) => { p.ringModRatio = v; });
  bindS('synth-velsens', (p, v) => { p.velSens = v; });
  bindS('synth-cutoff', (p, v) => { p.cutoff = v; });
  bindS('synth-res', (p, v) => { p.res = v; });
  bindS('synth-fenv', (p, v) => { p.filterEnvAmt = v; });
  bindS('synth-fenv-dec', (p, v) => { p.filterEnvDec = v; });
  bindS('synth-penv', (p, v) => { p.pitchEnvAmt = v; });
  bindS('synth-penv-dec', (p, v) => { p.pitchEnvDec = v; });
  bindS('synth-att', (p, v) => { p.att = v; });
  bindS('synth-dec', (p, v) => { p.dec = v; });
  bindS('synth-sus', (p, v) => { p.sus = v; });
  bindS('synth-rel', (p, v) => { p.rel = v; });
  bindS('synth-lfo-rate', (p, v) => { p.lfoRate = v; });
  bindS('synth-lfo-depth', (p, v) => { p.lfoDepth = v; });
  bindS('synth-lfo2-rate', (p, v) => { p.lfo2Rate = v; });
  bindS('synth-lfo2-depth', (p, v) => { p.lfo2Depth = v; });
  bindS('synth-noise', (p, v) => { p.noiseAmount = v / 100; });

  document.getElementById('synth-voice-mode')?.addEventListener('change', (e) => {
    getPitchedTrackById(state.soundLabLane).synth.voiceMode = (e.target as HTMLSelectElement).value as VoiceMode;
    onSynthChange();
  });
  document.getElementById('synth-filter-type')?.addEventListener('change', (e) => {
    getPitchedTrackById(state.soundLabLane).synth.filterType = (e.target as HTMLSelectElement).value as FilterMode;
    onSynthChange();
  });
  document.getElementById('synth-filter-slope')?.addEventListener('change', (e) => {
    getPitchedTrackById(state.soundLabLane).synth.filterSlope = Number((e.target as HTMLSelectElement).value) as FilterSlope;
    onSynthChange();
  });
  document.getElementById('synth-drive-pos')?.addEventListener('change', (e) => {
    getPitchedTrackById(state.soundLabLane).synth.drivePosition = (e.target as HTMLSelectElement).value as DrivePosition;
    onSynthChange();
  });
  document.getElementById('synth-lfo-wave')?.addEventListener('change', (e) => {
    getPitchedTrackById(state.soundLabLane).synth.lfoWave = (e.target as HTMLSelectElement).value as LfoWaveType;
    onSynthChange();
  });
  document.getElementById('synth-lfo-target')?.addEventListener('change', (e) => {
    getPitchedTrackById(state.soundLabLane).synth.lfoTarget = (e.target as HTMLSelectElement).value as LfoTarget;
    onSynthChange();
  });
  document.getElementById('synth-lfo-div')?.addEventListener('change', (e) => {
    getPitchedTrackById(state.soundLabLane).synth.lfoDivision = (e.target as HTMLSelectElement).value as LfoDivision;
    syncSoundLabUI(); onSynthChange();
  });
  document.getElementById('btn-lfo1-sync')?.addEventListener('click', () => {
    const p = getPitchedTrackById(state.soundLabLane).synth;
    p.lfoSync = !p.lfoSync;
    syncSoundLabUI(); onSynthChange();
  });
  document.getElementById('synth-lfo2-wave')?.addEventListener('change', (e) => {
    getPitchedTrackById(state.soundLabLane).synth.lfo2Wave = (e.target as HTMLSelectElement).value as LfoWaveType;
    onSynthChange();
  });
  document.getElementById('synth-lfo2-div')?.addEventListener('change', (e) => {
    getPitchedTrackById(state.soundLabLane).synth.lfo2Division = (e.target as HTMLSelectElement).value as LfoDivision;
    syncSoundLabUI(); onSynthChange();
  });
  document.getElementById('btn-lfo2-sync')?.addEventListener('click', () => {
    const p = getPitchedTrackById(state.soundLabLane).synth;
    p.lfo2Sync = !p.lfo2Sync;
    syncSoundLabUI(); onSynthChange();
  });
  document.getElementById('synth-noise-color')?.addEventListener('change', (e) => {
    getPitchedTrackById(state.soundLabLane).synth.noiseColor = (e.target as HTMLSelectElement).value as NoiseColor;
    onSynthChange();
  });
  document.getElementById('btn-noise-cont')?.addEventListener('click', () => {
    const p = getPitchedTrackById(state.soundLabLane).synth;
    p.noiseContinuous = !p.noiseContinuous;
    syncSoundLabUI(); onSynthChange();
  });

  // Mod Matrix add route
  document.getElementById('btn-mod-add')?.addEventListener('click', () => {
    const p = getPitchedTrackById(state.soundLabLane).synth;
    if (!p.modMatrix) p.modMatrix = [];
    if (p.modMatrix.length >= 4) { showToast('Max 4 mod routes per track.', true); return; }
    p.modMatrix.push({ source: 'lfo2', target: 'cutoff', amount: 35 });
    renderModMatrix(p, onSynthChange);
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

  // User Patch Library bindings
  document.getElementById('btn-patch-save')?.addEventListener('click', () => {
    const nameInp = document.getElementById('sl-patch-name') as HTMLInputElement | null;
    const track = getPitchedTrackById(state.soundLabLane);
    const saved = addUserPatch(nameInp?.value || `${track.name} Patch`, track.synth);
    if (nameInp) nameInp.value = '';
    renderPatchLibrary(onSynthChange);
    showToast(`Saved "${saved.name}" to User Patch Library!`);
  });
  document.getElementById('btn-patch-export')?.addEventListener('click', () => {
    const patches = loadUserPatches();
    if (!patches.length) { showToast('Save at least one patch before exporting.', true); return; }
    const blob = new Blob([exportPatchBankJson(patches)], { type: 'application/json' });
    const a = document.createElement('a');
    const url = URL.createObjectURL(blob);
    a.href = url;
    a.download = 'cadencelab-patch-bank.json';
    a.click();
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
    } finally {
      bankInp.value = '';
    }
  });
}
