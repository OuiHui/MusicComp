import { audioEngine } from '../audio/engine';
import { DRUM_KITS } from '../core/constants';
import {
  addExtraTrack,
  getAllTracks,
  getTrackInstrument,
  getTrackKey,
  getTrackMixer,
  removeExtraTrack,
  state,
} from '../core/state';
import type { DelayDivision, DrumKitId, ReverbType } from '../core/types';
import { showToast } from '../ui/toast';

function fmtDb(v: number): string {
  return `${v > 0 ? '+' : ''}${Math.round(v)}dB`;
}

function fmtPan(v: number): string {
  if (Math.abs(v) < 0.04) return 'C';
  return v < 0 ? `L${Math.round(Math.abs(v) * 100)}` : `R${Math.round(v * 100)}`;
}

export function renderMixerView(callbacks: {
  onChange: () => void;
  onJumpToSoundLab: (trackId: string) => void;
}): void {
  const container = document.getElementById('mixer-strips');
  const masterEl = document.getElementById('mixer-master-strip');
  if (!container || !masterEl) return;

  const tracks = getAllTracks(state);

  container.innerHTML = tracks
    .map((track) => {
      const key = getTrackKey(track);
      const m = getTrackMixer(track);
      const isRhythm = track.role === 'rhythm';
      const isExtra = !isRhythm && track.id !== 'melody' && track.id !== 'harmony' && track.id !== 'bass';
      const accent = isRhythm
        ? '#E8E4DA'
        : track.color ??
          (track.role === 'melody' ? '#5A9BD4' : track.role === 'harmony' ? '#E5A23A' : '#4FA88B');
      const subtitle = isRhythm ? (DRUM_KITS.find((k) => k.id === state.drumKit)?.label ?? 'Drum Kit') : getTrackInstrument(key).name;

      return `
        <div class="mixer-strip" data-strip-key="${key}">
          <div class="h-[3px] w-full rounded-t-[2px]" style="background:${accent}"></div>
          <div class="p-2 flex flex-col gap-1.5 flex-1 min-h-0">
            <div class="flex items-start justify-between gap-1">
              <div class="min-w-0">
                <div class="text-[10.5px] font-bold tracking-wider text-[#E8E4DA] truncate">${track.name}</div>
                <div class="text-[9px] text-[#9A958B] truncate">${subtitle}</div>
              </div>
              <div class="flex items-center gap-0.5 shrink-0">
                ${
                  isRhythm
                    ? ''
                    : `<button type="button" data-mx-edit="${key}" class="px-1 py-0.5 text-[8.5px] font-mono-tech rounded bg-[#141517] border border-[#323640] text-[#B8B3A8] hover:text-white cursor-pointer" title="Edit sound in Sounds tab">FX</button>`
                }
                ${
                  isExtra
                    ? `<button type="button" data-mx-del="${key}" class="px-1 py-0.5 text-[8.5px] rounded bg-[#2B1715] border border-[#6E2D24] text-[#FFB4A2] hover:text-white cursor-pointer" title="Remove this extra layer">×</button>`
                    : ''
                }
              </div>
            </div>

            ${
              isRhythm
                ? `<select data-mx-kit class="lane-inst-select" title="Drum Kit Preset">
                    ${DRUM_KITS.map((k) => `<option value="${k.id}"${k.id === state.drumKit ? ' selected' : ''}>${k.label}</option>`).join('')}
                  </select>`
                : ''
            }

            <!-- 3-Band EQ -->
            <div class="bg-[#141517] border border-[#262930] rounded-[3px] p-1.5 flex flex-col gap-1">
              <span class="text-[8.5px] font-semibold uppercase tracking-wider text-[#8C8880]">3-Band EQ</span>
              <label class="mx-mini-row"><span>HI</span><input data-mx-eq="eqHigh" data-mx-key="${key}" type="range" min="-12" max="12" step="1" value="${m.eqHigh}" class="hw-slider flex-1" /><span class="mx-val">${fmtDb(m.eqHigh)}</span></label>
              <label class="mx-mini-row"><span>MID</span><input data-mx-eq="eqMid" data-mx-key="${key}" type="range" min="-12" max="12" step="1" value="${m.eqMid}" class="hw-slider flex-1" /><span class="mx-val">${fmtDb(m.eqMid)}</span></label>
              <label class="mx-mini-row"><span>LO</span><input data-mx-eq="eqLow" data-mx-key="${key}" type="range" min="-12" max="12" step="1" value="${m.eqLow}" class="hw-slider flex-1" /><span class="mx-val">${fmtDb(m.eqLow)}</span></label>
            </div>

            <!-- Send FX -->
            <div class="bg-[#141517] border border-[#262930] rounded-[3px] p-1.5 flex flex-col gap-1">
              <span class="text-[8.5px] font-semibold uppercase tracking-wider text-[#8C8880]">Sends &amp; Drive</span>
              <label class="mx-mini-row"><span>REV</span><input data-mx-fx="reverbSend" data-mx-key="${key}" type="range" min="0" max="100" value="${m.reverbSend}" class="hw-slider flex-1" /><span class="mx-val">${Math.round(m.reverbSend)}</span></label>
              <label class="mx-mini-row"><span>DLY</span><input data-mx-fx="delaySend" data-mx-key="${key}" type="range" min="0" max="100" value="${m.delaySend}" class="hw-slider flex-1" /><span class="mx-val">${Math.round(m.delaySend)}</span></label>
              <label class="mx-mini-row"><span>CHO</span><input data-mx-fx="chorusSend" data-mx-key="${key}" type="range" min="0" max="100" value="${m.chorusSend}" class="hw-slider flex-1" /><span class="mx-val">${Math.round(m.chorusSend)}</span></label>
              <label class="mx-mini-row"><span>DRV</span><input data-mx-fx="drive" data-mx-key="${key}" type="range" min="0" max="100" value="${m.drive}" class="hw-slider vermilion flex-1" /><span class="mx-val">${Math.round(m.drive)}</span></label>
            </div>

            <!-- Pan -->
            <div class="px-0.5">
              <div class="flex justify-between text-[9px] text-[#A6A196]"><span>PAN</span><span class="mx-pan-val font-mono-tech text-[#E8E4DA]">${fmtPan(m.pan)}</span></div>
              <input data-mx-pan="${key}" type="range" min="-1" max="1" step="0.02" value="${m.pan}" class="hw-slider w-full" />
            </div>

            <!-- VU Meter + Volume Fader -->
            <div class="flex items-center gap-2 bg-[#111215] border border-[#24272D] rounded-[3px] px-2 py-1.5 flex-1 min-h-[76px]">
              <div class="vu-well">
                <div class="vu-fill" data-vu-key="${key}" style="height:0%"></div>
              </div>
              <div class="flex flex-col flex-1 gap-1 justify-center">
                <div class="flex justify-between text-[9px] text-[#A6A196]"><span>VOL</span><span class="mx-vol-val font-mono-tech text-[#E8E4DA]">${Math.round(track.volume * 100)}%</span></div>
                <input data-mx-vol="${key}" type="range" min="0" max="1" step="0.02" value="${track.volume}" class="hw-slider w-full" />
                <div class="grid grid-cols-2 gap-1 mt-1">
                  <button type="button" data-mx-mute="${key}" class="hw-btn py-0.5 text-[9.5px] font-mono-tech ${track.muted ? 'primary-active' : ''}">M</button>
                  <button type="button" data-mx-solo="${key}" class="hw-btn py-0.5 text-[9.5px] font-mono-tech ${track.solo ? 'bg-[#E5A23A] text-[#141517] border-[#B87D22]' : ''}">S</button>
                </div>
              </div>
            </div>
          </div>
        </div>
      `;
    })
    .join('');

  // Render Master Bus & Global FX Return Strip
  const ms = state.master;
  masterEl.innerHTML = `
    <div class="h-[3px] w-full rounded-t-[2px] bg-[#E05A3A]"></div>
    <div class="p-2.5 flex flex-col gap-2">
      <div>
        <div class="text-[11px] font-bold tracking-wider text-[#E8E4DA]">MASTER BUS</div>
        <div class="text-[9px] text-[#9A958B]">Returns, EQ, Glue &amp; Limiter</div>
      </div>

      <div class="bg-[#141517] border border-[#262930] rounded-[3px] p-2 flex flex-col gap-1.5">
        <div class="flex items-center justify-between">
          <span class="text-[9px] font-semibold uppercase tracking-wider text-[#7CC4FA]">Global Reverb</span>
          <select id="mx-rev-type" class="hw-select text-[9.5px] py-0.5 px-1">
            <option value="room"${ms.reverbType === 'room' ? ' selected' : ''}>Room</option>
            <option value="hall"${ms.reverbType === 'hall' ? ' selected' : ''}>Hall</option>
            <option value="plate"${ms.reverbType === 'plate' ? ' selected' : ''}>Plate</option>
            <option value="cathedral"${ms.reverbType === 'cathedral' ? ' selected' : ''}>Cathedral</option>
          </select>
        </div>
        <label class="mx-mini-row"><span>RET</span><input data-master="reverbReturn" type="range" min="0" max="100" value="${ms.reverbReturn}" class="hw-slider flex-1" /><span class="mx-val">${ms.reverbReturn}%</span></label>
      </div>

      <div class="bg-[#141517] border border-[#262930] rounded-[3px] p-2 flex flex-col gap-1.5">
        <div class="flex items-center justify-between">
          <span class="text-[9px] font-semibold uppercase tracking-wider text-[#6FD1AE]">Sync Delay</span>
          <select id="mx-dly-div" class="hw-select text-[9.5px] py-0.5 px-1">
            <option value="1/8"${ms.delayDivision === '1/8' ? ' selected' : ''}>1/8</option>
            <option value="1/8d"${ms.delayDivision === '1/8d' ? ' selected' : ''}>1/8 Dot</option>
            <option value="3/16"${ms.delayDivision === '3/16' ? ' selected' : ''}>3/16</option>
            <option value="1/4"${ms.delayDivision === '1/4' ? ' selected' : ''}>1/4</option>
            <option value="1/4d"${ms.delayDivision === '1/4d' ? ' selected' : ''}>1/4 Dot</option>
          </select>
        </div>
        <label class="mx-mini-row"><span>FB</span><input data-master="delayFeedback" type="range" min="0" max="85" value="${ms.delayFeedback}" class="hw-slider flex-1" /><span class="mx-val">${ms.delayFeedback}%</span></label>
        <label class="mx-mini-row"><span>TONE</span><input data-master="delayTone" type="range" min="600" max="10000" step="100" value="${ms.delayTone}" class="hw-slider flex-1" /><span class="mx-val">${(ms.delayTone / 1000).toFixed(1)}k</span></label>
        <label class="mx-mini-row"><span>RET</span><input data-master="delayReturn" type="range" min="0" max="100" value="${ms.delayReturn}" class="hw-slider flex-1" /><span class="mx-val">${ms.delayReturn}%</span></label>
      </div>

      <div class="bg-[#141517] border border-[#262930] rounded-[3px] p-2 flex flex-col gap-1">
        <span class="text-[9px] font-semibold uppercase tracking-wider text-[#E5A23A]">Master EQ</span>
        <label class="mx-mini-row"><span>HI</span><input data-master="eqHigh" type="range" min="-12" max="12" step="1" value="${ms.eqHigh}" class="hw-slider flex-1" /><span class="mx-val">${fmtDb(ms.eqHigh)}</span></label>
        <label class="mx-mini-row"><span>MID</span><input data-master="eqMid" type="range" min="-12" max="12" step="1" value="${ms.eqMid}" class="hw-slider flex-1" /><span class="mx-val">${fmtDb(ms.eqMid)}</span></label>
        <label class="mx-mini-row"><span>LO</span><input data-master="eqLow" type="range" min="-12" max="12" step="1" value="${ms.eqLow}" class="hw-slider flex-1" /><span class="mx-val">${fmtDb(ms.eqLow)}</span></label>
      </div>

      <div class="bg-[#141517] border border-[#262930] rounded-[3px] p-2 flex flex-col gap-1">
        <span class="text-[9px] font-semibold uppercase tracking-wider text-[#E05A3A]">Glue Comp / Limiter</span>
        <label class="mx-mini-row"><span>THR</span><input data-master="compThreshold" type="range" min="-40" max="0" step="1" value="${ms.compThreshold}" class="hw-slider flex-1" /><span class="mx-val">${fmtDb(ms.compThreshold)}</span></label>
        <label class="mx-mini-row"><span>RAT</span><input data-master="compRatio" type="range" min="1" max="12" step="0.5" value="${ms.compRatio}" class="hw-slider flex-1" /><span class="mx-val">${ms.compRatio}:1</span></label>
        <label class="mx-mini-row"><span>LIM</span><input data-master="limiterCeiling" type="range" min="-12" max="0" step="0.5" value="${ms.limiterCeiling}" class="hw-slider vermilion flex-1" /><span class="mx-val">${ms.limiterCeiling}dB</span></label>
      </div>
    </div>
  `;

  // Wire strip interactions
  const findTrack = (key: string) => getAllTracks(state).find((t) => getTrackKey(t) === key);

  container.querySelectorAll<HTMLButtonElement>('[data-mx-edit]').forEach((b) =>
    b.addEventListener('click', () => callbacks.onJumpToSoundLab(b.dataset.mxEdit!))
  );
  container.querySelectorAll<HTMLButtonElement>('[data-mx-del]').forEach((b) =>
    b.addEventListener('click', () => {
      if (removeExtraTrack(b.dataset.mxDel!)) {
        audioEngine.syncAllChannelStrips();
        callbacks.onChange();
        showToast('Removed extra instrument layer.');
      }
    })
  );
  container.querySelectorAll<HTMLSelectElement>('[data-mx-kit]').forEach((sel) =>
    sel.addEventListener('change', () => {
      state.drumKit = sel.value as DrumKitId;
      callbacks.onChange();
      showToast(`Switched drum kit to ${DRUM_KITS.find((k) => k.id === state.drumKit)?.label}.`);
    })
  );

  container.querySelectorAll<HTMLInputElement>('[data-mx-eq]').forEach((inp) =>
    inp.addEventListener('input', () => {
      const key = inp.dataset.mxKey!;
      const field = inp.dataset.mxEq as 'eqLow' | 'eqMid' | 'eqHigh';
      const t = findTrack(key);
      if (!t) return;
      const val = Number(inp.value);
      getTrackMixer(t)[field] = val;
      const lbl = inp.nextElementSibling;
      if (lbl) lbl.textContent = fmtDb(val);
      audioEngine.syncChannelStrip(key);
    })
  );
  container.querySelectorAll<HTMLInputElement>('[data-mx-fx]').forEach((inp) =>
    inp.addEventListener('input', () => {
      const key = inp.dataset.mxKey!;
      const field = inp.dataset.mxFx as 'reverbSend' | 'delaySend' | 'chorusSend' | 'drive';
      const t = findTrack(key);
      if (!t) return;
      const val = Number(inp.value);
      getTrackMixer(t)[field] = val;
      if (field === 'reverbSend' && t.role !== 'rhythm') {
        t.synth.macros.space = val;
      }
      const lbl = inp.nextElementSibling;
      if (lbl) lbl.textContent = String(Math.round(val));
      audioEngine.syncChannelStrip(key);
    })
  );
  container.querySelectorAll<HTMLInputElement>('[data-mx-pan]').forEach((inp) =>
    inp.addEventListener('input', () => {
      const key = inp.dataset.mxPan!;
      const t = findTrack(key);
      if (!t) return;
      const val = Number(inp.value);
      getTrackMixer(t).pan = val;
      const lbl = inp.parentElement?.querySelector('.mx-pan-val');
      if (lbl) lbl.textContent = fmtPan(val);
      audioEngine.syncChannelStrip(key);
    })
  );
  container.querySelectorAll<HTMLInputElement>('[data-mx-vol]').forEach((inp) =>
    inp.addEventListener('input', () => {
      const key = inp.dataset.mxVol!;
      const t = findTrack(key);
      if (!t) return;
      const val = Number(inp.value);
      t.volume = val;
      const lbl = inp.parentElement?.querySelector('.mx-vol-val');
      if (lbl) lbl.textContent = `${Math.round(val * 100)}%`;
      audioEngine.syncChannelStrip(key);
    })
  );
  container.querySelectorAll<HTMLButtonElement>('[data-mx-mute]').forEach((b) =>
    b.addEventListener('click', () => {
      const t = findTrack(b.dataset.mxMute!);
      if (!t) return;
      t.muted = !t.muted;
      callbacks.onChange();
    })
  );
  container.querySelectorAll<HTMLButtonElement>('[data-mx-solo]').forEach((b) =>
    b.addEventListener('click', () => {
      const t = findTrack(b.dataset.mxSolo!);
      if (!t) return;
      t.solo = !t.solo;
      callbacks.onChange();
    })
  );

  // Master controls
  masterEl.querySelector<HTMLSelectElement>('#mx-rev-type')?.addEventListener('change', (e) => {
    state.master.reverbType = (e.target as HTMLSelectElement).value as ReverbType;
    audioEngine.ensureInit();
    audioEngine.syncMasterFX();
    showToast(`Reverb room changed to ${state.master.reverbType}.`);
  });
  masterEl.querySelector<HTMLSelectElement>('#mx-dly-div')?.addEventListener('change', (e) => {
    state.master.delayDivision = (e.target as HTMLSelectElement).value as DelayDivision;
    audioEngine.syncMasterFX();
  });
  masterEl.querySelectorAll<HTMLInputElement>('[data-master]').forEach((inp) =>
    inp.addEventListener('input', () => {
      const field = inp.dataset.master as keyof typeof state.master;
      const val = Number(inp.value);
      (state.master[field] as number) = val;
      const lbl = inp.nextElementSibling;
      if (lbl) {
        if (field === 'delayTone') lbl.textContent = `${(val / 1000).toFixed(1)}k`;
        else if (field === 'compRatio') lbl.textContent = `${val}:1`;
        else if (field === 'eqLow' || field === 'eqMid' || field === 'eqHigh' || field === 'compThreshold') lbl.textContent = fmtDb(val);
        else if (field === 'limiterCeiling') lbl.textContent = `${val}dB`;
        else lbl.textContent = `${val}%`;
      }
      audioEngine.syncMasterFX();
    })
  );
}

export function updateMixerMeters(): void {
  document.querySelectorAll<HTMLDivElement>('[data-vu-key]').forEach((el) => {
    const key = el.dataset.vuKey!;
    const lvl = audioEngine.getChannelPeakLevel(key);
    const pct = Math.min(100, Math.round(lvl * 100));
    el.style.height = `${pct}%`;
    el.style.background =
      pct > 85 ? '#E05A3A' : pct > 62 ? '#E5A23A' : '#4FA88B';
  });
}

export function bindMixerAddTrackButton(onChange: () => void): void {
  document.getElementById('btn-mixer-add-track')?.addEventListener('click', () => {
    const added = addExtraTrack('violin');
    if (!added) {
      showToast('Maximum of 6 extra layers reached.', true);
      return;
    }
    audioEngine.syncAllChannelStrips();
    onChange();
    showToast(`Added "${added.name}" (${added.sub}) — switch to Piano Roll or Sounds to write & shape it!`);
  });
}
