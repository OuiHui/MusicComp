import { diffProjects, parseProjectSnapshot } from './projectDiff';
import type { SerializedProject } from './types';

export type TrackSortOrder = 'updated' | 'created' | 'title' | 'bpm';

export interface CloudTrackSummary {
  id: string;
  title: string;
  bpm: number;
  keyMode: string;
  totalBars: number;
  trackCount: number;
  tags: string[];
  latestVersion: number;
  versionCount: number;
  createdAt: string;
  updatedAt: string;
}

export interface CloudTrackVersionSummary {
  id: string;
  trackId: string;
  version: number;
  note: string;
  bpm: number;
  keyMode: string;
  totalBars: number;
  trackCount: number;
  createdAt: string;
}

export interface ActiveCloudTrackRef {
  id: string;
  title: string;
  tags: string[];
  latestVersion: number;
  updatedAt: string;
}

export class CloudApiError extends Error {
  status: number;
  code?: string;

  constructor(message: string, status: number, code?: string) {
    super(message);
    this.name = 'CloudApiError';
    this.status = status;
    this.code = code;
  }
}

const ACTIVE_TRACK_KEY = 'cadencelab_active_cloud_track_v1';
const ACTIVE_DIRTY_KEY = 'cadencelab_cloud_dirty_v1';

let activeCloudTrack: ActiveCloudTrackRef | null = loadActiveCloudTrack();
let cloudDirty = loadCloudDirty();
let savedSnapshot: string | null = null;
let suppressNextDirty = false;

function loadCloudDirty(): boolean {
  try {
    return localStorage.getItem(ACTIVE_DIRTY_KEY) === '1';
  } catch {
    return false;
  }
}

function persistCloudDirty(dirty: boolean): void {
  try {
    if (dirty) localStorage.setItem(ACTIVE_DIRTY_KEY, '1');
    else localStorage.removeItem(ACTIVE_DIRTY_KEY);
  } catch {
    // Ignore storage errors
  }
}

function getApiBase(): string {
  const env = (import.meta as ImportMeta & { env?: Record<string, string | undefined> }).env;
  const raw = env?.VITE_API_BASE_URL?.trim() ?? '';
  return raw.replace(/\/+$/, '');
}

function buildUrl(path: string): string {
  const base = getApiBase();
  return `${base}${path}`;
}

function loadActiveCloudTrack(): ActiveCloudTrackRef | null {
  try {
    const raw = localStorage.getItem(ACTIVE_TRACK_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<ActiveCloudTrackRef>;
    if (typeof parsed?.id === 'string' && typeof parsed?.title === 'string') {
      return {
        id: parsed.id,
        title: parsed.title,
        tags: Array.isArray(parsed.tags) ? parsed.tags : [],
        latestVersion: typeof parsed.latestVersion === 'number' && parsed.latestVersion >= 1 ? parsed.latestVersion : 1,
        updatedAt: typeof parsed.updatedAt === 'string' ? parsed.updatedAt : '',
      };
    }
    return null;
  } catch {
    return null;
  }
}

function persistActiveCloudTrack(ref: ActiveCloudTrackRef | null): void {
  try {
    if (ref) localStorage.setItem(ACTIVE_TRACK_KEY, JSON.stringify(ref));
    else localStorage.removeItem(ACTIVE_TRACK_KEY);
  } catch {
    // Ignore storage errors
  }
}

export function getActiveCloudTrack(): ActiveCloudTrackRef | null {
  return activeCloudTrack;
}

export function setActiveCloudTrack(ref: ActiveCloudTrackRef | null, baselineSnapshot?: string): void {
  activeCloudTrack = ref;
  cloudDirty = false;
  savedSnapshot = baselineSnapshot ?? null;
  suppressNextDirty = baselineSnapshot === undefined;
  persistCloudDirty(false);
  persistActiveCloudTrack(ref);
}

export function updateActiveCloudTrackMeta(ref: ActiveCloudTrackRef): void {
  activeCloudTrack = ref;
  persistActiveCloudTrack(ref);
}

export function setCloudBaselineSnapshot(snapshot: string): void {
  savedSnapshot = snapshot;
  cloudDirty = false;
  suppressNextDirty = false;
  persistCloudDirty(false);
}

export function getCloudBaselineSnapshot(): string | null {
  return savedSnapshot;
}

export function patchCloudBaselineTitle(newTitle: string): void {
  if (!savedSnapshot) return;
  const parsed = parseProjectSnapshot(savedSnapshot);
  if (!parsed) return;
  parsed.metadata = {
    title: newTitle,
    subtitle: parsed.metadata?.subtitle ?? '',
    composer: parsed.metadata?.composer ?? '',
    copyright: parsed.metadata?.copyright ?? '',
  };
  savedSnapshot = JSON.stringify(parsed, null, 2);
}

export function isCloudTrackDirty(): boolean {
  return cloudDirty;
}

export function syncCloudTrackDirty(currentSnapshot: string): boolean {
  if (savedSnapshot !== null) {
    let nextDirty: boolean;
    if (currentSnapshot === savedSnapshot) {
      nextDirty = false;
    } else {
      const prevProj = parseProjectSnapshot(savedSnapshot);
      const curProj = parseProjectSnapshot(currentSnapshot);
      nextDirty = prevProj && curProj ? !diffProjects(prevProj, curProj).isEmpty : true;
    }
    if (nextDirty !== cloudDirty) {
      cloudDirty = nextDirty;
      persistCloudDirty(cloudDirty);
    }
    suppressNextDirty = false;
    return cloudDirty;
  }
  if (suppressNextDirty) {
    suppressNextDirty = false;
    savedSnapshot = currentSnapshot;
    return cloudDirty;
  }
  cloudDirty = true;
  persistCloudDirty(true);
  return cloudDirty;
}

export function markCloudTrackDirty(): void {
  if (suppressNextDirty) {
    suppressNextDirty = false;
    return;
  }
  cloudDirty = true;
  persistCloudDirty(true);
}

export function clearCloudTrackDirty(): void {
  cloudDirty = false;
  persistCloudDirty(false);
}

async function requestJson<T>(path: string, init?: RequestInit): Promise<T> {
  let res: Response;
  try {
    res = await fetch(buildUrl(path), {
      ...init,
      headers: {
        ...(init?.body ? { 'Content-Type': 'application/json' } : {}),
        ...(init?.headers ?? {}),
      },
    });
  } catch {
    throw new CloudApiError(
      'Cannot reach the track API. Run with `vercel dev` locally or deploy to Vercel with MONGODB_URI set.',
      0,
      'NETWORK_ERROR'
    );
  }

  const contentType = res.headers.get('content-type') ?? '';
  if (!contentType.includes('application/json')) {
    const isHtmlFallback = contentType.includes('text/html');
    const isMissingApi = res.status === 404 || (res.status === 200 && isHtmlFallback);
    throw new CloudApiError(
      isMissingApi
        ? 'Cloud API endpoint (/api/tracks) is unavailable — received HTML instead of JSON. Restart with `npm run dev` (or `vercel dev`), or check VITE_API_BASE_URL.'
        : `Unexpected response from track API (HTTP ${res.status}).`,
      res.status,
      isMissingApi ? 'API_NOT_FOUND' : 'INVALID_RESPONSE'
    );
  }

  const data = (await res.json()) as Record<string, unknown>;
  if (!res.ok) {
    throw new CloudApiError(
      typeof data.error === 'string' ? data.error : `Request failed (HTTP ${res.status}).`,
      res.status,
      typeof data.code === 'string' ? data.code : undefined
    );
  }
  return data as T;
}

export async function listCloudTracks(query = '', sort: TrackSortOrder = 'updated'): Promise<CloudTrackSummary[]> {
  const params = new URLSearchParams();
  if (query.trim()) params.set('q', query.trim());
  if (sort) params.set('sort', sort);
  const qs = params.toString();
  const data = await requestJson<{ tracks: CloudTrackSummary[] }>(`/api/tracks${qs ? `?${qs}` : ''}`);
  return Array.isArray(data.tracks) ? data.tracks : [];
}

export async function getCloudTrack(id: string): Promise<{ track: CloudTrackSummary; project: SerializedProject }> {
  return requestJson<{ track: CloudTrackSummary; project: SerializedProject }>(`/api/tracks/${encodeURIComponent(id)}`);
}

export async function createCloudTrack(
  title: string,
  project: SerializedProject,
  tags: string[] = [],
  note = ''
): Promise<CloudTrackSummary> {
  const data = await requestJson<{ track: CloudTrackSummary }>('/api/tracks', {
    method: 'POST',
    body: JSON.stringify({ title, tags, note, project }),
  });
  return data.track;
}

export async function updateCloudTrack(
  id: string,
  title: string,
  project: SerializedProject,
  tags: string[] = [],
  note = ''
): Promise<CloudTrackSummary> {
  const data = await requestJson<{ track: CloudTrackSummary }>(`/api/tracks/${encodeURIComponent(id)}`, {
    method: 'PUT',
    body: JSON.stringify({ title, tags, note, project }),
  });
  return data.track;
}

export async function renameCloudTrack(
  id: string,
  title: string,
  tags?: string[]
): Promise<CloudTrackSummary> {
  const payload: { title: string; tags?: string[] } = { title };
  if (tags !== undefined) payload.tags = tags;
  const data = await requestJson<{ track: CloudTrackSummary }>(`/api/tracks/${encodeURIComponent(id)}`, {
    method: 'PATCH',
    body: JSON.stringify(payload),
  });
  return data.track;
}

export async function deleteCloudTrack(id: string): Promise<void> {
  await requestJson<{ deleted: boolean }>(`/api/tracks/${encodeURIComponent(id)}`, {
    method: 'DELETE',
  });
}

export async function listTrackVersions(trackId: string): Promise<{
  track: CloudTrackSummary;
  versions: CloudTrackVersionSummary[];
}> {
  return requestJson<{ track: CloudTrackSummary; versions: CloudTrackVersionSummary[] }>(
    `/api/tracks/${encodeURIComponent(trackId)}/versions`
  );
}

export async function getTrackVersion(
  trackId: string,
  versionId: string
): Promise<{ version: CloudTrackVersionSummary; project: SerializedProject }> {
  return requestJson<{ version: CloudTrackVersionSummary; project: SerializedProject }>(
    `/api/tracks/${encodeURIComponent(trackId)}/versions/${encodeURIComponent(versionId)}`
  );
}

export async function restoreTrackVersion(
  trackId: string,
  versionId: string,
  note = ''
): Promise<{ track: CloudTrackSummary; project: SerializedProject; restoredFromVersion: number }> {
  return requestJson<{ track: CloudTrackSummary; project: SerializedProject; restoredFromVersion: number }>(
    `/api/tracks/${encodeURIComponent(trackId)}/versions`,
    {
      method: 'POST',
      body: JSON.stringify({ action: 'restore', versionId, note }),
    }
  );
}

export async function copyTrackFromVersion(
  trackId: string,
  versionId: string,
  title?: string
): Promise<{ track: CloudTrackSummary; project: SerializedProject }> {
  return requestJson<{ track: CloudTrackSummary; project: SerializedProject }>(
    `/api/tracks/${encodeURIComponent(trackId)}/versions`,
    {
      method: 'POST',
      body: JSON.stringify({ action: 'copy', versionId, title }),
    }
  );
}

export function parseTagsInput(raw: string): string[] {
  const seen = new Set<string>();
  const out: string[] = [];
  for (const part of raw.split(',')) {
    const clean = part.trim().slice(0, 28);
    if (!clean) continue;
    const key = clean.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(clean);
    if (out.length >= 10) break;
  }
  return out;
}

export function formatRelativeTime(iso: string, nowMs = Date.now()): string {
  const ts = Date.parse(iso);
  if (Number.isNaN(ts)) return '';
  const diffSec = Math.max(0, Math.round((nowMs - ts) / 1000));
  if (diffSec < 45) return 'just now';
  const diffMin = Math.round(diffSec / 60);
  if (diffMin < 60) return `${diffMin}m ago`;
  const diffHr = Math.round(diffMin / 60);
  if (diffHr < 24) return `${diffHr}h ago`;
  const diffDay = Math.round(diffHr / 24);
  if (diffDay < 30) return `${diffDay}d ago`;
  return new Date(ts).toLocaleDateString();
}
