import { audioEngine } from '../audio/engine';
import { SYNTH_PRESETS, makeSynthPatch } from '../core/constants';
import { clonePatch, state } from '../core/state';
import { midiToName } from '../core/theory';
import type { LfoTarget, PitchedRole, SynthPatch, WaveformType } from '../core/types';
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

function getMiniPianoBaseMidi(): number {
  return state.soundLabLane === 'bass' ? 36 : 60;
}

function renderMiniPiano(): void {
  const el = document.getElementById('soundlab-piano');
  const rangeEl = document.getElementById('sl-piano-range');
  if (!el) return;

  const base = getMiniPianoBaseMidi();
  const roleName = state.soundLabLane === 'bass' ? 'Bass' : state.soundLabLane === 'harmony' ? 'Harmony' : 'Melody';
  if (rangeEl) rangeEl.textContent = `${roleName} Keys (${midiToName(base, true)}–${midiToName(base + 12, true)})`;

  const whites = WHITE_KEYS.map((k) => {
    const midi = base + k.semi;
    const label = midiToName(midi, true).replace(/\d+$/, '');
    return `<button type="button" data-piano-midi="${midi}" class="mini-key-white" title="Play ${midiToName(midi, true)} (or press ${k.key})">
      <span class="font-mono-tech text-[9.5px] font-semibold">${label}</span>
      <span class="text-[8px] opacity-55">${k.key}</span>
    </button>`;
  }).join('');

  const blacks = BLACK_KEYS.map((k) => {
    const midi = base + k.semi;
    return `<button type="button" data-piano-midi="${midi}" class="mini-key-black" style="left:${k.leftPct}%" title="Play ${midiToName(midi, true)} (or press ${k.key})">
      <span class="font-mono-tech text-[8.5px]">${k.key}</span>
    </button>`;
  }).join('');

  el.innerHTML = whites + blacks;

  el.querySelectorAll<HTMLButtonElement>('[data-piano-midi]').forEach((btn) => {
    const midi = Number(btn.dataset.pianoMidi);
    const play = (e: Event) => {
      e.preventDefault();
      btn.classList.add('is-down');
      audioEngine.auditionNote(state.soundLabLane, midi, 0.55, 0.85);
      window.setTimeout(() => btn.classList.remove('is-down'), 260);
    };
    btn.addEventListener('mousedown', play);
    btn.addEventListener('touchstart', play, { passive: false });
  });
}

export function highlightMiniPianoKey(midi: number, isDown: boolean): void {
  const el = document.querySelector<HTMLElement>(`#soundlab-piano [data-piano-midi="${midi}"]`);
  if (!el) return;
  el.classList.toggle('is-down', isDown);
}

function renderADSR(p: SynthPatch): void {
  const svg = document.getElementById('adsr-svg');
  if (!svg) return;

  const ax = 4 + (p.att / 0.45) * 40;
  const dx = ax + (p.dec / 1.0) * 46;
  const sy = 32 - p.sus * 26;
  const sx = dx + 38;
  const rx = Math.min(176, sx + (p.rel / 1.2) * 46);

  let lfoTrace = '';
  if (p.lfoDepth > 0) {
    const pts: string[] = [];
    const cycles = Math.max(1, Math.min(6, Math.round(p.lfoRate / 1.8)));
    const amp = (p.lfoDepth / 100) * 7;
    for (let i = 0; i <= 32; i++) {
      const t = i / 32;
      const x = 4 + t * 172;
      const y = 18 + Math.sin(t * Math.PI * 2 * cycles) * amp;
      pts.push(`${i === 0 ? 'M' : 'L'} ${x.toFixed(1)} ${y.toFixed(1)}`);
    }
    lfoTrace = `<path d="${pts.join(' ')}" fill="none" stroke="rgba(232,228,218,0.22)" stroke-width="1" stroke-dasharray="2 2" />`;
  }

  svg.innerHTML = `
    ${lfoTrace}
    <path d="M 4 32 L ${ax.toFixed(1)} 5 L ${dx.toFixed(1)} ${sy.toFixed(1)} L ${sx.toFixed(1)} ${sy.toFixed(1)} L ${rx.toFixed(1)} 32"
      fill="rgba(229,155,56,0.16)" stroke="#E59B38" stroke-width="1.5" />
    <circle cx="${ax.toFixed(1)}" cy="5" r="2" fill="#E8E4DA" />
    <circle cx="${dx.toFixed(1)}" cy="${sy.toFixed(1)}" r="2" fill="#E8E4DA" />
    <circle cx="${sx.toFixed(1)}" cy="${sy.toFixed(1)}" r="2" fill="#E8E4DA" />
  `;
}

function syncDerivedMacrosFromRaw(p: SynthPatch): void {
  p.macros.warmth = Math.round(Math.max(0, Math.min(100, (p.detune / 26) * 100)));
  p.macros.motion = Math.round(Math.max(0, Math.min(100, p.lfoDepth)));
  p.macros.brightness = Math.round(
    Math.max(0, Math.min(100, (Math.log(Math.max(200, p.cutoff) / 200) / Math.log(55)) * 100))
  );
  p.macros.tightness = Math.round(Math.max(0, Math.min(100, ((0.24 - p.att) / 0.23) * 100)));
}

export function syncSoundLabUI(): void {
  const p = state.tracks[state.soundLabLane].synth;

  document.querySelectorAll<HTMLButtonElement>('.sl-lane-btn').forEach((b) =>
    b.classList.toggle('active', b.dataset.slLane === state.soundLabLane)
  );
  document.querySelectorAll<HTMLButtonElement>('.wave-btn').forEach((b) =>
    b.classList.toggle('active', b.dataset.wave === p.wave)
  );

  const cursor = document.getElementById('xy-cursor');
  const cv = document.getElementById('xy-cross-v');
  const ch = document.getElementById('xy-cross-h');
  if (cursor) {
    cursor.style.left = `${p.macros.brightness}%`;
    cursor.style.top = `${100 - p.macros.tightness}%`;
  }
  if (cv) cv.style.left = `${p.macros.brightness}%`;
  if (ch) ch.style.top = `${100 - p.macros.tightness}%`;

  const setRange = (id: string, val: number, labelId: string, txt: string) => {
    const inp = document.getElementById(id) as HTMLInputElement | null;
    const lbl = document.getElementById(labelId);
    if (inp) inp.value = String(val);
    if (lbl) lbl.textContent = txt;
  };

  setRange('macro-warmth', p.macros.warmth, 'val-warmth', `${p.macros.warmth}%`);
  setRange('macro-motion', p.macros.motion, 'val-motion', `${p.macros.motion}%`);
  setRange('macro-space', p.macros.space, 'val-space', `${p.macros.space}%`);
  setRange('macro-sidechain', state.sidechainDepth, 'val-sidechain', `${state.sidechainDepth}%`);

  setRange('synth-detune', p.detune, 'val-detune', `${Math.round(p.detune)} ct`);
  setRange('synth-cutoff', p.cutoff, 'val-cutoff', `${Math.round(p.cutoff)} Hz`);
  setRange('synth-res', p.res, 'val-res', Number(p.res).toFixed(1));
  setRange('synth-att', p.att, 'val-att', `${Number(p.att).toFixed(2)}s`);
  setRange('synth-dec', p.dec, 'val-dec', `${Number(p.dec).toFixed(2)}s`);
  setRange('synth-sus', p.sus, 'val-sus', Number(p.sus).toFixed(2));
  setRange('synth-rel', p.rel, 'val-rel', `${Number(p.rel).toFixed(2)}s`);
  setRange('synth-lfo-rate', p.lfoRate, 'val-lfo-rate', `${Number(p.lfoRate).toFixed(1)} Hz`);
  setRange('synth-lfo-depth', p.lfoDepth, 'val-lfo-depth', `${Math.round(p.lfoDepth)}%`);

  const lfoWave = document.getElementById('synth-lfo-wave') as HTMLSelectElement | null;
  if (lfoWave) lfoWave.value = p.lfoWave || 'sine';
  const lfoTarget = document.getElementById('synth-lfo-target') as HTMLSelectElement | null;
  if (lfoTarget) lfoTarget.value = p.lfoTarget;

  renderMiniPiano();
  renderADSR(p);
}

function applyXY(xPct: number, yPct: number): void {
  const p = state.tracks[state.soundLabLane].synth;
  p.macros.brightness = Math.round(xPct);
  p.macros.tightness = Math.round(yPct);
  p.cutoff = Math.round(200 * Math.pow(55, xPct / 100));
  p.res = +(1.0 + (xPct / 100) * 4.2).toFixed(1);
  p.att = +(0.24 - (yPct / 100) * 0.23).toFixed(3);
  p.dec = +(0.85 - (yPct / 100) * 0.68).toFixed(2);
  p.rel = +(1.0 - (yPct / 100) * 0.82).toFixed(2);
  syncSoundLabUI();
}

export function bindSoundLabEvents(onPersist: () => void): void {
  const presetSelect = document.getElementById('synth-preset') as HTMLSelectElement | null;
  if (presetSelect) {
    presetSelect.innerHTML =
      `<option value="">Try a sound preset…</option>` +
      SYNTH_PRESETS.map((pr) => `<option value="${pr.id}">${pr.label}</option>`).join('');
    presetSelect.addEventListener('change', () => {
      const found = SYNTH_PRESETS.find((pr) => pr.id === presetSelect.value);
      if (!found) return;
      state.tracks[state.soundLabLane].synth = clonePatch(found.patch);
      audioEngine.updateLaneReverb(state.soundLabLane, found.patch.macros.space);
      syncSoundLabUI();
      onPersist();
      const role = state.soundLabLane;
      audioEngine.auditionNote(role, role === 'bass' ? 40 : 64, 0.55, 0.8);
      showToast(`Switched ${role} sound to "${found.label}".`);
      presetSelect.value = '';
    });
  }

  document.getElementById('btn-reset-patch')?.addEventListener('click', () => {
    const role = state.soundLabLane;
    state.tracks[role].synth = makeSynthPatch(role);
    audioEngine.updateLaneReverb(role, state.tracks[role].synth.macros.space);
    syncSoundLabUI();
    onPersist();
    showToast(`Reset ${role} back to its default sound.`);
  });

  document.querySelectorAll<HTMLButtonElement>('.sl-lane-btn').forEach((b) =>
    b.addEventListener('click', () => {
      state.soundLabLane = b.dataset.slLane as PitchedRole;
      syncSoundLabUI();
    })
  );

  document.querySelectorAll<HTMLButtonElement>('.wave-btn').forEach((b) =>
    b.addEventListener('click', () => {
      state.tracks[state.soundLabLane].synth.wave = b.dataset.wave as WaveformType;
      syncSoundLabUI();
      onPersist();
      const role = state.soundLabLane;
      audioEngine.auditionNote(role, role === 'bass' ? 40 : 64, 0.4, 0.78);
    })
  );

  document.getElementById('btn-audition-synth')?.addEventListener('click', () => {
    const role = state.soundLabLane;
    audioEngine.auditionNote(role, role === 'bass' ? 40 : 64, 0.72, 0.85);
  });

  // XY Pad (mouse + touch)
  const xyPad = document.getElementById('xy-pad');
  if (xyPad) {
    let dragging = false;
    const updateFromPointer = (clientX: number, clientY: number) => {
      const r = xyPad.getBoundingClientRect();
      applyXY(
        Math.max(0, Math.min(100, ((clientX - r.left) / r.width) * 100)),
        Math.max(0, Math.min(100, 100 - ((clientY - r.top) / r.height) * 100))
      );
    };
    xyPad.addEventListener('mousedown', (e) => {
      dragging = true;
      updateFromPointer(e.clientX, e.clientY);
    });
    window.addEventListener('mousemove', (e) => {
      if (dragging) updateFromPointer(e.clientX, e.clientY);
    });
    window.addEventListener('mouseup', () => {
      if (dragging) {
        dragging = false;
        onPersist();
      }
    });
    xyPad.addEventListener(
      'touchstart',
      (e) => {
        dragging = true;
        updateFromPointer(e.touches[0].clientX, e.touches[0].clientY);
      },
      { passive: true }
    );
    window.addEventListener(
      'touchmove',
      (e) => {
        if (dragging && e.touches[0]) updateFromPointer(e.touches[0].clientX, e.touches[0].clientY);
      },
      { passive: true }
    );
    window.addEventListener('touchend', () => {
      if (dragging) {
        dragging = false;
        onPersist();
      }
    });
  }

  // Perceptual Macros
  document.getElementById('macro-warmth')?.addEventListener('input', (e) => {
    const v = Number((e.target as HTMLInputElement).value);
    const p = state.tracks[state.soundLabLane].synth;
    p.macros.warmth = v;
    p.detune = Math.round((v / 100) * 26);
    syncSoundLabUI();
    onPersist();
  });

  document.getElementById('macro-motion')?.addEventListener('input', (e) => {
    const v = Number((e.target as HTMLInputElement).value);
    const p = state.tracks[state.soundLabLane].synth;
    p.macros.motion = v;
    p.lfoDepth = v;
    p.lfoRate = +(1.0 + (v / 100) * 6.5).toFixed(1);
    syncSoundLabUI();
    onPersist();
  });

  document.getElementById('macro-space')?.addEventListener('input', (e) => {
    const v = Number((e.target as HTMLInputElement).value);
    const role = state.soundLabLane;
    state.tracks[role].synth.macros.space = v;
    audioEngine.updateLaneReverb(role, v);
    syncSoundLabUI();
    onPersist();
  });

  document.getElementById('macro-sidechain')?.addEventListener('input', (e) => {
    state.sidechainDepth = Number((e.target as HTMLInputElement).value);
    syncSoundLabUI();
    onPersist();
  });

  const bindSynth = (id: string, key: keyof SynthPatch, isFloat = false) => {
    document.getElementById(id)?.addEventListener('input', (e) => {
      const val = isFloat
        ? parseFloat((e.target as HTMLInputElement).value)
        : Number((e.target as HTMLInputElement).value);
      const p = state.tracks[state.soundLabLane].synth;
      (p[key] as number) = val;
      syncDerivedMacrosFromRaw(p);
      syncSoundLabUI();
      onPersist();
    });
  };

  bindSynth('synth-detune', 'detune');
  bindSynth('synth-cutoff', 'cutoff');
  bindSynth('synth-res', 'res', true);
  bindSynth('synth-att', 'att', true);
  bindSynth('synth-dec', 'dec', true);
  bindSynth('synth-sus', 'sus', true);
  bindSynth('synth-rel', 'rel', true);
  bindSynth('synth-lfo-rate', 'lfoRate', true);
  bindSynth('synth-lfo-depth', 'lfoDepth');

  document.getElementById('synth-lfo-target')?.addEventListener('change', (e) => {
    state.tracks[state.soundLabLane].synth.lfoTarget = (e.target as HTMLSelectElement).value as LfoTarget;
    onPersist();
  });

  document.getElementById('synth-lfo-wave')?.addEventListener('change', (e) => {
    state.tracks[state.soundLabLane].synth.lfoWave = (e.target as HTMLSelectElement).value as WaveformType;
    onPersist();
  });
}
