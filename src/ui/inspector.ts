import { audioEngine } from '../audio/engine';
import { BLUEPRINT_DESCRIPTIONS } from '../core/blueprints';
import {
  CHORD_PROGRESSIONS,
  CHORD_QUALITY_OPTIONS,
  CLEF_OPTIONS,
  DYNAMIC_LEVELS,
  NOTE_NAMES,
  SCALES,
  SECTION_PRESETS,
  TIME_SIGNATURE_PRESETS,
} from '../core/constants';
import {
  INSTRUMENT_FAMILIES,
  formatRangeLabel,
  getInstrumentsByFamily,
  getOutOfRangeNotes,
} from '../core/instruments';
import { runLinter } from '../core/linter';
import {
  formatTimeSig,
  getBarDurationTicks,
  getBarKeyMode,
  getBarTempo,
  getBarTimeSig,
  isTimeSigChangeBar,
} from '../core/meter';
import { getSelectedNotes } from '../core/selection';
import {
  addChordAtBarBeat,
  addDynamicMark,
  addHairpin,
  addTextMark,
  applyChordProgression,
  applyLinterFix,
  clearTimeSigChange,
  embellishMelody,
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
  harmonizeSelectedNotes,
  invertMelody,
  loadBlueprintIntoState,
  removeChordById,
  removeDynamicMark,
  removeExtraTrack,
  removeHairpin,
  removeSectionAtBar,
  removeTextMark,
  renameTrack,
  retrogradeMelody,
  saveSnapshot,
  setBarline,
  setKeySignatureChange,
  setNavMarker,
  setNoteLyric,
  setTempoChange,
  setTimeSignature,
  setTrackClef,
  setTrackInstrument,
  setVolta,
  shiftMelodyRhythm,
  state,
  syncBarFromChord,
  toggleRepeatStart,
} from '../core/state';
import { buildChordPitches, computeRoman, formatChordSymbol, midiToName } from '../core/theory';
import type {
  BarlineType,
  BlueprintName,
  ChordQuality,
  ClefType,
  NavMarker,
  VoicingLayout,
} from '../core/types';
import { markGuideStep } from './guide';
import { showToast } from './toast';

const BP_LABELS: Record<BlueprintName, string> = {
  bright: 'Bright Pop',
  melancholic: 'Sad Minor',
  dorian: 'Groovy Dorian',
  lydian: 'Dreamy Lydian',
  bach: 'Classical Arp',
};

const VOICING_LABELS: Record<VoicingLayout, string> = {
  close: 'Close',
  open: 'Open',
  spread: 'Wide',
  drop2: 'Drop-2',
};
const INV_LABELS = ['Root', '1st', '2nd', '3rd'];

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
    buildChordPitches(chord, 3).forEach((p, idx) =>
      audioEngine.triggerTrackNote(track, p, ctx.currentTime + idx * 0.02, 0.7, 0.72)
    );
    return;
  }
  const inst = getTrackInstrument(trackKey);
  const sample = track.notes.find((n) => !n.isRest);
  const pitch = sample ? sample.pitchMidi : Math.round((inst.range.sweetMinMidi + inst.range.sweetMaxMidi) / 2);
  audioEngine.auditionNote(trackKey, pitch, 0.45, 0.84);
}

function buildCompactInstrumentOptions(selectedId: string): string {
  return INSTRUMENT_FAMILIES.map((fam) => {
    const items = getInstrumentsByFamily(fam.id);
    if (!items.length) return '';
    return `<optgroup label="${fam.label}">${items
      .map((inst) => `<option value="${inst.id}"${inst.id === selectedId ? ' selected' : ''}>${inst.name}</option>`)
      .join('')}</optgroup>`;
  }).join('');
}

function getBarWidthPx(bar: number): number {
  const baseBarW = Math.max(110, Math.min(280, state.scoreZoom || 204));
  return Math.max(96, Math.round(baseBarW * (getBarDurationTicks(bar, state) / 1920)));
}

export function populateGroupedKeyOptions(selectEl: HTMLSelectElement, includeInherit = false): void {
  const groups: Record<string, string[]> = { Major: [], Minor: [], Mode: [], 'Pentatonic / Blues': [] };
  Object.entries(SCALES).forEach(([name, def]) => {
    const cat = def.category ?? 'Mode';
    (groups[cat] ??= []).push(name);
  });
  let html = includeInherit ? `<option value="">Same as prev</option>` : '';
  Object.entries(groups).forEach(([label, keys]) => {
    if (!keys.length) return;
    html += `<optgroup label="${label}">${keys.map((k) => `<option value="${k}">${k}</option>`).join('')}</optgroup>`;
  });
  selectEl.innerHTML = html;
}

export function renderSectionStrip(onChange: () => void): void {
  const el = document.getElementById('section-strip');
  if (!el) return;
  const totalBars = getTotalBars(state);
  const lr = getLoopRange(state);
  let totalW = 0;

  const html = Array.from({ length: totalBars })
    .map((_, b) => {
      const barW = getBarWidthPx(b);
      totalW += barW;
      const sec = state.sections.find((s) => s.bar === b);
      const inLoop = state.loopEnabled && b >= lr.startBar && b <= lr.endBar;
      const topBorder = inLoop ? 'border-t-2 border-t-[#4FA88B]' : '';
      return `<div data-sec-bar="${b}" style="width:${barW}px" class="shrink-0 h-full px-1 flex items-center border-r border-[#25282F] ${topBorder}">
        ${
          sec
            ? `<button type="button" data-del-sec="${b}" class="px-1.5 py-0.5 rounded-[2px] text-[9px] font-semibold text-[#0E1012] cursor-pointer flex items-center gap-1" style="background:${sec.color}" title="Section marker at Bar ${b + 1} (click to remove)">
                <span>${sec.name}</span><span class="opacity-65">×</span>
              </button>`
            : `<span class="text-[8.5px] font-mono-tech text-[#555A64]">${b + 1}</span>`
        }
      </div>`;
    })
    .join('');

  el.style.width = `${totalW}px`;
  el.innerHTML = html;

  el.querySelectorAll<HTMLButtonElement>('[data-del-sec]').forEach((btn) =>
    btn.addEventListener('click', (e) => {
      e.stopPropagation();
      removeSectionAtBar(Number(btn.dataset.delSec));
      onChange();
    })
  );
}

export function renderChordTrack(onChange: () => void): void {
  const el = document.getElementById('chord-track');
  const meterHdr = document.getElementById('chord-header-meter');
  if (meterHdr) meterHdr.textContent = formatTimeSig(getBarTimeSig(0, state));
  if (!el) return;
  const totalBars = getTotalBars(state);
  let totalW = 0;

  const html = Array.from({ length: totalBars })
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
        <div data-cbar="${b}" style="width:${barW}px" class="chord-cell shrink-0 text-left px-1.5 py-0.5 transition cursor-pointer flex flex-col justify-between ${
          sel ? 'bg-[#25282E] shadow-[inset_0_-2px_0_#E05A3A]' : 'bg-[#1B1D20] hover:bg-[#22252A]'
        }" title="Click to edit Bar ${b + 1}">
          <div class="flex flex-wrap items-baseline gap-1 overflow-hidden">${chips}</div>
          <div class="flex items-center justify-between text-[8.5px] text-[#A6A196]"><span>${sel ? `Editing Bar ${b + 1}` : `Bar ${b + 1}`}</span>${tsBadge}</div>
        </div>
      `;
    })
    .join('');

  el.style.width = `${totalW}px`;
  el.innerHTML = html;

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
      const accent = isRhythm
        ? '#E8E4DA'
        : t.color ?? (t.role === 'melody' ? '#5A9BD4' : t.role === 'harmony' ? '#E5A23A' : '#4FA88B');

      let middleHtml = `<div class="text-[9.5px] text-[#A6A196] mt-0.5">${t.sub}</div>`;
      if (!isRhythm) {
        const inst = getTrackInstrument(key);
        const clef = getTrackClef(t);
        const rangeStr = formatRangeLabel(inst, preferFlats);
        const outCount = getOutOfRangeNotes(t.notes.filter((n) => !n.isRest), inst).length;
        const badge = outCount
          ? `<button type="button" data-fit-lane="${key}" class="text-[8px] font-mono-tech font-semibold text-[#FFB4A2] bg-[#4A221A] border border-[#E05A3A]/70 rounded-[2px] px-1 leading-[13px] cursor-pointer" title="${outCount} out of ${inst.name} range (${rangeStr})">⚠ ${outCount}</button>`
          : '';
        middleHtml = `
          <div class="mt-0.5 flex flex-col gap-0.5">
            <select data-lane-inst="${key}" class="lane-inst-select" aria-label="${t.name} instrument">${buildCompactInstrumentOptions(inst.id)}</select>
            <div class="flex items-center justify-between gap-1">
              <select data-lane-clef="${key}" class="bg-[#141517] border border-[#30343C] rounded-[2px] text-[8.5px] text-[#D8D4CA] px-0.5 py-0 outline-none cursor-pointer" title="Clef">
                ${CLEF_OPTIONS.map((co) => `<option value="${co.id}"${co.id === clef ? ' selected' : ''}>${co.short}</option>`).join('')}
              </select>
              <span class="font-mono-tech text-[8px] ${outCount ? 'text-[#E05A3A]' : 'text-[#8C8880]'}">${rangeStr}</span>
              ${badge}
            </div>
          </div>`;
      }

      return `
      <div class="h-[104px] px-2 py-1.5 flex flex-col justify-between border-l-[3px]" style="border-left-color:${accent}">
        <div class="min-w-0">
          <div class="flex items-center justify-between gap-1">
            <button data-preview-lane="${key}" data-rename-lane="${key}" class="text-left text-[10px] font-bold tracking-wider text-[#E8E4DA] hover:text-white cursor-pointer flex items-center gap-0.5 truncate" title="Click to preview · Double-click to rename">
              <span class="truncate">${t.name}</span><span class="text-[8.5px] opacity-60">♪</span>
            </button>
            <div class="flex gap-0.5 shrink-0">
              <button data-m="${key}" class="w-4 h-4 text-[8.5px] font-mono-tech font-bold border rounded-[2px] cursor-pointer ${t.muted ? 'bg-[#E05A3A] text-white border-[#B44126]' : 'bg-[#141517] text-[#A6A196] border-[#3B3F47]'}">M</button>
              <button data-s="${key}" class="w-4 h-4 text-[8.5px] font-mono-tech font-bold border rounded-[2px] cursor-pointer ${t.solo ? 'bg-[#E5A23A] text-[#141517] border-[#B87D22]' : 'bg-[#141517] text-[#A6A196] border-[#3B3F47]'}">S</button>
              ${isExtra ? `<button data-rm-track="${key}" class="w-4 h-4 text-[9px] border rounded-[2px] bg-[#2B1715] border-[#6E2D24] text-[#FFB4A2] cursor-pointer" title="Delete layer">×</button>` : ''}
            </div>
          </div>
          ${middleHtml}
        </div>
        <div class="flex items-center gap-1">
          <input data-v="${key}" type="range" min="0" max="1" step="0.02" value="${t.volume}" class="hw-slider w-full" />
          <span class="font-mono-tech text-[9px] text-[#A6A196] w-[22px] text-right">${Math.round(t.volume * 100)}</span>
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
      if (onChange) onChange();
      else renderLaneHeaders();
      auditionTrackSample(key);
    })
  );
  el.querySelectorAll<HTMLSelectElement>('[data-lane-clef]').forEach((sel) =>
    sel.addEventListener('change', () => {
      setTrackClef(sel.dataset.laneClef!, sel.value as ClefType);
      if (onChange) onChange();
    })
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
      if (removeExtraTrack(btn.dataset.rmTrack!)) {
        audioEngine.syncAllChannelStrips();
        if (onChange) onChange();
        showToast('Removed layer.');
      }
    })
  );
  el.querySelectorAll<HTMLButtonElement>('[data-preview-lane]').forEach((b) => {
    b.addEventListener('click', () => auditionTrackSample(b.dataset.previewLane!));
    b.addEventListener('dblclick', (e) => {
      e.stopPropagation();
      const key = b.dataset.renameLane!;
      const cur = findTrack(key)?.name ?? key;
      const next = window.prompt('Rename track:', cur);
      if (next && next.trim()) {
        renameTrack(key, next);
        if (onChange) onChange();
      }
    });
  });
  el.querySelectorAll<HTMLButtonElement>('[data-m]').forEach((b) =>
    b.addEventListener('click', () => {
      const t = findTrack(b.dataset.m!);
      if (t) { t.muted = !t.muted; renderLaneHeaders(onChange); }
    })
  );
  el.querySelectorAll<HTMLButtonElement>('[data-s]').forEach((b) =>
    b.addEventListener('click', () => {
      const t = findTrack(b.dataset.s!);
      if (t) { t.solo = !t.solo; renderLaneHeaders(onChange); }
    })
  );
  el.querySelectorAll<HTMLInputElement>('[data-v]').forEach((inp) =>
    inp.addEventListener('input', () => {
      const key = inp.dataset.v!;
      const t = findTrack(key);
      if (!t) return;
      t.volume = Number(inp.value);
      const ro = inp.nextElementSibling;
      if (ro) ro.textContent = String(Math.round(t.volume * 100));
      audioEngine.syncChannelStrip(key);
    })
  );
}

export function renderStudyButtons(): void {
  document.querySelectorAll<HTMLButtonElement>('.study-btn').forEach((b) => b.classList.toggle('active', b.dataset.study === state.activeBlueprint));
  document.querySelectorAll<HTMLButtonElement>('.bp-btn').forEach((b) => b.classList.toggle('active', b.dataset.bp === state.activeBlueprint));
  const desc = document.getElementById('study-description');
  if (desc) desc.textContent = BLUEPRINT_DESCRIPTIONS[state.activeBlueprint] ?? '';
}

function getActiveSelectedChord() {
  const barChords = getChordsForBar(state.selectedChordBar);
  return barChords.find((c) => c.id === state.selectedChordId) ?? barChords[0] ?? state.chords[0];
}

function updateChordAdvSummary(): void {
  const c = getActiveSelectedChord();
  const s = document.getElementById('chord-adv-summary');
  if (!c || !s) return;
  s.textContent = `${VOICING_LABELS[c.voicing] ?? c.voicing} · ${INV_LABELS[c.inversion] ?? c.inversion}`;
}

export function renderInspector(onChange: () => void): void {
  const barIdx = state.selectedChordBar;
  const barChords = getChordsForBar(barIdx);
  const c = getActiveSelectedChord();
  if (!c) return;
  state.selectedChordId = c.id;

  const barKey = getBarKeyMode(barIdx, state);
  const barNum = document.getElementById('insp-bar-num');
  if (barNum) barNum.textContent = String(barIdx + 1);
  const roman = document.getElementById('insp-roman');
  if (roman) roman.textContent = `${formatChordSymbol(c)} · ${computeRoman(c, barKey)}`;
  const rootSel = document.getElementById('insp-root') as HTMLSelectElement | null;
  if (rootSel) rootSel.value = c.root;
  const qualSel = document.getElementById('insp-quality') as HTMLSelectElement | null;
  if (qualSel) qualSel.value = c.quality;
  const bassSel = document.getElementById('insp-bass') as HTMLSelectElement | null;
  if (bassSel) bassSel.value = c.bassNote ?? '';
  const strumInp = document.getElementById('insp-strum') as HTMLInputElement | null;
  if (strumInp) strumInp.value = String(c.strum);
  const strumVal = document.getElementById('val-strum');
  if (strumVal) strumVal.textContent = `${c.strum} ms`;

  const barChordsEl = document.getElementById('insp-bar-chords');
  if (barChordsEl) {
    if (barChords.length <= 1) {
      barChordsEl.innerHTML = '';
    } else {
      barChordsEl.innerHTML = barChords
        .map((ch) => `<span class="inline-flex items-center gap-1 px-1.5 py-0.5 rounded-[2px] text-[9.5px] font-mono-tech ${ch.id === c.id ? 'bg-[#3A404B] text-white' : 'bg-[#141517] text-[#A6A196]'}">
          <button type="button" data-pick-chord="${ch.id}" class="cursor-pointer">${formatChordSymbol(ch)}</button>
          <button type="button" data-del-chord="${ch.id}" class="opacity-70 hover:opacity-100 cursor-pointer">×</button>
        </span>`)
        .join('');
      barChordsEl.querySelectorAll<HTMLButtonElement>('[data-pick-chord]').forEach((b) =>
        b.addEventListener('click', () => { state.selectedChordId = b.dataset.pickChord; onChange(); })
      );
      barChordsEl.querySelectorAll<HTMLButtonElement>('[data-del-chord]').forEach((b) =>
        b.addEventListener('click', () => {
          if (removeChordById(b.dataset.delChord!)) { state.selectedChordId = undefined; onChange(); }
        })
      );
    }
  }

  document.querySelectorAll<HTMLButtonElement>('.voicing-btn').forEach((b) => b.classList.toggle('active', b.dataset.voicing === c.voicing));
  document.querySelectorAll<HTMLButtonElement>('.inv-btn').forEach((b) => b.classList.toggle('active', Number(b.dataset.inv) === c.inversion));
  updateChordAdvSummary();

  // Measure Properties
  const ts = getBarTimeSig(barIdx, state);
  const measNum = document.getElementById('meas-num');
  if (measNum) measNum.textContent = String(barIdx + 1);
  const measSum = document.getElementById('meas-summary');
  if (measSum) measSum.textContent = `${formatTimeSig(ts)} · ♩=${getBarTempo(barIdx, state)}`;
  const measTs = document.getElementById('meas-timesig') as HTMLSelectElement | null;
  if (measTs) measTs.value = formatTimeSig(ts);
  const measKc = document.getElementById('meas-keychange') as HTMLSelectElement | null;
  if (measKc) measKc.value = state.keyChanges?.[barIdx] ?? '';
  const measBpm = document.getElementById('meas-bpm') as HTMLInputElement | null;
  if (measBpm) measBpm.value = state.tempoChanges?.[barIdx]?.bpm ? String(state.tempoChanges[barIdx].bpm) : '';
  const measRamp = document.getElementById('meas-ramp') as HTMLSelectElement | null;
  if (measRamp) measRamp.value = state.tempoChanges?.[barIdx]?.ramp ?? '';
  const measVolta = document.getElementById('meas-volta') as HTMLSelectElement | null;
  if (measVolta) measVolta.value = state.voltas?.[barIdx] ? String(state.voltas[barIdx]) : '';
  const measBl = document.getElementById('meas-barline') as HTMLSelectElement | null;
  if (measBl) measBl.value = state.barlines?.[barIdx] ?? 'single';
  const measNav = document.getElementById('meas-nav') as HTMLSelectElement | null;
  if (measNav) measNav.value = state.navMarkers?.[barIdx] ?? '';
  const repStartBtn = document.getElementById('btn-toggle-repstart');
  if (repStartBtn) repStartBtn.classList.toggle('active', state.repeatStarts.includes(barIdx));

  const tmList = document.getElementById('meas-text-list');
  if (tmList) {
    const marks = state.textMarks.filter((t) => t.bar === barIdx);
    tmList.innerHTML = marks
      .map((m) => `<button type="button" data-del-tm="${m.id}" class="px-1.5 py-0.5 bg-[#141517] border border-[#2C2F35] rounded text-[9px] text-[#D8D4CA] cursor-pointer">${m.kind === 'rehearsal' ? `[${m.text}]` : m.text} ×</button>`)
      .join('');
    tmList.querySelectorAll<HTMLButtonElement>('[data-del-tm]').forEach((b) =>
      b.addEventListener('click', () => { removeTextMark(b.dataset.delTm!); onChange(); })
    );
  }

  // Dynamics & Hairpins
  const dynCount = document.getElementById('dyn-count');
  const totalDyn = state.dynamics.length + state.hairpins.length;
  if (dynCount) dynCount.textContent = String(totalDyn);
  const dynList = document.getElementById('dyn-list');
  if (dynList) {
    dynList.innerHTML =
      state.dynamics
        .map((d) => `<div class="flex justify-between items-center bg-[#141517] px-2 py-0.5 rounded border border-[#2C2F35]"><span>Bar ${d.bar + 1}: <strong class="italic font-editorial text-[#E5A23A]">${d.level}</strong></span><button data-del-dyn="${d.id}" class="text-[#A6A196] hover:text-white cursor-pointer">×</button></div>`)
        .join('') +
      state.hairpins
        .map((h) => `<div class="flex justify-between items-center bg-[#141517] px-2 py-0.5 rounded border border-[#2C2F35]"><span>Bars ${h.startBar + 1}–${h.endBar + 1}: ${h.type === 'crescendo' ? 'cresc. <' : 'dim. >'}</span><button data-del-hp="${h.id}" class="text-[#A6A196] hover:text-white cursor-pointer">×</button></div>`)
        .join('');
    dynList.querySelectorAll<HTMLButtonElement>('[data-del-dyn]').forEach((b) =>
      b.addEventListener('click', () => { removeDynamicMark(b.dataset.delDyn!); onChange(); })
    );
    dynList.querySelectorAll<HTMLButtonElement>('[data-del-hp]').forEach((b) =>
      b.addEventListener('click', () => { removeHairpin(b.dataset.delHp!); onChange(); })
    );
  }

  // Selected Note Inspector
  const sel = getSelectedNotes();
  const notePanel = document.getElementById('note-inspector-panel');
  if (notePanel) {
    notePanel.classList.toggle('hidden', sel.length === 0);
    if (sel.length > 0) {
      const first = sel[0].note;
      const pitchLbl = document.getElementById('note-insp-pitch');
      if (pitchLbl) {
        pitchLbl.textContent = first.isRest ? 'Rest' : sel.length > 1 ? `${sel.length} notes` : midiToName(first.pitchMidi);
      }
      const lyricInp = document.getElementById('note-lyric-input') as HTMLInputElement | null;
      if (lyricInp && document.activeElement !== lyricInp) lyricInp.value = first.lyric ?? '';
    }
  }

  // Linter
  const issues = runLinter(state);
  const countEl = document.getElementById('linter-count');
  if (countEl) countEl.textContent = String(issues.length);
  const list = document.getElementById('linter-list');
  if (!list) return;

  if (!issues.length) {
    list.innerHTML = `<div class="p-2 bg-[#141517] border border-[#2C2F35] rounded-[3px] text-[10.5px] text-[#4FA88B]">Clean mix &amp; playable ranges!</div>`;
    return;
  }
  list.innerHTML = issues
    .slice(0, 12)
    .map((iss, idx) => {
      const bc = iss.severity === 'warn' ? 'border-[#E5A23A]/55' : 'border-[#5A9BD4]/45';
      const tc = iss.severity === 'warn' ? 'text-[#E5A23A]' : 'text-[#5A9BD4]';
      return `<div class="p-2 bg-[#141517] border ${bc} rounded-[3px] flex flex-col gap-1">
        <span class="text-[10.5px] font-semibold ${tc}">${iss.title}</span>
        <div class="flex items-center justify-between gap-2">
          <span class="text-[9.5px] text-[#A6A196] leading-snug">${iss.desc}</span>
          <button data-issue-idx="${idx}" class="lint-fix hw-btn py-0.5 px-1.5 text-[9.5px] shrink-0">${iss.action}</button>
        </div>
      </div>`;
    })
    .join('');

  list.querySelectorAll<HTMLButtonElement>('.lint-fix').forEach((btn) =>
    btn.addEventListener('click', () => {
      const iss = issues[Number(btn.dataset.issueIdx)];
      if (!iss) return;
      applyLinterFix(iss);
      onChange();
      showToast(`Applied fix: ${iss.action}`);
    })
  );
}

export function bindInspectorEvents(onChange: () => void): void {
  // Populate chord qualities, slash bass notes, measure time sigs, key changes, dynamics
  const qualSel = document.getElementById('insp-quality') as HTMLSelectElement | null;
  if (qualSel) {
    qualSel.innerHTML = CHORD_QUALITY_OPTIONS.map((q) => `<option value="${q.value}">${q.label}</option>`).join('');
  }
  const bassSel = document.getElementById('insp-bass') as HTMLSelectElement | null;
  if (bassSel) {
    bassSel.innerHTML = `<option value="">(Root / Inv)</option>` + NOTE_NAMES.map((n) => `<option value="${n}">${n}</option>`).join('');
  }
  const measTs = document.getElementById('meas-timesig') as HTMLSelectElement | null;
  if (measTs) {
    measTs.innerHTML = TIME_SIGNATURE_PRESETS.map((ts) => `<option value="${formatTimeSig(ts)}">${formatTimeSig(ts)}</option>`).join('');
  }
  const measKc = document.getElementById('meas-keychange') as HTMLSelectElement | null;
  if (measKc) populateGroupedKeyOptions(measKc, true);

  const dynBtns = document.getElementById('dyn-buttons');
  if (dynBtns) {
    dynBtns.innerHTML = DYNAMIC_LEVELS.map((lv) => `<button data-dyn="${lv}" class="hw-btn py-0.5 text-[11px] italic font-editorial text-[#E5A23A]">${lv}</button>`).join('');
    dynBtns.querySelectorAll<HTMLButtonElement>('[data-dyn]').forEach((b) =>
      b.addEventListener('click', () => {
        const lv = b.dataset.dyn as (typeof DYNAMIC_LEVELS)[number];
        addDynamicMark(state.selectedChordBar, 0, lv, 'all');
        onChange();
        showToast(`Added dynamic "${lv}" at Bar ${state.selectedChordBar + 1}.`);
      })
    );
  }

  const progSel = document.getElementById('insp-progression') as HTMLSelectElement | null;
  if (progSel) {
    progSel.innerHTML =
      `<option value="">Apply Chord Progression Template…</option>` +
      CHORD_PROGRESSIONS.map((p) => `<option value="${p.id}">${p.label} — ${p.mood}</option>`).join('');
    progSel.addEventListener('change', () => {
      if (!progSel.value) return;
      const start = Math.floor(state.selectedChordBar / 4) * 4;
      if (applyChordProgression(progSel.value, start)) {
        const label = CHORD_PROGRESSIONS.find((p) => p.id === progSel.value)?.label ?? 'Progression';
        onChange();
        showToast(`Applied "${label}" starting at Bar ${start + 1}!`);
      }
      progSel.value = '';
    });
  }

  const secSel = document.getElementById('select-section-tag') as HTMLSelectElement | null;
  if (secSel) {
    secSel.innerHTML =
      `<option value="">Tag Bar…</option>` +
      SECTION_PRESETS.map((s) => `<option value="${s.name}|${s.color}">${s.name}</option>`).join('') +
      `<option value="__clear__">Remove tag</option>`;
  }

  const loadBp = (name: BlueprintName) => {
    loadBlueprintIntoState(name, true);
    markGuideStep('mood');
    onChange();
    showToast(`Loaded "${BP_LABELS[name]}"`);
  };
  document.querySelectorAll<HTMLButtonElement>('.bp-btn').forEach((b) => b.addEventListener('click', () => loadBp(b.dataset.bp as BlueprintName)));
  document.querySelectorAll<HTMLButtonElement>('.study-btn').forEach((b) => b.addEventListener('click', () => loadBp(b.dataset.study as BlueprintName)));

  document.getElementById('btn-clear-melody')?.addEventListener('click', () => { saveSnapshot(); state.tracks.melody.notes = []; onChange(); });
  document.getElementById('btn-clear-harmony')?.addEventListener('click', () => { saveSnapshot(); state.tracks.harmony.notes = []; onChange(); });
  document.getElementById('btn-clear-rhythm')?.addEventListener('click', () => { saveSnapshot(); state.tracks.rhythm.notes = []; onChange(); });

  const wireToggle = (btnId: string, panelId: string) => {
    const btn = document.getElementById(btnId);
    const panel = document.getElementById(panelId);
    btn?.addEventListener('click', () => {
      if (!panel) return;
      const open = btn.getAttribute('aria-expanded') === 'true';
      btn.setAttribute('aria-expanded', String(!open));
      panel.classList.toggle('hidden', open);
    });
  };
  wireToggle('btn-toggle-chord-adv', 'chord-adv-panel');
  wireToggle('btn-toggle-measure', 'measure-panel');
  wireToggle('btn-toggle-dynamics', 'dynamics-panel');

  document.getElementById('insp-root')?.addEventListener('change', (e) => {
    const c = getActiveSelectedChord();
    if (!c) return;
    saveSnapshot(); c.root = (e.target as HTMLSelectElement).value;
    syncBarFromChord(c.bar); markGuideStep('mood'); onChange();
  });
  document.getElementById('insp-quality')?.addEventListener('change', (e) => {
    const c = getActiveSelectedChord();
    if (!c) return;
    saveSnapshot(); c.quality = (e.target as HTMLSelectElement).value as ChordQuality;
    syncBarFromChord(c.bar); markGuideStep('mood'); onChange();
  });
  document.getElementById('insp-bass')?.addEventListener('change', (e) => {
    const c = getActiveSelectedChord();
    if (!c) return;
    saveSnapshot(); c.bassNote = (e.target as HTMLSelectElement).value || undefined;
    syncBarFromChord(c.bar); onChange();
  });
  document.getElementById('btn-add-subchord')?.addEventListener('click', () => {
    const b = state.selectedChordBar;
    const half = Math.round(getBarDurationTicks(b, state) / 2);
    const created = addChordAtBarBeat(b, half, { root: 'G', quality: 'maj' });
    state.selectedChordId = created.id;
    onChange();
    showToast(`Split Bar ${b + 1} with a 2nd chord.`);
  });
  document.querySelectorAll<HTMLButtonElement>('.voicing-btn').forEach((b) =>
    b.addEventListener('click', () => {
      const c = getActiveSelectedChord();
      if (!c) return;
      saveSnapshot(); c.voicing = b.dataset.voicing as VoicingLayout;
      syncBarFromChord(c.bar); onChange();
    })
  );
  document.querySelectorAll<HTMLButtonElement>('.inv-btn').forEach((b) =>
    b.addEventListener('click', () => {
      const c = getActiveSelectedChord();
      if (!c) return;
      saveSnapshot(); c.inversion = Number(b.dataset.inv);
      syncBarFromChord(c.bar); onChange();
    })
  );
  document.getElementById('insp-strum')?.addEventListener('input', (e) => {
    const c = getActiveSelectedChord();
    if (!c) return;
    const val = Number((e.target as HTMLInputElement).value);
    c.strum = val;
    const lbl = document.getElementById('val-strum');
    if (lbl) lbl.textContent = `${val} ms`;
    updateChordAdvSummary();
  });
  document.getElementById('btn-audition-chord')?.addEventListener('click', () => {
    audioEngine.ensureInit();
    const c = getActiveSelectedChord();
    if (!c) return;
    const strumSec = state.timingMode === 'expressive' ? c.strum / 1000 : 0;
    buildChordPitches(c, 3).forEach((p, idx) =>
      audioEngine.triggerTrackNote(state.tracks.harmony, p, audioEngine.audioContext!.currentTime + idx * strumSec, 0.85, 0.72)
    );
  });

  // Measure properties events
  document.getElementById('meas-timesig')?.addEventListener('change', (e) => {
    const [n, d] = (e.target as HTMLSelectElement).value.split('/').map(Number);
    setTimeSignature({ numerator: n, denominator: d as 2 | 4 | 8 | 16 }, state.selectedChordBar);
    onChange();
    showToast(`Set time signature to ${n}/${d} from Bar ${state.selectedChordBar + 1}.`);
  });
  document.getElementById('meas-keychange')?.addEventListener('change', (e) => {
    const val = (e.target as HTMLSelectElement).value;
    setKeySignatureChange(state.selectedChordBar, val || null);
    onChange();
    showToast(val ? `Key change to ${val} at Bar ${state.selectedChordBar + 1}.` : `Cleared key change at Bar ${state.selectedChordBar + 1}.`);
  });
  const applyMeasTempo = () => {
    const raw = (document.getElementById('meas-bpm') as HTMLInputElement).value.trim();
    const ramp = ((document.getElementById('meas-ramp') as HTMLSelectElement).value || undefined) as 'rit' | 'accel' | undefined;
    if (!raw && !ramp) setTempoChange(state.selectedChordBar, null);
    else setTempoChange(state.selectedChordBar, Number(raw) || getBarTempo(state.selectedChordBar, state), undefined, ramp);
    onChange();
  };
  document.getElementById('meas-bpm')?.addEventListener('change', applyMeasTempo);
  document.getElementById('meas-ramp')?.addEventListener('change', applyMeasTempo);
  document.getElementById('meas-volta')?.addEventListener('change', (e) => {
    const v = (e.target as HTMLSelectElement).value;
    setVolta(state.selectedChordBar, v ? (Number(v) as 1 | 2) : null);
    onChange();
  });
  document.getElementById('meas-barline')?.addEventListener('change', (e) => {
    setBarline(state.selectedChordBar, (e.target as HTMLSelectElement).value as BarlineType);
    onChange();
  });
  document.getElementById('meas-nav')?.addEventListener('change', (e) => {
    const v = (e.target as HTMLSelectElement).value;
    setNavMarker(state.selectedChordBar, v ? (v as NavMarker) : null);
    onChange();
  });
  document.getElementById('btn-toggle-repstart')?.addEventListener('click', () => {
    toggleRepeatStart(state.selectedChordBar);
    onChange();
  });
  document.getElementById('btn-add-rehearsal')?.addEventListener('click', () => {
    const inp = document.getElementById('meas-text-input') as HTMLInputElement;
    if (inp.value.trim()) { addTextMark(state.selectedChordBar, 0, inp.value, 'rehearsal'); inp.value = ''; onChange(); }
  });
  document.getElementById('btn-add-expr')?.addEventListener('click', () => {
    const inp = document.getElementById('meas-text-input') as HTMLInputElement;
    if (inp.value.trim()) { addTextMark(state.selectedChordBar, 0, inp.value, 'expression'); inp.value = ''; onChange(); }
  });

  // Clear time sig change helper referenced indirectly by global UI
  void clearTimeSigChange;

  // Hairpins
  document.getElementById('btn-add-cresc')?.addEventListener('click', () => {
    const endB = Math.min(getTotalBars(state) - 1, state.selectedChordBar + 1);
    addHairpin(state.selectedChordBar, 0, endB, 3, 'crescendo', 'all');
    onChange();
    showToast(`Added crescendo across Bars ${state.selectedChordBar + 1}–${endB + 1}.`);
  });
  document.getElementById('btn-add-dim')?.addEventListener('click', () => {
    const endB = Math.min(getTotalBars(state) - 1, state.selectedChordBar + 1);
    addHairpin(state.selectedChordBar, 0, endB, 3, 'diminuendo', 'all');
    onChange();
    showToast(`Added diminuendo across Bars ${state.selectedChordBar + 1}–${endB + 1}.`);
  });

  // Selected note lyric & harmonize
  document.getElementById('btn-note-lyric-save')?.addEventListener('click', () => {
    const sel = getSelectedNotes();
    const inp = document.getElementById('note-lyric-input') as HTMLInputElement;
    if (sel.length) {
      setNoteLyric(sel[0].note.id, inp.value);
      onChange();
      showToast('Updated lyric.');
    }
  });
  document.querySelectorAll<HTMLButtonElement>('.harm-btn').forEach((b) =>
    b.addEventListener('click', () => {
      const sel = new Set(getSelectedNotes().map((x) => x.note.id));
      const added = harmonizeSelectedNotes(sel, Number(b.dataset.harmIv));
      if (added.length) { onChange(); showToast(`Added ${added.length} harmony note${added.length === 1 ? '' : 's'}.`); }
    })
  );

  document.getElementById('btn-mut-invert')?.addEventListener('click', () => { if (invertMelody()) { onChange(); showToast('Flipped melody upside down!'); } });
  document.getElementById('btn-mut-retrograde')?.addEventListener('click', () => { if (retrogradeMelody()) { onChange(); showToast('Reversed melody!'); } });
  document.getElementById('btn-mut-shift')?.addEventListener('click', () => { if (shiftMelodyRhythm()) { onChange(); showToast('Shifted groove forward!'); } });
  document.getElementById('btn-mut-embellish')?.addEventListener('click', () => { if (embellishMelody()) { onChange(); showToast(`Spiced up melody in ${state.keyMode}!`); } });
}
