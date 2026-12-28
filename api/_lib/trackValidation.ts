import type { ObjectId } from 'mongodb';
import type { SerializedProject } from '../../src/core/types.ts';

export const MAX_PROJECT_BYTES = 3_500_000; // safely below Vercel 4.5 MB body cap and MongoDB 16 MB limit
export const MAX_TITLE_LENGTH = 100;
export const MAX_NOTE_LENGTH = 160;
export const MAX_TAGS = 10;
export const MAX_TAG_LENGTH = 28;
export const MAX_BARS_ALLOWED = 64;

export interface CloudTrackDocument {
  _id?: ObjectId;
  title: string;
  bpm: number;
  keyMode: string;
  totalBars: number;
  trackCount: number;
  tags: string[];
  schemaVersion: number;
  latestVersion?: number;
  versionCount?: number;
  project: SerializedProject;
  createdAt: Date;
  updatedAt: Date;
}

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

export interface CloudTrackVersionDocument {
  _id?: ObjectId;
  trackId: ObjectId;
  version: number;
  note: string;
  bpm: number;
  keyMode: string;
  totalBars: number;
  trackCount: number;
  project: SerializedProject;
  createdAt: Date;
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

export interface ValidatedTrackInput {
  title: string;
  tags: string[];
  note: string;
  project: SerializedProject;
  bpm: number;
  keyMode: string;
  totalBars: number;
  trackCount: number;
}

export function isValidObjectIdHex(value: string): boolean {
  return /^[0-9a-fA-F]{24}$/.test(value);
}

export function sanitizeVersionNote(raw: unknown, fallback = ''): string {
  if (typeof raw !== 'string') return fallback;
  return raw.trim().slice(0, MAX_NOTE_LENGTH) || fallback;
}

export function sanitizeTags(raw: unknown): string[] {
  if (!Array.isArray(raw)) return [];
  const seen = new Set<string>();
  const out: string[] = [];
  for (const item of raw) {
    if (typeof item !== 'string') continue;
    const clean = item.trim().slice(0, MAX_TAG_LENGTH);
    if (!clean) continue;
    const lower = clean.toLowerCase();
    if (seen.has(lower)) continue;
    seen.add(lower);
    out.push(clean);
    if (out.length >= MAX_TAGS) break;
  }
  return out;
}

export function escapeRegex(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

export function validateProjectPayload(rawProject: unknown): SerializedProject {
  if (!rawProject || typeof rawProject !== 'object') {
    throw new Error('Missing project payload.');
  }
  const p = rawProject as Partial<SerializedProject>;
  if (!Array.isArray(p.chords) || p.chords.length < 1 || p.chords.length > MAX_BARS_ALLOWED * 4) {
    throw new Error(`Project must include between 1 and ${MAX_BARS_ALLOWED} bars of chords.`);
  }
  if (
    !p.tracks ||
    typeof p.tracks !== 'object' ||
    !Array.isArray(p.tracks.melody) ||
    !Array.isArray(p.tracks.harmony) ||
    !Array.isArray(p.tracks.bass) ||
    !Array.isArray(p.tracks.rhythm)
  ) {
    throw new Error('Project is missing one or more required tracks (melody, harmony, bass, rhythm).');
  }

  const maxBar = Math.max(0, ...p.chords.map((c) => (typeof c?.bar === 'number' ? c.bar : 0))) + 1;
  const totalBars = Math.max(1, Math.min(MAX_BARS_ALLOWED, typeof p.totalBars === 'number' ? Math.round(p.totalBars) : maxBar));

  return {
    ...p,
    version: typeof p.version === 'number' ? p.version : 3,
    bpm: typeof p.bpm === 'number' ? Math.max(40, Math.min(240, p.bpm)) : 108,
    keyMode: typeof p.keyMode === 'string' && p.keyMode.trim() ? p.keyMode.trim() : 'C Major',
    swing: typeof p.swing === 'number' ? Math.max(0, Math.min(60, p.swing)) : 12,
    sidechainDepth: typeof p.sidechainDepth === 'number' ? Math.max(0, Math.min(100, p.sidechainDepth)) : 35,
    totalBars,
    chords: p.chords,
    tracks: p.tracks,
  };
}

export function validateTrackInput(body: unknown, fallbackTitle?: string): ValidatedTrackInput {
  if (!body || typeof body !== 'object') {
    throw new Error('Request body must be a JSON object.');
  }
  const rec = body as Record<string, unknown>;
  const project = validateProjectPayload(rec.project);

  const rawTitle =
    typeof rec.title === 'string' && rec.title.trim()
      ? rec.title
      : typeof project.metadata?.title === 'string' && project.metadata.title.trim()
        ? project.metadata.title
        : fallbackTitle || 'Untitled Composition';

  const title = rawTitle.trim().slice(0, MAX_TITLE_LENGTH) || 'Untitled Composition';
  const tags = sanitizeTags(rec.tags);
  const note = sanitizeVersionNote(rec.note);
  const extraCount = Array.isArray(project.extraTracks) ? project.extraTracks.length : 0;

  project.metadata = {
    title,
    subtitle: project.metadata?.subtitle ?? '',
    composer: project.metadata?.composer ?? '',
    copyright: project.metadata?.copyright ?? '',
  };

  return {
    title,
    tags,
    note,
    project,
    bpm: Math.round(project.bpm),
    keyMode: project.keyMode,
    totalBars: project.totalBars ?? project.chords.length,
    trackCount: 4 + extraCount,
  };
}

export function toTrackSummary(doc: CloudTrackDocument & { _id: ObjectId }): CloudTrackSummary {
  return {
    id: doc._id.toHexString(),
    title: doc.title,
    bpm: doc.bpm,
    keyMode: doc.keyMode,
    totalBars: doc.totalBars,
    trackCount: doc.trackCount,
    tags: Array.isArray(doc.tags) ? doc.tags : [],
    latestVersion: typeof doc.latestVersion === 'number' && doc.latestVersion >= 1 ? doc.latestVersion : 1,
    versionCount: typeof doc.versionCount === 'number' && doc.versionCount >= 1 ? doc.versionCount : 1,
    createdAt: doc.createdAt instanceof Date ? doc.createdAt.toISOString() : String(doc.createdAt),
    updatedAt: doc.updatedAt instanceof Date ? doc.updatedAt.toISOString() : String(doc.updatedAt),
  };
}

export function toVersionSummary(doc: CloudTrackVersionDocument & { _id: ObjectId }): CloudTrackVersionSummary {
  return {
    id: doc._id.toHexString(),
    trackId: doc.trackId.toHexString(),
    version: doc.version,
    note: doc.note || '',
    bpm: doc.bpm,
    keyMode: doc.keyMode,
    totalBars: doc.totalBars,
    trackCount: doc.trackCount,
    createdAt: doc.createdAt instanceof Date ? doc.createdAt.toISOString() : String(doc.createdAt),
  };
}
