-- ============================================================
-- COMANDO — نظام الفرق الدراسية (Multi-Cohort)
-- نفّذ الملف مرة واحدة من Supabase → SQL Editor
--
-- ماذا يفعل؟
-- 1) جدول الفرق (أولى/تانية/تالتة/رابعة + أي فرقة جديدة)
-- 2) عمود cohort_id على الجداول المهمة
-- 3) نقل كل البيانات الحالية → الفرقة الأولى
-- 4) دوال صلاحيات: super_admin / أدمن فرقة / طالب فرقة
-- 5) سياسات قراءة تفصل البيانات بين الفرق
-- ============================================================

CREATE EXTENSION IF NOT EXISTS "pgcrypto";

CREATE TABLE IF NOT EXISTS public.cohorts (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  name TEXT NOT NULL,
  slug TEXT NOT NULL,
  sort_order INT NOT NULL DEFAULT 1,
  is_active BOOLEAN NOT NULL DEFAULT true,
  is_default BOOLEAN NOT NULL DEFAULT false,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE UNIQUE INDEX IF NOT EXISTS cohorts_slug_unique ON public.cohorts (slug);
CREATE UNIQUE INDEX IF NOT EXISTS cohorts_one_default
  ON public.cohorts ((is_default))
  WHERE is_default = true;

INSERT INTO public.cohorts (name, slug, sort_order, is_default, is_active)
SELECT v.name, v.slug, v.sort_order, v.is_default, true
FROM (VALUES
  ('الفرقة الأولى', 'year-1', 1, true),
  ('الفرقة الثانية', 'year-2', 2, false),
  ('الفرقة الثالثة', 'year-3', 3, false),
  ('الفرقة الرابعة', 'year-4', 4, false)
) AS v(name, slug, sort_order, is_default)
WHERE NOT EXISTS (SELECT 1 FROM public.cohorts c WHERE c.slug = v.slug);

ALTER TABLE public.profiles ADD COLUMN IF NOT EXISTS cohort_id UUID REFERENCES public.cohorts(id) ON DELETE SET NULL;
ALTER TABLE public.student_codes ADD COLUMN IF NOT EXISTS cohort_id UUID REFERENCES public.cohorts(id) ON DELETE SET NULL;
ALTER TABLE public.subjects ADD COLUMN IF NOT EXISTS cohort_id UUID REFERENCES public.cohorts(id) ON DELETE CASCADE;
ALTER TABLE public.materials ADD COLUMN IF NOT EXISTS cohort_id UUID REFERENCES public.cohorts(id) ON DELETE CASCADE;
ALTER TABLE public.announcements ADD COLUMN IF NOT EXISTS cohort_id UUID REFERENCES public.cohorts(id) ON DELETE CASCADE;
ALTER TABLE public.quizzes ADD COLUMN IF NOT EXISTS cohort_id UUID REFERENCES public.cohorts(id) ON DELETE CASCADE;

DO $$ BEGIN
  ALTER TABLE public.lectures ADD COLUMN IF NOT EXISTS cohort_id UUID REFERENCES public.cohorts(id) ON DELETE CASCADE;
EXCEPTION WHEN undefined_table THEN NULL;
END $$;
DO $$ BEGIN
  ALTER TABLE public.schedule ADD COLUMN IF NOT EXISTS cohort_id UUID REFERENCES public.cohorts(id) ON DELETE CASCADE;
EXCEPTION WHEN undefined_table THEN NULL;
END $$;
DO $$ BEGIN
  ALTER TABLE public.online_sections ADD COLUMN IF NOT EXISTS cohort_id UUID REFERENCES public.cohorts(id) ON DELETE CASCADE;
EXCEPTION WHEN undefined_table THEN NULL;
END $$;
DO $$ BEGIN
  ALTER TABLE public.teacher_upload_links ADD COLUMN IF NOT EXISTS cohort_id UUID REFERENCES public.cohorts(id) ON DELETE CASCADE;
EXCEPTION WHEN undefined_table THEN NULL;
END $$;
DO $$ BEGIN
  ALTER TABLE public.faq ADD COLUMN IF NOT EXISTS cohort_id UUID REFERENCES public.cohorts(id) ON DELETE CASCADE;
EXCEPTION WHEN undefined_table THEN NULL;
END $$;

CREATE INDEX IF NOT EXISTS profiles_cohort_idx ON public.profiles (cohort_id);
CREATE INDEX IF NOT EXISTS student_codes_cohort_idx ON public.student_codes (cohort_id);
CREATE INDEX IF NOT EXISTS subjects_cohort_idx ON public.subjects (cohort_id);
CREATE INDEX IF NOT EXISTS materials_cohort_idx ON public.materials (cohort_id);
CREATE INDEX IF NOT EXISTS announcements_cohort_idx ON public.announcements (cohort_id);
CREATE INDEX IF NOT EXISTS quizzes_cohort_idx ON public.quizzes (cohort_id);

DO $$
DECLARE
  y1 UUID;
BEGIN
  SELECT id INTO y1 FROM public.cohorts WHERE is_default = true LIMIT 1;
  IF y1 IS NULL THEN
    SELECT id INTO y1 FROM public.cohorts WHERE slug = 'year-1' LIMIT 1;
  END IF;
  IF y1 IS NULL THEN
    RAISE EXCEPTION 'default cohort missing';
  END IF;

  UPDATE public.subjects SET cohort_id = y1 WHERE cohort_id IS NULL;
  UPDATE public.materials SET cohort_id = y1 WHERE cohort_id IS NULL;
  UPDATE public.announcements SET cohort_id = y1 WHERE cohort_id IS NULL;
  UPDATE public.quizzes SET cohort_id = y1 WHERE cohort_id IS NULL;
  UPDATE public.student_codes SET cohort_id = y1 WHERE cohort_id IS NULL;
  UPDATE public.profiles SET cohort_id = y1 WHERE cohort_id IS NULL AND COALESCE(role, 'student') <> 'super_admin';

  BEGIN UPDATE public.lectures SET cohort_id = y1 WHERE cohort_id IS NULL; EXCEPTION WHEN undefined_table THEN NULL; END;
  BEGIN UPDATE public.schedule SET cohort_id = y1 WHERE cohort_id IS NULL; EXCEPTION WHEN undefined_table THEN NULL; END;
  BEGIN UPDATE public.online_sections SET cohort_id = y1 WHERE cohort_id IS NULL; EXCEPTION WHEN undefined_table THEN NULL; END;
  BEGIN UPDATE public.teacher_upload_links SET cohort_id = y1 WHERE cohort_id IS NULL; EXCEPTION WHEN undefined_table THEN NULL; END;
  BEGIN UPDATE public.faq SET cohort_id = y1 WHERE cohort_id IS NULL; EXCEPTION WHEN undefined_table THEN NULL; END;
END $$;

DO $$ BEGIN
  ALTER TABLE public.profiles DROP CONSTRAINT IF EXISTS profiles_role_check;
EXCEPTION WHEN undefined_object THEN NULL;
END $$;
ALTER TABLE public.profiles DROP CONSTRAINT IF EXISTS profiles_role_check;
ALTER TABLE public.profiles
  ADD CONSTRAINT profiles_role_check
  CHECK (role IN ('student', 'admin', 'moderator', 'super_admin'));

DO $$ BEGIN
  ALTER TABLE public.student_codes DROP CONSTRAINT IF EXISTS student_codes_role_check;
EXCEPTION WHEN undefined_object THEN NULL;
END $$;
ALTER TABLE public.student_codes DROP CONSTRAINT IF EXISTS student_codes_role_check;
ALTER TABLE public.student_codes
  ADD CONSTRAINT student_codes_role_check
  CHECK (role IN ('student', 'admin', 'moderator', 'super_admin'));

CREATE OR REPLACE FUNCTION public.is_super_admin()
RETURNS BOOLEAN LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT EXISTS (
    SELECT 1 FROM public.profiles p
    WHERE p.id = auth.uid()
      AND p.role = 'super_admin'
      AND COALESCE(p.is_active, true) = true
  );
$$;

CREATE OR REPLACE FUNCTION public.is_admin()
RETURNS BOOLEAN LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT EXISTS (
    SELECT 1 FROM public.profiles p
    WHERE p.id = auth.uid()
      AND p.role IN ('admin', 'moderator', 'super_admin')
      AND COALESCE(p.is_active, true) = true
  );
$$;

CREATE OR REPLACE FUNCTION public.is_admin_or_moderator()
RETURNS BOOLEAN LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT public.is_admin();
$$;

CREATE OR REPLACE FUNCTION public.my_cohort_id()
RETURNS UUID LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT p.cohort_id FROM public.profiles p WHERE p.id = auth.uid() LIMIT 1;
$$;

CREATE OR REPLACE FUNCTION public.can_access_cohort(p_cohort UUID)
RETURNS BOOLEAN LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT
    public.is_super_admin()
    OR (
      public.is_admin()
      AND (p_cohort IS NULL OR p_cohort = public.my_cohort_id() OR public.my_cohort_id() IS NULL)
    )
    OR (p_cohort IS NOT NULL AND p_cohort = public.my_cohort_id());
$$;

GRANT EXECUTE ON FUNCTION public.is_super_admin() TO authenticated, anon;
GRANT EXECUTE ON FUNCTION public.is_admin() TO authenticated, anon;
GRANT EXECUTE ON FUNCTION public.is_admin_or_moderator() TO authenticated, anon;
GRANT EXECUTE ON FUNCTION public.my_cohort_id() TO authenticated, anon;
GRANT EXECUTE ON FUNCTION public.can_access_cohort(UUID) TO authenticated, anon;

ALTER TABLE public.cohorts ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS cohorts_select_all ON public.cohorts;
CREATE POLICY cohorts_select_all ON public.cohorts
  FOR SELECT TO authenticated
  USING (is_active = true OR public.is_super_admin());
DROP POLICY IF EXISTS cohorts_admin_write ON public.cohorts;
CREATE POLICY cohorts_admin_write ON public.cohorts
  FOR ALL TO authenticated
  USING (public.is_super_admin())
  WITH CHECK (public.is_super_admin());
GRANT SELECT ON public.cohorts TO authenticated;
GRANT ALL ON public.cohorts TO authenticated;

DROP POLICY IF EXISTS "Anyone authenticated can view published subjects" ON public.subjects;
DROP POLICY IF EXISTS subjects_select_cohort ON public.subjects;
CREATE POLICY subjects_select_cohort ON public.subjects
  FOR SELECT TO authenticated
  USING (
    public.is_super_admin()
    OR (public.is_admin() AND (cohort_id = public.my_cohort_id() OR public.my_cohort_id() IS NULL))
    OR (
      COALESCE(is_published, true) = true
      AND COALESCE(is_active, true) = true
      AND cohort_id = public.my_cohort_id()
    )
  );

DROP POLICY IF EXISTS "Anyone authenticated can view published materials" ON public.materials;
DROP POLICY IF EXISTS materials_select_cohort ON public.materials;
CREATE POLICY materials_select_cohort ON public.materials
  FOR SELECT TO authenticated
  USING (
    public.is_super_admin()
    OR (
      public.is_admin()
      AND (
        cohort_id = public.my_cohort_id()
        OR public.my_cohort_id() IS NULL
        OR subject_id IN (SELECT s.id FROM public.subjects s WHERE s.cohort_id = public.my_cohort_id())
      )
    )
    OR (
      COALESCE(is_published, true) = true
      AND (
        cohort_id = public.my_cohort_id()
        OR subject_id IN (
          SELECT s.id FROM public.subjects s
          WHERE s.cohort_id = public.my_cohort_id() AND COALESCE(s.is_published, true) = true
        )
      )
    )
  );

DROP POLICY IF EXISTS "Anyone authenticated can view published announcements" ON public.announcements;
DROP POLICY IF EXISTS announcements_select_cohort ON public.announcements;
CREATE POLICY announcements_select_cohort ON public.announcements
  FOR SELECT TO authenticated
  USING (
    public.is_super_admin()
    OR (public.is_admin() AND (cohort_id = public.my_cohort_id() OR public.my_cohort_id() IS NULL))
    OR (
      COALESCE(is_published, true) = true
      AND (
        cohort_id = public.my_cohort_id()
        OR (
          cohort_id IS NULL
          AND (
            subject_id IS NULL
            OR subject_id IN (
              SELECT s.id FROM public.subjects s
              WHERE s.cohort_id = public.my_cohort_id() AND COALESCE(s.is_published, true) = true
            )
          )
        )
      )
    )
  );

DROP POLICY IF EXISTS "Anyone authenticated can view published quizzes" ON public.quizzes;
DROP POLICY IF EXISTS quizzes_select_cohort ON public.quizzes;
CREATE POLICY quizzes_select_cohort ON public.quizzes
  FOR SELECT TO authenticated
  USING (
    public.is_super_admin()
    OR (public.is_admin() AND (cohort_id = public.my_cohort_id() OR public.my_cohort_id() IS NULL))
    OR (
      COALESCE(is_published, true) = true
      AND (
        cohort_id = public.my_cohort_id()
        OR subject_id IN (SELECT s.id FROM public.subjects s WHERE s.cohort_id = public.my_cohort_id())
      )
    )
  );

DO $$
BEGIN
  EXECUTE 'DROP POLICY IF EXISTS "Anyone authenticated can view published lectures" ON public.lectures';
  EXECUTE 'DROP POLICY IF EXISTS lectures_select_cohort ON public.lectures';
  EXECUTE $p$
    CREATE POLICY lectures_select_cohort ON public.lectures
      FOR SELECT TO authenticated
      USING (
        public.is_super_admin()
        OR (public.is_admin() AND (cohort_id = public.my_cohort_id() OR public.my_cohort_id() IS NULL))
        OR (
          COALESCE(is_published, true) = true
          AND (
            cohort_id = public.my_cohort_id()
            OR subject_id IN (SELECT s.id FROM public.subjects s WHERE s.cohort_id = public.my_cohort_id())
          )
        )
      )
  $p$;
EXCEPTION WHEN undefined_table THEN NULL;
END $$;

DO $$
BEGIN
  EXECUTE 'DROP POLICY IF EXISTS online_sections_select_cohort ON public.online_sections';
  EXECUTE $p$
    CREATE POLICY online_sections_select_cohort ON public.online_sections
      FOR SELECT TO authenticated
      USING (
        public.is_super_admin()
        OR (public.is_admin() AND (cohort_id = public.my_cohort_id() OR public.my_cohort_id() IS NULL OR cohort_id IS NULL))
        OR (COALESCE(is_published, true) = true AND (cohort_id = public.my_cohort_id() OR cohort_id IS NULL))
      )
  $p$;
EXCEPTION WHEN undefined_table THEN NULL;
END $$;

DROP POLICY IF EXISTS student_codes_admin_all ON public.student_codes;
CREATE POLICY student_codes_admin_all ON public.student_codes
  FOR ALL TO authenticated
  USING (
    public.is_super_admin()
    OR (public.is_admin() AND (cohort_id = public.my_cohort_id() OR public.my_cohort_id() IS NULL))
  )
  WITH CHECK (
    public.is_super_admin()
    OR (public.is_admin() AND (cohort_id = public.my_cohort_id() OR public.my_cohort_id() IS NULL))
  );

DROP POLICY IF EXISTS student_codes_select_own ON public.student_codes;
CREATE POLICY student_codes_select_own ON public.student_codes
  FOR SELECT TO authenticated
  USING (linked_user_id = auth.uid());

UPDATE public.profiles
SET role = 'super_admin'
WHERE id IN (
  SELECT linked_user_id FROM public.student_codes
  WHERE upper(btrim(code)) IN (upper('20260001'), upper('ADMIN'))
    AND linked_user_id IS NOT NULL
)
OR lower(email) = lower('mahmoudcomando98@gmail.com');

UPDATE public.student_codes
SET role = 'super_admin'
WHERE upper(btrim(code)) IN (upper('20260001'), upper('ADMIN'))
   OR linked_user_id IN (
        SELECT id FROM public.profiles WHERE lower(email) = lower('mahmoudcomando98@gmail.com')
      );

-- تعيين يدوي:
-- UPDATE public.student_codes SET role = 'super_admin' WHERE code_norm = upper(btrim('كودك'));
-- UPDATE public.profiles SET role = 'super_admin' WHERE id = (SELECT linked_user_id FROM public.student_codes WHERE code_norm = upper(btrim('كودك')));

NOTIFY pgrst, 'reload schema';
