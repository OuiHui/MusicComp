import type { Filter, Sort } from 'mongodb';
import { handleApiError, jsonResponse, optionsResponse, readJsonBody } from './_lib/http.js';
import { getTrackVersionsCollection, getTracksCollection } from './_lib/mongodb.js';
import {
  escapeRegex,
  toTrackSummary,
  validateTrackInput,
  type CloudTrackDocument,
} from './_lib/trackValidation.js';

export async function OPTIONS(request: Request): Promise<Response> {
  return optionsResponse(request);
}

export async function GET(request: Request): Promise<Response> {
  try {
    const url = new URL(request.url);
    const q = (url.searchParams.get('q') ?? '').trim().slice(0, 80);
    const sortParam = url.searchParams.get('sort') ?? 'updated';

    const filter: Filter<CloudTrackDocument> = {};
    if (q) {
      const rx = { $regex: escapeRegex(q), $options: 'i' };
      filter.$or = [{ title: rx }, { keyMode: rx }, { tags: rx }];
    }

    let sort: Sort;
    switch (sortParam) {
      case 'created':
        sort = { createdAt: -1 };
        break;
      case 'title':
        sort = { title: 1 };
        break;
      case 'bpm':
        sort = { bpm: 1, updatedAt: -1 };
        break;
      default:
        sort = { updatedAt: -1 };
        break;
    }

    const collection = await getTracksCollection();
    // Exclude the full `project` payload on list queries to keep responses fast and small
    const docs = await collection
      .find(filter, { projection: { project: 0 } })
      .sort(sort)
      .limit(100)
      .toArray();

    return jsonResponse(request, {
      tracks: docs.map((doc) => toTrackSummary(doc as CloudTrackDocument & { _id: NonNullable<CloudTrackDocument['_id']> })),
    });
  } catch (err) {
    return handleApiError(request, err);
  }
}

export async function POST(request: Request): Promise<Response> {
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
    const doc: CloudTrackDocument = {
      title: validated.title,
      bpm: validated.bpm,
      keyMode: validated.keyMode,
      totalBars: validated.totalBars,
      trackCount: validated.trackCount,
      tags: validated.tags,
      schemaVersion: 1,
      latestVersion: 1,
      versionCount: 1,
      project: validated.project,
      createdAt: now,
      updatedAt: now,
    };

    const collection = await getTracksCollection();
    const result = await collection.insertOne(doc);
    const versions = await getTrackVersionsCollection();
    await versions.insertOne({
      trackId: result.insertedId,
      version: 1,
      note: validated.note || 'Initial save',
      bpm: validated.bpm,
      keyMode: validated.keyMode,
      totalBars: validated.totalBars,
      trackCount: validated.trackCount,
      project: validated.project,
      createdAt: now,
    });
    const summary = toTrackSummary({ ...doc, _id: result.insertedId });

    return jsonResponse(request, { id: summary.id, track: summary }, 201);
  } catch (err) {
    return handleApiError(request, err);
  }
}
