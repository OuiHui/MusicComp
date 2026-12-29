import { ObjectId } from 'mongodb';
import { describe, expect, it } from 'vitest';
import { extractTrackIdFromRequest, extractVersionParamsFromRequest } from '../api/_lib/http.ts';
import {
  escapeRegex,
  isValidObjectIdHex,
  sanitizeTags,
  sanitizeVersionNote,
  toTrackSummary,
  toVersionSummary,
  validateTrackInput,
} from '../api/_lib/trackValidation.ts';
import { GET as listTracksHandler } from '../api/tracks.ts';
import {
  formatRelativeTime,
  isCloudTrackDirty,
  parseTagsInput,
  setActiveCloudTrack,
  setCloudBaselineSnapshot,
  syncCloudTrackDirty,
} from '../src/core/cloudTracks.ts';
import { addExtraTrack, createInitialState, loadBlueprintIntoState, serializeState } from '../src/core/state.ts';

describe('MongoDB Cloud Track Validation & Helpers', () => {
  it('validates 24-char hex MongoDB ObjectIds accurately', () => {
    expect(isValidObjectIdHex('507f1f77bcf86cd799439011')).toBe(true);
    expect(isValidObjectIdHex('not-an-id')).toBe(false);
    expect(isValidObjectIdHex('507f1f77bcf86cd79943901')).toBe(false);
    expect(isValidObjectIdHex('507f1f77bcf86cd79943901z')).toBe(false);
  });

  it('sanitizes and deduplicates tags with max count limit', () => {
    expect(sanitizeTags(['  Lo-Fi ', 'lo-fi', '', 'Waltz', 'ambient'])).toEqual(['Lo-Fi', 'Waltz', 'ambient']);
    expect(parseTagsInput('synth, Synth, chill, , jazz')).toEqual(['synth', 'chill', 'jazz']);
    const many = Array.from({ length: 15 }, (_, i) => `tag-${i}`);
    expect(sanitizeTags(many)).toHaveLength(10);
  });

  it('sanitizes version notes and enforces max length', () => {
    expect(sanitizeVersionNote('  Added bridge melody  ')).toBe('Added bridge melody');
    expect(sanitizeVersionNote('   ', 'Initial save')).toBe('Initial save');
    expect(sanitizeVersionNote('x'.repeat(250)).length).toBe(160);
  });

  it('escapes regex metacharacters for safe search queries', () => {
    expect(escapeRegex('C# (m7) + [9]?')).toBe('C# \\(m7\\) \\+ \\[9\\]\\?');
  });

  it('validates a full CadenceLab project and computes denormalized summary fields', () => {
    const s = createInitialState();
    loadBlueprintIntoState('bright', false, s);
    addExtraTrack('violin', 'STRINGS', s);
    const project = JSON.parse(serializeState(s));

    const validated = validateTrackInput({
      title: '  Moonlight Sketch  ',
      tags: ['Ambient', 'ambient', 'piano'],
      note: '  Added strings layer  ',
      project,
    });

    expect(validated.title).toBe('Moonlight Sketch');
    expect(validated.note).toBe('Added strings layer');
    expect(validated.project.metadata?.title).toBe('Moonlight Sketch');
    expect(validated.bpm).toBe(s.bpm);
    expect(validated.keyMode).toBe(s.keyMode);
    expect(validated.totalBars).toBe(4);
    expect(validated.trackCount).toBe(5);
    expect(validated.tags).toEqual(['Ambient', 'piano']);

    const oid = new ObjectId();
    const vid = new ObjectId();
    const now = new Date('2026-12-28T12:00:00Z');
    const summary = toTrackSummary({
      _id: oid,
      title: validated.title,
      bpm: validated.bpm,
      keyMode: validated.keyMode,
      totalBars: validated.totalBars,
      trackCount: validated.trackCount,
      tags: validated.tags,
      schemaVersion: 1,
      latestVersion: 3,
      versionCount: 3,
      project: validated.project,
      createdAt: now,
      updatedAt: now,
    });
    expect(summary.id).toBe(oid.toHexString());
    expect(summary.latestVersion).toBe(3);
    expect(summary.versionCount).toBe(3);
    expect(summary.createdAt).toBe('2026-12-28T12:00:00.000Z');

    // Legacy track docs without version counters default cleanly to v1
    const legacySummary = toTrackSummary({
      _id: oid,
      title: validated.title,
      bpm: validated.bpm,
      keyMode: validated.keyMode,
      totalBars: validated.totalBars,
      trackCount: validated.trackCount,
      tags: validated.tags,
      schemaVersion: 1,
      project: validated.project,
      createdAt: now,
      updatedAt: now,
    });
    expect(legacySummary.latestVersion).toBe(1);
    expect(legacySummary.versionCount).toBe(1);

    const verSummary = toVersionSummary({
      _id: vid,
      trackId: oid,
      version: 2,
      note: 'Chorus update',
      bpm: validated.bpm,
      keyMode: validated.keyMode,
      totalBars: validated.totalBars,
      trackCount: validated.trackCount,
      project: validated.project,
      createdAt: now,
    });
    expect(verSummary.id).toBe(vid.toHexString());
    expect(verSummary.trackId).toBe(oid.toHexString());
    expect(verSummary.version).toBe(2);
    expect(verSummary.note).toBe('Chorus update');
  });

  it('rejects malformed track payloads', () => {
    expect(() => validateTrackInput(null)).toThrow();
    expect(() => validateTrackInput({})).toThrow();
    expect(() => validateTrackInput({ project: { chords: [] } })).toThrow();
    expect(() => validateTrackInput({ project: { chords: [{ bar: 0 }], tracks: {} } })).toThrow();
  });

  it('extracts track and version IDs cleanly from flat and nested URLs', () => {
    const req1 = new Request('https://example.com/api/tracks/507f1f77bcf86cd799439011');
    expect(extractTrackIdFromRequest(req1)).toBe('507f1f77bcf86cd799439011');

    const req2 = new Request('https://example.com/api/tracks/item?id=507f1f77bcf86cd799439022');
    expect(extractTrackIdFromRequest(req2)).toBe('507f1f77bcf86cd799439022');

    const req3 = new Request('https://example.com/api/tracks/507f1f77bcf86cd799439011/versions');
    expect(extractTrackIdFromRequest(req3)).toBe('507f1f77bcf86cd799439011');

    const req4 = new Request(
      'https://example.com/api/tracks/507f1f77bcf86cd799439011/versions/507f1f77bcf86cd799439033'
    );
    expect(extractVersionParamsFromRequest(req4)).toEqual({
      trackId: '507f1f77bcf86cd799439011',
      versionId: '507f1f77bcf86cd799439033',
    });
  });

  it('formats relative timestamps concisely', () => {
    const now = Date.parse('2026-12-28T12:00:00Z');
    expect(formatRelativeTime('2026-12-28T11:59:40Z', now)).toBe('just now');
    expect(formatRelativeTime('2026-12-28T11:50:00Z', now)).toBe('10m ago');
    expect(formatRelativeTime('2026-12-28T09:00:00Z', now)).toBe('3h ago');
    expect(formatRelativeTime('2026-12-26T12:00:00Z', now)).toBe('2d ago');
  });

  it('returns 503 MONGO_NOT_CONFIGURED when MONGODB_URI is missing', async () => {
    const prev = process.env.MONGODB_URI;
    delete process.env.MONGODB_URI;
    try {
      const res = await listTracksHandler(new Request('https://example.com/api/tracks'));
      expect(res.status).toBe(503);
      const json = (await res.json()) as { code?: string; error?: string };
      expect(json.code).toBe('MONGO_NOT_CONFIGURED');
      expect(json.error).toContain('MONGODB_URI');
    } finally {
      if (prev !== undefined) process.env.MONGODB_URI = prev;
    }
  });

  it('tracks unsaved changes accurately against the saved snapshot and clears on undo or save', () => {
    const s = createInitialState();
    loadBlueprintIntoState('bright', false, s);
    const snap1 = serializeState(s);

    setActiveCloudTrack(
      { id: 'track-1', title: 'Test Song', tags: [], latestVersion: 2, updatedAt: '' },
      snap1
    );
    expect(isCloudTrackDirty()).toBe(false);

    // No-op re-render with identical state stays clean
    expect(syncCloudTrackDirty(serializeState(s))).toBe(false);
    expect(isCloudTrackDirty()).toBe(false);

    // Mutating state marks dirty
    const origBpm = s.bpm;
    s.bpm = origBpm + 8;
    expect(syncCloudTrackDirty(serializeState(s))).toBe(true);
    expect(isCloudTrackDirty()).toBe(true);

    // Reverting back to saved state clears dirty automatically
    s.bpm = origBpm;
    expect(syncCloudTrackDirty(serializeState(s))).toBe(false);
    expect(isCloudTrackDirty()).toBe(false);

    // Saving a new baseline clears dirty for the edited state
    s.bpm = origBpm + 12;
    expect(syncCloudTrackDirty(serializeState(s))).toBe(true);
    setCloudBaselineSnapshot(serializeState(s));
    expect(isCloudTrackDirty()).toBe(false);
  });
});
