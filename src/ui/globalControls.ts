import {
  clearSelectedBarRange,
  clearSelection,
  getActiveScoreTrackKey,
  getSelectedBarRange,
  selectedNoteIds,
  setActiveScoreTrackKey,
  setPointerTool,
  setSelectedBarRange,
  type PointerTool,
} from '../core/selection';
import {
  addBars,
  applyEuclideanDrumRow,
  buildFullSongArrangement,
  changeProjectKey,
  clearAllMutes,
  clearAllSolos,
  clearBarRange,
  clearRhythmBar,
  clearTrackBarRange,
  copyBar,
  deleteBarRange,
  duplicateBarRange,
  duplicateBarRangeAt,
  generateBar4Fill,
  getAllTracks,
  getTotalBars,
  getTrackDisplayName,
  getTrackKey,
  humanizeTrackNotes,
  insertBarAt,
  legatoTrackNotes,
  moveBarRange,
  pasteBar,
  quantizeTrackNotes,
  removeSectionAtBar,
  scaleSnapTrackNotes,
  setNoteOrnament,
  setNoteVoice,
  setSectionAtBar,
  shiftTrackOctave,
  state,
  toggleEnharmonicSpelling,
  toggleNoteArticulation,
  toggleNoteSlur,
  toggleNoteTie,
  transposeProject,
} from '../core/state';
import type { AccidentalType, AppMode, ArticulationType, DrumKitId, OrnamentType } from '../core/types';
import { renderPianoRoll } from '../renderers/pianoRoll';
import { SCORE_ZOOM_STEP, getShowChordSymbols, setShowChordSymbols } from '../renderers/scoreDraw';
import { renderScoreSVG, syncScorePointerCursor, toggleNoteNames } from '../renderers/scoreSvg';
import { animateAndRemoveBar, syncScoreSystemsShell } from '../renderers/scoreTimeline';
import { markGuideStep } from './guide';
import { populateGroupedKeyOptions, renderChordTrack, renderLaneHeaders, renderSectionStrip } from './inspector';
import { applyAccidentalToSelection, applyDurationToSelection, pasteCopiedNotes, runSelectionAction, selectAllActiveNotes } from './selectionActions';
import { showToast } from './toast';
import {
  resetScoreZoom,
  syncEntryToolbarUI,
  syncModeView,
  syncNoteNamesButton,
  syncSelectionUI,
  syncToolButtons,
  zoomPrBy,
  zoomScoreBy,
} from './toolbarSync';
import { openKeyModal, openMeterModal } from './transport';

function bindArrangementControls(onChange: () => void): void {
  const scrollToLastSystem = () => {
    requestAnimationFrame(() => {
      const systems = document.querySelectorAll<HTMLElement>('.score-system');
      const last = systems[systems.length - 1];
      last?.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
    });
  };
  document.getElementById('btn-add-1bar')?.addEventListener('click', () => {
    const added = addBars(1);
    onChange();
    if (added) scrollToLastSystem();
    showToast(added ? `Extended song to ${state.totalBars} bars!` : 'Max 64 bars reached.');
  });
  document.getElementById('btn-add-4bars')?.addEventListener('click', () => {
    const added = addBars(4);
    onChange();
    if (added) scrollToLastSystem();
    showToast(added ? `Added ${added} bars (now ${state.totalBars} bars).` : 'Max 64 bars reached.');
  });
  document.getElementById('btn-insert-bar')?.addEventListener('click', () => {
    const sel = getSelectedBarRange();
    const at = sel ? sel.start : state.selectedChordBar;
    if (insertBarAt(at)) {
      setSelectedBarRange(at, at, at);
      state.selectedChordBar = at;
      onChange();
      showToast(`Inserted bar at Bar ${at + 1}.`);
    } else showToast('Max 64 bars reached.', true);
  });
  document.getElementById('btn-del-bar')?.addEventListener('click', () => {
    const sel = getSelectedBarRange() ?? { start: state.selectedChordBar, end: state.selectedChordBar };
    if (sel.start === sel.end) {
      if (getTotalBars(state) <= 1) { showToast('Cannot delete the only bar.', true); return; }
      animateAndRemoveBar(sel.start, onChange);
      return;
    }
    const removed = deleteBarRange(sel.start, sel.end);
    if (removed > 0) {
      const nextB = Math.max(0, Math.min(getTotalBars(state) - 1, sel.start));
      setSelectedBarRange(nextB, nextB, nextB);
      state.selectedChordBar = nextB;
      onChange();
      showToast(`Deleted ${removed} bar${removed === 1 ? '' : 's'} (now ${state.totalBars} bars).`);
    } else showToast('Cannot delete the only bar.', true);
  });
  document.getElementById('btn-clear-bar')?.addEventListener('click', () => {
    const sel = getSelectedBarRange() ?? { start: state.selectedChordBar, end: state.selectedChordBar };
    clearBarRange(sel.start, sel.end);
    onChange();
    const lbl = sel.start === sel.end ? `Bar ${sel.start + 1}` : `Bars ${sel.start + 1}–${sel.end + 1}`;
    showToast(`Cleared all notes in ${lbl}.`);
  });

  document.querySelectorAll<HTMLButtonElement>('[data-barsel-act]').forEach((btn) =>
    btn.addEventListener('click', () => {
      const act = btn.dataset.barselAct!;
      const sel = getSelectedBarRange();
      if (!sel) return;
      const total = getTotalBars(state);
      const lbl = sel.start === sel.end ? `Bar ${sel.start + 1}` : `Bars ${sel.start + 1}–${sel.end + 1}`;
      if (act === 'done') { clearSelectedBarRange(); setActiveScoreTrackKey(null); onChange(); return; }
      if (act === 'ins-before') {
        if (insertBarAt(sel.start)) { setSelectedBarRange(sel.start, sel.start, sel.start); state.selectedChordBar = sel.start; onChange(); showToast(`Inserted bar before Bar ${sel.start + 1}.`); }
      } else if (act === 'ins-after') {
        const at = sel.end + 1;
        if (insertBarAt(at)) { setSelectedBarRange(at, at, at); state.selectedChordBar = at; onChange(); showToast(`Inserted bar after Bar ${sel.end + 1}.`); }
      } else if (act === 'move-left') {
        const moved = moveBarRange(sel.start, sel.end, sel.start - 1);
        if (moved) { setSelectedBarRange(moved.newStart, moved.newEnd, moved.newStart); state.selectedChordBar = moved.newStart; onChange(); showToast(`Moved ${lbl} left.`); }
      } else if (act === 'move-right') {
        const moved = moveBarRange(sel.start, sel.end, sel.end + 2);
        if (moved) { setSelectedBarRange(moved.newStart, moved.newEnd, moved.newStart); state.selectedChordBar = moved.newStart; onChange(); showToast(`Moved ${lbl} right.`); }
      } else if (act === 'dup') {
        const res = duplicateBarRangeAt(sel.start, sel.end, sel.end + 1);
        if (res) { setSelectedBarRange(res.newStart, res.newEnd, res.newStart); state.selectedChordBar = res.newStart; onChange(); showToast(`Duplicated ${lbl} to Bars ${res.newStart + 1}–${res.newEnd + 1}.`); }
      } else if (act === 'key') {
        state.selectedChordBar = sel.start; openKeyModal(sel.start);
      } else if (act === 'meter') {
        state.selectedChordBar = sel.start; openMeterModal(sel.start);
      } else if (act === 'clear') {
        const activeKey = getActiveScoreTrackKey();
        if (activeKey) {
          const activeTrack = getAllTracks(state).find((t) => getTrackKey(t) === activeKey);
          const name = activeTrack ? getTrackDisplayName(activeTrack, state) : activeKey;
          clearTrackBarRange(activeKey, sel.start, sel.end);
          onChange();
          showToast(`Cleared ${name} in ${lbl}.`);
        } else {
          clearBarRange(sel.start, sel.end); onChange(); showToast(`Cleared notes in ${lbl}.`);
        }
      } else if (act === 'delete') {
        if (total <= 1) return;
        const rm = deleteBarRange(sel.start, sel.end);
        if (rm > 0) {
          const nb = Math.max(0, Math.min(getTotalBars(state) - 1, sel.start));
          setSelectedBarRange(nb, nb, nb); state.selectedChordBar = nb; onChange();
          showToast(`Deleted ${rm} bar${rm === 1 ? '' : 's'}.`);
        }
      }
    })
  );
  document.getElementById('btn-dup-4bars')?.addEventListener('click', () => {
    const total = getTotalBars(state);
    const start = Math.max(0, total - 4);
    const added = duplicateBarRange(start, total - 1);
    onChange();
    showToast(added ? `Duplicated ${added} bars (now ${state.totalBars} bars).` : 'Max 64 bars reached.');
  });
  document.getElementById('btn-remove-bar')?.addEventListener('click', () => {
    const total = getTotalBars(state);
    if (total <= 1) return;
    animateAndRemoveBar(total - 1, onChange);
  });
  document.getElementById('btn-build-song')?.addEventListener('click', () => {
    buildFullSongArrangement();
    onChange();
    showToast('Built a 16-bar Intro / Verse / Chorus / Bridge song!');
  });
  document.getElementById('select-section-tag')?.addEventListener('change', (e) => {
    const sel = e.target as HTMLSelectElement;
    if (!sel.value) return;
    if (sel.value === '__clear__') {
      removeSectionAtBar(state.selectedChordBar);
      showToast(`Removed tag from Bar ${state.selectedChordBar + 1}.`);
    } else {
      const [name, color] = sel.value.split('|');
      setSectionAtBar(state.selectedChordBar, name, color);
      showToast(`Tagged Bar ${state.selectedChordBar + 1} as "${name}".`);
    }
    sel.value = '';
    onChange();
  });
  document.getElementById('btn-score-zoom-out')?.addEventListener('click', () => zoomScoreBy(-SCORE_ZOOM_STEP, onChange));
  document.getElementById('btn-score-zoom-reset')?.addEventListener('click', () => resetScoreZoom(onChange));
  document.getElementById('btn-score-zoom-in')?.addEventListener('click', () => zoomScoreBy(SCORE_ZOOM_STEP, onChange));
}

function bindScoreToolbarControls(onChange: () => void): void {
  document.querySelectorAll<HTMLButtonElement>('.tool-btn').forEach((btn) =>
    btn.addEventListener('click', () => {
      setPointerTool(btn.dataset.tool as PointerTool);
      syncToolButtons();
      syncScorePointerCursor();
    })
  );
  document.getElementById('btn-select-all')?.addEventListener('click', () => selectAllActiveNotes(onChange));
  document.getElementById('btn-paste-notes')?.addEventListener('click', () => pasteCopiedNotes(onChange));

  const handleUnmuteAll = () => {
    const count = clearAllMutes(state);
    if (!count) return;
    onChange();
    showToast(`Unmuted ${count} instrument${count === 1 ? '' : 's'}.`);
  };
  const handleUnsoloAll = () => {
    const count = clearAllSolos(state);
    if (!count) return;
    onChange();
    showToast(`Unsoloed ${count} instrument${count === 1 ? '' : 's'}.`);
  };
  document.getElementById('btn-unmute-all')?.addEventListener('click', handleUnmuteAll);
  document.getElementById('btn-mixer-unmute-all')?.addEventListener('click', handleUnmuteAll);
  document.getElementById('btn-unsolo-all')?.addEventListener('click', handleUnsoloAll);
  document.getElementById('btn-mixer-unsolo-all')?.addEventListener('click', handleUnsoloAll);
  document.getElementById('btn-insp-rest-before')?.addEventListener('click', () => runSelectionAction('rest-before', false, onChange));
  document.getElementById('btn-insp-rest-after')?.addEventListener('click', () => runSelectionAction('rest-after', false, onChange));
  document.getElementById('btn-insp-note-before')?.addEventListener('click', () => runSelectionAction('note-before', false, onChange));
  document.getElementById('btn-insp-note-after')?.addEventListener('click', () => runSelectionAction('note-after', false, onChange));
  document.querySelectorAll<HTMLButtonElement>('.sel-act-btn').forEach((btn) =>
    btn.addEventListener('click', (e) => {
      if (btn.dataset.selAct) runSelectionAction(btn.dataset.selAct, e.shiftKey || e.ctrlKey || e.metaKey, onChange);
    })
  );
  document.getElementById('select-key')?.addEventListener('change', (e) => {
    if (changeProjectKey((e.target as HTMLSelectElement).value)) {
      onChange();
      showToast(`Changed key to ${state.keyMode}!`);
    }
  });
  document.getElementById('btn-transpose-up')?.addEventListener('click', () => { transposeProject(1); onChange(); });
  document.getElementById('btn-transpose-down')?.addEventListener('click', () => { transposeProject(-1); onChange(); });
  document.getElementById('btn-concert-pitch')?.addEventListener('click', () => {
    state.concertPitch = !state.concertPitch;
    onChange();
    showToast(state.concertPitch ? 'Viewing Concert Pitch.' : 'Viewing Transposing Score.');
  });

  document.querySelectorAll<HTMLButtonElement>('.dur-btn').forEach((b) =>
    b.addEventListener('click', () => applyDurationToSelection('set', Number(b.dataset.dur), onChange))
  );
  document.querySelectorAll<HTMLButtonElement>('.note-dur-btn').forEach((b) =>
    b.addEventListener('click', () => applyDurationToSelection('set', Number(b.dataset.noteDur), onChange))
  );
  document.getElementById('btn-entry-dot')?.addEventListener('click', () => applyDurationToSelection('dot', undefined, onChange));
  document.getElementById('note-insp-dot')?.addEventListener('click', () => applyDurationToSelection('dot', undefined, onChange));
  document.getElementById('btn-entry-triplet')?.addEventListener('click', () => applyDurationToSelection('triplet', undefined, onChange));
  document.getElementById('note-insp-triplet')?.addEventListener('click', () => applyDurationToSelection('triplet', undefined, onChange));
  document.getElementById('btn-entry-rest')?.addEventListener('click', () => {
    state.entryRest = !state.entryRest;
    syncEntryToolbarUI();
    showToast(state.entryRest ? 'Rest entry ON — click staff to place rests.' : 'Rest entry OFF.');
  });

  document.querySelectorAll<HTMLButtonElement>('.acc-btn').forEach((b) =>
    b.addEventListener('click', () => applyAccidentalToSelection(b.dataset.acc as AccidentalType, onChange))
  );
  document.querySelectorAll<HTMLButtonElement>('.note-acc-btn').forEach((b) =>
    b.addEventListener('click', () => applyAccidentalToSelection(b.dataset.noteAcc as AccidentalType, onChange))
  );
  const triggerEnharmonic = () => {
    if (selectedNoteIds.size > 0) {
      toggleEnharmonicSpelling(selectedNoteIds);
      onChange();
      showToast('Respelled enharmonically (♯↔♭).');
    } else {
      showToast('Select notes to toggle enharmonic spelling.');
    }
  };
  document.getElementById('btn-enharmonic')?.addEventListener('click', triggerEnharmonic);
  document.getElementById('note-insp-enharmonic')?.addEventListener('click', triggerEnharmonic);

  document.querySelectorAll<HTMLButtonElement>('.art-btn').forEach((b) =>
    b.addEventListener('click', () => {
      const art = b.dataset.art as ArticulationType;
      if (selectedNoteIds.size > 0) {
        toggleNoteArticulation(selectedNoteIds, art);
        onChange();
      } else {
        state.entryArticulation = state.entryArticulation === art ? null : art;
        syncEntryToolbarUI();
      }
    })
  );
  document.querySelectorAll<HTMLButtonElement>('.orn-btn').forEach((b) =>
    b.addEventListener('click', () => {
      const orn = b.dataset.orn as OrnamentType;
      if (selectedNoteIds.size > 0) {
        setNoteOrnament(selectedNoteIds, orn);
        onChange();
      } else {
        showToast('Select a note to add an ornament.');
      }
    })
  );
  document.getElementById('btn-toggle-tie')?.addEventListener('click', () => {
    if (selectedNoteIds.size > 0) { toggleNoteTie(selectedNoteIds); onChange(); showToast('Toggled tie.'); }
    else showToast('Select notes to tie.');
  });
  document.getElementById('btn-toggle-slur')?.addEventListener('click', () => {
    if (selectedNoteIds.size > 0) { toggleNoteSlur(selectedNoteIds); onChange(); showToast('Toggled slur.'); }
    else showToast('Select 1+ notes to slur.');
  });
  document.querySelectorAll<HTMLButtonElement>('.voice-btn').forEach((b) =>
    b.addEventListener('click', () => {
      const v = Number(b.dataset.voice) as 1 | 2;
      state.entryVoice = v;
      if (selectedNoteIds.size > 0) setNoteVoice(selectedNoteIds, v);
      onChange();
    })
  );
  document.getElementById('btn-count-in')?.addEventListener('click', () => {
    state.countIn = !state.countIn;
    syncEntryToolbarUI();
    showToast(state.countIn ? '1-bar recording count-in ON.' : 'Count-in OFF.');
  });

  document.getElementById('btn-chord-row')?.addEventListener('click', () => {
    const next = !getShowChordSymbols();
    setShowChordSymbols(next);
    onChange();
    showToast(next ? 'Chord symbols row shown.' : 'Chord symbols row hidden — click "Chords" to show it again.');
  });
  document.getElementById('btn-note-names')?.addEventListener('click', () => { toggleNoteNames(); syncNoteNamesButton(); });
  document.getElementById('btn-mentor-overlay')?.addEventListener('click', () => {
    state.mentorOverlay = !state.mentorOverlay;
    onChange();
    showToast(state.mentorOverlay ? 'Melody Hints ON — blue: chord tone, white: passing, amber: tension.' : 'Melody Hints OFF — using consistent track colors.');
  });
}

function bindDrawerControls(onChange: () => void): void {
  const tabGrid = document.getElementById('drawer-tab-grid');
  const tabPr = document.getElementById('drawer-tab-pr');
  const setDrawerTab = (tab: 'grid' | 'pr') => {
    state.drawerTab = tab;
    const isGrid = tab === 'grid';
    document.getElementById('panel-grid')?.classList.toggle('hidden', !isGrid);
    document.getElementById('panel-pr')?.classList.toggle('hidden', isGrid);
    document.getElementById('bar-tabs')?.classList.toggle('hidden', !isGrid);
    document.getElementById('grid-extra-controls')?.classList.toggle('hidden', !isGrid);
    document.getElementById('euc-bar')?.classList.add('hidden');
    document.getElementById('drumsynth-bar')?.classList.add('hidden');
    document.getElementById('pr-lane-tabs')?.classList.toggle('hidden', isGrid);
    document.getElementById('pr-lane-tabs')?.classList.toggle('flex', !isGrid);
    document.getElementById('pr-extra-controls')?.classList.toggle('hidden', isGrid);
    document.getElementById('pr-extra-controls')?.classList.toggle('flex', !isGrid);
    if (tabGrid) tabGrid.className = `px-3.5 py-1.5 text-[12px] font-semibold rounded-[3px] cursor-pointer ${isGrid ? 'bg-[#E8E4DA] text-[#141517]' : 'text-[#A6A196] hover:text-[#E8E4DA]'}`;
    if (tabPr) tabPr.className = `px-3.5 py-1.5 text-[12px] font-semibold rounded-[3px] cursor-pointer ${!isGrid ? 'bg-[#E8E4DA] text-[#141517]' : 'text-[#A6A196] hover:text-[#E8E4DA]'}`;
    if (!isGrid) renderPianoRoll(onChange);
    syncSelectionUI();
  };
  tabGrid?.addEventListener('click', () => setDrawerTab('grid'));
  tabPr?.addEventListener('click', () => setDrawerTab('pr'));

  document.getElementById('select-drum-kit')?.addEventListener('change', (e) => {
    state.drumKit = (e.target as HTMLSelectElement).value as DrumKitId;
    onChange();
    showToast(`Drum kit: ${state.drumKit.toUpperCase()}`);
  });
  document.getElementById('btn-toggle-euc')?.addEventListener('click', () => {
    document.getElementById('euc-bar')?.classList.toggle('hidden');
  });
  document.getElementById('btn-euc-apply')?.addEventListener('click', () => {
    const midi = Number((document.getElementById('euc-drum') as HTMLSelectElement).value);
    const hits = Number((document.getElementById('euc-hits') as HTMLInputElement).value);
    const steps = Number((document.getElementById('euc-steps') as HTMLInputElement).value);
    const rot = Number((document.getElementById('euc-rot') as HTMLInputElement).value);
    const placed = applyEuclideanDrumRow(midi, hits, steps, rot, state.activeBar);
    onChange();
    showToast(`Applied Euclidean (${hits}/${steps}) → ${placed} hits per bar!`);
  });
  document.getElementById('btn-copy-bar')?.addEventListener('click', () => {
    const b = Math.max(0, state.activeBar);
    copyBar(b);
    showToast(`Copied Bar ${b + 1} (chords + notes + drums).`);
  });
  document.getElementById('btn-paste-bar')?.addEventListener('click', () => {
    const b = Math.max(0, state.activeBar);
    if (pasteBar(b)) { onChange(); showToast(`Pasted into Bar ${b + 1}!`); }
    else showToast('Copy a bar first.', true);
  });
  document.getElementById('btn-gen-fill')?.addEventListener('click', () => {
    generateBar4Fill(state.activeBar >= 0 ? state.activeBar : getTotalBars() - 1);
    markGuideStep('edit');
    onChange();
    showToast(`Added drum fill in Bar ${state.activeBar + 1}!`);
  });
  document.getElementById('btn-clear-drum-bar')?.addEventListener('click', () => {
    clearRhythmBar(state.activeBar);
    onChange();
    showToast(state.activeBar < 0 ? 'Cleared all drums.' : `Cleared drums in Bar ${state.activeBar + 1}.`);
  });

  document.getElementById('pr-snap')?.addEventListener('change', (e) => {
    state.prSnapTicks = Number((e.target as HTMLSelectElement).value) || 120;
    renderPianoRoll(onChange);
  });
  document.getElementById('btn-pr-quantize')?.addEventListener('click', () => {
    const n = quantizeTrackNotes(state.activePrLane, state.prSnapTicks, selectedNoteIds.size ? selectedNoteIds : undefined);
    onChange();
    showToast(`Quantized ${n} note${n === 1 ? '' : 's'}!`);
  });
  document.getElementById('btn-pr-humanize')?.addEventListener('click', () => {
    const n = humanizeTrackNotes(state.activePrLane, selectedNoteIds.size ? selectedNoteIds : undefined);
    onChange();
    showToast(`Humanized velocity on ${n} note${n === 1 ? '' : 's'}.`);
  });
  document.getElementById('btn-pr-legato')?.addEventListener('click', () => {
    const n = legatoTrackNotes(state.activePrLane, selectedNoteIds.size ? selectedNoteIds : undefined);
    onChange();
    showToast(`Applied legato across ${n} note${n === 1 ? '' : 's'}.`);
  });
  document.getElementById('btn-pr-scalesnap')?.addEventListener('click', () => {
    const n = scaleSnapTrackNotes(state.activePrLane, selectedNoteIds.size ? selectedNoteIds : undefined);
    onChange();
    showToast(n ? `Snapped ${n} out-of-key note${n === 1 ? '' : 's'} into ${state.keyMode}.` : `Already locked to ${state.keyMode}!`);
  });
  document.getElementById('btn-pr-oct-down')?.addEventListener('click', () => {
    shiftTrackOctave(state.activePrLane, -1, selectedNoteIds.size ? selectedNoteIds : undefined);
    onChange();
  });
  document.getElementById('btn-pr-oct-up')?.addEventListener('click', () => {
    shiftTrackOctave(state.activePrLane, 1, selectedNoteIds.size ? selectedNoteIds : undefined);
    onChange();
  });
  document.getElementById('btn-pr-zoom-out')?.addEventListener('click', () => zoomPrBy(-40, onChange));
  document.getElementById('btn-pr-zoom-in')?.addEventListener('click', () => zoomPrBy(40, onChange));
}

function bindScoreDeselectAndResize(onChange: () => void): void {
  document.addEventListener('mousedown', (e) => {
    if (e.button !== 0) return;
    if (!getSelectedBarRange() && selectedNoteIds.size === 0 && !getActiveScoreTrackKey()) return;
    const t = e.target as HTMLElement | null;
    if (!t || !t.isConnected) return;
    if (
      t.closest(
        '.sec-bar-cell, .chord-cell, .score-system-svg, [data-lane-row], #bar-selection-bar, #selection-bar, #note-inspector-panel, #sig-changes-strip, .tb-row, header, #panel-pr, #panel-grid, #pr-selection-controls, button, input, select, textarea, label, a, [role="button"], .cs-wrap, .cs-menu, .bar-ctx-menu, .modal-card, .dropdown-menu'
      )
    ) {
      return;
    }
    const hadNotes = selectedNoteIds.size > 0;
    const hadBars = Boolean(getSelectedBarRange());
    const hadTrack = Boolean(getActiveScoreTrackKey());
    if (hadNotes) clearSelection();
    if (hadBars) clearSelectedBarRange();
    if (hadTrack) setActiveScoreTrackKey(null);
    if (hadNotes || hadBars || hadTrack) onChange();
  });

  const scoreScrollEl = document.getElementById('score-scroll');
  if (scoreScrollEl && typeof ResizeObserver !== 'undefined') {
    let lastBucket = Math.round(scoreScrollEl.clientWidth / 16);
    let resizeRaf = 0;
    const ro = new ResizeObserver((entries) => {
      const w = entries[0]?.contentRect.width ?? 0;
      if (w < 120) return;
      const bucket = Math.round(w / 16);
      if (bucket === lastBucket) return;
      lastBucket = bucket;
      if (resizeRaf) cancelAnimationFrame(resizeRaf);
      resizeRaf = requestAnimationFrame(() => {
        syncScoreSystemsShell(onChange);
        renderSectionStrip(onChange);
        renderChordTrack(onChange);
        renderLaneHeaders(onChange);
        renderScoreSVG();
        syncScorePointerCursor();
      });
    });
    ro.observe(scoreScrollEl);
  }
}

/** Wire global UI controls across mode tabs, arrangement, notation, and bottom drawer. */
export function bindGlobalControls(onChange: () => void): void {
  const keySel = document.getElementById('select-key') as HTMLSelectElement | null;
  if (keySel) populateGroupedKeyOptions(keySel, false);

  document.querySelectorAll<HTMLButtonElement>('.mode-tab').forEach((btn) =>
    btn.addEventListener('click', () => syncModeView(btn.dataset.mode as AppMode, onChange))
  );

  bindArrangementControls(onChange);
  bindScoreDeselectAndResize(onChange);
  bindScoreToolbarControls(onChange);
  bindDrawerControls(onChange);
}
