-- =============================================================================
-- NUSC Security Patch (Dec 2026)
-- Run in Supabase → SQL Editor (safe to re-run)
-- =============================================================================

-- 1) توحيد is_admin / is_admin_or_moderator لتشمل super_admin
CREATE OR REPLACE FUNCTION public.is_admin()
RETURNS BOOLEAN
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
  SELECT EXISTS (
    SELECT 1 FROM public.profiles
    WHERE id = auth.uid()
      AND role IN ('admin', 'super_admin')
      AND COALESCE(is_active, true) = true
  );
$$;

CREATE OR REPLACE FUNCTION public.is_admin_or_moderator()
RETURNS BOOLEAN
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
  SELECT EXISTS (
    SELECT 1 FROM public.profiles
    WHERE id = auth.uid()
      AND role IN ('admin', 'super_admin', 'moderator')
      AND COALESCE(is_active, true) = true
  );
$$;

CREATE OR REPLACE FUNCTION public.is_active_user()
RETURNS BOOLEAN
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
  SELECT EXISTS (
    SELECT 1 FROM public.profiles
    WHERE id = auth.uid()
      AND COALESCE(is_active, true) = true
  );
$$;

REVOKE ALL ON FUNCTION public.is_admin() FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.is_admin_or_moderator() FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.is_active_user() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.is_admin() TO authenticated;
GRANT EXECUTE ON FUNCTION public.is_admin_or_moderator() TO authenticated;
GRANT EXECUTE ON FUNCTION public.is_active_user() TO authenticated;

-- 2) جدول حد المعدّل + دالة للشغال بدون جلسة (Edge Functions service role)
CREATE TABLE IF NOT EXISTS public.rate_limits (
  bucket TEXT NOT NULL,
  actor_id TEXT NOT NULL,
  window_start TIMESTAMPTZ NOT NULL DEFAULT date_trunc('minute', now()),
  hit_count INTEGER NOT NULL DEFAULT 1,
  PRIMARY KEY (bucket, actor_id, window_start)
);

-- لو الجدول كان UUID actor_id قديم، حاول توسيعه لنص
DO $$
BEGIN
  IF EXISTS (
    SELECT 1 FROM information_schema.columns
    WHERE table_schema = 'public' AND table_name = 'rate_limits' AND column_name = 'actor_id'
      AND data_type = 'uuid'
  ) THEN
    ALTER TABLE public.rate_limits
      ALTER COLUMN actor_id TYPE TEXT USING actor_id::text;
  END IF;
EXCEPTION WHEN OTHERS THEN
  RAISE NOTICE 'rate_limits actor_id migration skipped: %', SQLERRM;
END $$;

ALTER TABLE public.rate_limits ENABLE ROW LEVEL SECURITY;

-- مفيش سياسات للـ anon/authenticated — الوصول عبر SECURITY DEFINER فقط
DROP POLICY IF EXISTS rate_limits_none ON public.rate_limits;

CREATE OR REPLACE FUNCTION public.check_rate_limit(p_bucket TEXT, p_max_per_minute INTEGER DEFAULT 20)
RETURNS BOOLEAN
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  uid TEXT := COALESCE(auth.uid()::text, '');
  w TIMESTAMPTZ := date_trunc('minute', now());
  c INTEGER;
BEGIN
  IF uid = '' THEN RETURN false; END IF;
  INSERT INTO public.rate_limits (bucket, actor_id, window_start, hit_count)
  VALUES (p_bucket, uid, w, 1)
  ON CONFLICT (bucket, actor_id, window_start)
  DO UPDATE SET hit_count = public.rate_limits.hit_count + 1
  RETURNING hit_count INTO c;
  DELETE FROM public.rate_limits WHERE window_start < now() - interval '15 minutes';
  RETURN c <= greatest(p_max_per_minute, 1);
END;
$$;

CREATE OR REPLACE FUNCTION public.check_rate_limit_anon(
  p_bucket TEXT,
  p_actor TEXT,
  p_max_per_minute INTEGER DEFAULT 20
)
RETURNS BOOLEAN
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  actor TEXT := left(regexp_replace(COALESCE(p_actor, 'unknown'), '[^a-zA-Z0-9_-]', '', 'g'), 64);
  w TIMESTAMPTZ := date_trunc('minute', now());
  c INTEGER;
BEGIN
  IF actor = '' THEN actor := 'unknown'; END IF;
  INSERT INTO public.rate_limits (bucket, actor_id, window_start, hit_count)
  VALUES (p_bucket, actor, w, 1)
  ON CONFLICT (bucket, actor_id, window_start)
  DO UPDATE SET hit_count = public.rate_limits.hit_count + 1
  RETURNING hit_count INTO c;
  DELETE FROM public.rate_limits WHERE window_start < now() - interval '15 minutes';
  RETURN c <= greatest(COALESCE(p_max_per_minute, 20), 1);
END;
$$;

REVOKE ALL ON FUNCTION public.check_rate_limit(TEXT, INTEGER) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.check_rate_limit(TEXT, INTEGER) TO authenticated;

-- Edge functions تستخدم service_role — GRANT للـ service_role عبر postgres owner يكفي
REVOKE ALL ON FUNCTION public.check_rate_limit_anon(TEXT, TEXT, INTEGER) FROM PUBLIC, anon, authenticated;
-- service_role يتجاوز RLS ويملك EXECUTE افتراضيًا على الدوال في public عند إنشائها بواسطة المالك

-- 3) منع ترقية الصلاحيات من الواجهة (لو مش متطبّق)
CREATE OR REPLACE FUNCTION public.prevent_profile_privilege_escalation()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
BEGIN
  IF auth.uid() IS NULL THEN RETURN NEW; END IF;
  IF (NEW.role IS DISTINCT FROM OLD.role OR NEW.is_active IS DISTINCT FROM OLD.is_active)
     AND NOT public.is_admin() THEN
    RAISE EXCEPTION 'غير مسموح بتغيير الصلاحيات أو حالة الحساب.' USING ERRCODE = '42501';
  END IF;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS protect_profile_privileges ON public.profiles;
CREATE TRIGGER protect_profile_privileges
  BEFORE UPDATE OF role, is_active ON public.profiles
  FOR EACH ROW
  EXECUTE FUNCTION public.prevent_profile_privilege_escalation();

-- 4) student_codes: تأكد RLS شغال ومفيش SELECT عام
ALTER TABLE IF EXISTS public.student_codes ENABLE ROW LEVEL SECURITY;

-- 5) storage materials غير عام
UPDATE storage.buckets SET public = false WHERE id = 'materials';

-- 6) فهرس مفيد للبحث بالاسم (lookup)
CREATE INDEX IF NOT EXISTS student_codes_full_name_trgm_idx
  ON public.student_codes (full_name);

NOTIFY pgrst, 'reload schema';
