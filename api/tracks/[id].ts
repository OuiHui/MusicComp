import { ObjectId } from 'mongodb';
import { extractTrackIdFromRequest, handleApiError, jsonResponse, optionsResponse, readJsonBody } from '../_lib/http.ts';
import { getTrackVersionsCollection, getTracksCollection } from '../_lib/mongodb.ts';
import {
  MAX_TITLE_LENGTH,
  isValidObjectIdHex,
  sanitizeTags,
  toTrackSummary,
  validateTrackInput,
} from '../_lib/trackValidation.ts';

function parseObjectId(request: Request): ObjectId | Response {
  const rawId = extractTrackIdFromRequest(request);
  if (!isValidObjectIdHex(rawId)) {
    return jsonResponse(request, { error: 'Invalid track ID.' }, 400);
  }
  return new ObjectId(rawId);
}

export async function OPTIONS(request: Request): Promise<Response> {
  return optionsResponse(request);
}

export async function GET(request: Request): Promise<Response> {
  const idOrRes = parseObjectId(request);
  if (idOrRes instanceof Response) return idOrRes;

  try {
    const collection = await getTracksCollection();
    const doc = await collection.findOne({ _id: idOrRes });
    if (!doc || !doc._id) {
      return jsonResponse(request, { error: 'Track not found.' }, 404);
    }
    return jsonResponse(request, {
      track: toTrackSummary({ ...doc, _id: doc._id }),
      project: doc.project,
    });
  } catch (err) {
    return handleApiError(request, err);
  }
}

export async function PUT(request: Request): Promise<Response> {
  const idOrRes = parseObjectId(request);
  if (idOrRes instanceof Response) return idOrRes;

  let validated;
  try {
    const body = await readJsonBody(request);
    validated = validateTrackInput(body);
  } catch (err) {
    if (err instanceof Error && err.name === 'PayloadTooLargeError') {
      return handleApiError(request, err);
    }
    return jsonResponse(request, { error: err instanceof Error ? err.message : 'Invalid track payload.' }, 400);
  }

  try {
    const now = new Date();
    const collection = await getTracksCollection();
    const versions = await getTrackVersionsCollection();

    // Determine next version number cleanly (handles legacy docs without latestVersion/versionCount)
    const existing = await collection.findOne(
      { _id: idOrRes },
      { projection: { latestVersion: 1, versionCount: 1, project: 1, bpm: 1, keyMode: 1, totalBars: 1, trackCount: 1, createdAt: 1 } }
    );
    if (!existing) {
      return jsonResponse(request, { error: 'Track not found.' }, 404);
    }

    const existingVerCount = await versions.countDocuments({ trackId: idOrRes });
    // Backfill legacy v1 snapshot once if this track was created before version history existed
    if (existingVerCount === 0 && existing.project) {
      await versions.insertOne({
        trackId: idOrRes,
        version: 1,
        note: 'Initial save (before edit)',
        bpm: existing.bpm,
        keyMode: existing.keyMode,
        totalBars: existing.totalBars,
        trackCount: existing.trackCount,
        project: existing.project,
        createdAt: existing.createdAt instanceof Date ? existing.createdAt : now,
      });
    }

    const prevLatest = Math.max(
      typeof existing.latestVersion === 'number' ? existing.latestVersion : 1,
      existingVerCount > 0 ? existingVerCount : 1
    );
    const nextVersion = prevLatest + 1;
    const nextCount = (existingVerCount > 0 ? existingVerCount : 1) + 1;

    await versions.insertOne({
      trackId: idOrRes,
      version: nextVersion,
      note: validated.note,
      bpm: validated.bpm,
      keyMode: validated.keyMode,
      totalBars: validated.totalBars,
      trackCount: validated.trackCount,
      project: validated.project,
      createdAt: now,
    });

    const updated = await collection.findOneAndUpdate(
      { _id: idOrRes },
      {
        $set: {
          title: validated.title,
          bpm: validated.bpm,
          keyMode: validated.keyMode,
          totalBars: validated.totalBars,
          trackCount: validated.trackCount,
          tags: validated.tags,
          latestVersion: nextVersion,
          versionCount: nextCount,
          project: validated.project,
          updatedAt: now,
        },
      },
      { returnDocument: 'after', projection: { project: 0 } }
    );
    if (!updated || !updated._id) {
      return jsonResponse(request, { error: 'Track not found.' }, 404);
    }
    return jsonResponse(request, {
      id: updated._id.toHexString(),
      track: toTrackSummary({ ...updated, _id: updated._id }),
      version: nextVersion,
    });
  } catch (err) {
    return handleApiError(request, err);
  }
}

export async function PATCH(request: Request): Promise<Response> {
  const idOrRes = parseObjectId(request);
  if (idOrRes instanceof Response) return idOrRes;

  let body: Record<string, unknown>;
  try {
    const raw = await readJsonBody(request);
    if (!raw || typeof raw !== 'object') throw new Error('Request body must be a JSON object.');
    body = raw as Record<string, unknown>;
  } catch (err) {
    return jsonResponse(request, { error: err instanceof Error ? err.message : 'Invalid request body.' }, 400);
  }

  const updates: Record<string, unknown> = {};
  if (typeof body.title === 'string') {
    const title = body.title.trim().slice(0, MAX_TITLE_LENGTH);
    if (!title) return jsonResponse(request, { error: 'Title cannot be empty.' }, 400);
    updates.title = title;
    updates['project.metadata.title'] = title;
  }
  if (Array.isArray(body.tags)) {
    updates.tags = sanitizeTags(body.tags);
  }
  if (Object.keys(updates).length === 0) {
    return jsonResponse(request, { error: 'Provide title or tags to update.' }, 400);
  }
  updates.updatedAt = new Date();

  try {
    const collection = await getTracksCollection();
    const updated = await collection.findOneAndUpdate(
      { _id: idOrRes },
      { $set: updates },
      { returnDocument: 'after', projection: { project: 0 } }
    );
    if (!updated || !updated._id) {
      return jsonResponse(request, { error: 'Track not found.' }, 404);
    }
    return jsonResponse(request, {
      id: updated._id.toHexString(),
      track: toTrackSummary({ ...updated, _id: updated._id }),
    });
  } catch (err) {
    return handleApiError(request, err);
  }
}

export async function DELETE(request: Request): Promise<Response> {
  const idOrRes = parseObjectId(request);
  if (idOrRes instanceof Response) return idOrRes;

  try {
    const collection = await getTracksCollection();
    const res = await collection.deleteOne({ _id: idOrRes });
    if (res.deletedCount === 0) {
      return jsonResponse(request, { error: 'Track not found.' }, 404);
    }
    // Remove all stored version snapshots for the deleted track
    const versions = await getTrackVersionsCollection();
    await versions.deleteMany({ trackId: idOrRes });
    return jsonResponse(request, { deleted: true, id: idOrRes.toHexString() });
  } catch (err) {
    return handleApiError(request, err);
  }
}
