import { audioEngine } from '../audio/engine';
import { sf2Store } from '../audio/sf2Store';
import { buildInstrumentSelectOptions, getInstrumentById } from '../core/instruments';
import { getPitchedTrackById, state } from '../core/state';
import { showToast } from './toast';

let bound = false;

function fmtSize(bytes: number): string {
  if (bytes >= 1e9) return `${(bytes / 1e9).toFixed(2)} GB`;
  return `${(bytes / 1e6).toFixed(0)} MB`;
}

function escapeHtml(text: string): string {
  return text.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]!));
}

function populatePresetSelect(bankId: string): void {
  const presetSel = document.getElementById('sf2-ov-preset') as HTMLSelectElement | null;
  if (!presetSel) return;
  const presets = bankId ? sf2Store.getPresets(bankId) : [];
  if (!presets.length) {
    presetSel.innerHTML = '<option value="">No presets loaded</option>';
    return;
  }
  const instSel = document.getElementById('sf2-ov-inst') as HTMLSelectElement | null;
  const targetProg = instSel?.value ? getInstrumentById(instSel.value).gmProgram : 0;
  presetSel.innerHTML = presets
    .map((p) => `<option value="${p.bank}:${p.program}">${p.bank}:${p.program} ${escapeHtml(p.name)}</option>`)
    .join('');
  const best = presets.find((p) => p.bank === 0 && p.program === targetProg) ?? presets[0];
  presetSel.value = `${best.bank}:${best.program}`;
}

export function renderSf2Modal(): void {
  const banksEl = document.getElementById('sf2-banks-list');
  const banks = sf2Store.listBanks();
  const activeId = sf2Store.getActiveBankId();

  if (banksEl) {
    if (!banks.length) {
      banksEl.innerHTML = '<div class="px-2.5 py-2 rounded-[2px] bg-[#141517] border border-[#2C2F35] text-[#8A857A]">No local .sf2 files imported yet. Click "+ Import .sf2 File(s)" above.</div>';
    } else {
      banksEl.innerHTML = banks.map((b) => {
        const isActive = b.id === activeId;
        const badge = b.persisted
          ? '<span class="text-[9.5px] font-mono-tech uppercase text-[#6FD1AE]">Saved</span>'
          : '<span class="text-[9.5px] font-mono-tech uppercase text-[#F6CB7A]" title="Too large for browser IndexedDB; stays active for this session">Session</span>';
        return `<div class="flex flex-wrap items-center justify-between gap-2 px-2.5 py-2 rounded-[2px] bg-[#141517] border ${isActive ? 'border-[#6FD1AE]/70' : 'border-[#2C2F35]'}">
          <div class="min-w-0 flex flex-col">
            <span class="text-[#E8E4DA] font-medium truncate">${escapeHtml(b.fileName)}</span>
            <span class="text-[10px] text-[#8A857A] font-mono-tech">${escapeHtml(b.name)} · ${fmtSize(b.sizeBytes)} · ${b.presetCount} presets · ${badge}</span>
          </div>
          <div class="flex items-center gap-1.5 shrink-0">
            <button type="button" data-sf2-activate="${escapeHtml(b.id)}" class="hw-btn px-2 py-0.5 text-[10.5px] ${isActive ? 'primary-active' : ''}">${isActive ? 'Active' : 'Use All'}</button>
            <button type="button" data-sf2-remove="${escapeHtml(b.id)}" class="hw-btn px-2 py-0.5 text-[10.5px] text-[#FFB4A2]">Remove</button>
          </div>
        </div>`;
      }).join('');

      banksEl.querySelectorAll<HTMLButtonElement>('[data-sf2-activate]').forEach((btn) => {
        btn.addEventListener('click', () => {
          const id = btn.dataset.sf2Activate!;
          sf2Store.setActiveBankId(id);
          audioEngine.ensureInit();
          audioEngine.preloadActiveSoundfonts();
          renderSf2Modal();
          const bank = sf2Store.getBank(id);
          showToast(`Active SoundFont: ${bank?.fileName ?? id}`);
        });
      });

      banksEl.querySelectorAll<HTMLButtonElement>('[data-sf2-remove]').forEach((btn) => {
        btn.addEventListener('click', async () => {
          const id = btn.dataset.sf2Remove!;
          await sf2Store.removeBank(id);
          renderSf2Modal();
          showToast('Removed local SoundFont.');
        });
      });
    }
  }

  const instSel = document.getElementById('sf2-ov-inst') as HTMLSelectElement | null;
  if (instSel && !instSel.options.length) {
    instSel.innerHTML = buildInstrumentSelectOptions({
      selectedId: getPitchedTrackById(state.soundLabLane).instrumentId,
    });
  }

  const bankSel = document.getElementById('sf2-ov-bank') as HTMLSelectElement | null;
  if (bankSel) {
    const prev = bankSel.value;
    bankSel.innerHTML = banks.length
      ? banks.map((b) => `<option value="${escapeHtml(b.id)}">${escapeHtml(b.fileName)}</option>`).join('')
      : '<option value="">Import an .sf2 first</option>';
    if (prev && banks.some((b) => b.id === prev)) bankSel.value = prev;
    populatePresetSelect(bankSel.value);
  }

  const ovEl = document.getElementById('sf2-overrides-list');
  if (ovEl) {
    const entries = Object.entries(sf2Store.getOverrides());
    if (!entries.length) {
      ovEl.innerHTML = '<div class="text-[10.5px] text-[#7A766D]">No per-instrument overrides set.</div>';
    } else {
      ovEl.innerHTML = entries.map(([instId, ov]) => {
        const inst = getInstrumentById(instId);
        const bank = sf2Store.getBank(ov.bankId);
        const preset = bank?.parsed.presets.find((p) => p.bank === ov.bank && p.program === ov.program);
        const label = bank ? `${bank.fileName} (${ov.bank}:${ov.program} ${preset?.name ?? ''})` : `${ov.bankId} (not loaded)`;
        return `<div class="flex items-center justify-between gap-2 px-2 py-1 rounded-[2px] bg-[#141517] border border-[#2C2F35]">
          <span class="truncate"><strong class="text-[#E8E4DA]">${escapeHtml(inst.name)}</strong> → ${escapeHtml(label)}</span>
          <button type="button" data-sf2-clear-ov="${escapeHtml(instId)}" class="hw-btn px-2 py-0.5 text-[10px] text-[#FFB4A2] shrink-0">Clear</button>
        </div>`;
      }).join('');
      ovEl.querySelectorAll<HTMLButtonElement>('[data-sf2-clear-ov]').forEach((btn) => {
        btn.addEventListener('click', () => {
          sf2Store.setOverride(btn.dataset.sf2ClearOv!, null);
          renderSf2Modal();
          showToast('Cleared instrument SF2 override.');
        });
      });
    }
  }
}

export function bindSf2Modal(): void {
  if (bound) return;
  bound = true;

  const modal = document.getElementById('sf2-modal');
  const close = () => modal?.classList.add('hidden');
  document.getElementById('btn-close-sf2')?.addEventListener('click', close);
  modal?.addEventListener('click', (e) => { if (e.target === modal) close(); });

  const fileInp = document.getElementById('input-import-sf2') as HTMLInputElement | null;
  document.getElementById('btn-sf2-import')?.addEventListener('click', () => fileInp?.click());
  fileInp?.addEventListener('change', async () => {
    const files = Array.from(fileInp.files ?? []);
    if (!files.length) return;
    let imported = 0;
    let lastId: string | null = null;
    for (const file of files) {
      try {
        const info = await sf2Store.importFile(file);
        imported++;
        lastId = info.id;
        if (!info.persisted && file.size > 550 * 1024 * 1024) {
          showToast(`Loaded ${file.name} for this session (too large to cache in browser DB).`);
        }
      } catch (err) {
        showToast(err instanceof Error ? err.message : `Failed to read ${file.name}`, true);
      }
    }
    fileInp.value = '';
    if (imported > 0) {
      if (!sf2Store.getActiveBankId() && lastId) sf2Store.setActiveBankId(lastId);
      audioEngine.ensureInit();
      audioEngine.preloadActiveSoundfonts();
      showToast(`Imported ${imported} local .sf2 file(s)!`);
    }
    renderSf2Modal();
  });

  document.getElementById('btn-sf2-use-cdn')?.addEventListener('click', () => {
    sf2Store.setActiveBankId(null);
    audioEngine.ensureInit();
    audioEngine.preloadActiveSoundfonts();
    renderSf2Modal();
    showToast('Switched back to built-in SoundFont bank.');
  });

  document.getElementById('sf2-ov-bank')?.addEventListener('change', (e) => {
    populatePresetSelect((e.target as HTMLSelectElement).value);
  });
  document.getElementById('sf2-ov-inst')?.addEventListener('change', () => {
    const bankSel = document.getElementById('sf2-ov-bank') as HTMLSelectElement | null;
    if (bankSel?.value) populatePresetSelect(bankSel.value);
  });

  document.getElementById('btn-sf2-ov-apply')?.addEventListener('click', () => {
    const instId = (document.getElementById('sf2-ov-inst') as HTMLSelectElement | null)?.value;
    const bankId = (document.getElementById('sf2-ov-bank') as HTMLSelectElement | null)?.value;
    const presetVal = (document.getElementById('sf2-ov-preset') as HTMLSelectElement | null)?.value;
    if (!instId || !bankId || !presetVal) {
      showToast('Import an .sf2 file and choose a preset first.', true);
      return;
    }
    const [bStr, pStr] = presetVal.split(':');
    const bank = Number(bStr), program = Number(pStr);
    sf2Store.setOverride(instId, { bankId, bank, program });
    audioEngine.ensureInit();
    audioEngine.preloadInstrumentSoundfont(instId);
    renderSf2Modal();
    showToast(`Assigned ${getInstrumentById(instId).name} → ${sf2Store.getBank(bankId)?.fileName ?? bankId} (${bank}:${program})`);
  });

  sf2Store.onChange(() => {
    if (modal && !modal.classList.contains('hidden')) renderSf2Modal();
  });
}

export async function openSf2Modal(): Promise<void> {
  bindSf2Modal();
  await sf2Store.hydrateFromDb();
  const instSel = document.getElementById('sf2-ov-inst') as HTMLSelectElement | null;
  const activeInst = getPitchedTrackById(state.soundLabLane).instrumentId;
  if (instSel && activeInst) {
    if (!instSel.options.length) instSel.innerHTML = buildInstrumentSelectOptions({ selectedId: activeInst });
    else instSel.value = activeInst;
  }
  renderSf2Modal();
  document.getElementById('sf2-modal')?.classList.remove('hidden');
}
