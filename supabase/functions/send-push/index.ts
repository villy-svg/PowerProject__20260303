// send-push/index.ts
// Supabase Edge Function: Delivers cross-platform push notifications via:
//   1. In-app notification bell row (`public.notifications`)
//   2. Native Android APK via Firebase Cloud Messaging (FCM HTTP v1)
//   3. Web / PWA (Android A2HS, iOS 16.4+ A2HS, Desktop Web) via W3C Web Push (VAPID + RFC 8291)
//
// Invocation: Server-to-server ONLY (Supabase DB triggers via pg_net + Vault).
// Security: Enforces constant-time verification of SUPABASE_SERVICE_ROLE_KEY (or
//   optional PUSH_INTERNAL_SECRET) so anonymous/regular users cannot forge pushes.

import { serve } from "https://deno.land/std@0.177.0/http/server.ts";
import { createClient } from "https://esm.sh/@supabase/supabase-js@2";
import { sendWebPush, type VapidConfig, type WebPushSubscriptionRecord } from "./webPush.ts";

// ── CORS Headers ─────────────────────────────────────────────────────────────
const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type, x-push-secret",
};

const jsonHeaders = { ...corsHeaders, "Content-Type": "application/json" };

// ── Supabase Admin Client (bypasses RLS for reading tokens + inserting notifications) ──
const supabase = createClient(
  Deno.env.get("SUPABASE_URL") ?? "",
  Deno.env.get("SUPABASE_SERVICE_ROLE_KEY") ?? ""
);

// ── Constant-Time Caller Authorization ───────────────────────────────────────
function timingSafeEqual(a: string, b: string): boolean {
  if (!a || !b || a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i += 1) {
    diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  }
  return diff === 0;
}

function decodeJwtPayload(token: string): Record<string, unknown> | null {
  try {
    const parts = token.split(".");
    if (parts.length !== 3) return null;
    const normalized = parts[1].replace(/-/g, "+").replace(/_/g, "/");
    const pad = normalized.length % 4 === 0 ? "" : "=".repeat(4 - (normalized.length % 4));
    const json = atob(normalized + pad);
    const parsed = JSON.parse(json);
    return parsed && typeof parsed === "object" ? (parsed as Record<string, unknown>) : null;
  } catch {
    return null;
  }
}

function isAuthorizedCaller(req: Request): boolean {
  const serviceRoleKey = (Deno.env.get("SUPABASE_SERVICE_ROLE_KEY") ?? "").trim();
  const internalSecret = (Deno.env.get("PUSH_INTERNAL_SECRET") ?? "").trim();

  const authHeader = (req.headers.get("authorization") ?? "").trim();
  const bearerToken = authHeader.toLowerCase().startsWith("bearer ")
    ? authHeader.slice(7).trim()
    : "";

  if (serviceRoleKey && bearerToken && timingSafeEqual(bearerToken, serviceRoleKey)) {
    return true;
  }

  const secretHeader = (req.headers.get("x-push-secret") ?? "").trim();
  if (internalSecret && secretHeader && timingSafeEqual(secretHeader, internalSecret)) {
    return true;
  }

  // Fallback for projects where Vault stores the legacy JWT service_role key while
  // SUPABASE_SERVICE_ROLE_KEY in Edge Runtime is the newer opaque sb_secret_ key.
  // Safe because Supabase Edge Gateway enforces verify_jwt = true (signature already verified).
  if (bearerToken) {
    const claims = decodeJwtPayload(bearerToken);
    if (claims?.role === "service_role" && claims?.iss === "supabase") {
      return true;
    }
  }

  return false;
}

// ── FCM OAuth2 Access Token Helper ───────────────────────────────────────────
function base64UrlEncodeString(input: string): string {
  return btoa(input).replace(/=/g, "").replace(/\+/g, "-").replace(/\//g, "_");
}

async function getFCMAccessToken(serviceAccount: {
  client_email: string;
  private_key: string;
}): Promise<string> {
  const now = Math.floor(Date.now() / 1000);
  const payload = {
    iss: serviceAccount.client_email,
    scope: "https://www.googleapis.com/auth/firebase.messaging",
    aud: "https://oauth2.googleapis.com/token",
    iat: now,
    exp: now + 3600,
  };

  const encodedHeader = base64UrlEncodeString(JSON.stringify({ alg: "RS256", typ: "JWT" }));
  const encodedPayload = base64UrlEncodeString(JSON.stringify(payload));
  const signingInput = `${encodedHeader}.${encodedPayload}`;

  const pemContents = serviceAccount.private_key
    .replace("-----BEGIN PRIVATE KEY-----", "")
    .replace("-----END PRIVATE KEY-----", "")
    .replace(/\s/g, "");
  const binaryKey = Uint8Array.from(atob(pemContents), (c) => c.charCodeAt(0));

  const cryptoKey = await crypto.subtle.importKey(
    "pkcs8",
    binaryKey,
    { name: "RSASSA-PKCS1-v1_5", hash: "SHA-256" },
    false,
    ["sign"]
  );

  const signature = await crypto.subtle.sign(
    "RSASSA-PKCS1-v1_5",
    cryptoKey,
    new TextEncoder().encode(signingInput)
  );

  const encodedSignature = btoa(String.fromCharCode(...new Uint8Array(signature)))
    .replace(/=/g, "")
    .replace(/\+/g, "-")
    .replace(/\//g, "_");

  const jwt = `${signingInput}.${encodedSignature}`;

  // RFC 7523 grant_type uses `oauth` (NOT `oauth2`), encoded via URLSearchParams.
  const tokenBody = new URLSearchParams({
    grant_type: "urn:ietf:params:oauth:grant-type:jwt-bearer",
    assertion: jwt,
  });

  const tokenResponse = await fetch("https://oauth2.googleapis.com/token", {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: tokenBody.toString(),
  });

  if (!tokenResponse.ok) {
    const errorText = await tokenResponse.text();
    throw new Error(`Failed to get FCM access token: ${errorText}`);
  }

  const tokenData = await tokenResponse.json();
  return tokenData.access_token;
}

// ── Native FCM Fan-Out (Fault-Isolated) ──────────────────────────────────────
async function deliverFCMNotifications({
  tokens,
  title,
  msgBody,
  type,
  entityId,
  entityType,
  extraData,
}: {
  tokens: Array<{ id: string; token: string }>;
  title: string;
  msgBody: string;
  type: string;
  entityId: string | null;
  entityType: string | null;
  extraData: Record<string, unknown>;
}): Promise<{ sent: number; pruned: number; error: string | null }> {
  if (tokens.length === 0) {
    return { sent: 0, pruned: 0, error: null };
  }

  try {
    const serviceAccountJson = Deno.env.get("FIREBASE_SERVICE_ACCOUNT_JSON");
    if (!serviceAccountJson) {
      throw new Error("FIREBASE_SERVICE_ACCOUNT_JSON secret is not set.");
    }

    const serviceAccount = JSON.parse(serviceAccountJson);
    const projectId = serviceAccount?.project_id;
    if (!projectId) {
      throw new Error("project_id missing from FIREBASE_SERVICE_ACCOUNT_JSON");
    }

    const accessToken = await getFCMAccessToken(serviceAccount);
    const fcmUrl = `https://fcm.googleapis.com/v1/projects/${projectId}/messages:send`;
    const staleTokenIds: string[] = [];
    let sent = 0;

    for (const { id: tokenId, token } of tokens) {
      try {
        const fcmPayload = {
          message: {
            token,
            notification: {
              title,
              body: msgBody,
            },
            data: {
              type,
              entity_id: entityId ?? "",
              entity_type: entityType ?? "",
              ...Object.fromEntries(
                Object.entries(extraData).map(([k, v]) => [k, String(v)])
              ),
            },
            android: {
              priority: "high",
              notification: {
                channel_id: "powerproject_default",
                sound: "default",
                // Intentionally omit click_action so Capacitor's launcher MainActivity opens on tap.
              },
            },
          },
        };

        const fcmResponse = await fetch(fcmUrl, {
          method: "POST",
          headers: {
            Authorization: `Bearer ${accessToken}`,
            "Content-Type": "application/json",
          },
          body: JSON.stringify(fcmPayload),
        });

        if (fcmResponse.ok) {
          sent += 1;
        } else {
          const errorData = await fcmResponse.json().catch(() => ({}));
          const errorStatus = errorData?.error?.status;
          const fcmErrorCode = errorData?.error?.details?.[0]?.errorCode;
          if (
            errorStatus === "UNREGISTERED" ||
            errorStatus === "NOT_FOUND" ||
            errorStatus === "INVALID_ARGUMENT" ||
            fcmErrorCode === "UNREGISTERED"
          ) {
            staleTokenIds.push(tokenId);
          } else {
            console.error(`[send-push] FCM error for token ${tokenId}:`, errorData);
          }
        }
      } catch (tokenErr) {
        console.error(`[send-push] Exception sending FCM token ${tokenId}:`, tokenErr);
      }
    }

    if (staleTokenIds.length > 0) {
      const { error: pruneError } = await supabase
        .from("fcm_tokens")
        .delete()
        .in("id", staleTokenIds);
      if (pruneError) {
        console.error("[send-push] Failed to prune stale FCM tokens:", pruneError);
      }
    }

    return { sent, pruned: staleTokenIds.length, error: null };
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    console.error("[send-push] FCM delivery failed:", message);
    return { sent: 0, pruned: 0, error: message };
  }
}

// ── W3C Web Push Fan-Out (Fault-Isolated) ────────────────────────────────────
async function deliverWebPushNotifications({
  subscriptions,
  title,
  msgBody,
  type,
  entityId,
  entityType,
  extraData,
}: {
  subscriptions: WebPushSubscriptionRecord[];
  title: string;
  msgBody: string;
  type: string;
  entityId: string | null;
  entityType: string | null;
  extraData: Record<string, unknown>;
}): Promise<{ sent: number; pruned: number; error: string | null }> {
  if (subscriptions.length === 0) {
    return { sent: 0, pruned: 0, error: null };
  }

  const DEFAULT_VAPID_PUBLIC_KEY =
    "BNHyawHSdGdwcOvbgdPWaYZ1zJCdQrP0OBvZeCXItWe7DxXBzBU4ZIh6_k6XL88DPrOgMmBNOxAoTgemPBG5cc8";
  const publicKey = (Deno.env.get("VAPID_PUBLIC_KEY") || DEFAULT_VAPID_PUBLIC_KEY).trim();
  const privateKey = (Deno.env.get("VAPID_PRIVATE_KEY") ?? "").trim();
  const subject = (Deno.env.get("VAPID_SUBJECT") ?? "mailto:ops@powerpod.in").trim();

  if (!publicKey || !privateKey) {
    console.warn("[send-push] VAPID_PUBLIC_KEY or VAPID_PRIVATE_KEY not configured; skipping Web Push.");
    return { sent: 0, pruned: 0, error: "VAPID secrets not configured" };
  }

  const vapid: VapidConfig = { subject, publicKey, privateKey };
  const payload = {
    title,
    body: msgBody,
    type,
    entity_id: entityId,
    entity_type: entityType,
    data: extraData,
    created_at: new Date().toISOString(),
  };

  const expiredIds: string[] = [];
  let sent = 0;
  let firstError: string | null = null;

  try {
    await Promise.all(
      subscriptions.map(async (sub) => {
        try {
          const result = await sendWebPush({ subscription: sub, payload, vapid });
          if (result.ok) {
            sent += 1;
          } else if (result.expired) {
            expiredIds.push(sub.id);
          } else {
            const detail = `HTTP ${result.status}: ${result.errorText || "Web Push rejected"}`;
            if (!firstError) firstError = detail;
            console.error(
              `[send-push] Web Push HTTP ${result.status} for sub ${sub.id}:`,
              result.errorText
            );
          }
        } catch (subErr) {
          const detail = subErr instanceof Error ? subErr.message : String(subErr);
          if (!firstError) firstError = detail;
          console.error(`[send-push] Exception sending Web Push ${sub.id}:`, subErr);
        }
      })
    );

    if (expiredIds.length > 0) {
      const { error: pruneError } = await supabase
        .from("notification_web_push_subscriptions")
        .delete()
        .in("id", expiredIds);
      if (pruneError) {
        console.error("[send-push] Failed to prune expired Web Push subscriptions:", pruneError);
      }
    }

    return { sent, pruned: expiredIds.length, error: firstError };
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    console.error("[send-push] Web Push delivery failed:", message);
    return { sent, pruned: 0, error: message };
  }
}

// ── Main Handler ──────────────────────────────────────────────────────────────
serve(async (req: Request) => {
  if (req.method === "OPTIONS") {
    return new Response("ok", { headers: corsHeaders });
  }

  // P0 Security Gate: only internal triggers / server callers with service_role may invoke
  if (!isAuthorizedCaller(req)) {
    return new Response(
      JSON.stringify({ success: false, error: "Unauthorized" }),
      { status: 401, headers: jsonHeaders }
    );
  }

  try {
    const body = await req.json();
    const {
      user_id,
      title,
      body: msgBody,
      type = "general",
      entity_id = null,
      entity_type = null,
      data = {},
    } = body ?? {};

    if (!user_id || !title) {
      return new Response(
        JSON.stringify({ success: false, error: "user_id and title are required" }),
        { status: 400, headers: jsonHeaders }
      );
    }

    // Skip delivery for deactivated users
    const { data: profile } = await supabase
      .from("user_profiles")
      .select("is_active")
      .eq("id", user_id)
      .maybeSingle();

    if (profile && profile.is_active === false) {
      return new Response(
        JSON.stringify({ success: true, skipped: true, reason: "inactive_user" }),
        { status: 200, headers: jsonHeaders }
      );
    }

    // 1. Always persist in-app notification first so bell history is preserved even if push fails
    const { error: notifError } = await supabase
      .from("notifications")
      .insert({
        user_id,
        title,
        body: msgBody ?? null,
        type,
        entity_id,
        entity_type,
        read: false,
      });

    if (notifError) {
      console.error("[send-push] Failed to insert notification row:", notifError);
    }

    // 2. Fetch both native FCM tokens and browser/PWA Web Push subscriptions in parallel
    const [fcmQuery, webPushQuery] = await Promise.all([
      supabase.from("fcm_tokens").select("id, token").eq("user_id", user_id),
      supabase
        .from("notification_web_push_subscriptions")
        .select("id, endpoint, p256dh, auth")
        .eq("user_id", user_id),
    ]);

    if (fcmQuery.error) {
      console.error("[send-push] Failed to fetch fcm_tokens:", fcmQuery.error);
    }
    if (webPushQuery.error) {
      console.error("[send-push] Failed to fetch web push subscriptions:", webPushQuery.error);
    }

    const fcmTokens = fcmQuery.data ?? [];
    const webPushSubs = (webPushQuery.data ?? []) as WebPushSubscriptionRecord[];
    const textBody = msgBody ?? "";

    // 3. Deliver to both channels independently (failure in one never blocks the other)
    const [fcmResult, webPushResult] = await Promise.all([
      deliverFCMNotifications({
        tokens: fcmTokens,
        title,
        msgBody: textBody,
        type,
        entityId: entity_id,
        entityType: entity_type,
        extraData: data,
      }),
      deliverWebPushNotifications({
        subscriptions: webPushSubs,
        title,
        msgBody: textBody,
        type,
        entityId: entity_id,
        entityType: entity_type,
        extraData: data,
      }),
    ]);

    return new Response(
      JSON.stringify({
        success: true,
        fcm_sent: fcmResult.sent,
        fcm_total_tokens: fcmTokens.length,
        fcm_pruned: fcmResult.pruned,
        fcm_error: fcmResult.error,
        web_push_sent: webPushResult.sent,
        web_push_total: webPushSubs.length,
        web_push_pruned: webPushResult.pruned,
        web_push_error: webPushResult.error,
      }),
      { status: 200, headers: jsonHeaders }
    );
  } catch (err) {
    const errorMessage = err instanceof Error ? err.message : "An unknown error occurred";
    console.error("[send-push] Unhandled error:", errorMessage);
    return new Response(
      JSON.stringify({ success: false, error: errorMessage }),
      { status: 500, headers: jsonHeaders }
    );
  }
});
