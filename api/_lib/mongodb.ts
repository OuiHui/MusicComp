import { MongoClient, type Collection, type Db } from 'mongodb';
import type { CloudTrackDocument } from './trackValidation.ts';

export class MongoConfigError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'MongoConfigError';
  }
}

const DEFAULT_DB_NAME = 'cadencelab';
const TRACKS_COLLECTION = 'tracks';

interface GlobalMongoCache {
  clientPromise?: Promise<MongoClient>;
  indexEnsured?: boolean;
}

const globalCache = globalThis as typeof globalThis & { __cadencelabMongo?: GlobalMongoCache };
if (!globalCache.__cadencelabMongo) {
  globalCache.__cadencelabMongo = {};
}

function getMongoUri(): string {
  const uri = process.env.MONGODB_URI?.trim();
  if (!uri) {
    throw new MongoConfigError(
      'MongoDB is not configured. Set MONGODB_URI in .env.local (local dev) or in your Vercel project environment variables.'
    );
  }
  return uri;
}

function getDbName(): string {
  return process.env.MONGODB_DB_NAME?.trim() || DEFAULT_DB_NAME;
}

/**
 * Returns a cached MongoClient shared across warm serverless invocations.
 * Pool parameters are tuned for Vercel Functions (Fluid Compute) talking to MongoDB Atlas:
 * - maxPoolSize: 5     — keeps per-instance connections low so Atlas M0/M10 limits aren't exhausted under bursts
 * - minPoolSize: 0     — avoids holding idle sockets when no requests are active
 * - maxIdleTimeMS: 30s — releases unused connections promptly between invocations
 * - serverSelectionTimeoutMS: 5s — fails fast on unreachable clusters or IP allowlist issues
 * - connectTimeoutMS: 10s        — enough headroom for DNS SRV + TLS handshake
 * - socketTimeoutMS: 30s         — prevents stalled operations from holding a function open
 */
export async function getMongoClient(): Promise<MongoClient> {
  const cache = globalCache.__cadencelabMongo!;
  if (!cache.clientPromise) {
    const uri = getMongoUri();
    const client = new MongoClient(uri, {
      maxPoolSize: 5,
      minPoolSize: 0,
      maxIdleTimeMS: 30_000,
      serverSelectionTimeoutMS: 5_000,
      connectTimeoutMS: 10_000,
      socketTimeoutMS: 30_000,
    });
    cache.clientPromise = client.connect().catch((err) => {
      // Clear failed promise so subsequent requests can retry cleanly
      cache.clientPromise = undefined;
      throw err;
    });
  }
  return cache.clientPromise;
}

export async function getDb(): Promise<Db> {
  const client = await getMongoClient();
  return client.db(getDbName());
}

export async function getTracksCollection(): Promise<Collection<CloudTrackDocument>> {
  const db = await getDb();
  const collection = db.collection<CloudTrackDocument>(TRACKS_COLLECTION);
  const cache = globalCache.__cadencelabMongo!;
  if (!cache.indexEnsured) {
    // Primary access pattern: list tracks sorted by most recently updated
    await collection.createIndex({ updatedAt: -1 }, { name: 'idx_updatedAt_desc' });
    cache.indexEnsured = true;
  }
  return collection;
}

process.once('SIGTERM', () => {
  const promise = globalCache.__cadencelabMongo?.clientPromise;
  globalCache.__cadencelabMongo = {};
  if (promise) {
    promise.then((c) => c.close()).catch(() => {});
  }
});
