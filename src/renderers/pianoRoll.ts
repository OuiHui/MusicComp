import { audioEngine } from '../audio/engine';
import { SCALES } from '../core/constants';
import { formatRangeLabel, isMidiInRange, isMidiInSweetSpot } from '../core/instruments';
import {
  formatTimeSig,
  getBarDurationTicks,
  getBarKeyMode,
  getBarTimeSig,
  getEffectiveEntryDuration,
  getSongTotalTicks,
  getTimeSigBeatTicks,
  isTimeSigChangeBar,
} from '../core/meter';
import {
  clearSelection,
  getPointerTool,
  isNoteSelected,
  pruneSelection,
  selectedNoteIds,
  setSelection,
  toggleSelection,
} from '../core/selection';
import {
  deleteNotesByIds,
  getAllPitchedTracks,
  getPitchedTrackById,
  getTotalBars,
  getTrackInstrument,
  getTrackKey,
  saveSnapshot,
  state,
} from '../core/state';
import { isPitchInKey, midiToName, uid } from '../core/theory';
import type { NoteEvent, PitchedTrack } from '../core/types';
import { markGuideStep } from '../ui/guide';

const BASE_MIN_MIDI = 36;
const BASE_MAX_MIDI = 84;
const KEY_COL_W = 54;
const ROW_H = 14;
const HEADER_H = 20;
const VEL_LANE_H = 42;

let lastScrollContext = '';

function laneColor(t: PitchedTrack): string {
  return t.color ?? (t.role === 'melody' ? '#5A9BD4' : t.role === 'harmony' ? '#E5A23A' : '#4FA88B');
}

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

export function syncPrLaneButtons(onChange?: () => void): void {
  const el = document.getElementById('pr-lane-tabs');
  if (!el) return;
  const tracks = getAllPitchedTracks(state);
  el.innerHTML =
    `<span class="micro-label mr-0.5">Track</span>` +
    tracks
      .map((t) => {
        const key = getTrackKey(t);
        const active = state.activePrLane === key;
        const c = laneColor(t);
        return `<button data-pr-lane="${key}" class="pr-lane-btn hw-btn py-0.5 px-2 text-[9.5px]${active ? ' active' : ''}">
          <span class="w-2 h-2 rounded-full" style="background:${c}"></span>${t.name}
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
  const barInfos: Array<{ b: number; w: number; startTick: number; durTicks: number; tsLabel: string; showTs: boolean; beatTicks: number }> = [];
  let accTick = 0;
  let trackW = 0;
  for (let b = 0; b < totalBars; b++) {
    const dur = getBarDurationTicks(b, state);
    const ts = getBarTimeSig(b, state);
    const w = Math.max(96, Math.round(baseBarW * (dur / 1920)));
    barInfos.push({ b, w, startTick: accTick, durTicks: dur, tsLabel: formatTimeSig(ts), showTs: b === 0 || isTimeSigChangeBar(b, state), beatTicks: getTimeSigBeatTicks(ts) });
    accTick += dur;
    trackW += w;
  }

  container.style.width = `${KEY_COL_W + trackW}px`;

  const rows: number[] = [];
  for (let m = maxMidi; m >= minMidi; m--) rows.push(m);

  // Precompute grid line overlays per bar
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
      return `<div class="absolute top-0 bottom-0 pointer-events-none" style="left:${leftPct}%; width:${widthPct}%; border-right:1px solid #4D5360">${subLines.join('')}</div>`;
    })
    .join('');

  let html = `<div class="sticky top-0 z-10 flex border-b border-[#3B3F47] bg-[#101113] text-[9.5px] font-mono-tech text-[#A6A196]" style="height:${HEADER_H}px; width:${KEY_COL_W + trackW}px">
    <div style="width:${KEY_COL_W}px" class="sticky left-0 z-20 shrink-0 bg-[#101113] border-r border-[#3B3F47] flex items-center justify-center font-semibold" title="${inst.name} (${rangeStr})">PIANO</div>
    <div class="flex divide-x divide-[#3B3F47]" style="width:${trackW}px">
      ${barInfos
        .map((bi) => `<div style="width:${bi.w}px" class="px-2 flex items-center justify-between shrink-0"><span>Bar ${bi.b + 1}</span>${bi.showTs ? `<span class="text-[#5A9BD4]">${bi.tsLabel}</span>` : ''}</div>`)
        .join('')}
    </div>
  </div>`;

  const activeColor = laneColor(activeTrack);
  const otherTracks = getAllPitchedTracks(state).filter((t) => getTrackKey(t) !== activeKey);
  const activeKeyMode = getBarKeyMode(0, state);

  rows.forEach((midi) => {
    const isBlack = [1, 3, 6, 8, 10].includes(midi % 12);
    const inKey = isPitchInKey(midi, activeKeyMode);
    const inRange = isMidiInRange(midi, inst.range);
    const inSweet = isMidiInSweetSpot(midi, inst.range);
    const isC = midi % 12 === 0;
    const noteLabel = midiToName(midi, scale.preferFlats);
    const rowBg = inKey ? (isBlack ? '#1C2026' : '#22262E') : '#121417';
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
        ${gridLinesHtml}`;

    otherTracks.forEach((ot) => {
      const gc = `${laneColor(ot)}30`;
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

  const velBars = activeTrack.notes
    .filter((n) => !n.isRest)
    .map((n) => {
      const leftPct = (n.startTick / totalTicks) * 100;
      const hPct = Math.max(10, Math.round(n.velocity * 100));
      return `<div class="vel-lane-bar" data-vel-id="${n.id}" style="left:${leftPct}%; height:${hPct}%; background:${activeColor}" title="Velocity: ${hPct}% — drag up/down"></div>`;
    })
    .join('');
  html += `<div class="sticky bottom-0 z-10 flex border-t border-[#3B3F47] bg-[#101113]" style="height:${VEL_LANE_H}px; width:${KEY_COL_W + trackW}px">
    <div style="width:${KEY_COL_W}px" class="sticky left-0 z-20 shrink-0 bg-[#101113] border-r border-[#3B3F47] flex items-center justify-center font-mono-tech text-[8.5px] text-[#A6A196]">VEL</div>
    <div class="relative shrink-0 bg-[#0D0E10]" style="width:${trackW}px">${velBars}</div>
  </div>`;

  html += `<div id="pr-marquee" class="pr-marquee hidden"></div>`;
  html += `<div id="pr-playhead" class="pointer-events-none absolute top-0 bottom-0 w-[1.5px] bg-[#E05A3A] opacity-0" style="left:${KEY_COL_W}px;"></div>`;

  container.innerHTML = html;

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
      const addMod = e.shiftKey || e.ctrlKey || e.metaKey;
      const baseSelected = addMod ? new Set(selectedNoteIds) : new Set<string>();
      const marq = document.getElementById('pr-marquee');
      let boxDragging = false;

      const onMove = (me: MouseEvent) => {
        const curX = Math.max(KEY_COL_W, Math.min(contRect.width, me.clientX - contRect.left));
        const curY = Math.max(HEADER_H, Math.min(contRect.height - VEL_LANE_H, me.clientY - contRect.top));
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
        setSelection(nextIds);
        container.querySelectorAll<HTMLDivElement>('.pr-note').forEach((el) => {
          el.classList.toggle('is-selected', isNoteSelected(el.dataset.noteId!));
        });
      };

      const onUp = () => {
        window.removeEventListener('mousemove', onMove);
        window.removeEventListener('mouseup', onUp);
        marq?.classList.add('hidden');
        if (boxDragging || getPointerTool() === 'select' || (selectedNoteIds.size > 0 && !addMod)) {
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
