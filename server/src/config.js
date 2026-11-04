import 'dotenv/config';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const isProd = process.env.NODE_ENV === 'production';

if (isProd && !process.env.JWT_SECRET) {
  throw new Error('JWT_SECRET must be set in production');
}

export const config = {
  isProd,
  port: Number(process.env.PORT || 4000),
  jwtSecret: process.env.JWT_SECRET || 'dev-only-secret-change-me',
  jwtTtl: process.env.JWT_TTL || '7d',
  // Used by n8n (or scripts/ingest-hn.js) to post news without a user login.
  ingestApiKey: process.env.INGEST_API_KEY || 'dev-ingest-key',
  databaseUrl: process.env.DATABASE_URL || '',
  databaseSsl: process.env.DATABASE_SSL === 'true',
  pgliteDir: path.join(root, 'data', 'pglite'),
  uploadDir: process.env.UPLOAD_DIR || path.join(root, 'uploads'),
  maxUploadBytes: 10 * 1024 * 1024,
  clientOrigin: (process.env.CLIENT_ORIGIN || 'http://localhost:5173').split(','),
  clientDist: path.resolve(root, '..', 'client', 'dist'),
  // Where people open Peer in the browser. OAuth redirects come back here.
  publicUrl: (process.env.PUBLIC_URL || (process.env.CLIENT_ORIGIN || 'http://localhost:5173').split(',')[0]).replace(/\/$/, ''),
  // Social sign-in. Each provider is on only when both its id and secret are set.
  oauth: Object.fromEntries(['linkedin', 'google', 'github'].map((name) => {
    const k = name.toUpperCase();
    return [name, {
      clientId: process.env[`${k}_CLIENT_ID`] || '',
      clientSecret: process.env[`${k}_CLIENT_SECRET`] || '',
      redirectUri: process.env[`${k}_REDIRECT_URI`] || '',
    }];
  })),
};
