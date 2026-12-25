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
import { markGuideStep } from './guide';
import { showToast } from './toast';

const LANE_ACCENT: Record<TrackRole, string> = {
  melody: '#5A9BD4',
  harmony: '#E5A23A',
  bass: '#4FA88B',
  rhythm: '#E8E4DA',
};

const BP_LABELS: Record<BlueprintName, string> = {
  bright: 'Bright & Happy',
  melancholic: 'Sad & Soft',
  dorian: 'Cool & Groovy',
  lydian: 'Dreamy',
  bach: 'Classical Arpeggio',
};

const VOICING_LABELS: Record<VoicingLayout, string> = {
  close: 'Close',
  open: 'Open',
  spread: 'Wide',
  drop2: 'Drop-2',
};

const INV_LABELS = ['Root', '1st', '2nd', '3rd'];

function auditionTrackSample(role: TrackRole): void {
  audioEngine.ensureInit();
  const ctx = audioEngine.audioContext;
  if (!ctx) return;

  if (role === 'rhythm') {
    audioEngine.triggerTrackNote(state.tracks.rhythm, 36, ctx.currentTime, 0.2, 0.88);
    audioEngine.triggerTrackNote(state.tracks.rhythm, 38, ctx.currentTime + 0.16, 0.18, 0.78);
    return;
  }

  const chord = state.chords[state.selectedChordBar] ?? state.chords[0];
  if (role === 'harmony' && chord) {
    buildChordPitches(chord, 3).forEach((p, idx) =>
      audioEngine.triggerTrackNote(state.tracks.harmony, p, ctx.currentTime + idx * 0.02, 0.7, 0.72)
    );
    return;
  }

  const sample = state.tracks[role].notes[0];
  const pitch = sample ? sample.pitchMidi : role === 'bass' ? 36 : 64;
  audioEngine.auditionNote(role, pitch, 0.45, 0.84);
}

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
        }" title="Click to edit Bar ${i + 1}'s chord">
          <div class="flex items-baseline justify-between gap-1">
            <span class="font-editorial font-semibold text-[15px] text-[#E8E4DA]">${formatChordSymbol(c)}</span>
            <span class="font-mono-tech text-[10px] font-semibold text-[#5A9BD4]" title="Role in the key">${computeRoman(c, state.keyMode)}</span>
          </div>
          <div class="text-[9.5px] text-[#A6A196]">${sel ? 'Editing this bar' : `Bar ${i + 1} · Click to edit`}</div>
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
      <div class="h-[100px] px-2.5 py-2 flex flex-col justify-between border-l-[3px]" style="border-left-color:${LANE_ACCENT[t.role as TrackRole]}">
        <div>
          <div class="flex items-center justify-between gap-1">
            <button data-preview-lane="${t.role}" class="text-left text-[10.5px] font-bold tracking-wider text-[#E8E4DA] hover:text-white cursor-pointer flex items-center gap-1" title="Click to hear a sample of ${t.name.toLowerCase()}">
              <span>${t.name}</span>
              <span class="text-[9px] opacity-60">♪</span>
            </button>
            <div class="flex gap-1">
              <button data-m="${t.role}" title="Mute: silence ${t.name.toLowerCase()}" aria-label="Mute ${t.name}" class="w-4 h-4 text-[9px] font-mono-tech font-bold border rounded-[2px] cursor-pointer ${
                t.muted
                  ? 'bg-[#E05A3A] text-white border-[#B44126]'
                  : 'bg-[#141517] text-[#A6A196] border-[#3B3F47] hover:text-[#E8E4DA]'
              }">M</button>
              <button data-s="${t.role}" title="Solo: hear only ${t.name.toLowerCase()}" aria-label="Solo ${t.name}" class="w-4 h-4 text-[9px] font-mono-tech font-bold border rounded-[2px] cursor-pointer ${
                t.solo
                  ? 'bg-[#E5A23A] text-[#141517] border-[#B87D22]'
                  : 'bg-[#141517] text-[#A6A196] border-[#3B3F47] hover:text-[#E8E4DA]'
              }">S</button>
            </div>
          </div>
          <div class="text-[9.5px] text-[#A6A196] mt-0.5">${t.sub}</div>
        </div>
        <div class="flex items-center gap-1.5" title="Volume for ${t.name.toLowerCase()}">
          <input data-v="${t.role}" type="range" min="0" max="1" step="0.02" value="${t.volume}" class="hw-slider w-full" aria-label="${t.name} volume" />
          <span class="font-mono-tech text-[9.5px] text-[#A6A196] w-[24px] text-right">${Math.round(t.volume * 100)}</span>
        </div>
      </div>
    `
    )
    .join('');

  el.querySelectorAll<HTMLButtonElement>('[data-preview-lane]').forEach((b) =>
    b.addEventListener('click', () => {
      auditionTrackSample(b.dataset.previewLane as TrackRole);
    })
  );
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

function updateChordAdvSummary(): void {
  const c = state.chords[state.selectedChordBar];
  const summary = document.getElementById('chord-adv-summary');
  if (!c || !summary) return;
  const v = VOICING_LABELS[c.voicing] ?? c.voicing;
  const inv = INV_LABELS[c.inversion] ?? String(c.inversion);
  summary.textContent = `${v} · ${inv} · ${c.strum}ms`;
}

export function renderInspector(onChange: () => void): void {
  const c = state.chords[state.selectedChordBar];
  if (!c) return;

  const barNum = document.getElementById('insp-bar-num');
  if (barNum) barNum.textContent = String(state.selectedChordBar + 1);
  const roman = document.getElementById('insp-roman');
  if (roman) roman.textContent = `${formatChordSymbol(c)} · ${computeRoman(c, state.keyMode)}`;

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
  updateChordAdvSummary();

  // Helpful Tips (Mentor Linter)
  const issues = runLinter(state);
  const countEl = document.getElementById('linter-count');
  if (countEl) countEl.textContent = String(issues.length);

  const list = document.getElementById('linter-list');
  if (!list) return;

  if (!issues.length) {
    list.innerHTML = `<div class="p-2.5 bg-[#141517] border border-[#2C2F35] rounded-[3px] text-[11px] text-[#4FA88B] font-medium">Everything sounds balanced and clean!</div>`;
    return;
  }

  list.innerHTML = issues
    .map((iss, idx) => {
      const borderCls = iss.severity === 'warn' ? 'border-[#E5A23A]/55' : 'border-[#5A9BD4]/45';
      const titleCls = iss.severity === 'warn' ? 'text-[#E5A23A]' : 'text-[#5A9BD4]';
      return `
        <div class="p-2 bg-[#141517] border ${borderCls} rounded-[3px] flex flex-col gap-1.5">
          <div class="flex items-center justify-between">
            <span class="text-[11px] font-semibold ${titleCls}">${iss.title}</span>
          </div>
          <div class="flex items-center justify-between gap-2">
            <span class="text-[10.5px] text-[#A6A196] leading-snug">${iss.desc}</span>
            <button data-issue-idx="${idx}" class="lint-fix hw-btn py-0.5 px-2 text-[10px] shrink-0">${iss.action}</button>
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
      showToast(`Applied fix: ${issue.action}`);
    })
  );
}

export function bindInspectorEvents(onChange: () => void): void {
  // Moods & Learn Example Songs
  const loadBp = (name: BlueprintName) => {
    loadBlueprintIntoState(name, true);
    markGuideStep('mood');
    onChange();
    showToast(`Loaded "${BP_LABELS[name] ?? name}" — press Play to hear it!`);
  };
  document.querySelectorAll<HTMLButtonElement>('.bp-btn').forEach((b) =>
    b.addEventListener('click', () => loadBp(b.dataset.bp as BlueprintName))
  );
  document.querySelectorAll<HTMLButtonElement>('.study-btn').forEach((b) =>
    b.addEventListener('click', () => loadBp(b.dataset.study as BlueprintName))
  );

  // Learn mode clear buttons
  document.getElementById('btn-clear-melody')?.addEventListener('click', () => {
    saveSnapshot();
    state.tracks.melody.notes = [];
    onChange();
    showToast('Cleared melody — click the top row to draw your own!');
  });
  document.getElementById('btn-clear-harmony')?.addEventListener('click', () => {
    saveSnapshot();
    state.tracks.harmony.notes = [];
    onChange();
    showToast('Cleared chords — click the Harmony row or edit a bar!');
  });
  document.getElementById('btn-clear-rhythm')?.addEventListener('click', () => {
    saveSnapshot();
    state.tracks.rhythm.notes = [];
    onChange();
    showToast('Cleared drums — click pads below to tap a beat!');
  });

  // Collapsible Advanced Chord Options
  const advBtn = document.getElementById('btn-toggle-chord-adv');
  const advPanel = document.getElementById('chord-adv-panel');
  advBtn?.addEventListener('click', () => {
    if (!advPanel) return;
    const isOpen = advBtn.getAttribute('aria-expanded') === 'true';
    advBtn.setAttribute('aria-expanded', String(!isOpen));
    advPanel.classList.toggle('hidden', isOpen);
  });

  // Chord inspector controls
  document.getElementById('insp-root')?.addEventListener('change', (e) => {
    saveSnapshot();
    state.chords[state.selectedChordBar].root = (e.target as HTMLSelectElement).value;
    syncBarFromChord(state.selectedChordBar);
    markGuideStep('mood');
    onChange();
  });
  document.getElementById('insp-quality')?.addEventListener('change', (e) => {
    saveSnapshot();
    state.chords[state.selectedChordBar].quality = (e.target as HTMLSelectElement).value as ChordQuality;
    syncBarFromChord(state.selectedChordBar);
    markGuideStep('mood');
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
    updateChordAdvSummary();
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

  // Remix Melody buttons
  document.getElementById('btn-mut-invert')?.addEventListener('click', () => {
    if (invertMelody()) {
      markGuideStep('edit');
      onChange();
      showToast('Flipped melody upside down!');
    }
  });
  document.getElementById('btn-mut-retrograde')?.addEventListener('click', () => {
    if (retrogradeMelody()) {
      markGuideStep('edit');
      onChange();
      showToast('Reversed melody to play backwards!');
    }
  });
  document.getElementById('btn-mut-shift')?.addEventListener('click', () => {
    if (shiftMelodyRhythm()) {
      markGuideStep('edit');
      onChange();
      showToast('Shifted melody rhythm forward slightly!');
    }
  });
  document.getElementById('btn-mut-embellish')?.addEventListener('click', () => {
    if (embellishMelody()) {
      markGuideStep('edit');
      onChange();
      showToast(`Added fresh variations in ${state.keyMode}!`);
    }
  });
}
