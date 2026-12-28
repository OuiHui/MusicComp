import { audioEngine } from '../audio/engine';
import { samplerStore } from '../audio/samplerStore';
import { DEFAULT_FM4_OPS, WAVETABLE_IDS } from '../audio/wavetables';
import { SCALES } from '../core/constants';
import { getTrackInstrument, state } from '../core/state';
import { midiToName, uid } from '../core/theory';
import type { Fm4Algorithm, SynthEngineType, SynthPatch, VowelType, WaveformType, WavetableId } from '../core/types';
import { showToast } from '../ui/toast';

export const ENGINE_LABELS: Record<SynthEngineType, string> = {
  analog: 'Analog', wavetable: 'Wavetable', fm4: 'FM 4-Op', fm: 'FM Bell',
  additive: 'Additive', pluck: 'Pluck', formant: 'Formant', pad: 'Shimmer', sampler: 'Sampler',
};

export function getTestAuditionMidi(trackId: string): number {
  const inst = getTrackInstrument(trackId);
  const mid = Math.round((inst.range.sweetMinMidi + inst.range.sweetMaxMidi) / 2);
  return Math.max(inst.range.minMidi, Math.min(inst.range.maxMidi, mid));
}

interface EngineSliderSpec {
  id: string;
  label: string;
  min: number;
  max: number;
  step: number;
  val: number;
  fmt: (v: number) => string;
  set: (v: number) => void;
}

function mountSliders(cols: number, specs: EngineSliderSpec[]): string {
  return `<div class="grid grid-cols-${cols} gap-1.5 text-[9px]">${specs
    .map((s) => `<label><div class="flex justify-between"><span>${s.label}</span><span id="val-${s.id}" class="font-mono-tech">${s.fmt(s.val)}</span></div><input id="sl-${s.id}" type="range" min="${s.min}" max="${s.max}" step="${s.step}" value="${s.val}" class="hw-slider w-full" /></label>`)
    .join('')}</div>`;
}

function bindSliderSpecs(box: HTMLElement, specs: EngineSliderSpec[], onSynthChange: () => void): void {
  specs.forEach((s) => {
    box.querySelector<HTMLInputElement>(`#sl-${s.id}`)?.addEventListener('input', (e) => {
      const v = Number((e.target as HTMLInputElement).value);
      s.set(v);
      const lbl = box.querySelector(`#val-${s.id}`);
      if (lbl) lbl.textContent = s.fmt(v);
      onSynthChange();
    });
  });
}

function drawSamplerWaveform(canvas: HTMLCanvasElement, p: SynthPatch): void {
  const ctx2d = canvas.getContext('2d');
  if (!ctx2d) return;
  const { width: w, height: h } = canvas;
  ctx2d.fillStyle = '#0F1013';
  ctx2d.fillRect(0, 0, w, h);

  const buf = samplerStore.getBuffer(p.samplerId, Boolean(p.samplerReverse));
  if (!buf) {
    ctx2d.fillStyle = '#6E727C'; ctx2d.font = '10px monospace'; ctx2d.textAlign = 'center';
    ctx2d.fillText('Drop or load a WAV / MP3 / OGG sample', w / 2, h / 2 + 3);
    return;
  }

  const data = buf.getChannelData(0), step = Math.max(1, Math.floor(data.length / w)), mid = h / 2;
  ctx2d.fillStyle = '#5A9BD4';
  for (let x = 0; x < w; x++) {
    let min = 1, max = -1;
    const base = x * step;
    for (let i = 0; i < step && base + i < data.length; i++) {
      const v = data[base + i];
      if (v < min) min = v;
      if (v > max) max = v;
    }
    ctx2d.fillRect(x, mid + min * (mid - 2), 1, Math.max(1, (max - min) * (mid - 2)));
  }

  const sx = Math.max(0, Math.min(1, p.samplerStart01 ?? 0)) * w;
  const ex = Math.max(0, Math.min(1, p.samplerEnd01 ?? 1)) * w;
  ctx2d.fillStyle = 'rgba(0,0,0,0.58)';
  ctx2d.fillRect(0, 0, sx, h); ctx2d.fillRect(ex, 0, w - ex, h);
  ctx2d.strokeStyle = '#E5A23A'; ctx2d.lineWidth = 1.5;
  ctx2d.beginPath(); ctx2d.moveTo(sx, 0); ctx2d.lineTo(sx, h); ctx2d.moveTo(ex, 0); ctx2d.lineTo(ex, h); ctx2d.stroke();
}

export function renderEngineParams(p: SynthPatch, onSynthChange: () => void): void {
  const box = document.getElementById('sl-engine-params');
  if (!box) return;
  const eng = p.engine ?? 'analog';
  const badge = document.getElementById('sl-engine-badge');
  if (badge) badge.textContent = ENGINE_LABELS[eng] ?? eng;

  if (eng === 'wavetable') {
    const tbl = p.wtTable ?? 'vocal';
    const specs: EngineSliderSpec[] = [
      { id: 'wt-pos', label: 'Pos', min: 0, max: 100, step: 1, val: Math.round((p.wtPosition ?? 0.35) * 100), fmt: (v) => `${Math.round(v)}%`, set: (v) => { p.wtPosition = v / 100; } },
      { id: 'wt-uni', label: 'Unison', min: 1, max: 5, step: 1, val: p.unisonVoices ?? 2, fmt: (v) => `${v}v`, set: (v) => { p.unisonVoices = v; } },
      { id: 'wt-spr', label: 'Spread', min: 0, max: 100, step: 1, val: Math.round(p.unisonSpread ?? 45), fmt: (v) => `${Math.round(v)}%`, set: (v) => { p.unisonSpread = v; } },
    ];
    box.innerHTML = `<div class="flex items-center gap-1.5 text-[11px]"><span class="text-[#A6A196]">Table</span><select id="sl-wt-table" class="hw-select py-0.5 text-[11px] flex-1 min-h-[28px]">${WAVETABLE_IDS.map((w) => `<option value="${w.id}"${w.id === tbl ? ' selected' : ''}>${w.label}</option>`).join('')}</select></div>${mountSliders(3, specs)}`;
    box.querySelector('#sl-wt-table')?.addEventListener('change', (e) => { p.wtTable = (e.target as HTMLSelectElement).value as WavetableId; onSynthChange(); });
    bindSliderSpecs(box, specs, onSynthChange);
  } else if (eng === 'fm4') {
    if (!p.fm4Ops) p.fm4Ops = DEFAULT_FM4_OPS.map((o) => ({ ...o })) as SynthPatch['fm4Ops'];
    const ops = p.fm4Ops!, alg = p.fm4Algorithm ?? 'serial', fb = Math.round((p.fm4Feedback ?? 0) * 100);
    box.innerHTML = `
      <div class="flex items-center gap-1.5 text-[11px]">
        <select id="sl-fm4-alg" class="hw-select py-0.5 text-[11px] min-h-[26px]">
          ${[['serial', '4→3→2→1'], ['stack2x2', '(4→3)+(2→1)'], ['branched', '(4+3+2)→1'], ['parallel', '4+3+2+1']].map(([k, l]) => `<option value="${k}"${alg === k ? ' selected' : ''}>${l}</option>`).join('')}
        </select>
        <span class="text-[#A6A196]">FB <span id="val-fm4-fb" class="font-mono-tech">${fb}%</span></span>
        <input id="sl-fm4-fb" type="range" min="0" max="100" value="${fb}" class="hw-slider flex-1" />
      </div>
      <div class="grid grid-cols-4 gap-1 text-[8.5px]">
        ${ops.map((op, i) => `<div class="bg-[#0F1013] border border-[#252830] rounded p-1 flex flex-col gap-0.5"><span class="font-mono-tech text-[#E5A23A] font-semibold">OP${i + 1}</span>
          <label>R ${op.ratio}x<input data-op="${i}" data-f="ratio" type="range" min="0.5" max="8" step="0.5" value="${op.ratio}" class="hw-slider w-full"/></label>
          <label>L ${Math.round(op.level * 100)}<input data-op="${i}" data-f="level" type="range" min="0" max="1" step="0.05" value="${op.level}" class="hw-slider w-full"/></label>
          <label>D ${op.decay.toFixed(1)}s<input data-op="${i}" data-f="decay" type="range" min="0.05" max="2" step="0.05" value="${op.decay}" class="hw-slider w-full"/></label></div>`).join('')}
      </div>`;
    box.querySelector('#sl-fm4-alg')?.addEventListener('change', (e) => { p.fm4Algorithm = (e.target as HTMLSelectElement).value as Fm4Algorithm; onSynthChange(); });
    box.querySelector('#sl-fm4-fb')?.addEventListener('input', (e) => {
      const v = Number((e.target as HTMLInputElement).value);
      p.fm4Feedback = v / 100;
      const l = box.querySelector('#val-fm4-fb'); if (l) l.textContent = `${v}%`;
      onSynthChange();
    });
    box.querySelectorAll<HTMLInputElement>('[data-op]').forEach((inp) => inp.addEventListener('input', () => {
      ops[Number(inp.dataset.op)][inp.dataset.f as 'ratio' | 'level' | 'decay'] = Number(inp.value);
      renderEngineParams(p, onSynthChange); onSynthChange();
    }));
  } else if (eng === 'fm') {
    const specs: EngineSliderSpec[] = [
      { id: 'fm-ratio', label: 'Ratio', min: 0.5, max: 8, step: 0.5, val: p.fmRatio ?? 2, fmt: (v) => `${v}x`, set: (v) => { p.fmRatio = v; } },
      { id: 'fm-depth', label: 'Depth', min: 0, max: 1200, step: 10, val: p.fmDepth ?? 320, fmt: (v) => String(Math.round(v)), set: (v) => { p.fmDepth = v; } },
      { id: 'fm-dec', label: 'Decay', min: 0.05, max: 2.0, step: 0.02, val: p.fmDecay ?? 0.35, fmt: (v) => `${v.toFixed(2)}s`, set: (v) => { p.fmDecay = v; } },
    ];
    box.innerHTML = mountSliders(3, specs);
    bindSliderSpecs(box, specs, onSynthChange);
  } else if (eng === 'additive') {
    const db = p.drawbars ?? [1, 0.55, 0.4, 0.2, 0.15, 0.08];
    box.innerHTML = `<div class="flex items-center justify-around py-1 bg-[#101114] border border-[#252830] rounded-[3px] h-[64px]">
      ${['1x', '2x', '3x', '4x', '6x', '8x'].map((lbl, i) => `<div class="drawbar-col"><input data-db="${i}" type="range" min="0" max="1" step="0.02" value="${db[i] ?? 0}" class="hw-slider" /><span>${lbl}</span></div>`).join('')}
    </div>`;
    box.querySelectorAll<HTMLInputElement>('[data-db]').forEach((inp) => inp.addEventListener('input', () => {
      if (!p.drawbars) p.drawbars = [1, 0.55, 0.4, 0.2, 0.15, 0.08];
      p.drawbars[Number(inp.dataset.db)] = Number(inp.value);
      onSynthChange();
    }));
  } else if (eng === 'pluck') {
    const specs: EngineSliderSpec[] = [
      { id: 'pluck-damp', label: 'String Damping', min: 0, max: 1, step: 0.02, val: p.pluckDamping ?? 0.55, fmt: (v) => `${Math.round(v * 100)}%`, set: (v) => { p.pluckDamping = v; } },
    ];
    box.innerHTML = mountSliders(1, specs);
    bindSliderSpecs(box, specs, onSynthChange);
  } else if (eng === 'formant') {
    const cur = p.formantVowel ?? 'a';
    const specs: EngineSliderSpec[] = [
      { id: 'vmorph', label: 'Morph (A→E→I→O→U)', min: 0, max: 100, step: 1, val: Math.round(p.vowelMorph ?? (['a', 'e', 'i', 'o', 'u'].indexOf(cur) * 25)), fmt: (v) => `${Math.round(v)}%`, set: (v) => { p.vowelMorph = v; } },
    ];
    box.innerHTML = `<div class="flex items-center gap-1.5"><span class="text-[11px] text-[#A6A196]">Vowel:</span>${(['a', 'e', 'i', 'o', 'u'] as VowelType[]).map((v) => `<button type="button" data-vowel="${v}" class="hw-btn py-1 px-2.5 text-[11.5px] uppercase${cur === v ? ' active' : ''}">${v}</button>`).join('')}</div>${mountSliders(1, specs)}`;
    box.querySelectorAll<HTMLButtonElement>('[data-vowel]').forEach((b) => b.addEventListener('click', () => {
      p.formantVowel = b.dataset.vowel as VowelType; p.vowelMorph = undefined;
      renderEngineParams(p, onSynthChange); onSynthChange();
      audioEngine.auditionNote(state.soundLabLane, getTestAuditionMidi(state.soundLabLane), 0.55, 0.82);
    }));
    bindSliderSpecs(box, specs, onSynthChange);
  } else if (eng === 'pad') {
    const w2 = p.wave2 ?? 'triangle';
    const specs: EngineSliderSpec[] = [
      { id: 'pad-spr', label: 'Spread', min: 0, max: 100, step: 1, val: Math.round(p.unisonSpread ?? 65), fmt: (v) => `${Math.round(v)}%`, set: (v) => { p.unisonSpread = v; } },
    ];
    box.innerHTML = `<div class="grid grid-cols-2 gap-1.5 text-[11px]"><label class="flex items-center justify-between gap-1"><span class="text-[#A6A196]">Layer</span><select id="sl-pad-w2" class="hw-select py-0.5 text-[11px] min-h-[26px]">${['sine', 'triangle', 'sawtooth', 'square'].map((w) => `<option value="${w}"${w2 === w ? ' selected' : ''}>${w[0].toUpperCase()}${w.slice(1, 3)}</option>`).join('')}</select></label>${mountSliders(1, specs)}</div>`;
    box.querySelector('#sl-pad-w2')?.addEventListener('change', (e) => { p.wave2 = (e.target as HTMLSelectElement).value as WaveformType; onSynthChange(); });
    bindSliderSpecs(box, specs, onSynthChange);
  } else if (eng === 'sampler') {
    const hasBuf = samplerStore.hasSample(p.samplerId), loadedName = p.samplerName || samplerStore.getName(p.samplerId) || 'No sample loaded';
    const rootMidi = p.samplerRootMidi ?? 60, startPct = Math.round((p.samplerStart01 ?? 0) * 100), endPct = Math.round((p.samplerEnd01 ?? 1) * 100);
    const preferFlats = (SCALES[state.keyMode] ?? SCALES['C Major']).preferFlats;
    box.innerHTML = `
      <div id="sl-sampler-drop" class="flex items-center justify-between gap-1.5 bg-[#101114] border border-dashed border-[#3B3F47] rounded-[3px] px-2.5 py-1.5 text-[11px]">
        <span class="truncate text-[#C8C3B8]" title="${loadedName}">${hasBuf ? `♪ ${loadedName}` : loadedName}</span>
        <label class="hw-btn py-1 px-2.5 text-[11px] shrink-0 cursor-pointer">Load Audio<input id="sl-sampler-file" type="file" accept="audio/*,.wav,.mp3,.ogg,.m4a" class="hidden" /></label>
      </div>
      <canvas id="sl-sampler-canvas" width="280" height="44" class="w-full h-[44px] rounded-[2px] border border-[#252830] block"></canvas>
      <div class="grid grid-cols-3 gap-1.5 text-[9px]">
        <label><div class="flex justify-between"><span>Root</span><span id="val-smp-root" class="font-mono-tech">${midiToName(rootMidi, preferFlats)}</span></div><input id="sl-smp-root" type="range" min="24" max="96" step="1" value="${rootMidi}" class="hw-slider w-full" /></label>
        <label><div class="flex justify-between"><span>Start</span><span id="val-smp-start" class="font-mono-tech">${startPct}%</span></div><input id="sl-smp-start" type="range" min="0" max="95" value="${startPct}" class="hw-slider w-full" /></label>
        <label><div class="flex justify-between"><span>End</span><span id="val-smp-end" class="font-mono-tech">${endPct}%</span></div><input id="sl-smp-end" type="range" min="5" max="100" value="${endPct}" class="hw-slider w-full" /></label>
      </div>
      <div class="flex gap-1.5">
        <button id="btn-smp-loop" type="button" class="hw-btn py-1 px-2.5 text-[11px] flex-1${p.samplerLoop ? ' active' : ''}">Loop: ${p.samplerLoop ? 'ON' : 'OFF'}</button>
        <button id="btn-smp-rev" type="button" class="hw-btn py-1 px-2.5 text-[11px] flex-1${p.samplerReverse ? ' active' : ''}">Reverse: ${p.samplerReverse ? 'ON' : 'OFF'}</button>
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
        p.samplerName = info.name; p.samplerStart01 = 0; p.samplerEnd01 = 1;
        renderEngineParams(p, onSynthChange); onSynthChange();
        audioEngine.auditionNote(state.soundLabLane, rootMidi, 0.7, 0.85);
        showToast(`Loaded "${info.name}" (${info.duration.toFixed(2)}s)!`);
      } catch (err) { showToast(err instanceof Error ? err.message : 'Failed to decode audio file.', true); }
    };
    box.querySelector('#sl-sampler-file')?.addEventListener('change', (e) => { const f = (e.target as HTMLInputElement).files?.[0]; if (f) void handleFile(f); });
    const dropEl = box.querySelector('#sl-sampler-drop') as HTMLElement | null;
    dropEl?.addEventListener('dragover', (e) => { e.preventDefault(); dropEl.classList.add('border-[#5A9BD4]'); });
    dropEl?.addEventListener('dragleave', () => dropEl.classList.remove('border-[#5A9BD4]'));
    dropEl?.addEventListener('drop', (e) => { e.preventDefault(); dropEl.classList.remove('border-[#5A9BD4]'); const f = e.dataTransfer?.files?.[0]; if (f) void handleFile(f); });
    box.querySelector('#sl-smp-root')?.addEventListener('input', (e) => {
      const v = Number((e.target as HTMLInputElement).value); p.samplerRootMidi = v;
      const lbl = box.querySelector('#val-smp-root'); if (lbl) lbl.textContent = midiToName(v, preferFlats);
      onSynthChange();
    });
    box.querySelector('#sl-smp-start')?.addEventListener('input', (e) => {
      const inp = e.target as HTMLInputElement, v = Math.max(0, Math.min(Math.round((p.samplerEnd01 ?? 1) * 100) - 2, Number(inp.value)));
      inp.value = String(v); p.samplerStart01 = v / 100;
      const lbl = box.querySelector('#val-smp-start'); if (lbl) lbl.textContent = `${v}%`;
      if (canvas) drawSamplerWaveform(canvas, p); onSynthChange();
    });
    box.querySelector('#sl-smp-end')?.addEventListener('input', (e) => {
      const inp = e.target as HTMLInputElement, v = Math.min(100, Math.max(Math.round((p.samplerStart01 ?? 0) * 100) + 2, Number(inp.value)));
      inp.value = String(v); p.samplerEnd01 = v / 100;
      const lbl = box.querySelector('#val-smp-end'); if (lbl) lbl.textContent = `${v}%`;
      if (canvas) drawSamplerWaveform(canvas, p); onSynthChange();
    });
    box.querySelector('#btn-smp-loop')?.addEventListener('click', () => { p.samplerLoop = !p.samplerLoop; renderEngineParams(p, onSynthChange); onSynthChange(); });
    box.querySelector('#btn-smp-rev')?.addEventListener('click', () => { p.samplerReverse = !p.samplerReverse; renderEngineParams(p, onSynthChange); onSynthChange(); });
  } else {
    const topSpecs: EngineSliderSpec[] = [
      { id: 'uni', label: 'Unison', min: 1, max: 5, step: 1, val: p.unisonVoices ?? 2, fmt: (v) => `${v}v`, set: (v) => { p.unisonVoices = v; } },
      { id: 'spr', label: 'Spread', min: 0, max: 100, step: 1, val: Math.round(p.unisonSpread ?? 0), fmt: (v) => `${Math.round(v)}%`, set: (v) => { p.unisonSpread = v; } },
      { id: 'pw', label: 'PWM', min: 5, max: 95, step: 1, val: Math.round((p.pulseWidth ?? 0.5) * 100), fmt: (v) => `${Math.round(v)}%`, set: (v) => { p.pulseWidth = v / 100; } },
    ];
    const botSpecs: EngineSliderSpec[] = [
      { id: 'o2s', label: 'O2 Pitch', min: -12, max: 12, step: 1, val: p.o2Semitones ?? 0, fmt: (v) => `${v > 0 ? '+' : ''}${v}st`, set: (v) => { p.o2Semitones = v; } },
      { id: 'sub', label: 'Sub Osc', min: 0, max: 100, step: 2, val: Math.round((p.subMix ?? 0) * 100), fmt: (v) => `${Math.round(v)}%`, set: (v) => { p.subMix = v / 100; } },
    ];
    box.innerHTML = mountSliders(3, topSpecs) + mountSliders(2, botSpecs);
    bindSliderSpecs(box, [...topSpecs, ...botSpecs], onSynthChange);
  }
}
