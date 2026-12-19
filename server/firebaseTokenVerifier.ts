import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';

interface FirebaseAppletConfig {
  projectId: string;
  firestoreDatabaseId?: string;
}

export interface VerifiedFirebaseUser {
  uid: string;
  email: string;
  emailVerified: boolean;
  name?: string;
  isAdmin: boolean;
}

const BOOTSTRAPPED_ADMIN_EMAIL = 'huzaifahabib831@gmail.com';
const GOOGLE_CERTS_URL =
  'https://www.googleapis.com/robot/v1/metadata/x509/securetoken@system.gserviceaccount.com';

let cachedConfig: FirebaseAppletConfig | null = null;
let cachedCerts: { certs: Record<string, string>; expiresAt: number } | null = null;

function readFirebaseConfig(): FirebaseAppletConfig | null {
  if (cachedConfig) return cachedConfig;
  try {
    const configPath = path.resolve(process.cwd(), 'firebase-applet-config.json');
    if (!fs.existsSync(configPath)) return null;
    const raw = JSON.parse(fs.readFileSync(configPath, 'utf8')) as Partial<FirebaseAppletConfig>;
    if (typeof raw.projectId === 'string' && raw.projectId.trim()) {
      cachedConfig = {
        projectId: raw.projectId.trim(),
        firestoreDatabaseId: raw.firestoreDatabaseId?.trim() || '(default)',
      };
      return cachedConfig;
    }
  } catch {
    // ignore malformed config
  }
  return null;
}

async function getGooglePublicCerts(): Promise<Record<string, string>> {
  const now = Date.now();
  if (cachedCerts && now < cachedCerts.expiresAt) {
    return cachedCerts.certs;
  }

  const res = await fetch(GOOGLE_CERTS_URL, {
    signal: AbortSignal.timeout(10000),
  });
  if (!res.ok) {
    throw new Error(`Unable to fetch Firebase public keys (HTTP ${res.status}).`);
  }
  const certs = (await res.json()) as Record<string, string>;
  const cacheControl = res.headers.get('cache-control') || '';
  const maxAgeMatch = cacheControl.match(/max-age=(\d+)/i);
  const maxAgeSec = maxAgeMatch ? Math.max(60, Number(maxAgeMatch[1])) : 3600;
  cachedCerts = {
    certs,
    expiresAt: now + maxAgeSec * 1000,
  };
  return certs;
}

function decodeBase64UrlJson<T>(segment: string): T | null {
  try {
    const decoded = Buffer.from(segment, 'base64url').toString('utf8');
    return JSON.parse(decoded) as T;
  } catch {
    return null;
  }
}

async function checkFirestoreAdminDoc(
  config: FirebaseAppletConfig,
  uid: string,
  idToken: string
): Promise<boolean> {
  const dbId = encodeURIComponent(config.firestoreDatabaseId || '(default)');
  const url = `https://firestore.googleapis.com/v1/projects/${encodeURIComponent(
    config.projectId
  )}/databases/${dbId}/documents/admins/${encodeURIComponent(uid)}`;
  try {
    const res = await fetch(url, {
      method: 'GET',
      headers: {
        Authorization: `Bearer ${idToken}`,
      },
      signal: AbortSignal.timeout(8000),
    });
    return res.ok;
  } catch {
    return false;
  }
}

/**
 * Verifies a Firebase Auth ID token using Google's official public X.509 certificates
 * (RS256) with zero IAM or service-account dependency.
 */
export async function verifyFirebaseIdToken(
  idToken: string
): Promise<VerifiedFirebaseUser | null> {
  const config = readFirebaseConfig();
  if (!config) return null;

  const parts = String(idToken || '').trim().split('.');
  if (parts.length !== 3) return null;
  const [headerB64, payloadB64, signatureB64] = parts;

  const header = decodeBase64UrlJson<{ alg?: string; kid?: string }>(headerB64);
  const payload = decodeBase64UrlJson<{
    aud?: string;
    iss?: string;
    sub?: string;
    exp?: number;
    iat?: number;
    auth_time?: number;
    email?: string;
    email_verified?: boolean;
    name?: string;
  }>(payloadB64);

  if (!header || !payload) return null;
  if (header.alg !== 'RS256' || !header.kid) return null;

  const nowSec = Math.floor(Date.now() / 1000);
  if (payload.aud !== config.projectId) return null;
  if (payload.iss !== `https://securetoken.google.com/${config.projectId}`) return null;
  if (!payload.sub || typeof payload.sub !== 'string' || payload.sub.length > 128) return null;
  if (typeof payload.exp !== 'number' || payload.exp <= nowSec) return null;
  if (typeof payload.iat !== 'number' || payload.iat > nowSec + 300) return null;

  const certs = await getGooglePublicCerts();
  const certPem = certs[header.kid];
  if (!certPem) return null;

  const verifier = crypto.createVerify('RSA-SHA256');
  verifier.update(`${headerB64}.${payloadB64}`);
  verifier.end();

  let signatureBuf: Buffer;
  try {
    signatureBuf = Buffer.from(signatureB64, 'base64url');
  } catch {
    return null;
  }

  const validSig = verifier.verify(certPem, signatureBuf);
  if (!validSig) return null;

  const email = typeof payload.email === 'string' ? payload.email.toLowerCase().trim() : '';
  const emailVerified = payload.email_verified === true;
  const isBootstrapped = emailVerified && email === BOOTSTRAPPED_ADMIN_EMAIL;
  const isAdmin =
    isBootstrapped ||
    (emailVerified && (await checkFirestoreAdminDoc(config, payload.sub, idToken)));

  return {
    uid: payload.sub,
    email,
    emailVerified,
    name: typeof payload.name === 'string' ? payload.name : undefined,
    isAdmin,
  };
}

export async function verifyFirebaseAdminRequest(
  authorizationHeader?: string
): Promise<
  | { ok: true; user: VerifiedFirebaseUser }
  | { ok: false; status: number; error: string }
> {
  const header = String(authorizationHeader || '').trim();
  if (!header.toLowerCase().startsWith('bearer ')) {
    return {
      ok: false,
      status: 401,
      error: 'Missing Bearer authentication token.',
    };
  }
  const token = header.slice(7).trim();
  if (!token) {
    return {
      ok: false,
      status: 401,
      error: 'Empty Bearer authentication token.',
    };
  }

  try {
    const verified = await verifyFirebaseIdToken(token);
    if (!verified) {
      return {
        ok: false,
        status: 401,
        error: 'Invalid or expired Firebase ID token.',
      };
    }
    if (!verified.emailVerified) {
      return {
        ok: false,
        status: 403,
        error: 'Email verification is required for administrator actions.',
      };
    }
    if (!verified.isAdmin) {
      return {
        ok: false,
        status: 403,
        error: 'Administrator privileges are required.',
      };
    }
    return { ok: true, user: verified };
  } catch (err) {
    return {
      ok: false,
      status: 401,
      error: err instanceof Error ? err.message : 'Unable to verify Firebase token.',
    };
  }
}

