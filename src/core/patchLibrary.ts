import type { SynthPatch } from './types';
import { uid } from './theory';

export interface SavedUserPatch {
  id: string;
  name: string;
  engine: string;
  createdAt: number;
  patch: SynthPatch;
}

const PATCH_STORAGE_KEY = 'cadencelab_user_patches_v1';

function deepCopyPatch(p: SynthPatch): SynthPatch {
  return JSON.parse(JSON.stringify(p)) as SynthPatch;
}

export function loadUserPatches(): SavedUserPatch[] {
  try {
    const raw = localStorage.getItem(PATCH_STORAGE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

export function saveUserPatches(list: SavedUserPatch[]): void {
  try {
    localStorage.setItem(PATCH_STORAGE_KEY, JSON.stringify(list));
  } catch {
    // Ignore storage quota errors
  }
}

export function addUserPatch(name: string, patch: SynthPatch): SavedUserPatch {
  const clean = name.trim().slice(0, 36) || 'Custom Patch';
  const entry: SavedUserPatch = {
    id: `up-${uid()}`,
    name: clean,
    engine: patch.engine ?? 'analog',
    createdAt: Date.now(),
    patch: deepCopyPatch(patch),
  };
  const list = loadUserPatches();
  list.unshift(entry);
  saveUserPatches(list.slice(0, 80));
  return entry;
}

export function deleteUserPatch(id: string): void {
  saveUserPatches(loadUserPatches().filter((p) => p.id !== id));
}

export function exportPatchBankJson(list: SavedUserPatch[] = loadUserPatches()): string {
  return JSON.stringify({ format: 'cadencelab-patch-bank', version: 1, patches: list }, null, 2);
}

export function importPatchBankJson(raw: string): number {
  const parsed = JSON.parse(raw) as { patches?: SavedUserPatch[] } | SavedUserPatch[];
  const incoming = Array.isArray(parsed) ? parsed : Array.isArray(parsed?.patches) ? parsed.patches : [];
  if (!incoming.length) throw new Error('No patches found in file.');
  const existing = loadUserPatches();
  let added = 0;
  incoming.forEach((p) => {
    if (!p?.patch || typeof p.name !== 'string') return;
    existing.unshift({
      id: `up-${uid()}`,
      name: p.name.slice(0, 36),
      engine: p.engine ?? p.patch.engine ?? 'analog',
      createdAt: p.createdAt ?? Date.now(),
      patch: deepCopyPatch(p.patch),
    });
    added++;
  });
  saveUserPatches(existing.slice(0, 120));
  return added;
}
