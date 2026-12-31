import { audioEngine } from '../audio/engine';
import { CLEF_OPTIONS, SCALES, getTrackColor } from '../core/constants';
import { buildInstrumentSelectOptions, formatRangeLabel, getOutOfRangeNotes } from '../core/instruments';
import { getBarStartTick } from '../core/meter';
import {
  getActiveScoreTrackKey,
  getSelectedBarRange,
  setActiveScoreTrackKey,
  setSelection,
  setSelectionSource,
} from '../core/selection';
import {
  copyNotes,
  copyTrackBarRange,
  fitTrackNotesToRange,
  getAllTracks,
  getNoteClipboardCount,
  getPitchedTrackById,
  getPrimaryChordForBar,
  getTrackBarClipboardInfo,
  getTrackClef,
  getTrackCustomName,
  getTrackDisplayName,
  getTrackInstrument,
  getTrackInstrumentLabel,
  getTrackKey,
  getTrackSubLabel,
  hasNoteClipboard,
  moveTrackInOrder,
  pasteNotes,
  pasteTrackBarRange,
  renameTrack,
  setTrackClef,
  setTrackInstrument,
  state,
} from '../core/state';
import { buildChordPitches } from '../core/theory';
import type { ClefType } from '../core/types';
import { showToast } from '../ui/toast';
import {
  animateAndRemoveTrack,
  closeBarContextMenu,
  escHtml,
  setActiveBarContextMenu,
} from './scoreBarMenu';
import {
  ROW_STRIDE,
  getNewlyAddedTrackKeys,
  getScoreSystems,
  getScoreZoomScale,
  renderScoreSVG,
} from './scoreDraw';

let draggedLaneKey: string | null = null;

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

/**
 * Renders track lane headers across all wrapped score systems (full controls on
 * line 1, compact synced M/S + clef/volume on wrapped lines).
 */
export function renderLaneHeaders(onChange?: () => void): void {
  const preferFlats = (SCALES[state.keyMode] ?? SCALES['C Major']).preferFlats;
  const tracks = getAllTracks(state);
  const systems = getScoreSystems();
  const s = getScoreZoomScale();
  const rowH = `${(ROW_STRIDE * s).toFixed(2)}px`;
  const isCompactZoom = s < 0.96;
  const addedKeys = getNewlyAddedTrackKeys();

  systems.forEach((sys) => {
    const el = document.querySelector<HTMLElement>(`.lane-headers-list[data-sys-headers="${sys.sysIdx}"]`);
    if (!el) return;
    const isPrimary = sys.sysIdx === 0;

    el.innerHTML = tracks
      .map((t) => {
        const key = getTrackKey(t);
        const isActiveTarget = getActiveScoreTrackKey() === key;
        const activeCls = isActiveTarget ? ' is-lane-active' : '';
        const isRhythm = t.role === 'rhythm';
        const isRemovable = key !== 'melody';
        const accent = getTrackColor(t);
        const animCls = addedKeys.has(key) ? ' anim-lane-enter' : '';
        const customName = getTrackCustomName(t);
        const displayName = getTrackDisplayName(t, state);
        const subLabel = getTrackSubLabel(t, state);
        const safeDisplay = escHtml(displayName);
        const safeCustom = escHtml(customName);
        const safeSub = escHtml(subLabel);
        const rmTitle = `Remove ${safeDisplay}`;

        if (!isPrimary) {
          const clef = getTrackClef(t);
          const padCls = s < 0.8 ? 'py-1' : 'py-2';
          return `
          <div data-lane-row="${key}" class="px-2 ${padCls} flex flex-col justify-between border-l-[3px] overflow-hidden${animCls}${activeCls}" style="height:${rowH}; border-left-color:${accent}">
            <div class="min-w-0">
              <div class="flex items-center justify-between gap-1">
                <div class="flex items-center gap-0.5 min-w-0 flex-1">
                  <span class="lane-drag-grip" data-drag-lane="${key}" title="Drag to reorder row">⋮⋮</span>
                  <button data-preview-lane="${key}" class="text-left text-[11px] font-bold text-[#E8E4DA] hover:text-white cursor-pointer truncate" title="Click to preview ${safeDisplay}">${safeDisplay}</button>
                </div>
                <div class="flex gap-1 shrink-0">
                  <button data-m="${key}" class="w-5 h-5 text-[9.5px] font-mono-tech font-bold border rounded-[3px] cursor-pointer ${t.muted ? 'bg-[#E05A3A] text-white border-[#B44126]' : 'bg-[#141517] text-[#A6A196] border-[#3B3F47]'}">M</button>
                  <button data-s="${key}" class="w-5 h-5 text-[9.5px] font-mono-tech font-bold border rounded-[3px] cursor-pointer ${t.solo ? 'bg-[#E5A23A] text-[#141517] border-[#B87D22]' : 'bg-[#141517] text-[#A6A196] border-[#3B3F47]'}">S</button>
                </div>
              </div>
              ${safeSub && s >= 0.72 ? `<div class="text-[10px] text-[#8C8880] truncate mt-0.5 pl-3.5">${safeSub}</div>` : ''}
            </div>
            <div class="flex items-center justify-between text-[9.5px] font-mono-tech text-[#6F7480] uppercase">
              <span>${clef}</span>
              <span>${Math.round(t.volume * 100)}%</span>
            </div>
          </div>`;
        }

        if (isCompactZoom) {
          const rmBtn = isRemovable ? `<button data-rm-track="${key}" class="w-4 h-4 text-[10px] leading-none border rounded-[3px] bg-[#2B1715] border-[#6E2D24] text-[#FFB4A2] hover:bg-[#3F1E1A] cursor-pointer" title="${rmTitle}">×</button>` : '';
          if (isRhythm) {
            return `
            <div data-lane-row="${key}" class="px-2 py-1 flex flex-col justify-between border-l-[3px] overflow-hidden${animCls}${activeCls}" style="height:${rowH}; border-left-color:${accent}">
              <div class="flex items-center justify-between gap-1 min-w-0">
                <div class="flex items-center gap-0.5 min-w-0 flex-1">
                  <span class="lane-drag-grip" data-drag-lane="${key}" title="Drag to reorder row">⋮⋮</span>
                  <button data-preview-lane="${key}" class="text-left text-[10.5px] font-bold text-[#E8E4DA] hover:text-white cursor-pointer truncate">${safeDisplay}</button>
                </div>
                <div class="flex items-center gap-0.5 shrink-0">
                  <button data-m="${key}" class="w-4 h-4 text-[9px] font-mono-tech font-bold border rounded-[3px] cursor-pointer ${t.muted ? 'bg-[#E05A3A] text-white border-[#B44126]' : 'bg-[#141517] text-[#A6A196] border-[#3B3F47]'}">M</button>
                  <button data-s="${key}" class="w-4 h-4 text-[9px] font-mono-tech font-bold border rounded-[3px] cursor-pointer ${t.solo ? 'bg-[#E5A23A] text-[#141517] border-[#B87D22]' : 'bg-[#141517] text-[#A6A196] border-[#3B3F47]'}">S</button>
                  ${rmBtn}
                </div>
              </div>
              <div class="flex items-center gap-1">
                <input data-v="${key}" type="range" min="0" max="1" step="0.02" value="${t.volume}" class="hw-slider w-full" />
                <span class="font-mono-tech text-[9.5px] text-[#A6A196] w-[22px] text-right">${Math.round(t.volume * 100)}</span>
              </div>
            </div>`;
          }
          const inst = getTrackInstrument(key);
          const clef = getTrackClef(t);
          return `
          <div data-lane-row="${key}" class="px-2 py-1 flex flex-col justify-between border-l-[3px] overflow-hidden${animCls}${activeCls}" style="height:${rowH}; border-left-color:${accent}">
            <div class="flex items-center justify-between gap-1 min-w-0">
              <div class="flex items-center gap-0.5 min-w-0 flex-1">
                <span class="lane-drag-grip" data-drag-lane="${key}" title="Drag to reorder row">⋮⋮</span>
                <select data-lane-inst="${key}" data-cs-search="true" data-cs-search-placeholder="Search instruments…" data-cs-empty="No matching instruments" class="lane-inst-select font-semibold min-w-0" aria-label="${safeDisplay} instrument">${buildInstrumentSelectOptions({ selectedId: inst.id })}</select>
              </div>
              <div class="flex items-center gap-0.5 shrink-0">
                <button data-m="${key}" class="w-4 h-4 text-[9px] font-mono-tech font-bold border rounded-[3px] cursor-pointer ${t.muted ? 'bg-[#E05A3A] text-white border-[#B44126]' : 'bg-[#141517] text-[#A6A196] border-[#3B3F47]'}">M</button>
                <button data-s="${key}" class="w-4 h-4 text-[9px] font-mono-tech font-bold border rounded-[3px] cursor-pointer ${t.solo ? 'bg-[#E5A23A] text-[#141517] border-[#B87D22]' : 'bg-[#141517] text-[#A6A196] border-[#3B3F47]'}">S</button>
                ${rmBtn}
              </div>
            </div>
            <div class="flex items-center gap-1">
              <select data-lane-clef="${key}" class="bg-[#141517] border border-[#30343C] rounded-[3px] text-[9.5px] text-[#D8D4CA] px-0.5 py-0 outline-none cursor-pointer shrink-0" title="Clef">
                ${CLEF_OPTIONS.map((co) => `<option value="${co.id}"${co.id === clef ? ' selected' : ''}>${co.short}</option>`).join('')}
              </select>
              <input data-v="${key}" type="range" min="0" max="1" step="0.02" value="${t.volume}" class="hw-slider w-full" />
              <span class="font-mono-tech text-[9.5px] text-[#A6A196] w-[22px] text-right">${Math.round(t.volume * 100)}</span>
            </div>
          </div>`;
        }

        const ctrlBtnRow = `
          <div class="flex items-center justify-between gap-1">
            <div class="flex items-center gap-0.5 min-w-0">
              <span class="lane-drag-grip" data-drag-lane="${key}" title="Drag to reorder row">⋮⋮</span>
              <button data-preview-lane="${key}" type="button" class="h-5 px-1.5 text-[10px] border rounded-[3px] bg-[#141517] border-[#30343C] text-[#A6A196] hover:text-white cursor-pointer" title="Preview ${safeDisplay}">♪</button>
              <button data-rename-lane="${key}" type="button" class="h-5 px-1.5 text-[9.5px] border rounded-[3px] bg-[#141517] border-[#30343C] text-[#8C8880] hover:text-[#E8E4DA] cursor-pointer truncate" title="${customName ? 'Edit or clear custom name' : 'Give this line an optional name'}">${customName ? '✎' : '+ Name'}</button>
            </div>
            <div class="flex gap-1 shrink-0">
              <button data-m="${key}" class="w-5 h-5 text-[9.5px] font-mono-tech font-bold border rounded-[3px] cursor-pointer ${t.muted ? 'bg-[#E05A3A] text-white border-[#B44126]' : 'bg-[#141517] text-[#A6A196] border-[#3B3F47]'}">M</button>
              <button data-s="${key}" class="w-5 h-5 text-[9.5px] font-mono-tech font-bold border rounded-[3px] cursor-pointer ${t.solo ? 'bg-[#E5A23A] text-[#141517] border-[#B87D22]' : 'bg-[#141517] text-[#A6A196] border-[#3B3F47]'}">S</button>
              ${isRemovable ? `<button data-rm-track="${key}" class="w-5 h-5 text-[11px] border rounded-[3px] bg-[#2B1715] border-[#6E2D24] text-[#FFB4A2] hover:bg-[#3F1E1A] cursor-pointer" title="${rmTitle}">×</button>` : ''}
            </div>
          </div>`;

        let headerTopHtml = '';
        if (isRhythm) {
          headerTopHtml = customName
            ? `<div class="flex items-center justify-between gap-1">
                <div class="flex items-center gap-0.5 min-w-0 flex-1">
                  <span class="lane-drag-grip" data-drag-lane="${key}" title="Drag to reorder row">⋮⋮</span>
                  <button data-preview-lane="${key}" data-rename-lane="${key}" class="text-left text-[11.5px] font-bold text-[#E8E4DA] hover:text-white cursor-pointer truncate flex-1" title="Click to preview · Double-click to edit/clear name">${safeCustom}</button>
                </div>
                <div class="flex gap-1 shrink-0">
                  <button data-rename-lane="${key}" type="button" class="w-5 h-5 text-[9.5px] border rounded-[3px] bg-[#141517] border-[#30343C] text-[#8C8880] hover:text-[#E8E4DA] cursor-pointer" title="Edit or clear custom name">✎</button>
                  <button data-m="${key}" class="w-5 h-5 text-[9.5px] font-mono-tech font-bold border rounded-[3px] cursor-pointer ${t.muted ? 'bg-[#E05A3A] text-white border-[#B44126]' : 'bg-[#141517] text-[#A6A196] border-[#3B3F47]'}">M</button>
                  <button data-s="${key}" class="w-5 h-5 text-[9.5px] font-mono-tech font-bold border rounded-[3px] cursor-pointer ${t.solo ? 'bg-[#E5A23A] text-[#141517] border-[#B87D22]' : 'bg-[#141517] text-[#A6A196] border-[#3B3F47]'}">S</button>
                  ${isRemovable ? `<button data-rm-track="${key}" class="w-5 h-5 text-[11px] border rounded-[3px] bg-[#2B1715] border-[#6E2D24] text-[#FFB4A2] hover:bg-[#3F1E1A] cursor-pointer" title="${rmTitle}">×</button>` : ''}
                </div>
              </div>
              <div class="text-[10.5px] text-[#9A958B] truncate pl-3.5">${escHtml(getTrackInstrumentLabel(t, state))}</div>`
            : `<div class="text-[11.5px] font-bold text-[#E8E4DA] truncate leading-tight py-0.5">${safeDisplay}</div>
              <div class="text-[10px] font-mono-tech text-[#6F7480] uppercase">Percussion</div>
              ${ctrlBtnRow}`;
        } else {
          const inst = getTrackInstrument(key);
          const clef = getTrackClef(t);
          const rangeStr = formatRangeLabel(inst, preferFlats);
          const outCount = getOutOfRangeNotes(t.notes.filter((n) => !n.isRest), inst).length;
          const badge = outCount
            ? `<button type="button" data-fit-lane="${key}" class="text-[9.5px] font-mono-tech font-semibold text-[#FFB4A2] bg-[#4A221A] border border-[#E05A3A]/70 rounded-[3px] px-1.5 py-0.5 leading-none cursor-pointer" title="${outCount} out of ${escHtml(inst.name)} range (${rangeStr})">⚠ ${outCount}</button>`
            : '';
          const instAndRangeHtml = `
            <select data-lane-inst="${key}" data-cs-search="true" data-cs-search-placeholder="Search instruments…" data-cs-empty="No matching instruments" class="lane-inst-select${customName ? '' : ' font-semibold'}" aria-label="${safeDisplay} instrument">${buildInstrumentSelectOptions({ selectedId: inst.id })}</select>
            <div class="flex items-center justify-between gap-1">
              <select data-lane-clef="${key}" class="bg-[#141517] border border-[#30343C] rounded-[3px] text-[10px] text-[#D8D4CA] px-1 py-0.5 outline-none cursor-pointer" title="Clef">
                ${CLEF_OPTIONS.map((co) => `<option value="${co.id}"${co.id === clef ? ' selected' : ''}>${co.short}</option>`).join('')}
              </select>
              <span class="font-mono-tech text-[9.5px] ${outCount ? 'text-[#E05A3A]' : 'text-[#8C8880]'}">${rangeStr}</span>${badge}
            </div>`;
          headerTopHtml = customName
            ? `<div class="flex items-center justify-between gap-1">
                <div class="flex items-center gap-0.5 min-w-0 flex-1">
                  <span class="lane-drag-grip" data-drag-lane="${key}" title="Drag to reorder row">⋮⋮</span>
                  <button data-preview-lane="${key}" data-rename-lane="${key}" class="text-left text-[11.5px] font-bold text-[#E8E4DA] hover:text-white cursor-pointer flex items-center gap-1 truncate min-w-0" title="Click to preview · Double-click to edit/clear name">
                    <span class="truncate">${safeCustom}</span><span class="text-[10px] opacity-60">♪</span>
                  </button>
                </div>
                <div class="flex gap-1 shrink-0">
                  <button data-rename-lane="${key}" type="button" class="w-5 h-5 text-[9.5px] border rounded-[3px] bg-[#141517] border-[#30343C] text-[#8C8880] hover:text-[#E8E4DA] cursor-pointer" title="Edit or clear custom name">✎</button>
                  <button data-m="${key}" class="w-5 h-5 text-[9.5px] font-mono-tech font-bold border rounded-[3px] cursor-pointer ${t.muted ? 'bg-[#E05A3A] text-white border-[#B44126]' : 'bg-[#141517] text-[#A6A196] border-[#3B3F47]'}">M</button>
                  <button data-s="${key}" class="w-5 h-5 text-[9.5px] font-mono-tech font-bold border rounded-[3px] cursor-pointer ${t.solo ? 'bg-[#E5A23A] text-[#141517] border-[#B87D22]' : 'bg-[#141517] text-[#A6A196] border-[#3B3F47]'}">S</button>
                  ${isRemovable ? `<button data-rm-track="${key}" class="w-5 h-5 text-[11px] border rounded-[3px] bg-[#2B1715] border-[#6E2D24] text-[#FFB4A2] hover:bg-[#3F1E1A] cursor-pointer" title="${rmTitle}">×</button>` : ''}
                </div>
              </div>
              ${instAndRangeHtml}`
            : `${instAndRangeHtml}${ctrlBtnRow}`;
        }

        return `
        <div data-lane-row="${key}" class="px-2 py-1.5 flex flex-col justify-between border-l-[3px] overflow-hidden${animCls}${activeCls}" style="height:${rowH}; border-left-color:${accent}">
          <div class="min-w-0 flex flex-col gap-1">
            ${headerTopHtml}
          </div>
          <div class="flex items-center gap-1.5">
            <input data-v="${key}" type="range" min="0" max="1" step="0.02" value="${t.volume}" class="hw-slider w-full" />
            <span class="font-mono-tech text-[10.5px] text-[#A6A196] w-[26px] text-right">${Math.round(t.volume * 100)}</span>
          </div>
        </div>`;
      })
      .join('');
  });

  const root = document.getElementById('score-systems');
  if (!root) return;
  const findTrack = (key: string) => getAllTracks(state).find((t) => getTrackKey(t) === key);

  root.querySelectorAll<HTMLSelectElement>('[data-lane-inst]').forEach((sel) =>
    sel.addEventListener('change', () => {
      const key = sel.dataset.laneInst!;
      const prevClef = getTrackClef(getPitchedTrackById(key));
      const inst = setTrackInstrument(key, sel.value, true);
      audioEngine.syncChannelStrip(key);
      const t = findTrack(key);
      const custom = t ? getTrackCustomName(t) : '';
      const clefInfo = CLEF_OPTIONS.find((c) => c.id === inst.clef)?.short ?? inst.clef;
      const clefSuffix = inst.clef !== prevClef ? ` · ${clefInfo} clef` : '';
      showToast(`${custom ? `${custom} → ` : ''}${inst.name} (${formatRangeLabel(inst, preferFlats)})${clefSuffix}`);
      if (onChange) onChange(); else renderLaneHeaders();
      auditionTrackSample(key);
    })
  );

  root.querySelectorAll<HTMLElement>('[data-lane-row]').forEach((row) => {
    const key = row.dataset.laneRow!;
    row.addEventListener('click', (e) => {
      const target = e.target as HTMLElement;
      if (target.closest('button, select, input, .lane-drag-grip, .cs-wrap, .cs-menu')) return;
      setActiveScoreTrackKey(key);
      root.querySelectorAll<HTMLElement>('[data-lane-row]').forEach((r) => {
        r.classList.toggle('is-lane-active', r.dataset.laneRow === key);
      });
      renderScoreSVG();
    });
    row.addEventListener('contextmenu', (e) => {
      const target = e.target as HTMLElement;
      if (target.closest('input')) return;
      e.preventDefault();
      closeBarContextMenu();
      const tr = findTrack(key);
      if (!tr) return;
      setActiveScoreTrackKey(key);
      root.querySelectorAll<HTMLElement>('[data-lane-row]').forEach((r) => {
        r.classList.toggle('is-lane-active', r.dataset.laneRow === key);
      });
      renderScoreSVG();
      const trackName = getTrackDisplayName(tr, state);
      const isRhythm = tr.role === 'rhythm';
      const selBar = getSelectedBarRange();
      const startBar = selBar ? selBar.start : state.selectedChordBar;
      const endBar = selBar ? selBar.end : state.selectedChordBar;
      const rangeLbl = startBar === endBar ? `Bar ${startBar + 1}` : `Bars ${startBar + 1}–${endBar + 1}`;
      const tbClip = getTrackBarClipboardInfo();

      const menu = document.createElement('div');
      menu.className = 'bar-ctx-menu';
      const items: Array<{ id: string; text: string; disabled?: boolean } | 'sep'> = [
        { id: 'copy-range', text: `Copy ${trackName} ${rangeLbl}` },
        { id: 'copy-all', text: `Copy All Notes (${tr.notes.length})`, disabled: tr.notes.length === 0 },
        'sep',
        {
          id: 'paste-bars',
          text: tbClip ? `Paste ${tbClip.sourceTrackName} (${tbClip.barCount}b) at Bar ${startBar + 1}` : 'Paste Measures (empty)',
          disabled: !tbClip || tbClip.isRhythm !== isRhythm,
        },
        {
          id: 'paste-notes',
          text: hasNoteClipboard() ? `Paste ${getNoteClipboardCount()} Note(s) at Bar ${startBar + 1}` : 'Paste Notes (empty)',
          disabled: !hasNoteClipboard(),
        },
      ];
      menu.innerHTML = `<div class="bar-ctx-title">${escHtml(trackName)}</div>` + items.map((it) => {
        if (it === 'sep') return `<div class="bar-ctx-sep"></div>`;
        return `<button type="button" data-lane-act="${it.id}" ${it.disabled ? 'disabled' : ''} class="bar-ctx-item"><span>${escHtml(it.text)}</span></button>`;
      }).join('');
      document.body.appendChild(menu);
      menu.style.left = `${Math.min(window.innerWidth - (menu.offsetWidth || 230) - 8, Math.max(8, e.clientX))}px`;
      menu.style.top = `${Math.min(window.innerHeight - (menu.offsetHeight || 190) - 8, Math.max(8, e.clientY))}px`;
      setActiveBarContextMenu(menu);
      menu.querySelectorAll<HTMLButtonElement>('[data-lane-act]').forEach((btn) => {
        btn.addEventListener('click', () => {
          const act = btn.dataset.laneAct!;
          closeBarContextMenu();
          if (act === 'copy-range') {
            const n = copyTrackBarRange(key, startBar, endBar);
            showToast(`Copied ${trackName} ${rangeLbl} (${n} note${n === 1 ? '' : 's'}) — paste onto any instrument.`);
          } else if (act === 'copy-all') {
            const n = copyNotes(new Set(tr.notes.map((n2) => n2.id)));
            showToast(`Copied ${n} note${n === 1 ? '' : 's'} from ${trackName} — click any instrument and press Ctrl+V.`);
          } else if (act === 'paste-bars') {
            const res = pasteTrackBarRange(key, startBar);
            if (res.blockedReason) { showToast(res.blockedReason, true); return; }
            if (onChange) onChange();
            showToast(`Pasted ${res.pastedNotes} note${res.pastedNotes === 1 ? '' : 's'} into ${trackName} from Bar ${startBar + 1}.`);
          } else if (act === 'paste-notes') {
            const created = pasteNotes(getBarStartTick(startBar, state), key, state, { scoreMode: true });
            if (!created.length) { showToast(`Could not paste those notes into ${trackName}.`, true); return; }
            setSelectionSource('score');
            setSelection(created);
            if (onChange) onChange();
            showToast(`Pasted ${created.length} note${created.length === 1 ? '' : 's'} into ${trackName} from Bar ${startBar + 1}.`);
          }
        });
      });
    });
  });

  root.querySelectorAll<HTMLSelectElement>('[data-lane-clef]').forEach((sel) =>
    sel.addEventListener('change', () => { setTrackClef(sel.dataset.laneClef!, sel.value as ClefType); if (onChange) onChange(); })
  );
  root.querySelectorAll<HTMLButtonElement>('[data-fit-lane]').forEach((btn) =>
    btn.addEventListener('click', () => {
      const moved = fitTrackNotesToRange(btn.dataset.fitLane!, true);
      if (moved > 0) showToast(`Fitted ${moved} note${moved === 1 ? '' : 's'} into range.`);
      if (onChange) onChange();
    })
  );
  root.querySelectorAll<HTMLButtonElement>('[data-rm-track]').forEach((btn) =>
    btn.addEventListener('click', () => {
      animateAndRemoveTrack(btn.dataset.rmTrack!, () => {
        if (onChange) onChange();
      });
    })
  );

  const startInlineTrackRename = (key: string, rowEl: HTMLElement | null) => {
    const tr = findTrack(key);
    if (!tr || !rowEl) return;
    if (rowEl.querySelector('.lane-inline-name-input')) return;
    const body = rowEl.firstElementChild as HTMLElement | null;
    if (!body) return;

    const current = getTrackCustomName(tr);
    const placeholder = getTrackInstrumentLabel(tr, state);
    const inp = document.createElement('input');
    inp.type = 'text';
    inp.maxLength = 24;
    inp.value = current;
    inp.placeholder = placeholder;
    inp.className = 'lane-inline-name-input';
    inp.setAttribute('aria-label', 'Optional line name');

    const hint = document.createElement('div');
    hint.className = 'text-[9.5px] text-[#8C8880] leading-tight mt-0.5';
    hint.textContent = 'Enter to save · blank uses instrument · Esc cancels';

    const wrap = document.createElement('div');
    wrap.className = 'flex flex-col gap-0.5 py-0.5';
    wrap.appendChild(inp);
    wrap.appendChild(hint);

    const prevNodes = Array.from(body.childNodes);
    body.replaceChildren(wrap);

    let done = false;
    const finish = (save: boolean) => {
      if (done) return;
      done = true;
      if (save) {
        renameTrack(key, inp.value);
        if (onChange) onChange(); else renderLaneHeaders();
      } else {
        body.replaceChildren(...prevNodes);
      }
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

  root.querySelectorAll<HTMLButtonElement>('[data-preview-lane]').forEach((b) => {
    b.addEventListener('click', () => auditionTrackSample(b.dataset.previewLane!));
    if (b.dataset.renameLane) {
      b.addEventListener('dblclick', (e) => {
        e.stopPropagation();
        startInlineTrackRename(b.dataset.renameLane!, b.closest<HTMLElement>('[data-lane-row]'));
      });
    }
  });
  root.querySelectorAll<HTMLButtonElement>('[data-rename-lane]:not([data-preview-lane])').forEach((b) => {
    b.addEventListener('click', (e) => {
      e.stopPropagation();
      startInlineTrackRename(b.dataset.renameLane!, b.closest<HTMLElement>('[data-lane-row]'));
    });
  });

  const clearDropClasses = () => {
    root.querySelectorAll<HTMLElement>('[data-lane-row]').forEach((r) => {
      r.classList.remove('is-lane-drop-before', 'is-lane-drop-after', 'is-lane-dragging');
      r.draggable = false;
    });
  };
  root.querySelectorAll<HTMLElement>('[data-drag-lane]').forEach((grip) => {
    grip.addEventListener('pointerdown', (e) => {
      e.stopPropagation();
      const row = grip.closest<HTMLElement>('[data-lane-row]');
      if (row) row.draggable = true;
    });
    grip.addEventListener('pointerup', () => {
      const row = grip.closest<HTMLElement>('[data-lane-row]');
      if (row && !draggedLaneKey) row.draggable = false;
    });
  });
  root.querySelectorAll<HTMLElement>('[data-lane-row]').forEach((row) => {
    const key = row.dataset.laneRow!;
    row.addEventListener('dragstart', (e) => {
      draggedLaneKey = key;
      row.classList.add('is-lane-dragging');
      if (e.dataTransfer) {
        e.dataTransfer.effectAllowed = 'move';
        e.dataTransfer.setData('text/plain', key);
      }
    });
    row.addEventListener('dragover', (e) => {
      if (!draggedLaneKey || draggedLaneKey === key) return;
      e.preventDefault();
      if (e.dataTransfer) e.dataTransfer.dropEffect = 'move';
      const rect = row.getBoundingClientRect();
      const before = e.clientY < rect.top + rect.height / 2;
      row.classList.toggle('is-lane-drop-before', before);
      row.classList.toggle('is-lane-drop-after', !before);
    });
    row.addEventListener('dragleave', () => {
      row.classList.remove('is-lane-drop-before', 'is-lane-drop-after');
    });
    row.addEventListener('drop', (e) => {
      e.preventDefault();
      const from = draggedLaneKey;
      const rect = row.getBoundingClientRect();
      const pos: 'before' | 'after' = e.clientY < rect.top + rect.height / 2 ? 'before' : 'after';
      draggedLaneKey = null;
      clearDropClasses();
      if (from && from !== key && moveTrackInOrder(from, key, pos)) {
        if (onChange) onChange(); else renderLaneHeaders();
      }
    });
    row.addEventListener('dragend', () => {
      draggedLaneKey = null;
      clearDropClasses();
    });
  });
  root.querySelectorAll<HTMLButtonElement>('[data-m]').forEach((b) =>
    b.addEventListener('click', () => { const t = findTrack(b.dataset.m!); if (t) { t.muted = !t.muted; if (onChange) onChange(); else renderLaneHeaders(onChange); } })
  );
  root.querySelectorAll<HTMLButtonElement>('[data-s]').forEach((b) =>
    b.addEventListener('click', () => { const t = findTrack(b.dataset.s!); if (t) { t.solo = !t.solo; if (onChange) onChange(); else renderLaneHeaders(onChange); } })
  );
  root.querySelectorAll<HTMLInputElement>('[data-v]').forEach((inp) =>
    inp.addEventListener('input', () => {
      const key = inp.dataset.v!, t = findTrack(key);
      if (!t) return;
      t.volume = Number(inp.value);
      if (inp.nextElementSibling) inp.nextElementSibling.textContent = String(Math.round(t.volume * 100));
      audioEngine.syncChannelStrip(key);
    })
  );
}
