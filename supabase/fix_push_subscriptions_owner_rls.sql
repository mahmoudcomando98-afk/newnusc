-- إصلاح: المسؤول (owner / super_admin) يشوف كل أجهزة الإشعارات في لوحة الإدارة
-- نفّذ مرة في Supabase → SQL Editor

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
      AND role IN ('admin', 'super_admin', 'owner', 'moderator')
      AND COALESCE(is_active, true) = true
  );
$$;

REVOKE ALL ON FUNCTION public.is_admin_or_moderator() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.is_admin_or_moderator() TO authenticated;

ALTER TABLE public.push_subscriptions ENABLE ROW LEVEL SECURITY;
GRANT SELECT ON public.push_subscriptions TO authenticated;

DROP POLICY IF EXISTS "Admins read push subscriptions" ON public.push_subscriptions;
DROP POLICY IF EXISTS push_subscriptions_admin_select ON public.push_subscriptions;

CREATE POLICY "Admins read push subscriptions"
  ON public.push_subscriptions
  FOR SELECT
  TO authenticated
  USING (public.is_admin_or_moderator());

-- لو في سياسة تانية بتمنع الأدمن من العد، اضمن SELECT يعمل
NOTIFY pgrst, 'reload schema';
