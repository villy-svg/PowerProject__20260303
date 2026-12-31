import { describe, it, expect, vi } from 'vitest';
import {
  base64UrlEncode,
  base64UrlDecode,
  concatBytes,
  buildVapidAuthHeader,
  encryptWebPushPayload,
  sendWebPush,
} from './webPush.ts';

const UTF8 = new TextEncoder();

async function hmacSha256(keyBytes, data) {
  const key = await crypto.subtle.importKey(
    'raw',
    keyBytes,
    { name: 'HMAC', hash: 'SHA-256' },
    false,
    ['sign']
  );
  return new Uint8Array(await crypto.subtle.sign('HMAC', key, data));
}

async function generateVapidPair() {
  const kp = await crypto.subtle.generateKey(
    { name: 'ECDSA', namedCurve: 'P-256' },
    true,
    ['sign', 'verify']
  );
  const rawPub = new Uint8Array(await crypto.subtle.exportKey('raw', kp.publicKey));
  const jwkPriv = await crypto.subtle.exportKey('jwk', kp.privateKey);
  return {
    publicKey: base64UrlEncode(rawPub),
    privateKey: jwkPriv.d,
    verifyKey: kp.publicKey,
  };
}

async function generateSubscriberKeys() {
  const kp = await crypto.subtle.generateKey(
    { name: 'ECDH', namedCurve: 'P-256' },
    true,
    ['deriveBits']
  );
  const rawPub = new Uint8Array(await crypto.subtle.exportKey('raw', kp.publicKey));
  const auth = crypto.getRandomValues(new Uint8Array(16));
  return {
    p256dh: base64UrlEncode(rawPub),
    auth: base64UrlEncode(auth),
    uaPublicBytes: rawPub,
    uaPrivateKey: kp.privateKey,
    authBytes: auth,
  };
}

describe('send-push/webPush (RFC 8291 aes128gcm & RFC 8292 VAPID)', () => {
  it('signs a valid RFC 8292 ES256 VAPID Authorization header verifiable with the public key', async () => {
    const vapid = await generateVapidPair();
    const header = await buildVapidAuthHeader({
      endpoint: 'https://web.push.apple.com/QBg12345',
      subject: 'mailto:ops@powerpod.in',
      publicKey: vapid.publicKey,
      privateKey: vapid.privateKey,
      nowSec: 1700000000,
    });

    expect(header.startsWith('vapid t=')).toBe(true);
    expect(header).toContain(`, k=${vapid.publicKey}`);

    const jwt = header.slice('vapid t='.length, header.indexOf(', k='));
    const [hB64, pB64, sigB64] = jwt.split('.');
    const parsedHeader = JSON.parse(new TextDecoder().decode(base64UrlDecode(hB64)));
    const parsedPayload = JSON.parse(new TextDecoder().decode(base64UrlDecode(pB64)));

    expect(parsedHeader).toEqual({ typ: 'JWT', alg: 'ES256' });
    expect(parsedPayload).toEqual({
      aud: 'https://web.push.apple.com',
      exp: 1700000000 + 12 * 3600,
      sub: 'mailto:ops@powerpod.in',
    });

    const isValidSig = await crypto.subtle.verify(
      { name: 'ECDSA', hash: 'SHA-256' },
      vapid.verifyKey,
      base64UrlDecode(sigB64),
      UTF8.encode(`${hB64}.${pB64}`)
    );
    expect(isValidSig).toBe(true);
  });

  it('encrypts a payload per RFC 8291 aes128gcm that decrypts cleanly back to the exact JSON', async () => {
    const sub = await generateSubscriberKeys();
    const originalPayload = JSON.stringify({
      title: 'New Task Assigned',
      body: 'Inspect charger bay #4 at Indiranagar Hub',
      type: 'task_assigned',
    });

    const encrypted = await encryptWebPushPayload({
      payloadText: originalPayload,
      p256dh: sub.p256dh,
      auth: sub.auth,
    });

    // Parse RFC 8188 header: salt(16) || rs(4) || idlen(1=65) || as_pub(65) || ciphertext
    const salt = encrypted.slice(0, 16);
    const rs = new DataView(encrypted.buffer, encrypted.byteOffset + 16, 4).getUint32(0, false);
    const idLen = encrypted[20];
    const asPublicBytes = encrypted.slice(21, 21 + idLen);
    const ciphertext = encrypted.slice(21 + idLen);

    expect(rs).toBe(4096);
    expect(idLen).toBe(65);

    const asPublicKey = await crypto.subtle.importKey(
      'raw',
      asPublicBytes,
      { name: 'ECDH', namedCurve: 'P-256' },
      false,
      []
    );
    const sharedSecret = new Uint8Array(
      await crypto.subtle.deriveBits({ name: 'ECDH', public: asPublicKey }, sub.uaPrivateKey, 256)
    );
    const prkKey = await hmacSha256(sub.authBytes, sharedSecret);
    const ikm = await hmacSha256(
      prkKey,
      concatBytes(UTF8.encode('WebPush: info\0'), sub.uaPublicBytes, asPublicBytes, new Uint8Array([1]))
    );
    const prk = await hmacSha256(salt, ikm);
    const cek = (
      await hmacSha256(prk, concatBytes(UTF8.encode('Content-Encoding: aes128gcm\0'), new Uint8Array([1])))
    ).slice(0, 16);
    const nonce = (
      await hmacSha256(prk, concatBytes(UTF8.encode('Content-Encoding: nonce\0'), new Uint8Array([1])))
    ).slice(0, 12);

    const aesKey = await crypto.subtle.importKey('raw', cek, { name: 'AES-GCM' }, false, ['decrypt']);
    const decryptedWithDelim = new Uint8Array(
      await crypto.subtle.decrypt({ name: 'AES-GCM', iv: nonce, tagLength: 128 }, aesKey, ciphertext)
    );

    // Strip final 0x02 delimiter byte
    expect(decryptedWithDelim[decryptedWithDelim.length - 1]).toBe(0x02);
    const decryptedText = new TextDecoder().decode(decryptedWithDelim.slice(0, -1));
    expect(decryptedText).toBe(originalPayload);
  });

  it('sends encrypted Web Push request and flags 410 Gone endpoints as expired', async () => {
    const vapid = await generateVapidPair();
    const sub = await generateSubscriberKeys();
    const mockFetch = vi.fn()
      .mockResolvedValueOnce({ ok: true, status: 201 })
      .mockResolvedValueOnce({ ok: false, status: 410, text: () => Promise.resolve('Gone') });

    const okRes = await sendWebPush({
      subscription: {
        id: 'sub-1',
        endpoint: 'https://fcm.googleapis.com/fcm/send/test-1',
        p256dh: sub.p256dh,
        auth: sub.auth,
      },
      payload: { title: 'Test', body: 'Hello' },
      vapid: { subject: 'mailto:ops@powerpod.in', publicKey: vapid.publicKey, privateKey: vapid.privateKey },
      fetchImpl: mockFetch,
    });
    expect(okRes).toEqual({ ok: true, status: 201, expired: false });

    const [, init] = mockFetch.mock.calls[0];
    expect(init.method).toBe('POST');
    expect(init.headers['Content-Encoding']).toBe('aes128gcm');
    expect(init.headers.Authorization.startsWith('vapid t=')).toBe(true);

    const expiredRes = await sendWebPush({
      subscription: {
        id: 'sub-2',
        endpoint: 'https://fcm.googleapis.com/fcm/send/test-2',
        p256dh: sub.p256dh,
        auth: sub.auth,
      },
      payload: { title: 'Test', body: 'Hello' },
      vapid: { subject: 'mailto:ops@powerpod.in', publicKey: vapid.publicKey, privateKey: vapid.privateKey },
      fetchImpl: mockFetch,
    });
    expect(expiredRes.ok).toBe(false);
    expect(expiredRes.expired).toBe(true);
    expect(expiredRes.status).toBe(410);
  });

  it('rejects mismatched VAPID public and private keys before sending', async () => {
    const pairA = await generateVapidPair();
    const pairB = await generateVapidPair();

    await expect(
      buildVapidAuthHeader({
        endpoint: 'https://web.push.apple.com/QBg12345',
        subject: 'mailto:ops@powerpod.in',
        publicKey: pairA.publicKey,
        privateKey: pairB.privateKey,
      })
    ).rejects.toThrow(/VAPID key mismatch|invalid/i);
  });

  it('flags Apple APNs 400 VapidPkHashMismatch responses as expired so stale subscriptions are pruned', async () => {
    const vapid = await generateVapidPair();
    const sub = await generateSubscriberKeys();
    const mockFetch = vi.fn().mockResolvedValueOnce({
      ok: false,
      status: 400,
      text: () => Promise.resolve('{"reason":"VapidPkHashMismatch"}'),
    });

    const res = await sendWebPush({
      subscription: {
        id: 'sub-stale',
        endpoint: 'https://web.push.apple.com/QBgStale',
        p256dh: sub.p256dh,
        auth: sub.auth,
      },
      payload: { title: 'Test', body: 'Hello' },
      vapid: { subject: 'mailto:ops@powerpod.in', publicKey: vapid.publicKey, privateKey: vapid.privateKey },
      fetchImpl: mockFetch,
    });
    expect(res.ok).toBe(false);
    expect(res.status).toBe(400);
    expect(res.expired).toBe(true);
  });
});
