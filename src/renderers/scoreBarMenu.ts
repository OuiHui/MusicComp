import { audioEngine } from '../audio/engine';
import {
  getSelectedBarRange,
  isBarSelected,
  setActiveScoreTrackKey,
  setSelectedBarRange,
  clearSelectedBarRange,
} from '../core/selection';
import {
  clearBarRange,
  copyBarRange,
  deleteBarAt,
  deleteBarRange,
  duplicateBarRangeAt,
  getTotalBars,
  getTrackDisplayName,
  hasBarClipboard,
  insertBarAt,
  moveBarRange,
  pasteBarRange,
  removeCoreTrack,
  removeExtraTrack,
  state,
} from '../core/state';
import { showToast } from '../ui/toast';
import { getScoreSystems } from './scoreDraw';

export function escHtml(text: string): string {
  return text.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
}

const pendingTrackRemovals = new Set<string>();
let pendingBarRemoval = false;

export function animateAndRemoveTrack(key: string, onChange: () => void): void {
  if (key === 'melody' || pendingTrackRemovals.has(key)) return;
  pendingTrackRemovals.add(key);

  const reduced = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
  const targets = document.querySelectorAll<HTMLElement | SVGElement>(
    `[data-lane-row="${key}"], .score-staff-group[data-staff-key="${key}"], .mixer-strip[data-strip-key="${key}"]`
  );
  targets.forEach((el) => {
    el.classList.add(el instanceof SVGElement ? 'anim-staff-exit' : 'anim-lane-exit');
  });

  const finish = () => {
    pendingTrackRemovals.delete(key);
    let ok = false;
    let label = key;
    if (key === 'harmony' || key === 'bass' || key === 'rhythm') {
      label = getTrackDisplayName(state.tracks[key], state);
      ok = removeCoreTrack(key);
    } else {
      const existing = state.extraTracks.find((t) => t.id === key);
      label = existing ? getTrackDisplayName(existing, state) : 'track';
      ok = removeExtraTrack(key);
    }
    if (ok) {
      audioEngine.syncAllChannelStrips();
      onChange();
      showToast(`Removed ${label}. You can add it back anytime below the score.`);
    }
  };

  if (reduced || !targets.length) finish();
  else window.setTimeout(finish, 170);
}

export function animateAndRemoveBar(barIdx: number, onChange: () => void): void {
  if (pendingBarRemoval || getTotalBars(state) <= 1) return;
  pendingBarRemoval = true;

  const reduced = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
  const systems = getScoreSystems();
  const sys = systems.find((s) => barIdx >= s.startBar && barIdx <= s.endBar);
  const isSoleBarInLastSys = Boolean(sys && systems.length > 1 && sys.startBar === sys.endBar && sys.sysIdx === systems.length - 1);

  if (isSoleBarInLastSys && sys) {
    document.querySelector(`.score-system[data-sys-idx="${sys.sysIdx}"]`)?.classList.add('anim-system-exit');
  } else {
    document.querySelectorAll(`[data-sec-bar="${barIdx}"], .chord-cell[data-cbar="${barIdx}"]`).forEach((el) => {
      el.classList.add('anim-bar-exit');
    });
  }

  const finish = () => {
    pendingBarRemoval = false;
    if (deleteBarAt(barIdx)) {
      const nextBar = Math.max(0, Math.min(getTotalBars(state) - 1, barIdx));
      setSelectedBarRange(nextBar, nextBar, nextBar);
      state.selectedChordBar = nextBar;
      onChange();
      showToast(`Deleted Bar ${barIdx + 1}.`);
    }
  };

  if (reduced) finish();
  else window.setTimeout(finish, 155);
}

let activeBarMenu: HTMLDivElement | null = null;

export function closeBarContextMenu(): void {
  if (activeBarMenu) {
    activeBarMenu.remove();
    activeBarMenu = null;
  }
}

export function setActiveBarContextMenu(menu: HTMLDivElement): void {
  closeBarContextMenu();
  activeBarMenu = menu;
}

if (typeof document !== 'undefined') {
  document.addEventListener('pointerdown', (e) => {
    if (activeBarMenu && !activeBarMenu.contains(e.target as Node)) closeBarContextMenu();
  });
}
if (typeof window !== 'undefined') {
  window.addEventListener('keydown', (e) => {
    if (e.key === 'Escape') closeBarContextMenu();
  });
}

export function openBarContextMenu(
  bar: number,
  clientX: number,
  clientY: number,
  onChange: () => void,
  modals: { openKeyModal: (bar: number) => void; openMeterModal: (bar: number) => void }
): void {
  closeBarContextMenu();
  const total = getTotalBars(state);
  if (!isBarSelected(bar)) {
    setSelectedBarRange(bar, bar, bar);
    state.selectedChordBar = bar;
  }
  const sel = getSelectedBarRange() ?? { start: bar, end: bar };
  const count = sel.end - sel.start + 1;
  const label = count === 1 ? `Bar ${sel.start + 1}` : `Bars ${sel.start + 1}–${sel.end + 1}`;
  const canDelete = total - count >= 1 && total > 1;
  const canMoveLeft = sel.start > 0;
  const canMoveRight = sel.end < total - 1;

  const menu = document.createElement('div');
  menu.className = 'bar-ctx-menu';
  menu.setAttribute('role', 'menu');
  const items: Array<{ id: string; text: string; hint?: string; danger?: boolean; disabled?: boolean } | 'sep'> = [
    { id: 'deselect', text: `Deselect ${label}`, hint: 'Esc' },
    'sep',
    { id: 'ins-before', text: `Insert bar before ${sel.start + 1}` },
    { id: 'ins-after', text: `Insert bar after ${sel.end + 1}` },
    'sep',
    { id: 'move-left', text: `Move ${label} left`, hint: '←', disabled: !canMoveLeft },
    { id: 'move-right', text: `Move ${label} right`, hint: '→', disabled: !canMoveRight },
    { id: 'dup', text: `Duplicate ${label} here`, disabled: total + count > 64 },
    'sep',
    { id: 'copy', text: `Copy ${label}` },
    { id: 'paste', text: `Paste at Bar ${bar + 1}`, disabled: !hasBarClipboard() },
    'sep',
    { id: 'key', text: `Change key at Bar ${bar + 1}…` },
    { id: 'meter', text: `Change time sig at Bar ${bar + 1}…` },
    'sep',
    { id: 'clear', text: `Clear notes in ${label}` },
    { id: 'delete', text: `Delete ${label}`, danger: true, disabled: !canDelete },
  ];

  menu.innerHTML = `<div class="bar-ctx-title">${label}</div>` + items.map((it) => {
    if (it === 'sep') return `<div class="bar-ctx-sep"></div>`;
    return `<button type="button" role="menuitem" data-bar-act="${it.id}" ${it.disabled ? 'disabled' : ''} class="bar-ctx-item ${it.danger ? 'is-danger' : ''}">
      <span>${it.text}</span>${it.hint ? `<span class="opacity-60 font-mono-tech text-[10px]">${it.hint}</span>` : ''}
    </button>`;
  }).join('');

  document.body.appendChild(menu);
  const mw = menu.offsetWidth || 210;
  const mh = menu.offsetHeight || 320;
  menu.style.left = `${Math.min(window.innerWidth - mw - 8, Math.max(8, clientX))}px`;
  menu.style.top = `${Math.min(window.innerHeight - mh - 8, Math.max(8, clientY))}px`;
  activeBarMenu = menu;

  menu.querySelectorAll<HTMLButtonElement>('[data-bar-act]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const act = btn.dataset.barAct!;
      closeBarContextMenu();
      if (act === 'deselect') {
        clearSelectedBarRange();
        setActiveScoreTrackKey(null);
        onChange();
      } else if (act === 'ins-before') {
        if (insertBarAt(sel.start)) {
          setSelectedBarRange(sel.start, sel.start, sel.start);
          state.selectedChordBar = sel.start;
          onChange();
          showToast(`Inserted bar at Bar ${sel.start + 1}.`);
        }
      } else if (act === 'ins-after') {
        const at = sel.end + 1;
        if (insertBarAt(at)) {
          setSelectedBarRange(at, at, at);
          state.selectedChordBar = at;
          onChange();
          showToast(`Inserted bar at Bar ${at + 1}.`);
        }
      } else if (act === 'move-left') {
        const moved = moveBarRange(sel.start, sel.end, sel.start - 1);
        if (moved) {
          setSelectedBarRange(moved.newStart, moved.newEnd, moved.newStart);
          state.selectedChordBar = moved.newStart;
          onChange();
          showToast(`Moved ${label} left.`);
        }
      } else if (act === 'move-right') {
        const moved = moveBarRange(sel.start, sel.end, sel.end + 2);
        if (moved) {
          setSelectedBarRange(moved.newStart, moved.newEnd, moved.newStart);
          state.selectedChordBar = moved.newStart;
          onChange();
          showToast(`Moved ${label} right.`);
        }
      } else if (act === 'dup') {
        const res = duplicateBarRangeAt(sel.start, sel.end, sel.end + 1);
        if (res) {
          setSelectedBarRange(res.newStart, res.newEnd, res.newStart);
          state.selectedChordBar = res.newStart;
          onChange();
          showToast(`Duplicated ${label} to Bars ${res.newStart + 1}–${res.newEnd + 1}.`);
        }
      } else if (act === 'copy') {
        const n = copyBarRange(sel.start, sel.end);
        showToast(`Copied ${n} bar${n === 1 ? '' : 's'}.`);
      } else if (act === 'paste') {
        if (pasteBarRange(bar)) { onChange(); showToast(`Pasted bars starting at Bar ${bar + 1}.`); }
      } else if (act === 'key') {
        state.selectedChordBar = bar;
        modals.openKeyModal(bar);
      } else if (act === 'meter') {
        state.selectedChordBar = bar;
        modals.openMeterModal(bar);
      } else if (act === 'clear') {
        clearBarRange(sel.start, sel.end);
        onChange();
        showToast(`Cleared notes in ${label}.`);
      } else if (act === 'delete') {
        if (count === 1) {
          animateAndRemoveBar(sel.start, onChange);
        } else {
          const removed = deleteBarRange(sel.start, sel.end);
          if (removed > 0) {
            const nextBar = Math.max(0, Math.min(getTotalBars(state) - 1, sel.start));
            setSelectedBarRange(nextBar, nextBar, nextBar);
            state.selectedChordBar = nextBar;
            onChange();
            showToast(`Deleted ${removed} bar${removed === 1 ? '' : 's'}.`);
          }
        }
      }
    });
  });
}
