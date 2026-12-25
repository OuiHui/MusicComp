import { audioEngine } from '../audio/engine';
import { BLUEPRINT_DESCRIPTIONS } from '../core/blueprints';
import { runLinter } from '../core/linter';
import {
  applyLinterFix,
  embellishMelody,
  invertMelody,
  loadBlueprintIntoState,
  retrogradeMelody,
  saveSnapshot,
  shiftMelodyRhythm,
  state,
  syncBarFromChord,
} from '../core/state';
import { buildChordPitches, computeRoman, formatChordSymbol } from '../core/theory';
import type { BlueprintName, ChordQuality, TrackRole, VoicingLayout } from '../core/types';
import { showToast } from './toast';

export function renderChordTrack(onChange: () => void): void {
  const el = document.getElementById('chord-track');
  if (!el) return;

  el.innerHTML = state.chords
    .map((c, i) => {
      const sel = i === state.selectedChordBar;
      return `
        <button data-cbar="${i}" class="chord-cell text-left px-2.5 py-1.5 transition cursor-pointer ${
          sel
            ? 'bg-[#25282E] shadow-[inset_0_-2px_0_#E05A3A]'
            : 'bg-[#1B1D20] hover:bg-[#22252A]'
        }">
          <div class="flex items-baseline justify-between">
            <span class="font-editorial font-semibold text-[15px] text-[#E8E4DA]">${formatChordSymbol(c)}</span>
            <span class="font-mono-tech text-[10px] font-semibold text-[#5A9BD4]">${computeRoman(c, state.keyMode)}</span>
          </div>
          <div class="font-mono-tech text-[9px] uppercase text-[#9A958B]">${c.voicing} · INV ${c.inversion}</div>
        </button>
      `;
    })
    .join('');

  el.querySelectorAll<HTMLButtonElement>('.chord-cell').forEach((b) =>
    b.addEventListener('click', () => {
      state.selectedChordBar = Number(b.dataset.cbar);
      if (state.activeBar >= 0) state.activeBar = state.selectedChordBar;
      onChange();
    })
  );
}

export function renderLaneHeaders(): void {
  const el = document.getElementById('lane-headers');
  if (!el) return;

  el.innerHTML = Object.values(state.tracks)
    .map(
      (t) => `
      <div class="h-[100px] px-2.5 py-2 flex flex-col justify-between">
        <div>
          <div class="flex items-center justify-between">
            <span class="text-[10px] font-bold tracking-wider text-[#E8E4DA]">${t.name}</span>
            <div class="flex gap-1">
              <button data-m="${t.role}" title="Mute ${t.name}" class="w-4 h-4 text-[9px] font-mono-tech font-bold border rounded-[1px] cursor-pointer ${
                t.muted
                  ? 'bg-[#E05A3A] text-white border-[#B44126]'
                  : 'bg-[#141517] text-[#9A958B] border-[#3B3F47]'
              }">M</button>
              <button data-s="${t.role}" title="Solo ${t.name}" class="w-4 h-4 text-[9px] font-mono-tech font-bold border rounded-[1px] cursor-pointer ${
                t.solo
                  ? 'bg-[#E5A23A] text-[#141517] border-[#B87D22]'
                  : 'bg-[#141517] text-[#9A958B] border-[#3B3F47]'
              }">S</button>
            </div>
          </div>
          <div class="text-[9px] text-[#9A958B]">${t.sub}</div>
        </div>
        <div class="flex items-center gap-1.5">
          <input data-v="${t.role}" type="range" min="0" max="1" step="0.02" value="${t.volume}" class="hw-slider w-full" />
          <span class="font-mono-tech text-[9px] text-[#9A958B] w-[24px] text-right">${Math.round(t.volume * 100)}</span>
        </div>
      </div>
    `
    )
    .join('');

  el.querySelectorAll<HTMLButtonElement>('[data-m]').forEach((b) =>
    b.addEventListener('click', () => {
      const role = b.dataset.m as TrackRole;
      state.tracks[role].muted = !state.tracks[role].muted;
      renderLaneHeaders();
    })
  );
  el.querySelectorAll<HTMLButtonElement>('[data-s]').forEach((b) =>
    b.addEventListener('click', () => {
      const role = b.dataset.s as TrackRole;
      state.tracks[role].solo = !state.tracks[role].solo;
      renderLaneHeaders();
    })
  );
  el.querySelectorAll<HTMLInputElement>('[data-v]').forEach((inp) =>
    inp.addEventListener('input', () => {
      const role = inp.dataset.v as TrackRole;
      const val = Number(inp.value);
      state.tracks[role].volume = val;
      const readout = inp.nextElementSibling;
      if (readout) readout.textContent = String(Math.round(val * 100));
    })
  );
}

export function renderStudyButtons(): void {
  document.querySelectorAll<HTMLButtonElement>('.study-btn').forEach((btn) => {
    btn.classList.toggle('active', btn.dataset.study === state.activeBlueprint);
  });
  document.querySelectorAll<HTMLButtonElement>('.bp-btn').forEach((btn) => {
    btn.classList.toggle('active', btn.dataset.bp === state.activeBlueprint);
  });
  const desc = document.getElementById('study-description');
  if (desc) desc.textContent = BLUEPRINT_DESCRIPTIONS[state.activeBlueprint] ?? '';
}

export function renderInspector(onChange: () => void): void {
  const c = state.chords[state.selectedChordBar];
  if (!c) return;

  const barNum = document.getElementById('insp-bar-num');
  if (barNum) barNum.textContent = String(state.selectedChordBar + 1);
  const roman = document.getElementById('insp-roman');
  if (roman) roman.textContent = `${computeRoman(c, state.keyMode)} · ${formatChordSymbol(c)}`;

  const rootSel = document.getElementById('insp-root') as HTMLSelectElement | null;
  if (rootSel) rootSel.value = c.root;
  const qualSel = document.getElementById('insp-quality') as HTMLSelectElement | null;
  if (qualSel) qualSel.value = c.quality;
  const strumInp = document.getElementById('insp-strum') as HTMLInputElement | null;
  if (strumInp) strumInp.value = String(c.strum);
  const strumVal = document.getElementById('val-strum');
  if (strumVal) strumVal.textContent = `${c.strum} ms`;

  document.querySelectorAll<HTMLButtonElement>('.voicing-btn').forEach((b) =>
    b.classList.toggle('active', b.dataset.voicing === c.voicing)
  );
  document.querySelectorAll<HTMLButtonElement>('.inv-btn').forEach((b) =>
    b.classList.toggle('active', Number(b.dataset.inv) === c.inversion)
  );

  // Mentor Linter panel
  const issues = runLinter(state);
  const countEl = document.getElementById('linter-count');
  if (countEl) countEl.textContent = String(issues.length);

  const list = document.getElementById('linter-list');
  if (!list) return;

  if (!issues.length) {
    list.innerHTML = `<div class="p-2 bg-[#141517] border border-[#2C2F35] rounded-[2px] text-[11px] text-[#4FA88B] font-medium">No arrangement issues detected.</div>`;
    return;
  }

  list.innerHTML = issues
    .map((iss, idx) => {
      const borderCls = iss.severity === 'warn' ? 'border-[#E5A23A]/55' : 'border-[#5A9BD4]/45';
      const titleCls = iss.severity === 'warn' ? 'text-[#E5A23A]' : 'text-[#5A9BD4]';
      return `
        <div class="p-2 bg-[#141517] border ${borderCls} rounded-[2px] flex flex-col gap-1.5">
          <div class="flex items-center justify-between">
            <span class="text-[11px] font-semibold ${titleCls}">${iss.title}</span>
          </div>
          <div class="flex items-center justify-between gap-2">
            <span class="text-[10px] text-[#9A958B]">${iss.desc}</span>
            <button data-issue-idx="${idx}" class="lint-fix hw-btn py-0.5 px-1.5 text-[10px] shrink-0">${iss.action}</button>
          </div>
        </div>
      `;
    })
    .join('');

  list.querySelectorAll<HTMLButtonElement>('.lint-fix').forEach((btn) =>
    btn.addEventListener('click', () => {
      const issue = issues[Number(btn.dataset.issueIdx)];
      if (!issue) return;
      applyLinterFix(issue);
      onChange();
      showToast(`Applied Mentor fix: ${issue.action}`);
    })
  );
}

export function bindInspectorEvents(onChange: () => void): void {
  // Blueprints & Decompose Studies
  const loadBp = (name: BlueprintName) => {
    loadBlueprintIntoState(name, true);
    onChange();
    showToast(`Loaded arrangement: ${name.toUpperCase()}`);
  };
  document.querySelectorAll<HTMLButtonElement>('.bp-btn').forEach((b) =>
    b.addEventListener('click', () => loadBp(b.dataset.bp as BlueprintName))
  );
  document.querySelectorAll<HTMLButtonElement>('.study-btn').forEach((b) =>
    b.addEventListener('click', () => loadBp(b.dataset.study as BlueprintName))
  );

  // Decompose clear buttons
  document.getElementById('btn-clear-melody')?.addEventListener('click', () => {
    saveSnapshot();
    state.tracks.melody.notes = [];
    onChange();
    showToast('Cleared melody lane.');
  });
  document.getElementById('btn-clear-harmony')?.addEventListener('click', () => {
    saveSnapshot();
    state.tracks.harmony.notes = [];
    onChange();
    showToast('Cleared harmony lane.');
  });
  document.getElementById('btn-clear-rhythm')?.addEventListener('click', () => {
    saveSnapshot();
    state.tracks.rhythm.notes = [];
    onChange();
    showToast('Cleared rhythm lane.');
  });

  // Chord inspector controls
  document.getElementById('insp-root')?.addEventListener('change', (e) => {
    saveSnapshot();
    state.chords[state.selectedChordBar].root = (e.target as HTMLSelectElement).value;
    syncBarFromChord(state.selectedChordBar);
    onChange();
  });
  document.getElementById('insp-quality')?.addEventListener('change', (e) => {
    saveSnapshot();
    state.chords[state.selectedChordBar].quality = (e.target as HTMLSelectElement).value as ChordQuality;
    syncBarFromChord(state.selectedChordBar);
    onChange();
  });
  document.querySelectorAll<HTMLButtonElement>('.voicing-btn').forEach((b) =>
    b.addEventListener('click', () => {
      saveSnapshot();
      state.chords[state.selectedChordBar].voicing = b.dataset.voicing as VoicingLayout;
      syncBarFromChord(state.selectedChordBar);
      onChange();
    })
  );
  document.querySelectorAll<HTMLButtonElement>('.inv-btn').forEach((b) =>
    b.addEventListener('click', () => {
      saveSnapshot();
      state.chords[state.selectedChordBar].inversion = Number(b.dataset.inv);
      syncBarFromChord(state.selectedChordBar);
      onChange();
    })
  );
  document.getElementById('insp-strum')?.addEventListener('input', (e) => {
    const val = Number((e.target as HTMLInputElement).value);
    state.chords[state.selectedChordBar].strum = val;
    const lbl = document.getElementById('val-strum');
    if (lbl) lbl.textContent = `${val} ms`;
  });
  document.getElementById('btn-audition-chord')?.addEventListener('click', () => {
    audioEngine.ensureInit();
    const c = state.chords[state.selectedChordBar];
    const strumSec = state.timingMode === 'expressive' ? c.strum / 1000 : 0;
    buildChordPitches(c, 3).forEach((p, idx) =>
      audioEngine.triggerTrackNote(
        state.tracks.harmony,
        p,
        audioEngine.audioContext!.currentTime + idx * strumSec,
        0.85,
        0.72
      )
    );
  });

  // Motif Mutators
  document.getElementById('btn-mut-invert')?.addEventListener('click', () => {
    if (invertMelody()) {
      onChange();
      showToast('Inverted melody around first pitch.');
    }
  });
  document.getElementById('btn-mut-retrograde')?.addEventListener('click', () => {
    if (retrogradeMelody()) {
      onChange();
      showToast('Reversed melody (retrograde).');
    }
  });
  document.getElementById('btn-mut-shift')?.addEventListener('click', () => {
    if (shiftMelodyRhythm()) {
      onChange();
      showToast('Shifted melody rhythm forward by 1/8 note.');
    }
  });
  document.getElementById('btn-mut-embellish')?.addEventListener('click', () => {
    if (embellishMelody()) {
      onChange();
      showToast(`Embellished alternating melody notes in ${state.keyMode}.`);
    }
  });
}
