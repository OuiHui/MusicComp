import { ObjectId } from 'mongodb';
import { extractTrackIdFromRequest, handleApiError, jsonResponse, optionsResponse, readJsonBody } from '../../_lib/http.ts';
import { getTrackVersionsCollection, getTracksCollection } from '../../_lib/mongodb.ts';
import {
  MAX_TITLE_LENGTH,
  isValidObjectIdHex,
  sanitizeVersionNote,
  toTrackSummary,
  toVersionSummary,
  type CloudTrackDocument,
  type CloudTrackVersionDocument,
} from '../../_lib/trackValidation.ts';

export async function OPTIONS(request: Request): Promise<Response> {
  return optionsResponse(request);
}

export async function GET(request: Request): Promise<Response> {
  const rawTrackId = extractTrackIdFromRequest(request);
  if (!isValidObjectIdHex(rawTrackId)) {
    return jsonResponse(request, { error: 'Invalid track ID.' }, 400);
  }
  const trackId = new ObjectId(rawTrackId);

  try {
    const tracks = await getTracksCollection();
    const parent = await tracks.findOne({ _id: trackId });
    if (!parent || !parent._id) {
      return jsonResponse(request, { error: 'Track not found.' }, 404);
    }

    const versionsCol = await getTrackVersionsCollection();
    let docs = await versionsCol
      .find({ trackId }, { projection: { project: 0 } })
      .sort({ version: -1 })
      .limit(100)
      .toArray();

    // Ensure legacy tracks saved before version history show their current state as v1
    if (docs.length === 0 && parent.project) {
      const legacyDoc: CloudTrackVersionDocument = {
        trackId,
        version: 1,
        note: 'Initial save',
        bpm: parent.bpm,
        keyMode: parent.keyMode,
        totalBars: parent.totalBars,
        trackCount: parent.trackCount,
        project: parent.project,
        createdAt: parent.updatedAt instanceof Date ? parent.updatedAt : new Date(),
      };
      const inserted = await versionsCol.insertOne(legacyDoc);
      docs = [{ ...legacyDoc, _id: inserted.insertedId }];
    }

    return jsonResponse(request, {
      track: toTrackSummary({ ...parent, _id: parent._id }),
      versions: docs.map((d) => toVersionSummary(d as CloudTrackVersionDocument & { _id: ObjectId })),
    });
  } catch (err) {
    return handleApiError(request, err);
  }
}

export async function POST(request: Request): Promise<Response> {
  const rawTrackId = extractTrackIdFromRequest(request);
  if (!isValidObjectIdHex(rawTrackId)) {
    return jsonResponse(request, { error: 'Invalid track ID.' }, 400);
  }
  const trackId = new ObjectId(rawTrackId);

  let body: Record<string, unknown>;
  try {
    const raw = await readJsonBody(request);
    if (!raw || typeof raw !== 'object') throw new Error('Request body must be a JSON object.');
    body = raw as Record<string, unknown>;
  } catch (err) {
    return jsonResponse(request, { error: err instanceof Error ? err.message : 'Invalid request body.' }, 400);
  }

  const rawVersionId = typeof body.versionId === 'string' ? body.versionId.trim() : '';
  const action = body.action === 'copy' ? 'copy' : 'restore';
  if (!isValidObjectIdHex(rawVersionId)) {
    return jsonResponse(request, { error: 'Invalid version ID.' }, 400);
  }
  const versionId = new ObjectId(rawVersionId);

  try {
    const tracks = await getTracksCollection();
    const versionsCol = await getTrackVersionsCollection();

    const parent = await tracks.findOne({ _id: trackId }, { projection: { project: 0 } });
    if (!parent || !parent._id) {
      return jsonResponse(request, { error: 'Track not found.' }, 404);
    }

    const versionDoc = await versionsCol.findOne({ _id: versionId, trackId });
    if (!versionDoc) {
      return jsonResponse(request, { error: 'Version not found.' }, 404);
    }

    const now = new Date();

    if (action === 'copy') {
      const requestedTitle = typeof body.title === 'string' ? body.title.trim() : '';
      const copyTitle = (requestedTitle || `${parent.title} (v${versionDoc.version} Copy)`).slice(0, MAX_TITLE_LENGTH);
      const copyProject = {
        ...versionDoc.project,
        metadata: {
          title: copyTitle,
          subtitle: versionDoc.project.metadata?.subtitle ?? '',
          composer: versionDoc.project.metadata?.composer ?? '',
          copyright: versionDoc.project.metadata?.copyright ?? '',
        },
      };
      const newDoc: CloudTrackDocument = {
        title: copyTitle,
        bpm: versionDoc.bpm,
        keyMode: versionDoc.keyMode,
        totalBars: versionDoc.totalBars,
        trackCount: versionDoc.trackCount,
        tags: Array.isArray(parent.tags) ? parent.tags : [],
        schemaVersion: 1,
        latestVersion: 1,
        versionCount: 1,
        project: copyProject,
        createdAt: now,
        updatedAt: now,
      };
      const inserted = await tracks.insertOne(newDoc);
      await versionsCol.insertOne({
        trackId: inserted.insertedId,
        version: 1,
        note: `Copied from "${parent.title}" v${versionDoc.version}`,
        bpm: versionDoc.bpm,
        keyMode: versionDoc.keyMode,
        totalBars: versionDoc.totalBars,
        trackCount: versionDoc.trackCount,
        project: copyProject,
        createdAt: now,
      });
      return jsonResponse(
        request,
        {
          action: 'copy',
          track: toTrackSummary({ ...newDoc, _id: inserted.insertedId }),
          project: copyProject,
        },
        201
      );
    }

    // Non-destructive restore: appends a new version so current work is never lost
    const existingCount = await versionsCol.countDocuments({ trackId });
    const nextVersion = Math.max(typeof parent.latestVersion === 'number' ? parent.latestVersion : 1, existingCount) + 1;
    const restoredNote = sanitizeVersionNote(body.note, `Restored from v${versionDoc.version}`);

    await versionsCol.insertOne({
      trackId,
      version: nextVersion,
      note: restoredNote,
      bpm: versionDoc.bpm,
      keyMode: versionDoc.keyMode,
      totalBars: versionDoc.totalBars,
      trackCount: versionDoc.trackCount,
      project: versionDoc.project,
      createdAt: now,
    });

    const updated = await tracks.findOneAndUpdate(
      { _id: trackId },
      {
        $set: {
          bpm: versionDoc.bpm,
          keyMode: versionDoc.keyMode,
          totalBars: versionDoc.totalBars,
          trackCount: versionDoc.trackCount,
          latestVersion: nextVersion,
          versionCount: existingCount + 1,
          project: versionDoc.project,
          updatedAt: now,
        },
      },
      { returnDocument: 'after', projection: { project: 0 } }
    );

    if (!updated || !updated._id) {
      return jsonResponse(request, { error: 'Track not found.' }, 404);
    }

    return jsonResponse(request, {
      action: 'restore',
      track: toTrackSummary({ ...updated, _id: updated._id }),
      project: versionDoc.project,
      restoredFromVersion: versionDoc.version,
    });
  } catch (err) {
    return handleApiError(request, err);
  }
}
