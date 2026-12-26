import { audioEngine } from '../audio/engine';
import { computeEqCurvePoints } from '../audio/fxRack';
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
import type { DelayDivision, DriveMode, DrumKitId, ReverbType } from '../core/types';
import { showToast } from '../ui/toast';

function fmtDb(v: number): string {
  return `${v > 0 ? '+' : ''}${Math.round(v)}dB`;
}

function fmtPan(v: number): string {
  if (Math.abs(v) < 0.04) return 'C';
  return v < 0 ? `L${Math.round(Math.abs(v) * 100)}` : `R${Math.round(v * 100)}`;
}

function renderEqSvg(id: string, eq: { hpf?: number; low: number; mid: number; midFreq?: number; midQ?: number; high: number }, stroke: string, w = 156, h = 38): string {
  const pts = computeEqCurvePoints(eq, w, h);
  return `<svg data-eq-svg="${id}" viewBox="0 0 ${w} ${h}" class="w-full h-[38px] bg-[#0D0E10] border border-[#24272E] rounded-[2px] block">
    <line x1="0" y1="${h / 2}" x2="${w}" y2="${h / 2}" stroke="#2A2E37" stroke-width="0.75" stroke-dasharray="2 2"/>
    <polyline points="${pts}" fill="none" stroke="${stroke}" stroke-width="1.6" stroke-linejoin="round"/>
  </svg>`;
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
      const scOn = m.sidechainEnabled ?? (track.role === 'harmony' || track.role === 'bass');

      return `
        <div class="mixer-strip" data-strip-key="${key}" style="width:202px; overflow-y:auto;">
          <div class="h-[3px] w-full shrink-0" style="background:${accent}"></div>
          <div class="p-2 flex flex-col gap-1.5 flex-1">
            <div class="flex items-start justify-between gap-1">
              <div class="min-w-0">
                <div class="text-[10.5px] font-bold tracking-wider text-[#E8E4DA] truncate">${track.name}</div>
                <div class="text-[9px] text-[#9A958B] truncate">${subtitle}</div>
              </div>
              <div class="flex items-center gap-0.5 shrink-0">
                <button type="button" data-mx-sc="${key}" class="px-1 py-0.5 text-[8px] font-mono-tech rounded border cursor-pointer ${scOn ? 'bg-[#5A1E16] border-[#E05A3A] text-[#FFD1C7]' : 'bg-[#141517] border-[#323640] text-[#8C8880]'}" title="Sidechain ducking from Kick">SC</button>
                ${isRhythm ? '' : `<button type="button" data-mx-edit="${key}" class="px-1 py-0.5 text-[8px] font-mono-tech rounded bg-[#141517] border border-[#323640] text-[#B8B3A8] hover:text-white cursor-pointer" title="Edit sound">SYN</button>`}
                ${isExtra ? `<button type="button" data-mx-del="${key}" class="px-1 py-0.5 text-[8px] rounded bg-[#2B1715] border border-[#6E2D24] text-[#FFB4A2] cursor-pointer">×</button>` : ''}
              </div>
            </div>

            ${
              isRhythm
                ? `<select data-mx-kit class="lane-inst-select" title="Drum Kit Preset">
                    ${DRUM_KITS.map((k) => `<option value="${k.id}"${k.id === state.drumKit ? ' selected' : ''}>${k.label}</option>`).join('')}
                  </select>`
                : ''
            }

            <!-- Visual Parametric EQ + HPF -->
            <div class="bg-[#141517] border border-[#262930] rounded-[3px] p-1.5 flex flex-col gap-1">
              <div class="flex justify-between items-center">
                <span class="text-[8.5px] font-semibold uppercase tracking-wider text-[#8C8880]">Parametric EQ</span>
                <span class="text-[8px] font-mono-tech text-[#8C8880]">HPF ${Math.round(m.eqHpf ?? 20)}Hz</span>
              </div>
              ${renderEqSvg(key, { hpf: m.eqHpf ?? 20, low: m.eqLow, mid: m.eqMid, midFreq: m.eqMidFreq ?? 1200, midQ: m.eqMidQ ?? 1.0, high: m.eqHigh }, accent)}
              <label class="mx-mini-row"><span>HPF</span><input data-mx-eq="eqHpf" data-mx-key="${key}" type="range" min="20" max="400" step="5" value="${m.eqHpf ?? 20}" class="hw-slider flex-1" /><span class="mx-val">${Math.round(m.eqHpf ?? 20)}</span></label>
              <label class="mx-mini-row"><span>HI</span><input data-mx-eq="eqHigh" data-mx-key="${key}" type="range" min="-12" max="12" step="1" value="${m.eqHigh}" class="hw-slider flex-1" /><span class="mx-val">${fmtDb(m.eqHigh)}</span></label>
              <label class="mx-mini-row"><span>MID</span><input data-mx-eq="eqMid" data-mx-key="${key}" type="range" min="-12" max="12" step="1" value="${m.eqMid}" class="hw-slider flex-1" /><span class="mx-val">${fmtDb(m.eqMid)}</span></label>
              <label class="mx-mini-row"><span>MF</span><input data-mx-eq="eqMidFreq" data-mx-key="${key}" type="range" min="300" max="4000" step="50" value="${m.eqMidFreq ?? 1200}" class="hw-slider flex-1" /><span class="mx-val">${((m.eqMidFreq ?? 1200) / 1000).toFixed(1)}k</span></label>
              <label class="mx-mini-row"><span>LO</span><input data-mx-eq="eqLow" data-mx-key="${key}" type="range" min="-12" max="12" step="1" value="${m.eqLow}" class="hw-slider flex-1" /><span class="mx-val">${fmtDb(m.eqLow)}</span></label>
            </div>

            <!-- Insert FX Rack: Drive Mode, Bitcrusher, Phaser, Flanger, Trem, Auto-Pan, Width, Comp -->
            <div class="bg-[#141517] border border-[#262930] rounded-[3px] p-1.5 flex flex-col gap-1">
              <div class="flex justify-between items-center">
                <span class="text-[8.5px] font-semibold uppercase tracking-wider text-[#7CC4FA]">Insert FX Rack</span>
                <select data-mx-drvmode="${key}" class="bg-[#0D0E10] border border-[#2C2F35] rounded text-[8.5px] px-1 text-[#E8E4DA]">
                  <option value="soft"${(m.driveMode ?? 'soft') === 'soft' ? ' selected' : ''}>Soft</option>
                  <option value="tube"${m.driveMode === 'tube' ? ' selected' : ''}>Tube</option>
                  <option value="fuzz"${m.driveMode === 'fuzz' ? ' selected' : ''}>Fuzz</option>
                  <option value="fold"${m.driveMode === 'fold' ? ' selected' : ''}>Fold</option>
                </select>
              </div>
              <label class="mx-mini-row"><span>DRV</span><input data-mx-fx="drive" data-mx-key="${key}" type="range" min="0" max="100" value="${m.drive}" class="hw-slider vermilion flex-1" /><span class="mx-val">${Math.round(m.drive)}</span></label>
              <label class="mx-mini-row"><span>BIT</span><input data-mx-fx="bitcrushBits" data-mx-key="${key}" type="range" min="2" max="16" step="1" value="${m.bitcrushBits ?? 16}" class="hw-slider flex-1" /><span class="mx-val">${m.bitcrushBits ?? 16}b</span></label>
              <label class="mx-mini-row"><span>CRSH</span><input data-mx-fx="bitcrushMix" data-mx-key="${key}" type="range" min="0" max="100" value="${m.bitcrushMix ?? 0}" class="hw-slider flex-1" /><span class="mx-val">${Math.round(m.bitcrushMix ?? 0)}</span></label>
              <label class="mx-mini-row"><span>PHAS</span><input data-mx-fx="phaserMix" data-mx-key="${key}" type="range" min="0" max="100" value="${m.phaserMix ?? 0}" class="hw-slider flex-1" /><span class="mx-val">${Math.round(m.phaserMix ?? 0)}</span></label>
              <label class="mx-mini-row"><span>FLNG</span><input data-mx-fx="flangerMix" data-mx-key="${key}" type="range" min="0" max="100" value="${m.flangerMix ?? 0}" class="hw-slider flex-1" /><span class="mx-val">${Math.round(m.flangerMix ?? 0)}</span></label>
              <label class="mx-mini-row"><span>TREM</span><input data-mx-fx="tremoloDepth" data-mx-key="${key}" type="range" min="0" max="100" value="${m.tremoloDepth ?? 0}" class="hw-slider flex-1" /><span class="mx-val">${Math.round(m.tremoloDepth ?? 0)}</span></label>
              <label class="mx-mini-row"><span>APAN</span><input data-mx-fx="autoPanDepth" data-mx-key="${key}" type="range" min="0" max="100" value="${m.autoPanDepth ?? 0}" class="hw-slider flex-1" /><span class="mx-val">${Math.round(m.autoPanDepth ?? 0)}</span></label>
              <label class="mx-mini-row"><span>WIDE</span><input data-mx-fx="stereoWidth" data-mx-key="${key}" type="range" min="0" max="100" value="${m.stereoWidth ?? 0}" class="hw-slider flex-1" /><span class="mx-val">${Math.round(m.stereoWidth ?? 0)}</span></label>
              <label class="mx-mini-row"><span>CTHR</span><input data-mx-fx="compThreshold" data-mx-key="${key}" type="range" min="-40" max="0" value="${m.compThreshold ?? -18}" class="hw-slider flex-1" /><span class="mx-val">${Math.round(m.compThreshold ?? -18)}</span></label>
              <label class="mx-mini-row"><span>CRAT</span><input data-mx-fx="compRatio" data-mx-key="${key}" type="range" min="1" max="12" step="0.5" value="${m.compRatio ?? 1}" class="hw-slider flex-1" /><span class="mx-val">${m.compRatio ?? 1}:1</span></label>
            </div>

            <!-- Sends -->
            <div class="bg-[#141517] border border-[#262930] rounded-[3px] p-1.5 flex flex-col gap-1">
              <span class="text-[8.5px] font-semibold uppercase tracking-wider text-[#8C8880]">FX Sends</span>
              <label class="mx-mini-row"><span>REV</span><input data-mx-fx="reverbSend" data-mx-key="${key}" type="range" min="0" max="100" value="${m.reverbSend}" class="hw-slider flex-1" /><span class="mx-val">${Math.round(m.reverbSend)}</span></label>
              <label class="mx-mini-row"><span>DLY</span><input data-mx-fx="delaySend" data-mx-key="${key}" type="range" min="0" max="100" value="${m.delaySend}" class="hw-slider flex-1" /><span class="mx-val">${Math.round(m.delaySend)}</span></label>
              <label class="mx-mini-row"><span>CHO</span><input data-mx-fx="chorusSend" data-mx-key="${key}" type="range" min="0" max="100" value="${m.chorusSend}" class="hw-slider flex-1" /><span class="mx-val">${Math.round(m.chorusSend)}</span></label>
            </div>

            <!-- Pan & Fader -->
            <div class="px-0.5">
              <div class="flex justify-between text-[9px] text-[#A6A196]"><span>PAN</span><span class="mx-pan-val font-mono-tech text-[#E8E4DA]">${fmtPan(m.pan)}</span></div>
              <input data-mx-pan="${key}" type="range" min="-1" max="1" step="0.02" value="${m.pan}" class="hw-slider w-full" />
            </div>

            <div class="flex items-center gap-2 bg-[#111215] border border-[#24272D] rounded-[3px] px-2 py-1.5 min-h-[70px]">
              <div class="vu-well"><div class="vu-fill" data-vu-key="${key}" style="height:0%"></div></div>
              <div class="flex flex-col flex-1 gap-1 justify-center">
                <div class="flex justify-between text-[9px] text-[#A6A196]"><span>VOL</span><span class="mx-vol-val font-mono-tech text-[#E8E4DA]">${Math.round(track.volume * 100)}%</span></div>
                <input data-mx-vol="${key}" type="range" min="0" max="1" step="0.02" value="${track.volume}" class="hw-slider w-full" />
                <div class="grid grid-cols-2 gap-1 mt-0.5">
                  <button type="button" data-mx-mute="${key}" class="hw-btn py-0.5 text-[9px] font-mono-tech ${track.muted ? 'primary-active' : ''}">M</button>
                  <button type="button" data-mx-solo="${key}" class="hw-btn py-0.5 text-[9px] font-mono-tech ${track.solo ? 'bg-[#E5A23A] text-[#141517] border-[#B87D22]' : ''}">S</button>
                </div>
              </div>
            </div>
          </div>
        </div>
      `;
    })
    .join('');

  const ms = state.master;
  masterEl.innerHTML = `
    <div class="h-[3px] w-full shrink-0 bg-[#E05A3A]"></div>
    <div class="p-2.5 flex flex-col gap-2">
      <div>
        <div class="text-[11px] font-bold tracking-wider text-[#E8E4DA]">MASTER BUS</div>
        <div class="text-[9px] text-[#9A958B]">Reverb, Ping-Pong, EQ &amp; Glue</div>
      </div>

      <div class="bg-[#141517] border border-[#262930] rounded-[3px] p-2 flex flex-col gap-1">
        <div class="flex items-center justify-between">
          <span class="text-[9px] font-semibold uppercase tracking-wider text-[#7CC4FA]">Global Reverb</span>
          <select id="mx-rev-type" class="hw-select text-[9px] py-0.5 px-1">
            <option value="room"${ms.reverbType === 'room' ? ' selected' : ''}>Room</option>
            <option value="hall"${ms.reverbType === 'hall' ? ' selected' : ''}>Hall</option>
            <option value="plate"${ms.reverbType === 'plate' ? ' selected' : ''}>Plate</option>
            <option value="cathedral"${ms.reverbType === 'cathedral' ? ' selected' : ''}>Cathedral</option>
          </select>
        </div>
        <label class="mx-mini-row"><span>DEC</span><input data-master="reverbDecay" type="range" min="0.3" max="5.0" step="0.1" value="${ms.reverbDecay ?? 1.6}" class="hw-slider flex-1" /><span class="mx-val">${(ms.reverbDecay ?? 1.6).toFixed(1)}s</span></label>
        <label class="mx-mini-row"><span>PRE</span><input data-master="reverbPreDelay" type="range" min="0" max="120" step="2" value="${ms.reverbPreDelay ?? 16}" class="hw-slider flex-1" /><span class="mx-val">${Math.round(ms.reverbPreDelay ?? 16)}ms</span></label>
        <label class="mx-mini-row"><span>DMP</span><input data-master="reverbDamping" type="range" min="0.15" max="1" step="0.05" value="${ms.reverbDamping ?? 0.85}" class="hw-slider flex-1" /><span class="mx-val">${Math.round((ms.reverbDamping ?? 0.85) * 100)}%</span></label>
        <label class="mx-mini-row"><span>RET</span><input data-master="reverbReturn" type="range" min="0" max="100" value="${ms.reverbReturn}" class="hw-slider flex-1" /><span class="mx-val">${ms.reverbReturn}%</span></label>
      </div>

      <div class="bg-[#141517] border border-[#262930] rounded-[3px] p-2 flex flex-col gap-1">
        <div class="flex items-center justify-between gap-1">
          <span class="text-[9px] font-semibold uppercase tracking-wider text-[#6FD1AE]">Stereo Delay</span>
          <button id="mx-dly-pp" type="button" class="hw-btn py-0 px-1 text-[8.5px]${(ms.delayPingPong ?? true) ? ' active' : ''}">Ping-Pong</button>
        </div>
        <select id="mx-dly-div" class="hw-select text-[9.5px] py-0.5 px-1">
          <option value="1/8"${ms.delayDivision === '1/8' ? ' selected' : ''}>1/8</option>
          <option value="1/8d"${ms.delayDivision === '1/8d' ? ' selected' : ''}>1/8 Dot</option>
          <option value="3/16"${ms.delayDivision === '3/16' ? ' selected' : ''}>3/16</option>
          <option value="1/4"${ms.delayDivision === '1/4' ? ' selected' : ''}>1/4</option>
          <option value="1/4d"${ms.delayDivision === '1/4d' ? ' selected' : ''}>1/4 Dot</option>
        </select>
        <label class="mx-mini-row"><span>FB</span><input data-master="delayFeedback" type="range" min="0" max="85" value="${ms.delayFeedback}" class="hw-slider flex-1" /><span class="mx-val">${ms.delayFeedback}%</span></label>
        <label class="mx-mini-row"><span>TONE</span><input data-master="delayTone" type="range" min="600" max="10000" step="100" value="${ms.delayTone}" class="hw-slider flex-1" /><span class="mx-val">${(ms.delayTone / 1000).toFixed(1)}k</span></label>
        <label class="mx-mini-row"><span>RET</span><input data-master="delayReturn" type="range" min="0" max="100" value="${ms.delayReturn}" class="hw-slider flex-1" /><span class="mx-val">${ms.delayReturn}%</span></label>
      </div>

      <div class="bg-[#141517] border border-[#262930] rounded-[3px] p-2 flex flex-col gap-1">
        <span class="text-[9px] font-semibold uppercase tracking-wider text-[#E5A23A]">Master EQ</span>
        ${renderEqSvg('__master__', { low: ms.eqLow, mid: ms.eqMid, high: ms.eqHigh }, '#E5A23A', 176, 38)}
        <label class="mx-mini-row"><span>HI</span><input data-master="eqHigh" type="range" min="-12" max="12" step="1" value="${ms.eqHigh}" class="hw-slider flex-1" /><span class="mx-val">${fmtDb(ms.eqHigh)}</span></label>
        <label class="mx-mini-row"><span>MID</span><input data-master="eqMid" type="range" min="-12" max="12" step="1" value="${ms.eqMid}" class="hw-slider flex-1" /><span class="mx-val">${fmtDb(ms.eqMid)}</span></label>
        <label class="mx-mini-row"><span>LO</span><input data-master="eqLow" type="range" min="-12" max="12" step="1" value="${ms.eqLow}" class="hw-slider flex-1" /><span class="mx-val">${fmtDb(ms.eqLow)}</span></label>
      </div>

      <div class="bg-[#141517] border border-[#262930] rounded-[3px] p-2 flex flex-col gap-1">
        <span class="text-[9px] font-semibold uppercase tracking-wider text-[#E05A3A]">Glue, SC &amp; Limiter</span>
        <label class="mx-mini-row"><span>THR</span><input data-master="compThreshold" type="range" min="-40" max="0" step="1" value="${ms.compThreshold}" class="hw-slider flex-1" /><span class="mx-val">${fmtDb(ms.compThreshold)}</span></label>
        <label class="mx-mini-row"><span>RAT</span><input data-master="compRatio" type="range" min="1" max="12" step="0.5" value="${ms.compRatio}" class="hw-slider flex-1" /><span class="mx-val">${ms.compRatio}:1</span></label>
        <label class="mx-mini-row"><span>SCR</span><input data-master="sidechainRelease" type="range" min="0.05" max="0.6" step="0.01" value="${ms.sidechainRelease ?? 0.22}" class="hw-slider flex-1" /><span class="mx-val">${Math.round((ms.sidechainRelease ?? 0.22) * 1000)}ms</span></label>
        <label class="mx-mini-row"><span>LIM</span><input data-master="limiterCeiling" type="range" min="-12" max="0" step="0.5" value="${ms.limiterCeiling}" class="hw-slider vermilion flex-1" /><span class="mx-val">${ms.limiterCeiling}dB</span></label>
      </div>
    </div>
  `;

  const findTrack = (key: string) => getAllTracks(state).find((t) => getTrackKey(t) === key);
  const refreshEqSvg = (key: string, eq: { hpf?: number; low: number; mid: number; midFreq?: number; midQ?: number; high: number }) => {
    const svg = document.querySelector<SVGSVGElement>(`[data-eq-svg="${key}"]`);
    const poly = svg?.querySelector('polyline');
    if (poly) poly.setAttribute('points', computeEqCurvePoints(eq, key === '__master__' ? 176 : 156, 38));
  };

  container.querySelectorAll<HTMLButtonElement>('[data-mx-edit]').forEach((b) =>
    b.addEventListener('click', () => callbacks.onJumpToSoundLab(b.dataset.mxEdit!))
  );
  container.querySelectorAll<HTMLButtonElement>('[data-mx-sc]').forEach((b) =>
    b.addEventListener('click', () => {
      const key = b.dataset.mxSc!;
      const t = findTrack(key);
      if (!t) return;
      const m = getTrackMixer(t);
      const cur = m.sidechainEnabled ?? (t.role === 'harmony' || t.role === 'bass');
      m.sidechainEnabled = !cur;
      audioEngine.syncChannelStrip(key);
      callbacks.onChange();
    })
  );
  container.querySelectorAll<HTMLButtonElement>('[data-mx-del]').forEach((b) =>
    b.addEventListener('click', () => {
      if (removeExtraTrack(b.dataset.mxDel!)) { audioEngine.syncAllChannelStrips(); callbacks.onChange(); showToast('Removed layer.'); }
    })
  );
  container.querySelectorAll<HTMLSelectElement>('[data-mx-kit]').forEach((sel) =>
    sel.addEventListener('change', () => { state.drumKit = sel.value as DrumKitId; callbacks.onChange(); })
  );
  container.querySelectorAll<HTMLSelectElement>('[data-mx-drvmode]').forEach((sel) =>
    sel.addEventListener('change', () => {
      const key = sel.dataset.mxDrvmode!;
      const t = findTrack(key);
      if (!t) return;
      getTrackMixer(t).driveMode = sel.value as DriveMode;
      audioEngine.syncChannelStrip(key);
    })
  );
  container.querySelectorAll<HTMLInputElement>('[data-mx-eq]').forEach((inp) =>
    inp.addEventListener('input', () => {
      const key = inp.dataset.mxKey!;
      const field = inp.dataset.mxEq as 'eqHpf' | 'eqLow' | 'eqMid' | 'eqMidFreq' | 'eqHigh';
      const t = findTrack(key);
      if (!t) return;
      const val = Number(inp.value);
      const m = getTrackMixer(t);
      m[field] = val;
      const lbl = inp.nextElementSibling;
      if (lbl) lbl.textContent = field === 'eqHpf' ? String(Math.round(val)) : field === 'eqMidFreq' ? `${(val / 1000).toFixed(1)}k` : fmtDb(val);
      refreshEqSvg(key, { hpf: m.eqHpf, low: m.eqLow, mid: m.eqMid, midFreq: m.eqMidFreq, midQ: m.eqMidQ, high: m.eqHigh });
      audioEngine.syncChannelStrip(key);
    })
  );
  container.querySelectorAll<HTMLInputElement>('[data-mx-fx]').forEach((inp) =>
    inp.addEventListener('input', () => {
      const key = inp.dataset.mxKey!;
      const field = inp.dataset.mxFx as keyof ReturnType<typeof getTrackMixer>;
      const t = findTrack(key);
      if (!t) return;
      const val = Number(inp.value);
      const m = getTrackMixer(t);
      (m[field] as number) = val;
      if (field === 'reverbSend' && t.role !== 'rhythm') t.synth.macros.space = val;
      const lbl = inp.nextElementSibling;
      if (lbl) lbl.textContent = field === 'bitcrushBits' ? `${val}b` : field === 'compRatio' ? `${val}:1` : String(Math.round(val));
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
      t.volume = Number(inp.value);
      const lbl = inp.parentElement?.querySelector('.mx-vol-val');
      if (lbl) lbl.textContent = `${Math.round(t.volume * 100)}%`;
      audioEngine.syncChannelStrip(key);
    })
  );
  container.querySelectorAll<HTMLButtonElement>('[data-mx-mute]').forEach((b) =>
    b.addEventListener('click', () => { const t = findTrack(b.dataset.mxMute!); if (t) { t.muted = !t.muted; callbacks.onChange(); } })
  );
  container.querySelectorAll<HTMLButtonElement>('[data-mx-solo]').forEach((b) =>
    b.addEventListener('click', () => { const t = findTrack(b.dataset.mxSolo!); if (t) { t.solo = !t.solo; callbacks.onChange(); } })
  );

  masterEl.querySelector<HTMLSelectElement>('#mx-rev-type')?.addEventListener('change', (e) => {
    state.master.reverbType = (e.target as HTMLSelectElement).value as ReverbType;
    audioEngine.ensureInit(); audioEngine.syncMasterFX();
    showToast(`Reverb room: ${state.master.reverbType}`);
  });
  masterEl.querySelector<HTMLButtonElement>('#mx-dly-pp')?.addEventListener('click', (e) => {
    state.master.delayPingPong = !(state.master.delayPingPong ?? true);
    (e.currentTarget as HTMLButtonElement).classList.toggle('active', state.master.delayPingPong);
    audioEngine.syncMasterFX();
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
        else if (field === 'reverbDecay') lbl.textContent = `${val.toFixed(1)}s`;
        else if (field === 'reverbPreDelay') lbl.textContent = `${Math.round(val)}ms`;
        else if (field === 'reverbDamping') lbl.textContent = `${Math.round(val * 100)}%`;
        else if (field === 'sidechainRelease') lbl.textContent = `${Math.round(val * 1000)}ms`;
        else if (field === 'eqLow' || field === 'eqMid' || field === 'eqHigh' || field === 'compThreshold') lbl.textContent = fmtDb(val);
        else if (field === 'limiterCeiling') lbl.textContent = `${val}dB`;
        else lbl.textContent = `${val}%`;
      }
      if (field === 'eqLow' || field === 'eqMid' || field === 'eqHigh') {
        refreshEqSvg('__master__', { low: state.master.eqLow, mid: state.master.eqMid, high: state.master.eqHigh });
      }
      audioEngine.syncMasterFX();
    })
  );
}

export function updateMixerMeters(): void {
  document.querySelectorAll<HTMLDivElement>('[data-vu-key]').forEach((el) => {
    const lvl = audioEngine.getChannelPeakLevel(el.dataset.vuKey!);
    const pct = Math.min(100, Math.round(lvl * 100));
    el.style.height = `${pct}%`;
    el.style.background = pct > 85 ? '#E05A3A' : pct > 62 ? '#E5A23A' : '#4FA88B';
  });
}

export function bindMixerAddTrackButton(onChange: () => void): void {
  document.getElementById('btn-mixer-add-track')?.addEventListener('click', () => {
    const added = addExtraTrack('violin');
    if (!added) { showToast('Maximum of 6 extra layers reached.', true); return; }
    audioEngine.syncAllChannelStrips();
    onChange();
    showToast(`Added "${added.name}" (${added.sub})!`);
  });
}
