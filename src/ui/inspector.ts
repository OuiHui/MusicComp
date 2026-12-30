import { audioEngine } from '../audio/engine';
import { BLUEPRINT_DESCRIPTIONS } from '../core/blueprints';
import {
  CHORD_PROGRESSIONS,
  CHORD_QUALITY_OPTIONS,
  DYNAMIC_LEVELS,
  NOTE_NAMES,
  SCALES,
  SECTION_PRESETS,
  TIME_SIGNATURE_PRESETS,
} from '../core/constants';
import { formatTimeSig, getBarDurationTicks, getBarKeyMode, getBarTempo, getBarTimeSig } from '../core/meter';
import { getSelectedNotes, selectedNoteIds, setSelection } from '../core/selection';
import {
  addChordAtBarBeat,
  addDynamicMark,
  addHairpin,
  addTextMark,
  applyChordProgression,
  buildChordOnSelectedNotes,
  clearAllChords,
  clearBarChords,
  getChordsForBar,
  getTotalBars,
  harmonizeSelectedNotes,
  hasActiveChordTrack,
  loadBlueprintIntoState,
  removeChordById,
  removeDynamicMark,
  removeHairpin,
  removeTextMark,
  saveSnapshot,
  setBarline,
  setKeySignatureChange,
  setNavMarker,
  setNoteLyric,
  setTempoChange,
  setTimeSignature,
  setVolta,
  state,
  syncBarFromChord,
  toggleRepeatStart,
  type QuickChordKind,
} from '../core/state';
import { buildChordPitches, computeRoman, formatChordSymbol, midiToName } from '../core/theory';
import type { BarlineType, BlueprintName, ChordQuality, NavMarker, VoicingLayout } from '../core/types';
import { renderChordTrack, renderLaneHeaders, renderSectionStrip } from '../renderers/scoreTimeline';
import { closeTemplatesModal, markGuideStep } from './guide';
import { showToast } from './toast';

export { renderChordTrack, renderLaneHeaders, renderSectionStrip };

const BP_LABELS: Record<BlueprintName, string> = {
  bright: 'Bright Pop',
  melancholic: 'Sad Minor',
  dorian: 'Groovy Dorian',
  lydian: 'Dreamy Lydian',
  bach: 'Classical Arp',
};

const VOICING_LABELS: Record<VoicingLayout, string> = { close: 'Close', open: 'Open', spread: 'Wide', drop2: 'Drop-2' };
const INV_LABELS = ['Root', '1st', '2nd', '3rd'];

export function populateGroupedKeyOptions(selectEl: HTMLSelectElement, includeInherit = false): void {
  const groups: Record<string, string[]> = { Major: [], Minor: [], Mode: [], 'Pentatonic / Blues': [] };
  Object.entries(SCALES).forEach(([name, def]) => {
    (groups[def.category ?? 'Mode'] ??= []).push(name);
  });
  let html = includeInherit ? `<option value="">Same as prev</option>` : '';
  Object.entries(groups).forEach(([label, keys]) => {
    if (keys.length) html += `<optgroup label="${label}">${keys.map((k) => `<option value="${k}">${k}</option>`).join('')}</optgroup>`;
  });
  selectEl.innerHTML = html;
}

export function renderStudyButtons(): void {
  document.querySelectorAll<HTMLButtonElement>('.study-btn').forEach((b) => b.classList.toggle('active', b.dataset.study === state.activeBlueprint));
  document.querySelectorAll<HTMLButtonElement>('.bp-btn').forEach((b) => b.classList.toggle('active', b.dataset.bp === state.activeBlueprint));
  const desc = document.getElementById('study-description');
  if (desc) desc.textContent = BLUEPRINT_DESCRIPTIONS[state.activeBlueprint] ?? '';
}

function getActiveSelectedChord() {
  const barChords = getChordsForBar(state.selectedChordBar);
  if (!barChords.length) return undefined;
  return barChords.find((c) => c.id === state.selectedChordId) ?? barChords[0];
}

function updateChordAdvSummary(): void {
  const c = getActiveSelectedChord();
  const s = document.getElementById('chord-adv-summary');
  if (c && s) s.textContent = `${VOICING_LABELS[c.voicing] ?? c.voicing} · ${INV_LABELS[c.inversion] ?? c.inversion}`;
}

export function renderInspector(onChange: () => void): void {
  const barIdx = state.selectedChordBar;
  const barChords = getChordsForBar(barIdx);
  const c = getActiveSelectedChord();
  const chordTrackActive = hasActiveChordTrack(state);

  const setVal = (id: string, val: string) => {
    const el = document.getElementById(id) as HTMLInputElement | HTMLSelectElement | null;
    if (el) el.value = val;
  };
  const setTxt = (id: string, txt: string) => {
    const el = document.getElementById(id);
    if (el) el.textContent = txt;
  };

  setTxt('insp-bar-num', String(barIdx + 1));
  const modeNote = document.getElementById('insp-chord-mode-note');
  if (modeNote) {
    modeNote.textContent = chordTrackActive
      ? 'Optional label — also drives the Harmony & Bass tracks.'
      : 'Guide label only — add Harmony or Bass to hear chords.';
  }
  document.getElementById('insp-chord-empty')?.classList.toggle('hidden', Boolean(c));
  document.getElementById('insp-chord-fields')?.classList.toggle('hidden', !c);
  document.getElementById('btn-clear-all-chords')?.classList.toggle('hidden', state.chords.length === 0);

  if (!c) {
    state.selectedChordId = undefined;
    setTxt('insp-roman', 'None');
  } else {
    state.selectedChordId = c.id;
    setTxt('insp-roman', `${formatChordSymbol(c)} · ${computeRoman(c, getBarKeyMode(barIdx, state))}`);
    setVal('insp-root', c.root);
    setVal('insp-quality', c.quality);
    setVal('insp-bass', c.bassNote ?? '');
    setVal('insp-strum', String(c.strum));
    setTxt('val-strum', `${c.strum} ms`);

    const barChordsEl = document.getElementById('insp-bar-chords');
    if (barChordsEl) {
      barChordsEl.innerHTML = barChords.length <= 1
        ? ''
        : barChords.map((ch) => `<span class="inline-flex items-center gap-1.5 px-2 py-1 rounded-[3px] text-[11px] font-mono-tech ${ch.id === c.id ? 'bg-[#3A404B] text-white' : 'bg-[#141517] text-[#A6A196]'}"><button type="button" data-pick-chord="${ch.id}" class="cursor-pointer">${formatChordSymbol(ch)}</button><button type="button" data-del-chord="${ch.id}" class="opacity-70 hover:opacity-100 cursor-pointer text-[13px] leading-none">×</button></span>`).join('');
      barChordsEl.querySelectorAll<HTMLButtonElement>('[data-pick-chord]').forEach((b) =>
        b.addEventListener('click', () => { state.selectedChordId = b.dataset.pickChord; onChange(); })
      );
      barChordsEl.querySelectorAll<HTMLButtonElement>('[data-del-chord]').forEach((b) =>
        b.addEventListener('click', () => { if (removeChordById(b.dataset.delChord!)) { state.selectedChordId = undefined; onChange(); } })
      );
    }

    document.querySelectorAll<HTMLButtonElement>('.voicing-btn').forEach((b) => b.classList.toggle('active', b.dataset.voicing === c.voicing));
    document.querySelectorAll<HTMLButtonElement>('.inv-btn').forEach((b) => b.classList.toggle('active', Number(b.dataset.inv) === c.inversion));
    updateChordAdvSummary();
  }

  const ts = getBarTimeSig(barIdx, state);
  setTxt('meas-num', String(barIdx + 1));
  setTxt('meas-summary', `${formatTimeSig(ts)} · ♩=${getBarTempo(barIdx, state)}`);
  setVal('meas-timesig', formatTimeSig(ts));
  setVal('meas-keychange', state.keyChanges?.[barIdx] ?? '');
  setVal('meas-bpm', state.tempoChanges?.[barIdx]?.bpm ? String(state.tempoChanges[barIdx].bpm) : '');
  setVal('meas-ramp', state.tempoChanges?.[barIdx]?.ramp ?? '');
  setVal('meas-volta', state.voltas?.[barIdx] ? String(state.voltas[barIdx]) : '');
  setVal('meas-barline', state.barlines?.[barIdx] ?? 'single');
  setVal('meas-nav', state.navMarkers?.[barIdx] ?? '');
  document.getElementById('btn-toggle-repstart')?.classList.toggle('active', state.repeatStarts.includes(barIdx));

  const tmList = document.getElementById('meas-text-list');
  if (tmList) {
    tmList.innerHTML = state.textMarks
      .filter((t) => t.bar === barIdx)
      .map((m) => `<button type="button" data-del-tm="${m.id}" class="px-2 py-1 bg-[#141517] border border-[#2C2F35] rounded text-[11px] text-[#D8D4CA] cursor-pointer">${m.kind === 'rehearsal' ? `[${m.text}]` : m.text} ×</button>`)
      .join('');
    tmList.querySelectorAll<HTMLButtonElement>('[data-del-tm]').forEach((b) =>
      b.addEventListener('click', () => { removeTextMark(b.dataset.delTm!); onChange(); })
    );
  }

  setTxt('dyn-count', String(state.dynamics.length + state.hairpins.length));
  const dynList = document.getElementById('dyn-list');
  if (dynList) {
    dynList.innerHTML =
      state.dynamics.map((d) => `<div class="flex justify-between items-center bg-[#141517] px-2 py-0.5 rounded border border-[#2C2F35]"><span>Bar ${d.bar + 1}: <strong class="italic font-editorial text-[#E5A23A]">${d.level}</strong></span><button data-del-dyn="${d.id}" class="text-[#A6A196] hover:text-white cursor-pointer">×</button></div>`).join('') +
      state.hairpins.map((h) => `<div class="flex justify-between items-center bg-[#141517] px-2 py-0.5 rounded border border-[#2C2F35]"><span>Bars ${h.startBar + 1}–${h.endBar + 1}: ${h.type === 'crescendo' ? 'cresc. <' : 'dim. >'}</span><button data-del-hp="${h.id}" class="text-[#A6A196] hover:text-white cursor-pointer">×</button></div>`).join('');
    dynList.querySelectorAll<HTMLButtonElement>('[data-del-dyn]').forEach((b) => b.addEventListener('click', () => { removeDynamicMark(b.dataset.delDyn!); onChange(); }));
    dynList.querySelectorAll<HTMLButtonElement>('[data-del-hp]').forEach((b) => b.addEventListener('click', () => { removeHairpin(b.dataset.delHp!); onChange(); }));
  }

  const sel = getSelectedNotes();
  const notePanel = document.getElementById('note-inspector-panel');
  if (notePanel) {
    notePanel.classList.toggle('hidden', sel.length === 0);
    if (sel.length > 0) {
      const first = sel[0].note;
      setTxt('note-insp-pitch', first.isRest ? 'Rest' : sel.length > 1 ? `${sel.length} notes` : midiToName(first.pitchMidi));
      const lyricInp = document.getElementById('note-lyric-input') as HTMLInputElement | null;
      if (lyricInp && document.activeElement !== lyricInp) lyricInp.value = first.lyric ?? '';
    }
  }
}

const RIGHT_SIDEBAR_OPEN_KEY = 'cadencelab_right_sidebar_open_v1';

function readRightSidebarPref(): boolean {
  try {
    return localStorage.getItem(RIGHT_SIDEBAR_OPEN_KEY) !== '0';
  } catch {
    return true;
  }
}

function saveRightSidebarPref(open: boolean): void {
  try {
    localStorage.setItem(RIGHT_SIDEBAR_OPEN_KEY, open ? '1' : '0');
  } catch {
    // ignore storage errors
  }
}

function applyRightSidebarState(open: boolean): void {
  const sidebar = document.getElementById('right-sidebar');
  const reopenRail = document.getElementById('right-sidebar-reopen');
  const closeBtn = document.getElementById('btn-close-right-sidebar');
  if (sidebar) {
    sidebar.classList.toggle('hidden', !open);
    sidebar.classList.toggle('flex', open);
  }
  if (reopenRail) {
    reopenRail.classList.toggle('hidden', open);
    reopenRail.classList.toggle('flex', !open);
    reopenRail.setAttribute('aria-expanded', String(open));
  }
  if (closeBtn) {
    closeBtn.setAttribute('aria-expanded', String(open));
  }
}

export function toggleRightSidebar(): void {
  const sidebar = document.getElementById('right-sidebar');
  if (!sidebar) return;
  const willOpen = sidebar.classList.contains('hidden');
  applyRightSidebarState(willOpen);
  saveRightSidebarPref(willOpen);
}

export function bindInspectorEvents(onChange: () => void): void {
  applyRightSidebarState(readRightSidebarPref());
  document.getElementById('btn-close-right-sidebar')?.addEventListener('click', toggleRightSidebar);
  document.getElementById('right-sidebar-reopen')?.addEventListener('click', toggleRightSidebar);

  const qualSel = document.getElementById('insp-quality') as HTMLSelectElement | null;
  if (qualSel) qualSel.innerHTML = CHORD_QUALITY_OPTIONS.map((q) => `<option value="${q.value}">${q.label}</option>`).join('');
  const bassSel = document.getElementById('insp-bass') as HTMLSelectElement | null;
  if (bassSel) bassSel.innerHTML = `<option value="">(Root / Inv)</option>` + NOTE_NAMES.map((n) => `<option value="${n}">${n}</option>`).join('');
  const measTs = document.getElementById('meas-timesig') as HTMLSelectElement | null;
  if (measTs) measTs.innerHTML = TIME_SIGNATURE_PRESETS.map((ts) => `<option value="${formatTimeSig(ts)}">${formatTimeSig(ts)}</option>`).join('');
  const measKc = document.getElementById('meas-keychange') as HTMLSelectElement | null;
  if (measKc) populateGroupedKeyOptions(measKc, true);

  const dynBtns = document.getElementById('dyn-buttons');
  if (dynBtns) {
    dynBtns.innerHTML = DYNAMIC_LEVELS.map((lv) => `<button data-dyn="${lv}" class="hw-btn py-1 text-[13px] italic font-editorial text-[#E5A23A]">${lv}</button>`).join('');
    dynBtns.querySelectorAll<HTMLButtonElement>('[data-dyn]').forEach((b) =>
      b.addEventListener('click', () => {
        const lv = b.dataset.dyn as (typeof DYNAMIC_LEVELS)[number];
        addDynamicMark(state.selectedChordBar, 0, lv, 'all');
        onChange(); showToast(`Added dynamic "${lv}" at Bar ${state.selectedChordBar + 1}.`);
      })
    );
  }

  const progSel = document.getElementById('insp-progression') as HTMLSelectElement | null;
  if (progSel) {
    progSel.innerHTML = `<option value="">Apply Chord Progression Template…</option>` + CHORD_PROGRESSIONS.map((p) => `<option value="${p.id}">${p.label} — ${p.mood}</option>`).join('');
    progSel.addEventListener('change', () => {
      if (!progSel.value) return;
      const start = Math.floor(state.selectedChordBar / 4) * 4;
      if (applyChordProgression(progSel.value, start)) {
        const label = CHORD_PROGRESSIONS.find((p) => p.id === progSel.value)?.label ?? 'Progression';
        onChange(); showToast(`Applied "${label}" starting at Bar ${start + 1}!`);
      }
      progSel.value = '';
    });
  }

  const secSel = document.getElementById('select-section-tag') as HTMLSelectElement | null;
  if (secSel) {
    secSel.innerHTML = `<option value="">Tag Bar…</option>` + SECTION_PRESETS.map((s) => `<option value="${s.name}|${s.color}">${s.name}</option>`).join('') + `<option value="__clear__">Remove tag</option>`;
  }

  const loadBp = (name: BlueprintName) => { loadBlueprintIntoState(name, true); markGuideStep('mood'); closeTemplatesModal(); onChange(); showToast(`Loaded "${BP_LABELS[name]}"`); };
  document.querySelectorAll<HTMLButtonElement>('.bp-btn').forEach((b) => b.addEventListener('click', () => loadBp(b.dataset.bp as BlueprintName)));
  document.querySelectorAll<HTMLButtonElement>('.study-btn').forEach((b) => b.addEventListener('click', () => loadBp(b.dataset.study as BlueprintName)));

  document.getElementById('btn-clear-melody')?.addEventListener('click', () => { saveSnapshot(); state.tracks.melody.notes = []; onChange(); });
  document.getElementById('btn-clear-harmony')?.addEventListener('click', () => { saveSnapshot(); state.tracks.harmony.notes = []; onChange(); });
  document.getElementById('btn-clear-rhythm')?.addEventListener('click', () => { saveSnapshot(); state.tracks.rhythm.notes = []; onChange(); });

  const wireToggle = (btnId: string, panelId: string) => {
    const btn = document.getElementById(btnId), panel = document.getElementById(panelId);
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
    const c = getActiveSelectedChord(); if (!c) return;
    saveSnapshot(); c.root = (e.target as HTMLSelectElement).value;
    syncBarFromChord(c.bar); markGuideStep('mood'); onChange();
  });
  document.getElementById('insp-quality')?.addEventListener('change', (e) => {
    const c = getActiveSelectedChord(); if (!c) return;
    saveSnapshot(); c.quality = (e.target as HTMLSelectElement).value as ChordQuality;
    syncBarFromChord(c.bar); markGuideStep('mood'); onChange();
  });
  document.getElementById('insp-bass')?.addEventListener('change', (e) => {
    const c = getActiveSelectedChord(); if (!c) return;
    saveSnapshot(); c.bassNote = (e.target as HTMLSelectElement).value || undefined;
    syncBarFromChord(c.bar); onChange();
  });
  document.getElementById('btn-add-bar-chord')?.addEventListener('click', () => {
    const b = state.selectedChordBar;
    const keyRoot = getBarKeyMode(b, state).split(' ')[0] || 'C';
    const isMinor = getBarKeyMode(b, state).toLowerCase().includes('minor') || getBarKeyMode(b, state).toLowerCase().includes('dorian');
    const created = addChordAtBarBeat(b, 0, { root: keyRoot, quality: isMinor ? 'min' : 'maj' });
    state.selectedChordId = created.id;
    onChange();
    showToast(`Added ${formatChordSymbol(created)} symbol to Bar ${b + 1}.`);
  });
  document.getElementById('btn-clear-bar-chord')?.addEventListener('click', () => {
    const b = state.selectedChordBar;
    if (clearBarChords(b)) {
      state.selectedChordId = undefined;
      onChange();
      showToast(`Removed chord symbol from Bar ${b + 1}.`);
    }
  });
  document.getElementById('btn-clear-all-chords')?.addEventListener('click', () => {
    if (clearAllChords()) {
      state.selectedChordId = undefined;
      onChange();
      showToast('Cleared all chord symbols from the score.');
    }
  });
  document.getElementById('btn-add-subchord')?.addEventListener('click', () => {
    const b = state.selectedChordBar;
    const created = addChordAtBarBeat(b, Math.round(getBarDurationTicks(b, state) / 2), { root: 'G', quality: 'maj' });
    state.selectedChordId = created.id;
    onChange(); showToast(`Split Bar ${b + 1} with a 2nd chord.`);
  });
  document.querySelectorAll<HTMLButtonElement>('.voicing-btn').forEach((b) =>
    b.addEventListener('click', () => {
      const c = getActiveSelectedChord(); if (!c) return;
      saveSnapshot(); c.voicing = b.dataset.voicing as VoicingLayout; syncBarFromChord(c.bar); onChange();
    })
  );
  document.querySelectorAll<HTMLButtonElement>('.inv-btn').forEach((b) =>
    b.addEventListener('click', () => {
      const c = getActiveSelectedChord(); if (!c) return;
      saveSnapshot(); c.inversion = Number(b.dataset.inv); syncBarFromChord(c.bar); onChange();
    })
  );
  document.getElementById('insp-strum')?.addEventListener('input', (e) => {
    const c = getActiveSelectedChord(); if (!c) return;
    c.strum = Number((e.target as HTMLInputElement).value);
    const lbl = document.getElementById('val-strum');
    if (lbl) lbl.textContent = `${c.strum} ms`;
    updateChordAdvSummary();
  });
  document.getElementById('btn-audition-chord')?.addEventListener('click', () => {
    audioEngine.ensureInit();
    const c = getActiveSelectedChord(); if (!c) return;
    const strumSec = state.timingMode === 'expressive' ? c.strum / 1000 : 0;
    buildChordPitches(c, 3).forEach((p, idx) =>
      audioEngine.triggerTrackNote(state.tracks.harmony, p, audioEngine.audioContext!.currentTime + idx * strumSec, 0.85, 0.72)
    );
  });

  document.getElementById('meas-timesig')?.addEventListener('change', (e) => {
    const [n, d] = (e.target as HTMLSelectElement).value.split('/').map(Number);
    setTimeSignature({ numerator: n, denominator: d as 2 | 4 | 8 | 16 }, state.selectedChordBar);
    onChange(); showToast(`Set time signature to ${n}/${d} from Bar ${state.selectedChordBar + 1}.`);
  });
  document.getElementById('meas-keychange')?.addEventListener('change', (e) => {
    const val = (e.target as HTMLSelectElement).value;
    setKeySignatureChange(state.selectedChordBar, val || null);
    onChange(); showToast(val ? `Key change to ${val} at Bar ${state.selectedChordBar + 1}.` : `Cleared key change at Bar ${state.selectedChordBar + 1}.`);
  });
  const applyMeasTempo = () => {
    const raw = (document.getElementById('meas-bpm') as HTMLInputElement).value.trim();
    const ramp = ((document.getElementById('meas-ramp') as HTMLSelectElement).value || undefined) as 'rit' | 'accel' | undefined;
    setTempoChange(state.selectedChordBar, !raw && !ramp ? null : Number(raw) || getBarTempo(state.selectedChordBar, state), undefined, ramp);
    onChange();
  };
  document.getElementById('meas-bpm')?.addEventListener('change', applyMeasTempo);
  document.getElementById('meas-ramp')?.addEventListener('change', applyMeasTempo);
  document.getElementById('meas-volta')?.addEventListener('change', (e) => {
    const v = (e.target as HTMLSelectElement).value;
    setVolta(state.selectedChordBar, v ? (Number(v) as 1 | 2) : null); onChange();
  });
  document.getElementById('meas-barline')?.addEventListener('change', (e) => {
    setBarline(state.selectedChordBar, (e.target as HTMLSelectElement).value as BarlineType); onChange();
  });
  document.getElementById('meas-nav')?.addEventListener('change', (e) => {
    const v = (e.target as HTMLSelectElement).value;
    setNavMarker(state.selectedChordBar, v ? (v as NavMarker) : null); onChange();
  });
  document.getElementById('btn-toggle-repstart')?.addEventListener('click', () => { toggleRepeatStart(state.selectedChordBar); onChange(); });
  document.getElementById('btn-add-rehearsal')?.addEventListener('click', () => {
    const inp = document.getElementById('meas-text-input') as HTMLInputElement;
    if (inp.value.trim()) { addTextMark(state.selectedChordBar, 0, inp.value, 'rehearsal'); inp.value = ''; onChange(); }
  });
  document.getElementById('btn-add-expr')?.addEventListener('click', () => {
    const inp = document.getElementById('meas-text-input') as HTMLInputElement;
    if (inp.value.trim()) { addTextMark(state.selectedChordBar, 0, inp.value, 'expression'); inp.value = ''; onChange(); }
  });

  document.getElementById('btn-add-cresc')?.addEventListener('click', () => {
    const endB = Math.min(getTotalBars(state) - 1, state.selectedChordBar + 1);
    addHairpin(state.selectedChordBar, 0, endB, 3, 'crescendo', 'all');
    onChange(); showToast(`Added crescendo across Bars ${state.selectedChordBar + 1}–${endB + 1}.`);
  });
  document.getElementById('btn-add-dim')?.addEventListener('click', () => {
    const endB = Math.min(getTotalBars(state) - 1, state.selectedChordBar + 1);
    addHairpin(state.selectedChordBar, 0, endB, 3, 'diminuendo', 'all');
    onChange(); showToast(`Added diminuendo across Bars ${state.selectedChordBar + 1}–${endB + 1}.`);
  });

  document.getElementById('btn-note-lyric-save')?.addEventListener('click', () => {
    const sel = getSelectedNotes(), inp = document.getElementById('note-lyric-input') as HTMLInputElement;
    if (sel.length) { setNoteLyric(sel[0].note.id, inp.value); onChange(); showToast('Updated lyric.'); }
  });
  document.querySelectorAll<HTMLButtonElement>('.quick-chord-btn').forEach((b) =>
    b.addEventListener('click', () => {
      const kind = b.dataset.quickChord as QuickChordKind;
      const res = buildChordOnSelectedNotes(new Set(selectedNoteIds), kind);
      if (!res.chordNoteIds.length) {
        showToast('Select a pitched note to build a chord.', true);
        return;
      }
      setSelection(res.chordNoteIds);
      if (res.track && res.rootPitches.length) {
        audioEngine.ensureInit();
        const now = audioEngine.audioContext!.currentTime;
        res.rootPitches.slice(0, 6).forEach((midi, idx) => {
          audioEngine.triggerTrackNote(res.track!, midi, now + idx * 0.015, 0.55, 0.72);
        });
      }
      markGuideStep('edit');
      onChange();
      showToast(`Built ${b.textContent?.trim() ?? kind} chord (${res.chordNoteIds.length} note${res.chordNoteIds.length === 1 ? '' : 's'}).`);
    })
  );
  document.querySelectorAll<HTMLButtonElement>('.harm-btn').forEach((b) =>
    b.addEventListener('click', () => {
      const added = harmonizeSelectedNotes(new Set(getSelectedNotes().map((x) => x.note.id)), Number(b.dataset.harmIv));
      if (added.length) { onChange(); showToast(`Added ${added.length} harmony note${added.length === 1 ? '' : 's'}.`); }
      else showToast('Tone already exists in chord.');
    })
  );
}
