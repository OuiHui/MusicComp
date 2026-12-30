import { diffProjects, parseProjectSnapshot, type ProjectDiff } from './projectDiff';

export interface ChangeLogEntry {
  id: string;
  timestamp: string;
  label?: string;
  summary: string;
  diff: ProjectDiff;
}

const MAX_LOG_ENTRIES = 30;

let lastObservedSnapshot: string | null = null;
let changeLog: ChangeLogEntry[] = [];
let entrySeq = 0;

export function resetChangeObserver(snapshot: string): void {
  lastObservedSnapshot = snapshot;
}

export function recordObservedChange(currentSnapshot: string, label?: string): ChangeLogEntry | null {
  if (lastObservedSnapshot === null) {
    lastObservedSnapshot = currentSnapshot;
    return null;
  }
  if (currentSnapshot === lastObservedSnapshot) {
    return null;
  }
  const prev = parseProjectSnapshot(lastObservedSnapshot);
  const next = parseProjectSnapshot(currentSnapshot);
  lastObservedSnapshot = currentSnapshot;
  if (!next) return null;

  const diff = diffProjects(prev, next);
  if (diff.isEmpty) return null;

  const entry: ChangeLogEntry = {
    id: `chg-${Date.now()}-${++entrySeq}`,
    timestamp: new Date().toISOString(),
    label,
    summary: diff.headline,
    diff,
  };
  changeLog.unshift(entry);
  if (changeLog.length > MAX_LOG_ENTRIES) {
    changeLog.length = MAX_LOG_ENTRIES;
  }
  return entry;
}

export function getChangeLog(): ChangeLogEntry[] {
  return changeLog;
}

export function getLastChangeEntry(): ChangeLogEntry | null {
  return changeLog[0] ?? null;
}

export function clearChangeLog(): void {
  changeLog = [];
}

export function computePendingDiff(
  baselineSnapshot: string | null,
  currentSnapshot: string
): ProjectDiff | null {
  const next = parseProjectSnapshot(currentSnapshot);
  if (!next) return null;
  const prev = parseProjectSnapshot(baselineSnapshot);
  return diffProjects(prev, next);
}

export function formatTimeClock(iso: string): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '';
  return d.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', second: '2-digit' });
}
