import { ObjectId } from 'mongodb';
import { extractVersionParamsFromRequest, handleApiError, jsonResponse, optionsResponse } from '../../../_lib/http.ts';
import { getTrackVersionsCollection } from '../../../_lib/mongodb.ts';
import { isValidObjectIdHex, toVersionSummary } from '../../../_lib/trackValidation.ts';

export async function OPTIONS(request: Request): Promise<Response> {
  return optionsResponse(request);
}

export async function GET(request: Request): Promise<Response> {
  const { trackId, versionId } = extractVersionParamsFromRequest(request);
  if (!isValidObjectIdHex(trackId) || !isValidObjectIdHex(versionId)) {
    return jsonResponse(request, { error: 'Invalid track or version ID.' }, 400);
  }

  try {
    const versionsCol = await getTrackVersionsCollection();
    const doc = await versionsCol.findOne({ _id: new ObjectId(versionId), trackId: new ObjectId(trackId) });
    if (!doc || !doc._id) {
      return jsonResponse(request, { error: 'Version not found.' }, 404);
    }
    return jsonResponse(request, {
      version: toVersionSummary({ ...doc, _id: doc._id }),
      project: doc.project,
    });
  } catch (err) {
    return handleApiError(request, err);
  }
}
