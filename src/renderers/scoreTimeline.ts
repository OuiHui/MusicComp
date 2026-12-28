import { audioEngine } from '../audio/engine';
import { CLEF_OPTIONS, SCALES, getTrackColor } from '../core/constants';
import { buildInstrumentSelectOptions, formatRangeLabel, getOutOfRangeNotes } from '../core/instruments';
import { formatTimeSig, getBarDurationTicks, getBarKeyMode, getBarTimeSig, isTimeSigChangeBar } from '../core/meter';
import {
  fitTrackNotesToRange,
  getAllTracks,
  getChordsForBar,
  getLoopRange,
  getPitchedTrackById,
  getPrimaryChordForBar,
  getTotalBars,
  getTrackClef,
  getTrackInstrument,
  getTrackKey,
  removeExtraTrack,
  removeSectionAtBar,
  renameTrack,
  setTrackClef,
  setTrackInstrument,
  state,
} from '../core/state';
import { buildChordPitches, computeRoman, formatChordSymbol } from '../core/theory';
import type { ClefType } from '../core/types';
import { showToast } from '../ui/toast';

function getBarWidthPx(bar: number): number {
  const baseBarW = Math.max(110, Math.min(280, state.scoreZoom || 204));
  return Math.max(96, Math.round(baseBarW * (getBarDurationTicks(bar, state) / 1920)));
}

function auditionTrackSample(trackKey: string): void {
  audioEngine.ensureInit();
  const ctx = audioEngine.audioContext;
  if (!ctx) return;
  if (trackKey === 'rhythm') {
    audioEngine.triggerTrackNote(state.tracks.rhythm, 36, ctx.currentTime, 0.2, 0.88);
    audioEngine.triggerTrackNote(state.tracks.rhythm, 38, ctx.currentTime + 0.16, 0.18, 0.78);
    return;
  }
  const track = getPitchedTrackById(trackKey);
  const chord = getPrimaryChordForBar(state.selectedChordBar);
  if (trackKey === 'harmony' && chord) {
    buildChordPitches(chord, 3).forEach((p, idx) => audioEngine.triggerTrackNote(track, p, ctx.currentTime + idx * 0.02, 0.7, 0.72));
    return;
  }
  const inst = getTrackInstrument(trackKey);
  const sample = track.notes.find((n) => !n.isRest);
  const pitch = sample ? sample.pitchMidi : Math.round((inst.range.sweetMinMidi + inst.range.sweetMaxMidi) / 2);
  audioEngine.auditionNote(trackKey, pitch, 0.45, 0.84);
}

export function renderSectionStrip(onChange: () => void): void {
  const el = document.getElementById('section-strip');
  if (!el) return;
  const totalBars = getTotalBars(state);
  const lr = getLoopRange(state);
  let totalW = 0;

  el.innerHTML = Array.from({ length: totalBars })
    .map((_, b) => {
      const barW = getBarWidthPx(b);
      totalW += barW;
      const sec = state.sections.find((s) => s.bar === b);
      const topBorder = state.loopEnabled && b >= lr.startBar && b <= lr.endBar ? 'border-t-2 border-t-[#4FA88B]' : '';
      return `<div data-sec-bar="${b}" style="width:${barW}px" class="shrink-0 h-full px-1 flex items-center border-r border-[#25282F] ${topBorder}">
        ${
          sec
            ? `<button type="button" data-del-sec="${b}" class="px-2 py-0.5 rounded-[3px] text-[10.5px] font-semibold text-[#0E1012] cursor-pointer flex items-center gap-1" style="background:${sec.color}" title="Section marker at Bar ${b + 1} (click to remove)"><span>${sec.name}</span><span class="opacity-65">×</span></button>`
            : `<span class="text-[10px] font-mono-tech text-[#555A64]">${b + 1}</span>`
        }
      </div>`;
    })
    .join('');
  el.style.width = `${totalW}px`;

  el.querySelectorAll<HTMLButtonElement>('[data-del-sec]').forEach((btn) =>
    btn.addEventListener('click', (e) => { e.stopPropagation(); removeSectionAtBar(Number(btn.dataset.delSec)); onChange(); })
  );
}

export function renderChordTrack(onChange: () => void): void {
  const el = document.getElementById('chord-track');
  const meterHdr = document.getElementById('chord-header-meter');
  if (meterHdr) meterHdr.textContent = formatTimeSig(getBarTimeSig(0, state));
  if (!el) return;
  const totalBars = getTotalBars(state);
  let totalW = 0;

  el.innerHTML = Array.from({ length: totalBars })
    .map((_, b) => {
      const barW = getBarWidthPx(b);
      totalW += barW;
      const barChords = getChordsForBar(b);
      const sel = b === state.selectedChordBar;
      const barKey = getBarKeyMode(b, state);
      const tsBadge = isTimeSigChangeBar(b, state) && b > 0 ? `<span class="text-[8.5px] font-mono-tech text-[#5A9BD4]">${formatTimeSig(getBarTimeSig(b, state))}</span>` : '';
      const chips = barChords
        .map((c) => {
          const isCur = sel && (state.selectedChordId === c.id || (!state.selectedChordId && c === barChords[0]));
          return `<button type="button" data-cid="${c.id}" data-cbar="${b}" class="chord-chip px-1 rounded-[2px] cursor-pointer ${isCur ? 'bg-[#32363E]' : 'hover:bg-white/5'}">
            <span class="font-editorial font-semibold text-[13px] text-[#E8E4DA]">${formatChordSymbol(c)}</span>
            <span class="font-mono-tech text-[9px] text-[#5A9BD4] ml-0.5">${computeRoman(c, barKey)}</span>
          </button>`;
        })
        .join('');
      return `
        <div data-cbar="${b}" style="width:${barW}px" class="chord-cell shrink-0 text-left px-1.5 py-0.5 transition cursor-pointer flex flex-col justify-between ${sel ? 'bg-[#25282E] shadow-[inset_0_-2px_0_#E05A3A]' : 'bg-[#1B1D20] hover:bg-[#22252A]'}" title="Click to edit Bar ${b + 1}">
          <div class="flex flex-wrap items-baseline gap-1 overflow-hidden">${chips}</div>
          <div class="flex items-center justify-between text-[8.5px] text-[#A6A196]"><span>${sel ? `Editing Bar ${b + 1}` : `Bar ${b + 1}`}</span>${tsBadge}</div>
        </div>`;
    })
    .join('');
  el.style.width = `${totalW}px`;

  el.querySelectorAll<HTMLElement>('.chord-cell').forEach((cell) =>
    cell.addEventListener('click', (e) => {
      const chip = (e.target as HTMLElement).closest<HTMLButtonElement>('.chord-chip');
      state.selectedChordBar = Number(cell.dataset.cbar);
      state.selectedChordId = chip?.dataset.cid ?? getPrimaryChordForBar(state.selectedChordBar)?.id;
      if (state.activeBar >= 0) state.activeBar = state.selectedChordBar;
      onChange();
    })
  );
}

export function renderLaneHeaders(onChange?: () => void): void {
  const el = document.getElementById('lane-headers');
  if (!el) return;
  const preferFlats = (SCALES[state.keyMode] ?? SCALES['C Major']).preferFlats;
  const tracks = getAllTracks(state);

  el.innerHTML = tracks
    .map((t) => {
      const key = getTrackKey(t);
      const isRhythm = t.role === 'rhythm';
      const isExtra = !isRhythm && key !== 'melody' && key !== 'harmony' && key !== 'bass';
      const accent = getTrackColor(t);

      let middleHtml = `<div class="text-[11px] text-[#A6A196] mt-0.5">${t.sub}</div>`;
      if (!isRhythm) {
        const inst = getTrackInstrument(key);
        const clef = getTrackClef(t);
        const rangeStr = formatRangeLabel(inst, preferFlats);
        const outCount = getOutOfRangeNotes(t.notes.filter((n) => !n.isRest), inst).length;
        const badge = outCount
          ? `<button type="button" data-fit-lane="${key}" class="text-[9.5px] font-mono-tech font-semibold text-[#FFB4A2] bg-[#4A221A] border border-[#E05A3A]/70 rounded-[3px] px-1.5 py-0.5 leading-none cursor-pointer" title="${outCount} out of ${inst.name} range (${rangeStr})">⚠ ${outCount}</button>`
          : '';
        middleHtml = `
          <div class="mt-0.5 flex flex-col gap-1">
            <select data-lane-inst="${key}" class="lane-inst-select" aria-label="${t.name} instrument">${buildInstrumentSelectOptions({ selectedId: inst.id })}</select>
            <div class="flex items-center justify-between gap-1">
              <select data-lane-clef="${key}" class="bg-[#141517] border border-[#30343C] rounded-[3px] text-[10px] text-[#D8D4CA] px-1 py-0.5 outline-none cursor-pointer" title="Clef">
                ${CLEF_OPTIONS.map((co) => `<option value="${co.id}"${co.id === clef ? ' selected' : ''}>${co.short}</option>`).join('')}
              </select>
              <span class="font-mono-tech text-[9.5px] ${outCount ? 'text-[#E05A3A]' : 'text-[#8C8880]'}">${rangeStr}</span>${badge}
            </div>
          </div>`;
      }

      return `
      <div class="h-[104px] px-2 py-1.5 flex flex-col justify-between border-l-[3px]" style="border-left-color:${accent}">
        <div class="min-w-0">
          <div class="flex items-center justify-between gap-1">
            <button data-preview-lane="${key}" data-rename-lane="${key}" class="text-left text-[11.5px] font-bold tracking-wider text-[#E8E4DA] hover:text-white cursor-pointer flex items-center gap-1 truncate" title="Click to preview · Double-click to rename">
              <span class="truncate">${t.name}</span><span class="text-[10px] opacity-60">♪</span>
            </button>
            <div class="flex gap-1 shrink-0">
              <button data-m="${key}" class="w-6 h-6 text-[10.5px] font-mono-tech font-bold border rounded-[3px] cursor-pointer ${t.muted ? 'bg-[#E05A3A] text-white border-[#B44126]' : 'bg-[#141517] text-[#A6A196] border-[#3B3F47]'}">M</button>
              <button data-s="${key}" class="w-6 h-6 text-[10.5px] font-mono-tech font-bold border rounded-[3px] cursor-pointer ${t.solo ? 'bg-[#E5A23A] text-[#141517] border-[#B87D22]' : 'bg-[#141517] text-[#A6A196] border-[#3B3F47]'}">S</button>
              ${isExtra ? `<button data-rm-track="${key}" class="w-6 h-6 text-[12px] border rounded-[3px] bg-[#2B1715] border-[#6E2D24] text-[#FFB4A2] cursor-pointer" title="Delete layer">×</button>` : ''}
            </div>
          </div>
          ${middleHtml}
        </div>
        <div class="flex items-center gap-1.5">
          <input data-v="${key}" type="range" min="0" max="1" step="0.02" value="${t.volume}" class="hw-slider w-full" />
          <span class="font-mono-tech text-[10.5px] text-[#A6A196] w-[26px] text-right">${Math.round(t.volume * 100)}</span>
        </div>
      </div>`;
    })
    .join('');

  const findTrack = (key: string) => getAllTracks(state).find((t) => getTrackKey(t) === key);

  el.querySelectorAll<HTMLSelectElement>('[data-lane-inst]').forEach((sel) =>
    sel.addEventListener('change', () => {
      const key = sel.dataset.laneInst!;
      const inst = setTrackInstrument(key, sel.value, true);
      audioEngine.syncChannelStrip(key);
      showToast(`${key.toUpperCase()} → ${inst.name} (${formatRangeLabel(inst, preferFlats)})`);
      if (onChange) onChange(); else renderLaneHeaders();
      auditionTrackSample(key);
    })
  );
  el.querySelectorAll<HTMLSelectElement>('[data-lane-clef]').forEach((sel) =>
    sel.addEventListener('change', () => { setTrackClef(sel.dataset.laneClef!, sel.value as ClefType); if (onChange) onChange(); })
  );
  el.querySelectorAll<HTMLButtonElement>('[data-fit-lane]').forEach((btn) =>
    btn.addEventListener('click', () => {
      const moved = fitTrackNotesToRange(btn.dataset.fitLane!, true);
      if (moved > 0) showToast(`Fitted ${moved} note${moved === 1 ? '' : 's'} into range.`);
      if (onChange) onChange();
    })
  );
  el.querySelectorAll<HTMLButtonElement>('[data-rm-track]').forEach((btn) =>
    btn.addEventListener('click', () => {
      if (removeExtraTrack(btn.dataset.rmTrack!)) { audioEngine.syncAllChannelStrips(); if (onChange) onChange(); showToast('Removed layer.'); }
    })
  );
  el.querySelectorAll<HTMLButtonElement>('[data-preview-lane]').forEach((b) => {
    b.addEventListener('click', () => auditionTrackSample(b.dataset.previewLane!));
    b.addEventListener('dblclick', (e) => {
      e.stopPropagation();
      const key = b.dataset.renameLane!;
      const next = window.prompt('Rename track:', findTrack(key)?.name ?? key);
      if (next?.trim()) { renameTrack(key, next); if (onChange) onChange(); }
    });
  });
  el.querySelectorAll<HTMLButtonElement>('[data-m]').forEach((b) =>
    b.addEventListener('click', () => { const t = findTrack(b.dataset.m!); if (t) { t.muted = !t.muted; renderLaneHeaders(onChange); } })
  );
  el.querySelectorAll<HTMLButtonElement>('[data-s]').forEach((b) =>
    b.addEventListener('click', () => { const t = findTrack(b.dataset.s!); if (t) { t.solo = !t.solo; renderLaneHeaders(onChange); } })
  );
  el.querySelectorAll<HTMLInputElement>('[data-v]').forEach((inp) =>
    inp.addEventListener('input', () => {
      const key = inp.dataset.v!, t = findTrack(key);
      if (!t) return;
      t.volume = Number(inp.value);
      if (inp.nextElementSibling) inp.nextElementSibling.textContent = String(Math.round(t.volume * 100));
      audioEngine.syncChannelStrip(key);
    })
  );
}
