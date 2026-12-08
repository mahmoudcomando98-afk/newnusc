-- سجل مشاكل المنصة للوحة الإحصائيات
-- نفّذ مرة في Supabase SQL Editor

CREATE TABLE IF NOT EXISTS public.platform_issues (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid REFERENCES auth.users(id) ON DELETE SET NULL,
  user_email text,
  user_name text,
  issue_type text NOT NULL DEFAULT 'general',
  title text NOT NULL,
  details text,
  page_path text,
  user_agent text,
  resolved boolean NOT NULL DEFAULT false,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS platform_issues_created_idx ON public.platform_issues (created_at DESC);
CREATE INDEX IF NOT EXISTS platform_issues_resolved_idx ON public.platform_issues (resolved, created_at DESC);

ALTER TABLE public.platform_issues ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS platform_issues_insert_auth ON public.platform_issues;
CREATE POLICY platform_issues_insert_auth ON public.platform_issues
  FOR INSERT TO authenticated
  WITH CHECK (true);

DROP POLICY IF EXISTS platform_issues_insert_anon ON public.platform_issues;
CREATE POLICY platform_issues_insert_anon ON public.platform_issues
  FOR INSERT TO anon
  WITH CHECK (true);

DROP POLICY IF EXISTS platform_issues_admin_all ON public.platform_issues;
CREATE POLICY platform_issues_admin_all ON public.platform_issues
  FOR ALL TO authenticated
  USING (public.is_admin())
  WITH CHECK (public.is_admin());

GRANT SELECT, INSERT, UPDATE ON public.platform_issues TO authenticated;
GRANT INSERT ON public.platform_issues TO anon;

-- تأكد أعمدة الحظر على profiles
ALTER TABLE public.profiles ADD COLUMN IF NOT EXISTS is_active boolean DEFAULT true;
ALTER TABLE public.profiles ADD COLUMN IF NOT EXISTS is_banned boolean DEFAULT false;
UPDATE public.profiles SET is_active = true WHERE is_active IS NULL;
UPDATE public.profiles SET is_banned = false WHERE is_banned IS NULL;

-- تأكد أعمدة ظهور المادة
ALTER TABLE public.subjects ADD COLUMN IF NOT EXISTS is_published boolean DEFAULT true;
ALTER TABLE public.subjects ADD COLUMN IF NOT EXISTS is_active boolean DEFAULT true;
UPDATE public.subjects SET is_published = true WHERE is_published IS NULL;
UPDATE public.subjects SET is_active = true WHERE is_active IS NULL;
