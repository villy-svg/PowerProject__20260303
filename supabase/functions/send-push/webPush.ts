// webPush.ts
// Zero-dependency W3C Web Push (RFC 8291 aes128gcm + RFC 8292 VAPID ES256)
// implemented purely on Web Crypto (crypto.subtle) so it runs natively in
// Supabase Edge Functions (Deno 2) and Node/Vitest without polyfills.

const UTF8 = new TextEncoder();
const RECORD_SIZE_BYTES = 4096;
const VAPID_EXPIRY_SECONDS = 12 * 60 * 60; // 12h (Apple APNs Web Push max is 24h)

export function base64UrlEncode(bytes: Uint8Array): string {
  let binary = "";
  for (let i = 0; i < bytes.length; i += 1) {
    binary += String.fromCharCode(bytes[i]);
  }
  return btoa(binary).replace(/=/g, "").replace(/\+/g, "-").replace(/\//g, "_");
}

export function base64UrlDecode(str: string): Uint8Array {
  const normalized = str.trim().replace(/-/g, "+").replace(/_/g, "/");
  const pad = normalized.length % 4 === 0 ? "" : "=".repeat(4 - (normalized.length % 4));
  const binary = atob(normalized + pad);
  const out = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i += 1) {
    out[i] = binary.charCodeAt(i);
  }
  return out;
}

export function concatBytes(...arrays: Uint8Array[]): Uint8Array {
  const total = arrays.reduce((sum, arr) => sum + arr.length, 0);
  const out = new Uint8Array(total);
  let offset = 0;
  for (const arr of arrays) {
    out.set(arr, offset);
    offset += arr.length;
  }
  return out;
}

async function hmacSha256(keyBytes: Uint8Array, data: Uint8Array): Promise<Uint8Array> {
  const key = await crypto.subtle.importKey(
    "raw",
    keyBytes,
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign"]
  );
  const sig = await crypto.subtle.sign("HMAC", key, data);
  return new Uint8Array(sig);
}

/**
 * Builds the RFC 8292 VAPID Authorization header (`vapid t=<jwt>, k=<pub>`).
 * Expects uncompressed 65-byte P-256 publicKey and 32-byte raw privateKey (both base64url).
 */
export async function buildVapidAuthHeader({
  endpoint,
  subject,
  publicKey,
  privateKey,
  nowSec = Math.floor(Date.now() / 1000),
}: {
  endpoint: string;
  subject: string;
  publicKey: string;
  privateKey: string;
  nowSec?: number;
}): Promise<string> {
  const aud = new URL(endpoint).origin;
  const pubBytes = base64UrlDecode(publicKey);
  if (pubBytes.length !== 65 || pubBytes[0] !== 0x04) {
    throw new Error("Invalid VAPID_PUBLIC_KEY: expected 65-byte uncompressed P-256 key.");
  }

  const x = base64UrlEncode(pubBytes.slice(1, 33));
  const y = base64UrlEncode(pubBytes.slice(33, 65));
  const d = privateKey.trim().replace(/=+$/, "");

  const signingKey = await crypto.subtle.importKey(
    "jwk",
    { kty: "EC", crv: "P-256", x, y, d },
    { name: "ECDSA", namedCurve: "P-256" },
    false,
    ["sign"]
  );

  const headerB64 = base64UrlEncode(UTF8.encode(JSON.stringify({ typ: "JWT", alg: "ES256" })));
  const payloadB64 = base64UrlEncode(
    UTF8.encode(
      JSON.stringify({
        aud,
        exp: nowSec + VAPID_EXPIRY_SECONDS,
        sub: subject,
      })
    )
  );
  const signingInput = `${headerB64}.${payloadB64}`;

  // Web Crypto ECDSA produces 64-byte IEEE P1363 (r || s), matching JWS ES256 directly.
  const sigBuf = await crypto.subtle.sign(
    { name: "ECDSA", hash: "SHA-256" },
    signingKey,
    UTF8.encode(signingInput)
  );

  // Self-verify signature against publicKey so a mismatched VAPID_PRIVATE_KEY fails
  // loudly with an actionable error instead of an opaque 403 BadJwtToken from APNs.
  const verifyKey = await crypto.subtle.importKey(
    "raw",
    pubBytes,
    { name: "ECDSA", namedCurve: "P-256" },
    false,
    ["verify"]
  );
  const isPairValid = await crypto.subtle.verify(
    { name: "ECDSA", hash: "SHA-256" },
    verifyKey,
    sigBuf,
    UTF8.encode(signingInput)
  );
  if (!isPairValid) {
    throw new Error("VAPID key mismatch: VAPID_PRIVATE_KEY does not match VAPID_PUBLIC_KEY.");
  }

  const jwt = `${signingInput}.${base64UrlEncode(new Uint8Array(sigBuf))}`;
  return `vapid t=${jwt}, k=${publicKey.trim()}`;
}

/**
 * Encrypts a UTF-8 Web Push payload using RFC 8291 + RFC 8188 (`aes128gcm`).
 */
export async function encryptWebPushPayload({
  payloadText,
  p256dh,
  auth,
  salt,
}: {
  payloadText: string;
  p256dh: string;
  auth: string;
  salt?: Uint8Array;
}): Promise<Uint8Array> {
  const uaPublicBytes = base64UrlDecode(p256dh);
  const authSecretBytes = base64UrlDecode(auth);

  if (uaPublicBytes.length !== 65 || uaPublicBytes[0] !== 0x04) {
    throw new Error("Invalid subscription p256dh key.");
  }
  if (authSecretBytes.length !== 16) {
    throw new Error("Invalid subscription auth secret.");
  }

  const uaPublicKey = await crypto.subtle.importKey(
    "raw",
    uaPublicBytes,
    { name: "ECDH", namedCurve: "P-256" },
    false,
    []
  );

  const ephemeral = await crypto.subtle.generateKey(
    { name: "ECDH", namedCurve: "P-256" },
    true,
    ["deriveBits"]
  );
  const asPublicBytes = new Uint8Array(
    await crypto.subtle.exportKey("raw", ephemeral.publicKey)
  );

  const sharedSecret = new Uint8Array(
    await crypto.subtle.deriveBits(
      { name: "ECDH", public: uaPublicKey },
      ephemeral.privateKey,
      256
    )
  );

  // RFC 8291 §3.3 — IKM derivation
  const prkKey = await hmacSha256(authSecretBytes, sharedSecret);
  const keyInfo = concatBytes(
    UTF8.encode("WebPush: info\0"),
    uaPublicBytes,
    asPublicBytes,
    new Uint8Array([0x01])
  );
  const ikm = await hmacSha256(prkKey, keyInfo);

  // RFC 8188 §2.2-2.3 — Content Encryption Key (16B) & Nonce (12B)
  const usedSalt = salt ?? crypto.getRandomValues(new Uint8Array(16));
  const prk = await hmacSha256(usedSalt, ikm);
  const cek = (
    await hmacSha256(prk, concatBytes(UTF8.encode("Content-Encoding: aes128gcm\0"), new Uint8Array([0x01])))
  ).slice(0, 16);
  const nonce = (
    await hmacSha256(prk, concatBytes(UTF8.encode("Content-Encoding: nonce\0"), new Uint8Array([0x01])))
  ).slice(0, 12);

  const aesKey = await crypto.subtle.importKey(
    "raw",
    cek,
    { name: "AES-GCM" },
    false,
    ["encrypt"]
  );

  // RFC 8188 §2 — append 0x02 final-record padding delimiter
  const plaintext = concatBytes(UTF8.encode(payloadText), new Uint8Array([0x02]));
  const ciphertext = new Uint8Array(
    await crypto.subtle.encrypt(
      { name: "AES-GCM", iv: nonce, tagLength: 128 },
      aesKey,
      plaintext
    )
  );

  // RFC 8188 §2.1 — coding header: salt(16) || rs(4 BE) || idlen(1=65) || as_public(65)
  const rsBytes = new Uint8Array(4);
  new DataView(rsBytes.buffer).setUint32(0, RECORD_SIZE_BYTES, false);

  return concatBytes(
    usedSalt,
    rsBytes,
    new Uint8Array([asPublicBytes.length]),
    asPublicBytes,
    ciphertext
  );
}

export interface WebPushSubscriptionRecord {
  id: string;
  endpoint: string;
  p256dh: string;
  auth: string;
}

export interface VapidConfig {
  subject: string;
  publicKey: string;
  privateKey: string;
}

/**
 * Encrypts and delivers a single Web Push message to a browser/PWA push endpoint.
 */
export async function sendWebPush({
  subscription,
  payload,
  vapid,
  fetchImpl = fetch,
}: {
  subscription: WebPushSubscriptionRecord;
  payload: Record<string, unknown>;
  vapid: VapidConfig;
  fetchImpl?: typeof fetch;
}): Promise<{ ok: boolean; status: number; expired: boolean; errorText?: string }> {
  if (!subscription.endpoint || !subscription.endpoint.startsWith("https://")) {
    return { ok: false, status: 400, expired: true, errorText: "Invalid endpoint URL" };
  }

  const [authHeader, encryptedBody] = await Promise.all([
    buildVapidAuthHeader({
      endpoint: subscription.endpoint,
      subject: vapid.subject,
      publicKey: vapid.publicKey,
      privateKey: vapid.privateKey,
    }),
    encryptWebPushPayload({
      payloadText: JSON.stringify(payload),
      p256dh: subscription.p256dh,
      auth: subscription.auth,
    }),
  ]);

  const response = await fetchImpl(subscription.endpoint, {
    method: "POST",
    headers: {
      Authorization: authHeader,
      "Content-Encoding": "aes128gcm",
      "Content-Type": "application/octet-stream",
      TTL: "86400",
      Urgency: "high",
    },
    body: encryptedBody,
  });

  if (response.ok) {
    return { ok: true, status: response.status, expired: false };
  }

  const errorText = await response.text().catch(() => "");
  const isVapidMismatch =
    response.status === 400 && errorText.includes("VapidPkHashMismatch");
  const expired = response.status === 404 || response.status === 410 || isVapidMismatch;
  return { ok: false, status: response.status, expired, errorText };
}
