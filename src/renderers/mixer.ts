import { audioEngine } from '../audio/engine';
import { computeEqCurvePoints } from '../audio/fxRack';
import { DRUM_KITS, getTrackColor } from '../core/constants';
import {
  addCoreTrack,
  addExtraTrack,
  getAllTracks,
  getRemovedCoreTracks,
  getTrackCustomName,
  getTrackDisplayName,
  getTrackInstrumentLabel,
  getTrackKey,
  getTrackMixer,
  getTrackSubLabel,
  moveTrackInOrder,
  removeCoreTrack,
  removeExtraTrack,
  renameTrack,
  state,
} from '../core/state';
import type { CoreRemovableTrackKey, DelayDivision, DriveMode, DrumKitId, ReverbType } from '../core/types';
import { markTrackAddedForAnim } from './scoreDraw';
import { showToast } from '../ui/toast';

const CORE_META: Record<CoreRemovableTrackKey, { color: string }> = {
  harmony: { color: '#E5A23A' },
  bass: { color: '#4FA88B' },
  rhythm: { color: '#E8E4DA' },
};

function escHtml(text: string): string {
  return text.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
}

function fmtDb(v: number): string {
  return `${v > 0 ? '+' : ''}${Math.round(v)}dB`;
}

function fmtPan(v: number): string {
  if (Math.abs(v) < 0.04) return 'C';
  return v < 0 ? `L${Math.round(Math.abs(v) * 100)}` : `R${Math.round(v * 100)}`;
}

interface SliderRowSpec {
  label: string;
  field: string;
  min: number;
  max: number;
  step: number;
  val: number;
  txt: string;
  vermilion?: boolean;
}

function renderSliderRows(attrPrefix: string, keyAttr: string, rows: SliderRowSpec[]): string {
  return rows
    .map(
      (r) =>
        `<label class="mx-mini-row"><span>${r.label}</span><input ${attrPrefix}="${r.field}" ${keyAttr} type="range" min="${r.min}" max="${r.max}" step="${r.step}" value="${r.val}" class="hw-slider${r.vermilion ? ' vermilion' : ''} flex-1" /><span class="mx-val">${r.txt}</span></label>`
    )
    .join('');
}

function renderEqSvg(id: string, eq: { hpf?: number; low: number; mid: number; midFreq?: number; midQ?: number; high: number }, stroke: string, w = 156, h = 38): string {
  return `<svg data-eq-svg="${id}" viewBox="0 0 ${w} ${h}" class="w-full h-[38px] bg-[#0D0E10] border border-[#24272E] rounded-[2px] block"><line x1="0" y1="${h / 2}" x2="${w}" y2="${h / 2}" stroke="#2A2E37" stroke-width="0.75" stroke-dasharray="2 2"/><polyline points="${computeEqCurvePoints(eq, w, h)}" fill="none" stroke="${stroke}" stroke-width="1.6" stroke-linejoin="round"/></svg>`;
}

export function renderMixerView(callbacks: { onChange: () => void; onJumpToSoundLab: (trackId: string) => void }): void {
  const container = document.getElementById('mixer-strips');
  const masterEl = document.getElementById('mixer-master-strip');
  if (!container || !masterEl) return;

  container.innerHTML = getAllTracks(state).map((track) => {
    const key = getTrackKey(track);
    const m = getTrackMixer(track);
    const isRhythm = track.role === 'rhythm';
    const isRemovable = key !== 'melody';
    const accent = getTrackColor(track);
    const displayName = escHtml(getTrackDisplayName(track, state));
    const subtitle = escHtml(getTrackSubLabel(track, state));
    const scOn = m.sidechainEnabled ?? (track.role === 'harmony' || track.role === 'bass');

    const eqRows: SliderRowSpec[] = [
      { label: 'HPF', field: 'eqHpf', min: 20, max: 400, step: 5, val: m.eqHpf ?? 20, txt: String(Math.round(m.eqHpf ?? 20)) },
      { label: 'HI', field: 'eqHigh', min: -12, max: 12, step: 1, val: m.eqHigh, txt: fmtDb(m.eqHigh) },
      { label: 'MID', field: 'eqMid', min: -12, max: 12, step: 1, val: m.eqMid, txt: fmtDb(m.eqMid) },
      { label: 'MF', field: 'eqMidFreq', min: 300, max: 4000, step: 50, val: m.eqMidFreq ?? 1200, txt: `${((m.eqMidFreq ?? 1200) / 1000).toFixed(1)}k` },
      { label: 'LO', field: 'eqLow', min: -12, max: 12, step: 1, val: m.eqLow, txt: fmtDb(m.eqLow) },
    ];
    const fxRows: SliderRowSpec[] = [
      { label: 'DRV', field: 'drive', min: 0, max: 100, step: 1, val: m.drive, txt: String(Math.round(m.drive)), vermilion: true },
      { label: 'BIT', field: 'bitcrushBits', min: 2, max: 16, step: 1, val: m.bitcrushBits ?? 16, txt: `${m.bitcrushBits ?? 16}b` },
      { label: 'CRSH', field: 'bitcrushMix', min: 0, max: 100, step: 1, val: m.bitcrushMix ?? 0, txt: String(Math.round(m.bitcrushMix ?? 0)) },
      { label: 'PHAS', field: 'phaserMix', min: 0, max: 100, step: 1, val: m.phaserMix ?? 0, txt: String(Math.round(m.phaserMix ?? 0)) },
      { label: 'FLNG', field: 'flangerMix', min: 0, max: 100, step: 1, val: m.flangerMix ?? 0, txt: String(Math.round(m.flangerMix ?? 0)) },
      { label: 'TREM', field: 'tremoloDepth', min: 0, max: 100, step: 1, val: m.tremoloDepth ?? 0, txt: String(Math.round(m.tremoloDepth ?? 0)) },
      { label: 'APAN', field: 'autoPanDepth', min: 0, max: 100, step: 1, val: m.autoPanDepth ?? 0, txt: String(Math.round(m.autoPanDepth ?? 0)) },
      { label: 'WIDE', field: 'stereoWidth', min: 0, max: 100, step: 1, val: m.stereoWidth ?? 0, txt: String(Math.round(m.stereoWidth ?? 0)) },
      { label: 'CTHR', field: 'compThreshold', min: -40, max: 0, step: 1, val: m.compThreshold ?? -18, txt: String(Math.round(m.compThreshold ?? -18)) },
      { label: 'CRAT', field: 'compRatio', min: 1, max: 12, step: 0.5, val: m.compRatio ?? 1, txt: `${m.compRatio ?? 1}:1` },
    ];
    const sendRows: SliderRowSpec[] = [
      { label: 'REV', field: 'reverbSend', min: 0, max: 100, step: 1, val: m.reverbSend, txt: String(Math.round(m.reverbSend)) },
      { label: 'DLY', field: 'delaySend', min: 0, max: 100, step: 1, val: m.delaySend, txt: String(Math.round(m.delaySend)) },
      { label: 'CHO', field: 'chorusSend', min: 0, max: 100, step: 1, val: m.chorusSend, txt: String(Math.round(m.chorusSend)) },
    ];

    return `
      <div class="mixer-strip" data-strip-key="${key}" style="width:228px; overflow-y:auto;">
        <div class="h-[3px] w-full shrink-0" style="background:${accent}"></div>
        <div class="p-2.5 flex flex-col gap-2 flex-1">
          <div class="flex items-start justify-between gap-1.5">
            <div class="flex items-start gap-0.5 min-w-0 flex-1">
              <span class="lane-drag-grip mt-0.5" data-mx-drag="${key}" title="Drag to reorder strip">⋮⋮</span>
              <div class="min-w-0 flex-1" data-mx-title-wrap="${key}">
                <div class="text-[12px] font-bold text-[#E8E4DA] truncate cursor-pointer hover:text-white" data-mx-rename="${key}" title="Double-click to set or clear optional name">${displayName}</div>
                ${subtitle ? `<div class="text-[10px] text-[#9A958B] truncate">${subtitle}</div>` : ''}
              </div>
            </div>
            <div class="flex items-center gap-1 shrink-0">
              <button type="button" data-mx-rename-btn="${key}" class="px-1 py-1 text-[10px] rounded bg-[#141517] border border-[#323640] text-[#8C8880] hover:text-white cursor-pointer" title="${getTrackCustomName(track) ? 'Edit or clear custom name' : 'Set optional name'}">✎</button>
              <button type="button" data-mx-sc="${key}" class="px-1.5 py-1 text-[10px] font-mono-tech font-semibold rounded border cursor-pointer ${scOn ? 'bg-[#5A1E16] border-[#E05A3A] text-[#FFD1C7]' : 'bg-[#141517] border-[#323640] text-[#8C8880]'}" title="Sidechain ducking from Kick">SC</button>
              ${isRhythm ? '' : `<button type="button" data-mx-edit="${key}" class="px-1.5 py-1 text-[10px] font-mono-tech font-semibold rounded bg-[#141517] border border-[#323640] text-[#B8B3A8] hover:text-white cursor-pointer" title="Edit sound">SYN</button>`}
              ${isRemovable ? `<button type="button" data-mx-del="${key}" class="px-1.5 py-1 text-[10px] rounded bg-[#2B1715] border border-[#6E2D24] text-[#FFB4A2] cursor-pointer" title="Remove ${displayName}">×</button>` : ''}
            </div>
          </div>
          ${isRhythm ? `<select data-mx-kit class="lane-inst-select" title="Drum Kit Preset">${DRUM_KITS.map((k) => `<option value="${k.id}"${k.id === state.drumKit ? ' selected' : ''}>${k.label}</option>`).join('')}</select>` : ''}
          <div class="bg-[#141517] border border-[#262930] rounded-[3px] p-2 flex flex-col gap-1">
            <div class="flex justify-between items-center"><span class="text-[9.5px] font-semibold uppercase tracking-wider text-[#8C8880]">Parametric EQ</span><span class="text-[9px] font-mono-tech text-[#8C8880]">HPF ${Math.round(m.eqHpf ?? 20)}Hz</span></div>
            ${renderEqSvg(key, { hpf: m.eqHpf ?? 20, low: m.eqLow, mid: m.eqMid, midFreq: m.eqMidFreq ?? 1200, midQ: m.eqMidQ ?? 1.0, high: m.eqHigh }, accent)}
            ${renderSliderRows('data-mx-eq', `data-mx-key="${key}"`, eqRows)}
          </div>
          <div class="bg-[#141517] border border-[#262930] rounded-[3px] p-2 flex flex-col gap-1">
            <div class="flex justify-between items-center">
              <span class="text-[9.5px] font-semibold uppercase tracking-wider text-[#7CC4FA]">Insert FX Rack</span>
              <select data-mx-drvmode="${key}" class="bg-[#0D0E10] border border-[#2C2F35] rounded text-[10px] px-1.5 py-0.5 text-[#E8E4DA]">
                ${(['soft', 'tube', 'fuzz', 'fold'] as const).map((dm) => `<option value="${dm}"${(m.driveMode ?? 'soft') === dm ? ' selected' : ''}>${dm[0].toUpperCase()}${dm.slice(1)}</option>`).join('')}
              </select>
            </div>
            ${renderSliderRows('data-mx-fx', `data-mx-key="${key}"`, fxRows)}
          </div>
          <div class="bg-[#141517] border border-[#262930] rounded-[3px] p-2 flex flex-col gap-1">
            <span class="text-[9.5px] font-semibold uppercase tracking-wider text-[#8C8880]">FX Sends</span>
            ${renderSliderRows('data-mx-fx', `data-mx-key="${key}"`, sendRows)}
          </div>
          <div class="px-0.5"><div class="flex justify-between text-[10.5px] text-[#A6A196]"><span>PAN</span><span class="mx-pan-val font-mono-tech text-[#E8E4DA]">${fmtPan(m.pan)}</span></div><input data-mx-pan="${key}" type="range" min="-1" max="1" step="0.02" value="${m.pan}" class="hw-slider w-full" /></div>
          <div class="flex items-center gap-2 bg-[#111215] border border-[#24272D] rounded-[3px] px-2 py-2 min-h-[78px]">
            <div class="vu-well"><div class="vu-fill" data-vu-key="${key}" style="height:0%"></div></div>
            <div class="flex flex-col flex-1 gap-1.5 justify-center">
              <div class="flex justify-between text-[10.5px] text-[#A6A196]"><span>VOL</span><span class="mx-vol-val font-mono-tech text-[#E8E4DA]">${Math.round(track.volume * 100)}%</span></div>
              <input data-mx-vol="${key}" type="range" min="0" max="1" step="0.02" value="${track.volume}" class="hw-slider w-full" />
              <div class="grid grid-cols-2 gap-1.5 mt-0.5">
                <button type="button" data-mx-mute="${key}" class="hw-btn py-1 text-[11.5px] font-mono-tech font-semibold ${track.muted ? 'primary-active' : ''}">M</button>
                <button type="button" data-mx-solo="${key}" class="hw-btn py-1 text-[11.5px] font-mono-tech font-semibold ${track.solo ? 'bg-[#E5A23A] text-[#141517] border-[#B87D22]' : ''}">S</button>
              </div>
            </div>
          </div>
        </div>
      </div>`;
  }).join('');

  const ms = state.master;
  masterEl.innerHTML = `
    <div class="h-[3px] w-full shrink-0 bg-[#E05A3A]"></div>
    <div class="p-2.5 flex flex-col gap-2">
      <div><div class="text-[12.5px] font-bold tracking-wider text-[#E8E4DA]">MASTER BUS</div><div class="text-[10.5px] text-[#9A958B]">Reverb, Ping-Pong, EQ &amp; Glue</div></div>
      <div class="bg-[#141517] border border-[#262930] rounded-[3px] p-2 flex flex-col gap-1">
        <div class="flex items-center justify-between"><span class="text-[10px] font-semibold uppercase tracking-wider text-[#7CC4FA]">Global Reverb</span>
          <select id="mx-rev-type" class="hw-select text-[11px] py-0.5 px-1.5 min-h-[26px]">${(['room', 'hall', 'plate', 'cathedral'] as const).map((rt) => `<option value="${rt}"${ms.reverbType === rt ? ' selected' : ''}>${rt[0].toUpperCase()}${rt.slice(1)}</option>`).join('')}</select>
        </div>
        ${renderSliderRows('data-master', '', [
          { label: 'DEC', field: 'reverbDecay', min: 0.3, max: 5.0, step: 0.1, val: ms.reverbDecay ?? 1.6, txt: `${(ms.reverbDecay ?? 1.6).toFixed(1)}s` },
          { label: 'PRE', field: 'reverbPreDelay', min: 0, max: 120, step: 2, val: ms.reverbPreDelay ?? 16, txt: `${Math.round(ms.reverbPreDelay ?? 16)}ms` },
          { label: 'DMP', field: 'reverbDamping', min: 0.15, max: 1, step: 0.05, val: ms.reverbDamping ?? 0.85, txt: `${Math.round((ms.reverbDamping ?? 0.85) * 100)}%` },
          { label: 'RET', field: 'reverbReturn', min: 0, max: 100, step: 1, val: ms.reverbReturn, txt: `${ms.reverbReturn}%` },
        ])}
      </div>
      <div class="bg-[#141517] border border-[#262930] rounded-[3px] p-2 flex flex-col gap-1">
        <div class="flex items-center justify-between gap-1"><span class="text-[10px] font-semibold uppercase tracking-wider text-[#6FD1AE]">Stereo Delay</span><button id="mx-dly-pp" type="button" class="hw-btn py-0.5 px-2 text-[10.5px] min-h-[26px]${(ms.delayPingPong ?? true) ? ' active' : ''}">Ping-Pong</button></div>
        <select id="mx-dly-div" class="hw-select text-[11px] py-0.5 px-1.5 min-h-[26px]">${[['1/8', '1/8'], ['1/8d', '1/8 Dot'], ['3/16', '3/16'], ['1/4', '1/4'], ['1/4d', '1/4 Dot']].map(([v, l]) => `<option value="${v}"${ms.delayDivision === v ? ' selected' : ''}>${l}</option>`).join('')}</select>
        ${renderSliderRows('data-master', '', [
          { label: 'FB', field: 'delayFeedback', min: 0, max: 85, step: 1, val: ms.delayFeedback, txt: `${ms.delayFeedback}%` },
          { label: 'TONE', field: 'delayTone', min: 600, max: 10000, step: 100, val: ms.delayTone, txt: `${(ms.delayTone / 1000).toFixed(1)}k` },
          { label: 'RET', field: 'delayReturn', min: 0, max: 100, step: 1, val: ms.delayReturn, txt: `${ms.delayReturn}%` },
        ])}
      </div>
      <div class="bg-[#141517] border border-[#262930] rounded-[3px] p-2 flex flex-col gap-1">
        <span class="text-[9px] font-semibold uppercase tracking-wider text-[#E5A23A]">Master EQ</span>
        ${renderEqSvg('__master__', { low: ms.eqLow, mid: ms.eqMid, high: ms.eqHigh }, '#E5A23A', 176, 38)}
        ${renderSliderRows('data-master', '', [
          { label: 'HI', field: 'eqHigh', min: -12, max: 12, step: 1, val: ms.eqHigh, txt: fmtDb(ms.eqHigh) },
          { label: 'MID', field: 'eqMid', min: -12, max: 12, step: 1, val: ms.eqMid, txt: fmtDb(ms.eqMid) },
          { label: 'LO', field: 'eqLow', min: -12, max: 12, step: 1, val: ms.eqLow, txt: fmtDb(ms.eqLow) },
        ])}
      </div>
      <div class="bg-[#141517] border border-[#262930] rounded-[3px] p-2 flex flex-col gap-1">
        <span class="text-[9px] font-semibold uppercase tracking-wider text-[#E05A3A]">Glue, SC &amp; Limiter</span>
        ${renderSliderRows('data-master', '', [
          { label: 'THR', field: 'compThreshold', min: -40, max: 0, step: 1, val: ms.compThreshold, txt: fmtDb(ms.compThreshold) },
          { label: 'RAT', field: 'compRatio', min: 1, max: 12, step: 0.5, val: ms.compRatio, txt: `${ms.compRatio}:1` },
          { label: 'SCR', field: 'sidechainRelease', min: 0.05, max: 0.6, step: 0.01, val: ms.sidechainRelease ?? 0.22, txt: `${Math.round((ms.sidechainRelease ?? 0.22) * 1000)}ms` },
          { label: 'LIM', field: 'limiterCeiling', min: -12, max: 0, step: 0.5, val: ms.limiterCeiling, txt: `${ms.limiterCeiling}dB`, vermilion: true },
        ])}
      </div>
    </div>`;

  const findTrack = (key: string) => getAllTracks(state).find((t) => getTrackKey(t) === key);
  const refreshEqSvg = (key: string, eq: { hpf?: number; low: number; mid: number; midFreq?: number; midQ?: number; high: number }) => {
    const poly = document.querySelector<SVGSVGElement>(`[data-eq-svg="${key}"]`)?.querySelector('polyline');
    if (poly) poly.setAttribute('points', computeEqCurvePoints(eq, key === '__master__' ? 176 : 156, 38));
  };

  const startInlineMixerRename = (key: string) => {
    const t = findTrack(key);
    const wrap = container.querySelector<HTMLElement>(`[data-mx-title-wrap="${key}"]`);
    if (!t || !wrap || wrap.querySelector('.lane-inline-name-input')) return;
    const prevNodes = Array.from(wrap.childNodes);
    const inp = document.createElement('input');
    inp.type = 'text';
    inp.maxLength = 24;
    inp.value = getTrackCustomName(t);
    inp.placeholder = getTrackInstrumentLabel(t, state);
    inp.className = 'lane-inline-name-input';
    inp.setAttribute('aria-label', 'Optional line name');
    wrap.replaceChildren(inp);

    let done = false;
    const finish = (save: boolean) => {
      if (done) return;
      done = true;
      if (save) { renameTrack(key, inp.value); callbacks.onChange(); }
      else wrap.replaceChildren(...prevNodes);
    };
    inp.addEventListener('pointerdown', (e) => e.stopPropagation());
    inp.addEventListener('click', (e) => e.stopPropagation());
    inp.addEventListener('keydown', (e) => {
      e.stopPropagation();
      if (e.key === 'Enter') { e.preventDefault(); finish(true); }
      else if (e.key === 'Escape') { e.preventDefault(); finish(false); }
    });
    inp.addEventListener('blur', () => finish(true));
    requestAnimationFrame(() => { inp.focus(); inp.select(); });
  };
  container.querySelectorAll<HTMLElement>('[data-mx-rename]').forEach((el) => el.addEventListener('dblclick', () => startInlineMixerRename(el.dataset.mxRename!)));
  container.querySelectorAll<HTMLButtonElement>('[data-mx-rename-btn]').forEach((b) => b.addEventListener('click', () => startInlineMixerRename(b.dataset.mxRenameBtn!)));

  let draggedStripKey: string | null = null;
  const clearStripDrop = () => {
    container.querySelectorAll<HTMLElement>('.mixer-strip[data-strip-key]').forEach((s) => {
      s.classList.remove('is-strip-dragging', 'is-strip-drop-before', 'is-strip-drop-after');
      s.draggable = false;
    });
  };
  container.querySelectorAll<HTMLElement>('[data-mx-drag]').forEach((grip) => {
    grip.addEventListener('pointerdown', (e) => {
      e.stopPropagation();
      const strip = grip.closest<HTMLElement>('.mixer-strip');
      if (strip) strip.draggable = true;
    });
    grip.addEventListener('pointerup', () => {
      const strip = grip.closest<HTMLElement>('.mixer-strip');
      if (strip && !draggedStripKey) strip.draggable = false;
    });
  });
  container.querySelectorAll<HTMLElement>('.mixer-strip[data-strip-key]').forEach((strip) => {
    const key = strip.dataset.stripKey!;
    strip.addEventListener('dragstart', (e) => {
      draggedStripKey = key;
      strip.classList.add('is-strip-dragging');
      if (e.dataTransfer) {
        e.dataTransfer.effectAllowed = 'move';
        e.dataTransfer.setData('text/plain', key);
      }
    });
    strip.addEventListener('dragover', (e) => {
      if (!draggedStripKey || draggedStripKey === key) return;
      e.preventDefault();
      if (e.dataTransfer) e.dataTransfer.dropEffect = 'move';
      const rect = strip.getBoundingClientRect();
      const before = e.clientX < rect.left + rect.width / 2;
      strip.classList.toggle('is-strip-drop-before', before);
      strip.classList.toggle('is-strip-drop-after', !before);
    });
    strip.addEventListener('dragleave', () => {
      strip.classList.remove('is-strip-drop-before', 'is-strip-drop-after');
    });
    strip.addEventListener('drop', (e) => {
      e.preventDefault();
      const from = draggedStripKey;
      const rect = strip.getBoundingClientRect();
      const pos: 'before' | 'after' = e.clientX < rect.left + rect.width / 2 ? 'before' : 'after';
      draggedStripKey = null;
      clearStripDrop();
      if (from && from !== key && moveTrackInOrder(from, key, pos)) {
        callbacks.onChange();
      }
    });
    strip.addEventListener('dragend', () => {
      draggedStripKey = null;
      clearStripDrop();
    });
  });
  container.querySelectorAll<HTMLButtonElement>('[data-mx-edit]').forEach((b) => b.addEventListener('click', () => callbacks.onJumpToSoundLab(b.dataset.mxEdit!)));
  container.querySelectorAll<HTMLButtonElement>('[data-mx-sc]').forEach((b) => b.addEventListener('click', () => {
    const key = b.dataset.mxSc!, t = findTrack(key);
    if (!t) return;
    const m = getTrackMixer(t);
    m.sidechainEnabled = !(m.sidechainEnabled ?? (t.role === 'harmony' || t.role === 'bass'));
    audioEngine.syncChannelStrip(key);
    callbacks.onChange();
  }));
  // Render restore buttons next to "+ Add Instrument Layer" in mixer header
  const addBtn = document.getElementById('btn-mixer-add-track');
  if (addBtn?.parentElement) {
    let restoreWrap = document.getElementById('mixer-restore-tracks');
    if (!restoreWrap) {
      restoreWrap = document.createElement('div');
      restoreWrap.id = 'mixer-restore-tracks';
      restoreWrap.className = 'flex items-center gap-1.5';
      addBtn.parentElement.insertBefore(restoreWrap, addBtn);
    }
    const removed = getRemovedCoreTracks(state);
    restoreWrap.innerHTML = removed
      .map((k) => {
        const meta = CORE_META[k];
        const label = escHtml(getTrackDisplayName(state.tracks[k], state));
        return `<button type="button" data-mx-restore="${k}" class="hw-btn anim-chip-enter px-2.5 text-[11.5px] font-semibold" style="border-color:${meta.color}88; color:${meta.color}">+ ${label}</button>`;
      })
      .join('');
    restoreWrap.querySelectorAll<HTMLButtonElement>('[data-mx-restore]').forEach((btn) =>
      btn.addEventListener('click', () => {
        const k = btn.dataset.mxRestore as CoreRemovableTrackKey;
        if (addCoreTrack(k)) {
          markTrackAddedForAnim(k);
          audioEngine.syncAllChannelStrips();
          callbacks.onChange();
          showToast(`Added ${getTrackDisplayName(state.tracks[k], state)}!`);
        }
      })
    );
  }

  container.querySelectorAll<HTMLButtonElement>('[data-mx-del]').forEach((b) => b.addEventListener('click', () => {
    const key = b.dataset.mxDel!;
    const strip = container.querySelector<HTMLElement>(`.mixer-strip[data-strip-key="${key}"]`);
    const doRemove = () => {
      const removedLabel = key === 'harmony' || key === 'bass' || key === 'rhythm'
        ? getTrackDisplayName(state.tracks[key], state)
        : (() => {
            const ex = state.extraTracks.find((t) => t.id === key);
            return ex ? getTrackDisplayName(ex, state) : 'track';
          })();
      const ok = key === 'harmony' || key === 'bass' || key === 'rhythm'
        ? removeCoreTrack(key)
        : removeExtraTrack(key);
      if (ok) {
        audioEngine.syncAllChannelStrips();
        callbacks.onChange();
        showToast(`Removed ${removedLabel}.`);
      }
    };
    if (strip && !window.matchMedia?.('(prefers-reduced-motion: reduce)').matches) {
      strip.classList.add('anim-lane-exit');
      window.setTimeout(doRemove, 170);
    } else {
      doRemove();
    }
  }));
  container.querySelectorAll<HTMLSelectElement>('[data-mx-kit]').forEach((sel) => sel.addEventListener('change', () => { state.drumKit = sel.value as DrumKitId; callbacks.onChange(); }));
  container.querySelectorAll<HTMLSelectElement>('[data-mx-drvmode]').forEach((sel) => sel.addEventListener('change', () => {
    const key = sel.dataset.mxDrvmode!, t = findTrack(key);
    if (!t) return;
    getTrackMixer(t).driveMode = sel.value as DriveMode;
    audioEngine.syncChannelStrip(key);
  }));
  container.querySelectorAll<HTMLInputElement>('[data-mx-eq]').forEach((inp) => inp.addEventListener('input', () => {
    const key = inp.dataset.mxKey!, field = inp.dataset.mxEq as 'eqHpf' | 'eqLow' | 'eqMid' | 'eqMidFreq' | 'eqHigh', t = findTrack(key);
    if (!t) return;
    const val = Number(inp.value), m = getTrackMixer(t);
    m[field] = val;
    if (inp.nextElementSibling) inp.nextElementSibling.textContent = field === 'eqHpf' ? String(Math.round(val)) : field === 'eqMidFreq' ? `${(val / 1000).toFixed(1)}k` : fmtDb(val);
    refreshEqSvg(key, { hpf: m.eqHpf, low: m.eqLow, mid: m.eqMid, midFreq: m.eqMidFreq, midQ: m.eqMidQ, high: m.eqHigh });
    audioEngine.syncChannelStrip(key);
  }));
  container.querySelectorAll<HTMLInputElement>('[data-mx-fx]').forEach((inp) => inp.addEventListener('input', () => {
    const key = inp.dataset.mxKey!, field = inp.dataset.mxFx as keyof ReturnType<typeof getTrackMixer>, t = findTrack(key);
    if (!t) return;
    const val = Number(inp.value), m = getTrackMixer(t);
    (m[field] as number) = val;
    if (field === 'reverbSend' && t.role !== 'rhythm') t.synth.macros.space = val;
    if (inp.nextElementSibling) inp.nextElementSibling.textContent = field === 'bitcrushBits' ? `${val}b` : field === 'compRatio' ? `${val}:1` : String(Math.round(val));
    audioEngine.syncChannelStrip(key);
  }));
  container.querySelectorAll<HTMLInputElement>('[data-mx-pan]').forEach((inp) => inp.addEventListener('input', () => {
    const key = inp.dataset.mxPan!, t = findTrack(key);
    if (!t) return;
    const val = Number(inp.value);
    getTrackMixer(t).pan = val;
    const lbl = inp.parentElement?.querySelector('.mx-pan-val');
    if (lbl) lbl.textContent = fmtPan(val);
    audioEngine.syncChannelStrip(key);
  }));
  container.querySelectorAll<HTMLInputElement>('[data-mx-vol]').forEach((inp) => inp.addEventListener('input', () => {
    const key = inp.dataset.mxVol!, t = findTrack(key);
    if (!t) return;
    t.volume = Number(inp.value);
    const lbl = inp.parentElement?.querySelector('.mx-vol-val');
    if (lbl) lbl.textContent = `${Math.round(t.volume * 100)}%`;
    audioEngine.syncChannelStrip(key);
  }));
  container.querySelectorAll<HTMLButtonElement>('[data-mx-mute]').forEach((b) => b.addEventListener('click', () => { const t = findTrack(b.dataset.mxMute!); if (t) { t.muted = !t.muted; callbacks.onChange(); } }));
  container.querySelectorAll<HTMLButtonElement>('[data-mx-solo]').forEach((b) => b.addEventListener('click', () => { const t = findTrack(b.dataset.mxSolo!); if (t) { t.solo = !t.solo; callbacks.onChange(); } }));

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
  masterEl.querySelectorAll<HTMLInputElement>('[data-master]').forEach((inp) => inp.addEventListener('input', () => {
    const field = inp.dataset.master as keyof typeof state.master, val = Number(inp.value);
    (state.master[field] as number) = val;
    if (inp.nextElementSibling) {
      inp.nextElementSibling.textContent =
        field === 'delayTone' ? `${(val / 1000).toFixed(1)}k` :
        field === 'compRatio' ? `${val}:1` :
        field === 'reverbDecay' ? `${val.toFixed(1)}s` :
        field === 'reverbPreDelay' ? `${Math.round(val)}ms` :
        field === 'reverbDamping' ? `${Math.round(val * 100)}%` :
        field === 'sidechainRelease' ? `${Math.round(val * 1000)}ms` :
        field === 'eqLow' || field === 'eqMid' || field === 'eqHigh' || field === 'compThreshold' ? fmtDb(val) :
        field === 'limiterCeiling' ? `${val}dB` : `${val}%`;
    }
    if (field === 'eqLow' || field === 'eqMid' || field === 'eqHigh') refreshEqSvg('__master__', { low: state.master.eqLow, mid: state.master.eqMid, high: state.master.eqHigh });
    audioEngine.syncMasterFX();
  }));
}

export function updateMixerMeters(): void {
  document.querySelectorAll<HTMLDivElement>('[data-vu-key]').forEach((el) => {
    const pct = Math.min(100, Math.round(audioEngine.getChannelPeakLevel(el.dataset.vuKey!) * 100));
    el.style.height = `${pct}%`;
    el.style.background = pct > 85 ? '#E05A3A' : pct > 62 ? '#E5A23A' : '#4FA88B';
  });
}

export function bindMixerAddTrackButton(onChange: () => void): void {
  document.getElementById('btn-mixer-add-track')?.addEventListener('click', () => {
    const added = addExtraTrack('violin');
    if (!added) { showToast('Maximum of 6 extra tracks reached.', true); return; }
    audioEngine.syncAllChannelStrips();
    onChange();
    showToast(`Added ${getTrackDisplayName(added, state)}!`);
  });
}
