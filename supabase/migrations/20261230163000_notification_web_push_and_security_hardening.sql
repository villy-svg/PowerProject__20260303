-- =========================================================================
-- CROSS-PLATFORM PUSH NOTIFICATIONS & SECURITY HARDENING
-- Migration: 20261230163000_notification_web_push_and_security_hardening.sql
--
-- What this does:
--   1. Creates public.notification_web_push_subscriptions (W3C Web Push / VAPID)
--      with own-data RLS, index, and updated_at trigger.
--   2. P0 Security: Revokes PUBLIC / anon / authenticated EXECUTE on
--      public.trigger_push_notification(jsonb) so clients cannot invoke it via RPC.
--   3. P1 Shared-Device Claim RPCs: rpc_register_fcm_token &
--      rpc_register_web_push_subscription so switching accounts on a shared hub
--      phone cleanly reassigns the device token/endpoint to auth.uid() without
--      hitting an RLS UNIQUE conflict.
--   4. P1 Hygiene: Deletes stale fcm_tokens belonging to deactivated users.
--   5. P2 Trigger Polish: Skips self-notifications in notify_on_task_change()
--      and humanizes raw stage_id enum strings (e.g. IN_PROGRESS -> In Progress).
-- =========================================================================

-- ─── 1. WEB PUSH SUBSCRIPTIONS TABLE ────────────────────────────────────────
CREATE TABLE IF NOT EXISTS public.notification_web_push_subscriptions (
  id          uuid        PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id     uuid        NOT NULL
                          CONSTRAINT fk_notification_web_push_subscriptions_auth_users_user_id
                          REFERENCES auth.users(id) ON DELETE CASCADE,
  endpoint    text        NOT NULL UNIQUE,
  p256dh      text        NOT NULL,
  auth        text        NOT NULL,
  user_agent  text,
  created_at  timestamptz NOT NULL DEFAULT now(),
  updated_at  timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_notification_web_push_subscriptions_user_id
  ON public.notification_web_push_subscriptions (user_id);

ALTER TABLE public.notification_web_push_subscriptions ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "notification_web_push_subscriptions_select_own" ON public.notification_web_push_subscriptions;
DROP POLICY IF EXISTS "notification_web_push_subscriptions_insert_own" ON public.notification_web_push_subscriptions;
DROP POLICY IF EXISTS "notification_web_push_subscriptions_update_own" ON public.notification_web_push_subscriptions;
DROP POLICY IF EXISTS "notification_web_push_subscriptions_delete_own" ON public.notification_web_push_subscriptions;

CREATE POLICY "notification_web_push_subscriptions_select_own"
  ON public.notification_web_push_subscriptions
  FOR SELECT USING (auth.uid() = user_id);

CREATE POLICY "notification_web_push_subscriptions_insert_own"
  ON public.notification_web_push_subscriptions
  FOR INSERT WITH CHECK (auth.uid() = user_id);

CREATE POLICY "notification_web_push_subscriptions_update_own"
  ON public.notification_web_push_subscriptions
  FOR UPDATE USING (auth.uid() = user_id) WITH CHECK (auth.uid() = user_id);

CREATE POLICY "notification_web_push_subscriptions_delete_own"
  ON public.notification_web_push_subscriptions
  FOR DELETE USING (auth.uid() = user_id);

GRANT SELECT, INSERT, UPDATE, DELETE
  ON public.notification_web_push_subscriptions
  TO authenticated;

CREATE OR REPLACE FUNCTION public.func_notification_web_push_subscriptions_updated_at()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = public
AS $$
BEGIN
  NEW.updated_at = now();
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_notification_web_push_subscriptions_updated_at
  ON public.notification_web_push_subscriptions;

CREATE TRIGGER trg_notification_web_push_subscriptions_updated_at
  BEFORE UPDATE ON public.notification_web_push_subscriptions
  FOR EACH ROW
  EXECUTE FUNCTION public.func_notification_web_push_subscriptions_updated_at();

REVOKE ALL ON FUNCTION public.func_notification_web_push_subscriptions_updated_at() FROM PUBLIC, anon, authenticated;


-- ─── 2. P0 SECURITY: LOCK DOWN trigger_push_notification(jsonb) ─────────────
-- Previously EXECUTE was implicitly granted to PUBLIC (anon + authenticated),
-- allowing any client to invoke it via Supabase RPC. Lock it down to
-- internal triggers (postgres owner) and service_role only.
CREATE OR REPLACE FUNCTION public.trigger_push_notification(payload jsonb)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, extensions
AS $$
DECLARE
  v_url text;
  v_key text;
BEGIN
  SELECT decrypted_secret INTO v_url
  FROM vault.decrypted_secrets
  WHERE name = 'edge_function_url'
  LIMIT 1;

  SELECT decrypted_secret INTO v_key
  FROM vault.decrypted_secrets
  WHERE name = 'service_role_key'
  LIMIT 1;

  IF v_url IS NULL OR trim(v_url) = '' OR v_key IS NULL OR trim(v_key) = '' THEN
    RAISE WARNING '[Push Notification] edge_function_url or service_role_key not found or empty in Supabase Vault. Skipping push.';
    RETURN;
  END IF;

  BEGIN
    PERFORM net.http_post(
      url := trim(v_url),
      headers := jsonb_build_object(
        'Content-Type', 'application/json',
        'Authorization', 'Bearer ' || trim(v_key)
      ),
      body := payload
    );
  EXCEPTION WHEN OTHERS THEN
    RAISE WARNING '[Push Notification] HTTP POST failed: %', SQLERRM;
  END;
END;
$$;

REVOKE ALL ON FUNCTION public.trigger_push_notification(jsonb) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.trigger_push_notification(jsonb) FROM anon;
REVOKE ALL ON FUNCTION public.trigger_push_notification(jsonb) FROM authenticated;
GRANT EXECUTE ON FUNCTION public.trigger_push_notification(jsonb) TO service_role;


-- ─── 3. P1 SHARED-DEVICE SAFE CLAIM RPCs ────────────────────────────────────
-- Safely registers/reclaims a device FCM token for the currently authenticated
-- user. Prevents RLS UNIQUE violations on shared hub phones when User B logs
-- in after User A logged out offline without deleting their token.
CREATE OR REPLACE FUNCTION public.rpc_register_fcm_token(
  p_token    text,
  p_platform text DEFAULT 'android'
)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_uid uuid := auth.uid();
BEGIN
  IF v_uid IS NULL THEN
    RAISE EXCEPTION 'Authentication required';
  END IF;

  -- Prevent deactivated users with non-expired JWTs from re-registering tokens
  IF NOT EXISTS (
    SELECT 1
    FROM public.user_profiles
    WHERE id = v_uid
      AND is_active = true
  ) THEN
    RAISE EXCEPTION 'Unauthorized: inactive user profile';
  END IF;

  IF p_token IS NULL OR trim(p_token) = '' THEN
    RAISE EXCEPTION 'FCM token is required';
  END IF;

  IF p_platform NOT IN ('android', 'ios', 'web') THEN
    RAISE EXCEPTION 'Invalid platform: %', p_platform;
  END IF;

  INSERT INTO public.fcm_tokens (user_id, token, platform, updated_at)
  VALUES (v_uid, trim(p_token), p_platform, now())
  ON CONFLICT (token) DO UPDATE
    SET user_id    = EXCLUDED.user_id,
        platform   = EXCLUDED.platform,
        updated_at = now();
END;
$$;

REVOKE ALL ON FUNCTION public.rpc_register_fcm_token(text, text) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.rpc_register_fcm_token(text, text) FROM anon;
GRANT EXECUTE ON FUNCTION public.rpc_register_fcm_token(text, text) TO authenticated;

-- Safely registers/reclaims a browser/PWA Web Push subscription for auth.uid().
CREATE OR REPLACE FUNCTION public.rpc_register_web_push_subscription(
  p_endpoint   text,
  p_p256dh     text,
  p_auth       text,
  p_user_agent text DEFAULT NULL
)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_uid uuid := auth.uid();
BEGIN
  IF v_uid IS NULL THEN
    RAISE EXCEPTION 'Authentication required';
  END IF;

  -- Prevent deactivated users with non-expired JWTs from re-registering subscriptions
  IF NOT EXISTS (
    SELECT 1
    FROM public.user_profiles
    WHERE id = v_uid
      AND is_active = true
  ) THEN
    RAISE EXCEPTION 'Unauthorized: inactive user profile';
  END IF;

  IF p_endpoint IS NULL OR left(trim(p_endpoint), 8) <> 'https://' THEN
    RAISE EXCEPTION 'Valid HTTPS push endpoint is required';
  END IF;

  IF p_p256dh IS NULL OR trim(p_p256dh) = '' OR p_auth IS NULL OR trim(p_auth) = '' THEN
    RAISE EXCEPTION 'Push encryption keys (p256dh, auth) are required';
  END IF;

  INSERT INTO public.notification_web_push_subscriptions (
    user_id, endpoint, p256dh, auth, user_agent, updated_at
  )
  VALUES (
    v_uid,
    trim(p_endpoint),
    trim(p_p256dh),
    trim(p_auth),
    left(COALESCE(p_user_agent, ''), 255),
    now()
  )
  ON CONFLICT (endpoint) DO UPDATE
    SET user_id    = EXCLUDED.user_id,
        p256dh     = EXCLUDED.p256dh,
        auth       = EXCLUDED.auth,
        user_agent = EXCLUDED.user_agent,
        updated_at = now();
END;
$$;

REVOKE ALL ON FUNCTION public.rpc_register_web_push_subscription(text, text, text, text) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.rpc_register_web_push_subscription(text, text, text, text) FROM anon;
GRANT EXECUTE ON FUNCTION public.rpc_register_web_push_subscription(text, text, text, text) TO authenticated;


-- ─── 4. P1 HYGIENE: PRUNE INACTIVE-USER FCM TOKENS ──────────────────────────
DELETE FROM public.fcm_tokens ft
USING public.user_profiles up
WHERE ft.user_id = up.id
  AND up.is_active = false;


-- ─── 5. P2 TRIGGER POLISH: SKIP SELF-NOTIFICATIONS & HUMANIZE STAGE LABELS ──
CREATE OR REPLACE FUNCTION public.notify_on_task_change()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_payload      jsonb;
  v_user_id      uuid;
  v_actor_uid    uuid := auth.uid();
  v_stage_label  text;
BEGIN
  -- Allow batch generators & silent auto-close triggers to suppress per-row push storms
  IF current_setting('app.suppress_task_push', true) = 'on' THEN
    RETURN NEW;
  END IF;

  -- assigned_to is an employee_id; resolve to active auth user_id
  IF NEW.assigned_to IS NOT NULL THEN
    SELECT id INTO v_user_id
    FROM public.user_profiles
    WHERE employee_id = NEW.assigned_to
      AND is_active = true
    ORDER BY created_at ASC NULLS LAST
    LIMIT 1;
  END IF;

  IF v_user_id IS NULL THEN
    RETURN NEW;
  END IF;

  -- Avoid notifying a user about their own direct edit/assignment
  IF v_actor_uid IS NOT NULL AND v_user_id = v_actor_uid THEN
    RETURN NEW;
  END IF;

  IF TG_OP = 'INSERT' THEN
    IF NEW.assigned_to IS NOT NULL THEN
      v_payload := jsonb_build_object(
        'user_id',     v_user_id,
        'title',       'New Task Assigned',
        'body',        'You have been assigned: ' || COALESCE(NEW.text, 'Untitled task'),
        'type',        'task_assigned',
        'entity_id',   NEW.id,
        'entity_type', 'task'
      );
      PERFORM public.trigger_push_notification(v_payload);
    END IF;

  ELSIF TG_OP = 'UPDATE' THEN
    IF NEW.assigned_to IS DISTINCT FROM OLD.assigned_to AND NEW.assigned_to IS NOT NULL THEN
      v_payload := jsonb_build_object(
        'user_id',     v_user_id,
        'title',       'New Task Assigned',
        'body',        'You have been assigned: ' || COALESCE(NEW.text, 'Untitled task'),
        'type',        'task_assigned',
        'entity_id',   NEW.id,
        'entity_type', 'task'
      );
      PERFORM public.trigger_push_notification(v_payload);

    ELSIF NEW.stage_id IS DISTINCT FROM OLD.stage_id AND NEW.assigned_to IS NOT NULL THEN
      v_stage_label := initcap(replace(COALESCE(NEW.stage_id, ''), '_', ' '));
      v_payload := jsonb_build_object(
        'user_id',     v_user_id,
        'title',       'Task Status Updated',
        'body',        'Task "' || COALESCE(NEW.text, 'Untitled task') || '" moved to ' || v_stage_label,
        'type',        'task_status_changed',
        'entity_id',   NEW.id,
        'entity_type', 'task'
      );
      PERFORM public.trigger_push_notification(v_payload);
    END IF;
  END IF;

  RETURN NEW;
END;
$$;


-- ─── 6. TRIGGER GRANTS, EVOLUTION LEDGER & POSTGREST SCHEMA RELOAD ──────────
REVOKE ALL ON FUNCTION public.notify_on_task_change() FROM PUBLIC, anon, authenticated;

INSERT INTO public.database_evolution_log (migration_name, summary, affected_tables)
VALUES (
  '20261230163000_notification_web_push_and_security_hardening',
  'Added notification_web_push_subscriptions table with own-data RLS, revoked PUBLIC/anon/authenticated EXECUTE on trigger_push_notification(jsonb), added active-user-guarded shared-device claim RPCs (rpc_register_fcm_token & rpc_register_web_push_subscription), pruned inactive-user fcm_tokens, and hardened notify_on_task_change() to skip self-notifications and humanize stage labels.',
  ARRAY['notification_web_push_subscriptions', 'fcm_tokens', 'tasks']
)
ON CONFLICT DO NOTHING;

NOTIFY pgrst, 'reload schema';
