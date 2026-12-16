-- =============================================================================
-- إصلاح: new row violates row-level security policy for table "student_codes"
-- نفّذ مرة في Supabase → SQL Editor
-- السبب الشائع: سياسة RLS بتقرأ profiles بشكل عادي فتفشل (recursion / role)
-- الحل: استخدام دوال SECURITY DEFINER + تضمين super_admin
-- =============================================================================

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

REVOKE ALL ON FUNCTION public.is_admin() FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.is_admin_or_moderator() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.is_admin() TO authenticated;
GRANT EXECUTE ON FUNCTION public.is_admin_or_moderator() TO authenticated;

ALTER TABLE public.student_codes ENABLE ROW LEVEL SECURITY;

GRANT SELECT, INSERT, UPDATE, DELETE ON public.student_codes TO authenticated;

-- امسح السياسات القديمة (بكل أسمائها المحتملة)
DROP POLICY IF EXISTS student_codes_admin_all ON public.student_codes;
DROP POLICY IF EXISTS "student_codes_admin_all" ON public.student_codes;
DROP POLICY IF EXISTS student_codes_select_own ON public.student_codes;
DROP POLICY IF EXISTS "Students manage codes" ON public.student_codes;
DROP POLICY IF EXISTS "Admins manage student_codes" ON public.student_codes;
DROP POLICY IF EXISTS student_codes_insert_admin ON public.student_codes;
DROP POLICY IF EXISTS student_codes_update_admin ON public.student_codes;
DROP POLICY IF EXISTS student_codes_delete_admin ON public.student_codes;
DROP POLICY IF EXISTS student_codes_select_admin ON public.student_codes;

-- أدمن / مشرف: كل العمليات
CREATE POLICY student_codes_admin_all
  ON public.student_codes
  FOR ALL
  TO authenticated
  USING (public.is_admin_or_moderator())
  WITH CHECK (public.is_admin_or_moderator());

-- الطالب: قراءة سطره فقط
CREATE POLICY student_codes_select_own
  ON public.student_codes
  FOR SELECT
  TO authenticated
  USING (linked_user_id = auth.uid());

-- أعمدة شائعة لو ناقصة
ALTER TABLE public.student_codes ADD COLUMN IF NOT EXISTS gender TEXT;
ALTER TABLE public.student_codes ADD COLUMN IF NOT EXISTS max_devices INT DEFAULT 2;
ALTER TABLE public.student_codes ADD COLUMN IF NOT EXISTS device_ids JSONB DEFAULT '[]'::jsonb;

NOTIFY pgrst, 'reload schema';

-- تحقق سريع (شغّله بعد التنفيذ وأنت مسجّل كأدمن من SQL مش شرط):
-- SELECT auth.uid(), public.is_admin_or_moderator();
