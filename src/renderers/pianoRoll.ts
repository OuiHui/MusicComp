import { audioEngine } from '../audio/engine';
import {
  AUTO_PARAMS,
  clearAutomationLane,
  getAutoParamMeta,
  getAutomationLane,
  removeAutomationPoint,
  upsertAutomationPoint,
} from '../core/automation';
import { SCALES, getTrackColor } from '../core/constants';
import { formatRangeLabel, isMidiInRange, isMidiInSweetSpot } from '../core/instruments';
import {
  formatKeyShort,
  formatTimeSig,
  getBarDurationTicks,
  getBarKeyMode,
  getBarTimeSig,
  getEffectiveEntryDuration,
  getSongTotalTicks,
  getTimeSigBeatTicks,
  isKeyChangeBar,
  isTimeSigChangeBar,
} from '../core/meter';
import {
  clearSelectedBarRange,
  clearSelection,
  getBarSelectionAnchor,
  getEffectivePointerTool,
  getPointerTool,
  getSelectedBarRange,
  isBarSelected,
  isNoteSelected,
  pruneSelection,
  selectedNoteIds,
  setSelectedBarRange,
  setSelection,
  setSelectionSource,
  toggleSelection,
} from '../core/selection';
import {
  deleteNotesByIds,
  getAllPitchedTracks,
  getPitchedTrackById,
  getTotalBars,
  getTrackDisplayName,
  getTrackInstrument,
  getTrackKey,
  saveSnapshot,
  state,
} from '../core/state';
import { isPitchInKey, midiToName, uid } from '../core/theory';
import type { AutomationParam, NoteEvent, PitchedTrack } from '../core/types';
import { markGuideStep } from '../ui/guide';

const BASE_MIN_MIDI = 36;
const BASE_MAX_MIDI = 84;
const KEY_COL_W = 54;
const ROW_H = 14;
const HEADER_H = 20;
const VEL_LANE_H = 42;
const AUTO_BAR_H = 20;
const AUTO_LANE_H = 48;

let lastScrollContext = '';
let bottomLaneMode: 'vel' | 'auto' = 'vel';
let activeAutoParam: AutomationParam = 'cutoff';

function getPianoRollBounds(track: PitchedTrack): { minMidi: number; maxMidi: number } {
  const inst = getTrackInstrument(getTrackKey(track));
  let minMidi = Math.min(BASE_MIN_MIDI, Math.floor(inst.range.minMidi / 12) * 12);
  let maxMidi = Math.max(BASE_MAX_MIDI, Math.ceil(inst.range.maxMidi / 12) * 12);
  if (track.notes.length) {
    minMidi = Math.min(minMidi, Math.min(...track.notes.map((n) => n.pitchMidi)));
    maxMidi = Math.max(maxMidi, Math.max(...track.notes.map((n) => n.pitchMidi)));
  }
  return {
    minMidi: Math.max(21, minMidi),
    maxMidi: Math.min(108, maxMidi),
  };
}

function syncPrLaneButtons(onChange?: () => void): void {
  const el = document.getElementById('pr-lane-tabs');
  if (!el) return;
  const tracks = getAllPitchedTracks(state);
  el.innerHTML =
    `<span class="micro-label mr-0.5">Track</span>` +
    tracks
      .map((t) => {
        const key = getTrackKey(t);
        const active = state.activePrLane === key;
        const c = getTrackColor(t);
        return `<button data-pr-lane="${key}" class="pr-lane-btn hw-btn py-1 px-2.5 text-[12px]${active ? ' active' : ''}">
          <span class="w-2 h-2 rounded-full" style="background:${c}"></span>${getTrackDisplayName(t, state).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')}
        </button>`;
      })
      .join('');

  el.querySelectorAll<HTMLButtonElement>('.pr-lane-btn').forEach((btn) =>
    btn.addEventListener('click', () => {
      state.activePrLane = btn.dataset.prLane!;
      if (onChange) onChange();
    })
  );
}

export function renderPianoRoll(onChange: () => void): void {
  syncPrLaneButtons(onChange);
  const container = document.getElementById('pianoroll-container');
  const panel = document.getElementById('panel-pr');
  if (!container) return;

  const prevScrollTop = panel ? panel.scrollTop : 0;
  const prevScrollLeft = panel ? panel.scrollLeft : 0;

  const scale = SCALES[state.keyMode] ?? SCALES['C Major'];
  const activeTrack = getPitchedTrackById(state.activePrLane);
  const activeKey = getTrackKey(activeTrack);
  const inst = getTrackInstrument(activeKey);
  const { minMidi, maxMidi } = getPianoRollBounds(activeTrack);
  const rangeStr = formatRangeLabel(inst, scale.preferFlats);
  const totalBars = getTotalBars(state);
  const totalTicks = getSongTotalTicks(state);
  const baseBarW = Math.max(160, Math.min(420, state.prZoom || 240));
  const snapTicks = Math.max(30, state.prSnapTicks || 120);

  // Per-bar proportional widths matching meter
  const barInfos: Array<{
    b: number;
    w: number;
    startTick: number;
    durTicks: number;
    tsLabel: string;
    showTs: boolean;
    keyMode: string;
    keyLabel: string;
    showKey: boolean;
    beatTicks: number;
  }> = [];
  let accTick = 0;
  let trackW = 0;
  let hasMidKeyChange = false;
  for (let b = 0; b < totalBars; b++) {
    const dur = getBarDurationTicks(b, state);
    const ts = getBarTimeSig(b, state);
    const km = getBarKeyMode(b, state);
    const showKey = b > 0 && isKeyChangeBar(b, state);
    if (showKey) hasMidKeyChange = true;
    const w = Math.max(96, Math.round(baseBarW * (dur / 1920)));
    barInfos.push({
      b,
      w,
      startTick: accTick,
      durTicks: dur,
      tsLabel: formatTimeSig(ts),
      showTs: b === 0 || isTimeSigChangeBar(b, state),
      keyMode: km,
      keyLabel: formatKeyShort(km),
      showKey,
      beatTicks: getTimeSigBeatTicks(ts),
    });
    accTick += dur;
    trackW += w;
  }

  container.style.width = `${KEY_COL_W + trackW}px`;

  const rows: number[] = [];
  for (let m = maxMidi; m >= minMidi; m--) rows.push(m);

  // Precompute grid line overlays per bar (with clear key/time change boundary markers)
  const gridLinesHtml = barInfos
    .map((bi) => {
      const leftPct = (bi.startTick / totalTicks) * 100;
      const widthPct = (bi.durTicks / totalTicks) * 100;
      const subLines: string[] = [];
      for (let t = snapTicks; t < bi.durTicks; t += snapTicks) {
        const xPct = (t / bi.durTicks) * 100;
        const isBeat = t % bi.beatTicks === 0;
        subLines.push(`<div class="absolute top-0 bottom-0 pointer-events-none" style="left:${xPct}%; border-left:1px solid ${isBeat ? '#343943' : '#24282F'}"></div>`);
      }
      const leftAccent = bi.showKey
        ? 'border-left:2px solid rgba(240,169,67,0.75);'
        : bi.b > 0 && bi.showTs
        ? 'border-left:2px solid rgba(90,155,212,0.75);'
        : '';
      return `<div class="absolute top-0 bottom-0 pointer-events-none" style="left:${leftPct}%; width:${widthPct}%; ${leftAccent} border-right:1px solid #4D5360">${subLines.join('')}</div>`;
    })
    .join('');

  let html = `<div class="sticky top-0 z-10 flex border-b border-[#3B3F47] bg-[#101113] text-[9.5px] font-mono-tech text-[#A6A196]" style="height:${HEADER_H}px; width:${KEY_COL_W + trackW}px">
    <div style="width:${KEY_COL_W}px" class="sticky left-0 z-20 shrink-0 bg-[#101113] border-r border-[#3B3F47] flex items-center justify-center font-semibold" title="${inst.name} (${rangeStr})">PIANO</div>
    <div class="flex divide-x divide-[#3B3F47]" style="width:${trackW}px">
      ${barInfos
        .map((bi) => {
          const sel = isBarSelected(bi.b);
          const badges = `${bi.showKey ? `<span class="text-[#FFD17A] bg-[#F0A943]/20 border border-[#F0A943]/50 rounded-[2px] px-1 leading-tight">${bi.keyLabel}</span>` : ''}${bi.showTs ? `<span class="text-[#9ED1FF]">${bi.tsLabel}</span>` : ''}`;
          return `<div data-pr-bar="${bi.b}" style="width:${bi.w}px" class="pr-bar-hdr px-1.5 flex items-center justify-between gap-1 shrink-0 cursor-pointer ${sel ? 'bg-[#1E3348] text-[#E8F4FF] shadow-[inset_0_-2px_0_#5A9BD4]' : 'hover:bg-[#1B1E24]'}" title="Click or Shift+Click to select bars"><span>Bar ${bi.b + 1}</span><span class="flex items-center gap-1">${badges}</span></div>`;
        })
        .join('')}
    </div>
  </div>`;

  const activeColor = getTrackColor(activeTrack);
  const otherTracks = getAllPitchedTracks(state).filter((t) => getTrackKey(t) !== activeKey);
  const activeKeyMode = getBarKeyMode(0, state);

  rows.forEach((midi) => {
    const isBlack = [1, 3, 6, 8, 10].includes(midi % 12);
    const inKey0 = isPitchInKey(midi, activeKeyMode);
    const inRange = isMidiInRange(midi, inst.range);
    const inSweet = isMidiInSweetSpot(midi, inst.range);
    const isC = midi % 12 === 0;
    const noteLabel = midiToName(midi, scale.preferFlats);
    const rowBg = inKey0 ? (isBlack ? '#1C2026' : '#22262E') : '#121417';
    const perBarKeyBg = hasMidKeyChange
      ? barInfos
          .map((bi) => {
            const leftPct = (bi.startTick / totalTicks) * 100;
            const widthPct = (bi.durTicks / totalTicks) * 100;
            const ik = isPitchInKey(midi, bi.keyMode);
            const bg = ik ? (isBlack ? '#1C2026' : '#22262E') : '#121417';
            return `<div class="absolute top-0 bottom-0 pointer-events-none" style="left:${leftPct}%; width:${widthPct}%; background:${bg}"></div>`;
          })
          .join('')
      : '';
    const rowOorCls = inRange ? '' : 'pr-row-oor';
    const keyOorCls = inRange ? (inSweet ? 'pr-key-sweet' : '') : 'pr-key-oor';

    const keyHtml = isBlack
      ? `<div data-key-midi="${midi}" style="width:${KEY_COL_W}px" class="pr-key ${keyOorCls} sticky left-0 z-10 shrink-0 font-mono-tech text-[8.5px] flex items-center justify-between border-r border-[#3B3F47] bg-[#D8D3C8] cursor-pointer hover:brightness-110">
          <span class="h-full w-[66%] bg-[#191B20] text-[#F4F1E8] flex items-center justify-end pr-1 rounded-r-[2px]">${noteLabel}</span>
          <span class="w-[34%]"></span>
        </div>`
      : `<div data-key-midi="${midi}" style="width:${KEY_COL_W}px" class="pr-key ${keyOorCls} sticky left-0 z-10 shrink-0 font-mono-tech text-[8.5px] px-1.5 flex items-center justify-end border-r border-[#3B3F47] cursor-pointer ${
          isC ? 'bg-[#ECE7DC] text-[#141517] font-bold' : 'bg-[#D8D3C8] text-[#2B2E35] font-medium'
        } hover:brightness-105">${noteLabel}</div>`;

    html += `<div class="flex border-b ${isC ? 'border-b-[#464B57]' : 'border-b-[#25282E]'} relative" style="height:${ROW_H}px; width:${KEY_COL_W + trackW}px">
      ${keyHtml}
      <div class="pr-row-lane ${rowOorCls} relative shrink-0" data-pr-midi="${midi}" style="width:${trackW}px; background:${rowBg}">
        ${perBarKeyBg}${gridLinesHtml}`;

    otherTracks.forEach((ot) => {
      const gc = `${getTrackColor(ot)}30`;
      ot.notes
        .filter((n) => !n.isRest && n.pitchMidi === midi)
        .forEach((n) => {
          const leftPct = (n.startTick / totalTicks) * 100;
          const widthPct = Math.max(0.4, (n.durationTicks / totalTicks) * 100);
          html += `<div class="absolute top-[2px] bottom-[2px] rounded-[2px] pointer-events-none" style="left:${leftPct}%; width:${widthPct}%; background:${gc};"></div>`;
        });
    });

    activeTrack.notes
      .filter((n) => !n.isRest && n.pitchMidi === midi)
      .forEach((n) => {
        const leftPct = (n.startTick / totalTicks) * 100;
        const widthPct = Math.max(0.4, (n.durationTicks / totalTicks) * 100);
        const selCls = isNoteSelected(n.id) ? 'is-selected' : '';
        const oorStyle = inRange ? '' : ' box-shadow: inset 0 0 0 1.5px #E05A3A;';
        const badges = `${n.tied ? '⌒' : ''}${n.articulations?.includes('staccato') ? '•' : ''}${n.ornament ? '*' : ''}`;
        const innerLabel = n.durationTicks >= 240 ? `<span class="pr-note-label">${noteLabel}${badges}</span>` : '<span></span>';
        html += `<div data-note-id="${n.id}" class="pr-note ${selCls}" style="left:${leftPct}%; width:${widthPct}%; background:${activeColor};${oorStyle}">
          ${innerLabel}
          <div class="pr-note-resize" data-resize-id="${n.id}"></div>
        </div>`;
      });

    html += `</div></div>`;
  });

  const bottomH = bottomLaneMode === 'auto' ? AUTO_BAR_H + AUTO_LANE_H : VEL_LANE_H;
  const meta = getAutoParamMeta(activeAutoParam);
  const autoLane = getAutomationLane(state, activeKey, activeAutoParam);
  const autoPts = autoLane?.points ?? [];

  if (bottomLaneMode === 'vel') {
    const velBars = activeTrack.notes
      .filter((n) => !n.isRest)
      .map((n) => {
        const leftPct = (n.startTick / totalTicks) * 100;
        const hPct = Math.max(10, Math.round(n.velocity * 100));
        return `<div class="vel-lane-bar" data-vel-id="${n.id}" style="left:${leftPct}%; height:${hPct}%; background:${activeColor}" title="Velocity: ${hPct}% — drag up/down"></div>`;
      })
      .join('');
    html += `<div class="sticky bottom-0 z-10 flex border-t border-[#3B3F47] bg-[#101113]" style="height:${VEL_LANE_H}px; width:${KEY_COL_W + trackW}px">
      <div style="width:${KEY_COL_W}px" class="sticky left-0 z-20 shrink-0 bg-[#101113] border-r border-[#3B3F47] flex flex-col items-center justify-center gap-0.5 px-1">
        <button type="button" data-bottom-mode="vel" class="pr-lane-mode-btn w-full py-0.5 rounded-[2px] font-mono-tech text-[9.5px] font-semibold bg-[#E8E4DA] text-[#141517] cursor-pointer">VEL</button>
        <button type="button" data-bottom-mode="auto" class="pr-lane-mode-btn w-full py-0.5 rounded-[2px] font-mono-tech text-[9.5px] text-[#A6A196] hover:text-[#E8E4DA] bg-[#1A1C21] cursor-pointer">AUTO</button>
      </div>
      <div class="relative shrink-0 bg-[#0D0E10]" style="width:${trackW}px">${velBars}</div>
    </div>`;
  } else {
    const valToY = (v: number) => {
      const norm = Math.max(0, Math.min(1, (v - meta.min) / Math.max(0.0001, meta.max - meta.min)));
      return +(AUTO_LANE_H - 5 - norm * (AUTO_LANE_H - 10)).toFixed(1);
    };
    const tickToX = (t: number) => +((Math.max(0, Math.min(totalTicks, t)) / Math.max(1, totalTicks)) * trackW).toFixed(1);
    const polyPts = autoPts.length
      ? (autoPts.length === 1
          ? `0,${valToY(autoPts[0].value)} ${trackW},${valToY(autoPts[0].value)}`
          : `0,${valToY(autoPts[0].value)} ${autoPts.map((pt) => `${tickToX(pt.tick)},${valToY(pt.value)}`).join(' ')} ${trackW},${valToY(autoPts[autoPts.length - 1].value)}`)
      : '';
    const areaPts = polyPts ? `0,${AUTO_LANE_H} ${polyPts} ${trackW},${AUTO_LANE_H}` : '';
    const circlesHtml = autoPts
      .map((pt, i) => `<circle class="auto-pt" data-auto-idx="${i}" cx="${tickToX(pt.tick)}" cy="${valToY(pt.value)}" r="4.5" fill="${meta.color}" stroke="#101113" stroke-width="1.5" style="cursor:grab"><title>${meta.label}: ${meta.format(pt.value)} — drag to edit, double-click to remove</title></circle>`)
      .join('');
    const barDivs = barInfos
      .map((bi) => `<line x1="${tickToX(bi.startTick)}" y1="0" x2="${tickToX(bi.startTick)}" y2="${AUTO_LANE_H}" stroke="#2A2E37" stroke-width="1"/>`)
      .join('');

    html += `<div class="sticky bottom-0 z-10 flex flex-col border-t border-[#3B3F47] bg-[#101113]" style="height:${bottomH}px; width:${KEY_COL_W + trackW}px">
      <div class="flex items-center border-b border-[#252830] bg-[#13151A]" style="height:${AUTO_BAR_H}px; width:${KEY_COL_W + trackW}px">
        <div class="sticky left-0 z-20 shrink-0 flex items-center gap-1.5 px-1.5 bg-[#13151A] border-r border-[#3B3F47] h-full" style="min-width:${KEY_COL_W + 250}px">
          <button type="button" data-bottom-mode="vel" class="pr-lane-mode-btn px-2 py-0.5 rounded-[2px] font-mono-tech text-[9.5px] text-[#A6A196] hover:text-[#E8E4DA] bg-[#1A1C21] cursor-pointer">VEL</button>
          <button type="button" data-bottom-mode="auto" class="pr-lane-mode-btn px-2 py-0.5 rounded-[2px] font-mono-tech text-[9.5px] font-semibold bg-[#E8E4DA] text-[#141517] cursor-pointer">AUTO</button>
          <select id="pr-auto-param" class="hw-select py-0 px-1.5 text-[10.5px] min-h-0 h-[22px]">
            ${AUTO_PARAMS.map((p) => `<option value="${p.id}"${p.id === activeAutoParam ? ' selected' : ''}>${p.label}</option>`).join('')}
          </select>
          <button type="button" id="btn-auto-clear" class="hw-btn py-0 px-2 text-[10px] min-h-0 h-[22px]">Clear</button>
          <span id="pr-auto-readout" class="font-mono-tech text-[10px] text-[#8C8880]">${autoPts.length ? `${autoPts.length} pts` : 'Click lane to draw'}</span>
        </div>
      </div>
      <div class="flex" style="height:${AUTO_LANE_H}px">
        <div style="width:${KEY_COL_W}px" class="sticky left-0 z-20 shrink-0 bg-[#101113] border-r border-[#3B3F47] flex flex-col justify-between items-end pr-1 py-0.5 font-mono-tech text-[7.5px] text-[#787C86]">
          <span>${meta.format(meta.max)}</span>
          <span>${meta.format(meta.min)}</span>
        </div>
        <svg id="pr-auto-svg" width="${trackW}" height="${AUTO_LANE_H}" viewBox="0 0 ${trackW} ${AUTO_LANE_H}" class="shrink-0 bg-[#0D0E10] cursor-crosshair block">
          ${barDivs}
          <line x1="0" y1="${AUTO_LANE_H / 2}" x2="${trackW}" y2="${AUTO_LANE_H / 2}" stroke="#1E2128" stroke-dasharray="3 3" stroke-width="1"/>
          ${areaPts ? `<polygon points="${areaPts}" fill="${meta.color}" fill-opacity="0.14"/>` : ''}
          ${polyPts ? `<polyline points="${polyPts}" fill="none" stroke="${meta.color}" stroke-width="1.8"/>` : ''}
          ${circlesHtml}
        </svg>
      </div>
    </div>`;
  }

  html += `<div id="pr-marquee" class="pr-marquee hidden"></div>`;
  html += `<div id="pr-playhead" class="pointer-events-none absolute top-0 bottom-0 w-[1.5px] bg-[#E05A3A] opacity-0" style="left:${KEY_COL_W}px;"></div>`;

  container.innerHTML = html;

  container.querySelectorAll<HTMLButtonElement>('.pr-lane-mode-btn').forEach((btn) => {
    btn.addEventListener('click', (e) => {
      e.stopPropagation();
      const next = btn.dataset.bottomMode as 'vel' | 'auto';
      if (next && next !== bottomLaneMode) {
        bottomLaneMode = next;
        onChange();
      }
    });
  });

  document.getElementById('pr-auto-param')?.addEventListener('change', (e) => {
    activeAutoParam = (e.target as HTMLSelectElement).value as AutomationParam;
    onChange();
  });

  document.getElementById('btn-auto-clear')?.addEventListener('click', (e) => {
    e.stopPropagation();
    saveSnapshot();
    clearAutomationLane(state, activeKey, activeAutoParam);
    onChange();
  });

  const autoSvg = document.getElementById('pr-auto-svg') as SVGSVGElement | null;
  if (autoSvg) {
    const xyToTickVal = (clientX: number, clientY: number) => {
      const r = autoSvg.getBoundingClientRect();
      const rx = Math.max(0, Math.min(1, (clientX - r.left) / Math.max(1, r.width)));
      const ry = Math.max(0, Math.min(1, (clientY - r.top - 5) / Math.max(1, r.height - 10)));
      const rawTick = rx * totalTicks;
      const tick = Math.max(0, Math.min(totalTicks, Math.round(rawTick / 30) * 30));
      const val = meta.min + (1 - ry) * (meta.max - meta.min);
      return { tick, val };
    };

    autoSvg.addEventListener('mousedown', (e) => {
      if ((e.target as Element).classList.contains('auto-pt')) return;
      e.stopPropagation();
      e.preventDefault();
      saveSnapshot();
      const { tick, val } = xyToTickVal(e.clientX, e.clientY);
      upsertAutomationPoint(state, activeKey, activeAutoParam, tick, val);
      onChange();
    });

    autoSvg.querySelectorAll<SVGCircleElement>('.auto-pt').forEach((ptEl) => {
      const idx = Number(ptEl.dataset.autoIdx);
      ptEl.addEventListener('dblclick', (e) => {
        e.stopPropagation();
        e.preventDefault();
        saveSnapshot();
        removeAutomationPoint(state, activeKey, activeAutoParam, idx);
        onChange();
      });
      ptEl.addEventListener('mousedown', (e) => {
        e.stopPropagation();
        e.preventDefault();
        const lane = getAutomationLane(state, activeKey, activeAutoParam);
        const pt = lane?.points[idx];
        if (!lane || !pt) return;
        saveSnapshot();
        const readout = document.getElementById('pr-auto-readout');
        const onMove = (me: MouseEvent) => {
          const { tick, val } = xyToTickVal(me.clientX, me.clientY);
          pt.tick = tick;
          pt.value = Math.max(meta.min, Math.min(meta.max, val));
          const cx = (pt.tick / Math.max(1, totalTicks)) * trackW;
          const norm = (pt.value - meta.min) / Math.max(0.0001, meta.max - meta.min);
          const cy = AUTO_LANE_H - 5 - norm * (AUTO_LANE_H - 10);
          ptEl.setAttribute('cx', cx.toFixed(1));
          ptEl.setAttribute('cy', cy.toFixed(1));
          if (readout) readout.textContent = `${meta.label}: ${meta.format(pt.value)}`;
        };
        const onUp = () => {
          window.removeEventListener('mousemove', onMove);
          window.removeEventListener('mouseup', onUp);
          lane.points.sort((a, b) => a.tick - b.tick);
          onChange();
        };
        window.addEventListener('mousemove', onMove);
        window.addEventListener('mouseup', onUp);
      });
    });
  }

  container.querySelectorAll<HTMLDivElement>('.vel-lane-bar').forEach((bar) => {
    const noteId = bar.dataset.velId!;
    bar.addEventListener('mousedown', (e) => {
      e.stopPropagation();
      e.preventDefault();
      const note = activeTrack.notes.find((n) => n.id === noteId);
      if (!note) return;
      saveSnapshot();
      const startY = e.clientY;
      const startVel = note.velocity;
      const onMove = (me: MouseEvent) => {
        const nextVel = Math.max(0.1, Math.min(1, startVel + (startY - me.clientY) * 0.015));
        note.velocity = +nextVel.toFixed(2);
        bar.style.height = `${Math.round(nextVel * 100)}%`;
      };
      const onUp = () => {
        window.removeEventListener('mousemove', onMove);
        window.removeEventListener('mouseup', onUp);
        onChange();
      };
      window.addEventListener('mousemove', onMove);
      window.addEventListener('mouseup', onUp);
    });
  });

  container.querySelectorAll<HTMLDivElement>('.pr-bar-hdr').forEach((hdr) => {
    hdr.addEventListener('mousedown', (e) => {
      if (e.button !== 0) return;
      e.preventDefault();
      const b = Number(hdr.dataset.prBar);
      const prevSel = getSelectedBarRange();
      const wasOnlySelected = !e.shiftKey && Boolean(prevSel && prevSel.start === b && prevSel.end === b);
      const anchor = e.shiftKey ? (getBarSelectionAnchor() ?? state.selectedChordBar) : b;
      let dragged = false;
      if (!wasOnlySelected) {
        setSelectedBarRange(anchor, b, anchor);
        state.selectedChordBar = b;
        if (state.activeBar >= 0) state.activeBar = b;
      }
      const updateDragVisuals = (curBar: number) => {
        const s = Math.min(anchor, curBar), en = Math.max(anchor, curBar);
        container.querySelectorAll<HTMLDivElement>('.pr-bar-hdr').forEach((el) => {
          const eb = Number(el.dataset.prBar);
          el.classList.toggle('bg-[#1E3348]', eb >= s && eb <= en);
          el.classList.toggle('text-[#E8F4FF]', eb >= s && eb <= en);
        });
      };
      const onMove = (me: MouseEvent) => {
        const target = document.elementFromPoint(me.clientX, me.clientY)?.closest<HTMLDivElement>('.pr-bar-hdr');
        if (!target) return;
        const curB = Number(target.dataset.prBar);
        if (curB !== b) dragged = true;
        setSelectedBarRange(anchor, curB, anchor);
        updateDragVisuals(curB);
      };
      const onUp = () => {
        window.removeEventListener('mousemove', onMove);
        window.removeEventListener('mouseup', onUp);
        if (wasOnlySelected && !dragged) {
          clearSelectedBarRange();
        }
        onChange();
      };
      window.addEventListener('mousemove', onMove);
      window.addEventListener('mouseup', onUp);
    });
  });

  container.querySelectorAll<HTMLDivElement>('.pr-key').forEach((keyEl) => {
    keyEl.addEventListener('click', () => {
      audioEngine.auditionNote(activeKey, Number(keyEl.dataset.keyMidi), 0.4, 0.8);
    });
  });

  container.querySelectorAll<HTMLDivElement>('.pr-note').forEach((noteEl) => {
    const noteId = noteEl.dataset.noteId!;
    const resizeEl = noteEl.querySelector<HTMLDivElement>('.pr-note-resize');

    resizeEl?.addEventListener('mousedown', (e) => {
      e.stopPropagation();
      e.preventDefault();
      const note = activeTrack.notes.find((n) => n.id === noteId);
      if (!note) return;
      const startX = e.clientX;
      const startDur = note.durationTicks;
      let saved = false;
      const onMove = (me: MouseEvent) => {
        const dx = me.clientX - startX;
        if (Math.abs(dx) > 3 && !saved) { saveSnapshot(); saved = true; }
        const dTicks = Math.round(((dx / trackW) * totalTicks) / snapTicks) * snapTicks;
        const nextDur = Math.max(snapTicks, Math.min(totalTicks - note.startTick, startDur + dTicks));
        note.durationTicks = nextDur;
        noteEl.style.width = `${Math.max(0.4, (nextDur / totalTicks) * 100)}%`;
      };
      const onUp = () => {
        window.removeEventListener('mousemove', onMove);
        window.removeEventListener('mouseup', onUp);
        if (saved) { markGuideStep('edit'); onChange(); }
      };
      window.addEventListener('mousemove', onMove);
      window.addEventListener('mouseup', onUp);
    });

    noteEl.addEventListener('dblclick', (e) => {
      e.stopPropagation();
      e.preventDefault();
      deleteNotesByIds(new Set([noteId]));
      pruneSelection();
      markGuideStep('edit');
      onChange();
    });

    noteEl.addEventListener('mousedown', (e) => {
      if (e.button !== 0 || (e.target as HTMLElement).classList.contains('pr-note-resize')) return;
      e.stopPropagation();
      e.preventDefault();
      audioEngine.ensureInit();
      const addMod = e.shiftKey || e.ctrlKey || e.metaKey;
      setSelectionSource('pr');
      if (addMod) toggleSelection(noteId);
      else if (!isNoteSelected(noteId)) setSelection([noteId]);

      container.querySelectorAll<HTMLDivElement>('.pr-note').forEach((el) => {
        el.classList.toggle('is-selected', isNoteSelected(el.dataset.noteId!));
      });

      const startX = e.clientX;
      const startY = e.clientY;
      const dragItems: Array<{ note: NoteEvent; el: HTMLDivElement | null; origTick: number; origMidi: number }> =
        activeTrack.notes
          .filter((n) => selectedNoteIds.has(n.id))
          .map((n) => ({
            note: n,
            el: container.querySelector<HTMLDivElement>(`.pr-note[data-note-id="${n.id}"]`),
            origTick: n.startTick,
            origMidi: n.pitchMidi,
          }));
      const anchor = dragItems.find((d) => d.note.id === noteId);
      let dragged = false;
      let saved = false;
      let lastPreview = anchor ? anchor.origMidi : -1;

      const onMove = (me: MouseEvent) => {
        const dx = me.clientX - startX;
        const dy = me.clientY - startY;
        if (!dragged && Math.hypot(dx, dy) > 4) {
          dragged = true;
          if (!saved) { saveSnapshot(); saved = true; }
        }
        if (!dragged) return;
        const dTicks = Math.round(((dx / trackW) * totalTicks) / snapTicks) * snapTicks;
        const dMidi = -Math.round(dy / ROW_H);
        dragItems.forEach((d) => {
          d.note.startTick = Math.max(0, Math.min(totalTicks - 30, d.origTick + dTicks));
          d.note.pitchMidi = Math.max(minMidi, Math.min(maxMidi, d.origMidi + dMidi));
          if (d.el) {
            const actualDx = ((d.note.startTick - d.origTick) / totalTicks) * trackW;
            const actualDy = -(d.note.pitchMidi - d.origMidi) * ROW_H;
            d.el.style.transform = `translate(${actualDx}px, ${actualDy}px)`;
          }
        });
        if (anchor && anchor.note.pitchMidi !== lastPreview) {
          lastPreview = anchor.note.pitchMidi;
          audioEngine.auditionNote(activeKey, lastPreview, 0.25, 0.78);
        }
      };

      const onUp = () => {
        window.removeEventListener('mousemove', onMove);
        window.removeEventListener('mouseup', onUp);
        if (dragged) markGuideStep('edit');
        else if (anchor && !addMod) audioEngine.auditionNote(activeKey, anchor.note.pitchMidi, 0.3, 0.8);
        onChange();
      };
      window.addEventListener('mousemove', onMove);
      window.addEventListener('mouseup', onUp);
    });
  });

  container.querySelectorAll<HTMLDivElement>('.pr-row-lane').forEach((laneEl) => {
    laneEl.addEventListener('mousedown', (e) => {
      if (e.button !== 0 || (e.target as HTMLElement).closest('.pr-note')) return;
      e.preventDefault();
      audioEngine.ensureInit();
      const contRect = container.getBoundingClientRect();
      const startX = e.clientX - contRect.left;
      const startY = e.clientY - contRect.top;
      const isShiftDraw = getPointerTool() === 'select' && e.shiftKey;
      const isSelect = getEffectivePointerTool(e.shiftKey) === 'select';
      const addMod = isShiftDraw ? (e.ctrlKey || e.metaKey) : (e.shiftKey || e.ctrlKey || e.metaKey);
      const baseSelected = addMod ? new Set(selectedNoteIds) : new Set<string>();
      const marq = document.getElementById('pr-marquee');
      let boxDragging = false;

      const onMove = (me: MouseEvent) => {
        const curX = Math.max(KEY_COL_W, Math.min(contRect.width, me.clientX - contRect.left));
        const curY = Math.max(HEADER_H, Math.min(contRect.height - bottomH, me.clientY - contRect.top));
        if (!boxDragging && Math.hypot(curX - startX, curY - startY) > 5) {
          boxDragging = true;
          marq?.classList.remove('hidden');
        }
        if (!boxDragging) return;
        const x1 = Math.min(startX, curX);
        const y1 = Math.min(startY, curY);
        const x2 = Math.max(startX, curX);
        const y2 = Math.max(startY, curY);
        if (marq) {
          marq.style.left = `${x1}px`;
          marq.style.top = `${y1}px`;
          marq.style.width = `${x2 - x1}px`;
          marq.style.height = `${y2 - y1}px`;
        }
        const nextIds = new Set(baseSelected);
        activeTrack.notes.forEach((n) => {
          const nx1 = KEY_COL_W + (n.startTick / totalTicks) * trackW;
          const nx2 = nx1 + Math.max(4, (n.durationTicks / totalTicks) * trackW);
          const rowIdx = maxMidi - n.pitchMidi;
          const ny1 = HEADER_H + rowIdx * ROW_H;
          const ny2 = ny1 + ROW_H;
          if (nx2 >= x1 && nx1 <= x2 && ny2 >= y1 && ny1 <= y2) nextIds.add(n.id);
        });
        setSelectionSource('pr');
        setSelection(nextIds);
        container.querySelectorAll<HTMLDivElement>('.pr-note').forEach((el) => {
          el.classList.toggle('is-selected', isNoteSelected(el.dataset.noteId!));
        });
      };

      const onUp = () => {
        window.removeEventListener('mousemove', onMove);
        window.removeEventListener('mouseup', onUp);
        marq?.classList.add('hidden');
        if (boxDragging || isSelect || (selectedNoteIds.size > 0 && !addMod)) {
          if (!boxDragging) clearSelection();
          onChange();
          return;
        }
        const midi = Number(laneEl.dataset.prMidi);
        const laneRect = laneEl.getBoundingClientRect();
        const relX = Math.max(0, Math.min(1, (e.clientX - laneRect.left) / laneRect.width));
        const rawTick = relX * totalTicks;
        const tick = Math.max(0, Math.min(totalTicks - snapTicks, Math.floor(rawTick / snapTicks) * snapTicks));
        const effDur = getEffectiveEntryDuration(state.drawDuration, state.entryDotted, state.entryTriplet);
        saveSnapshot();
        activeTrack.notes.push({
          id: uid(),
          pitchMidi: midi,
          startTick: tick,
          durationTicks: Math.min(totalTicks - tick, effDur),
          velocity: activeKey === 'harmony' ? 0.68 : 0.85,
          tuplet: state.entryTriplet ? { actual: 3, normal: 2 } : null,
        });
        audioEngine.auditionNote(activeKey, midi, 0.35, 0.8);
        markGuideStep('edit');
        onChange();
      };
      window.addEventListener('mousemove', onMove);
      window.addEventListener('mouseup', onUp);
    });
  });

  if (panel) {
    const scrollContext = `${activeKey}:${inst.id}`;
    if (lastScrollContext !== scrollContext) {
      lastScrollContext = scrollContext;
      const targetMidi = activeTrack.notes.length
        ? Math.round(activeTrack.notes.reduce((sum, n) => sum + n.pitchMidi, 0) / activeTrack.notes.length)
        : Math.round((inst.range.sweetMinMidi + inst.range.sweetMaxMidi) / 2);
      panel.scrollTop = Math.max(0, (maxMidi - targetMidi) * ROW_H - 70);
    } else {
      panel.scrollTop = prevScrollTop;
      panel.scrollLeft = prevScrollLeft;
    }
  }
}

export function updatePianoRollPlayhead(progress01: number, visible: boolean): void {
  const el = document.getElementById('pr-playhead');
  const container = document.getElementById('pianoroll-container');
  if (!el || !container) return;
  el.style.opacity = visible ? '1' : '0';
  const trackW = Math.max(0, container.scrollWidth - KEY_COL_W);
  el.style.left = `${KEY_COL_W + progress01 * trackW}px`;
}
