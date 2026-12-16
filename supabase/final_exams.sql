-- Final exams schedule: run once in Supabase SQL Editor (idempotent).
-- Students read published rows; admins/moderators manage all rows.

CREATE OR REPLACE FUNCTION public.is_admin_or_moderator()
RETURNS BOOLEAN
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT EXISTS (
    SELECT 1 FROM public.profiles
    WHERE id = auth.uid()
      AND role IN ('admin', 'super_admin', 'moderator')
      AND COALESCE(is_active, true) = true
  );
$$;

REVOKE ALL ON FUNCTION public.is_admin_or_moderator() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.is_admin_or_moderator() TO authenticated;

CREATE TABLE IF NOT EXISTS public.final_exams (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  subject_id UUID REFERENCES public.subjects(id) ON DELETE SET NULL,
  title TEXT NOT NULL,
  exam_date DATE NOT NULL,
  start_time TIME,
  end_time TIME,
  location TEXT,
  instructor TEXT,
  notes TEXT,
  is_published BOOLEAN NOT NULL DEFAULT true,
  sort_order INTEGER NOT NULL DEFAULT 0,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  CONSTRAINT final_exams_time_range_check
    CHECK (end_time IS NULL OR start_time IS NULL OR end_time >= start_time)
);

CREATE INDEX IF NOT EXISTS final_exams_date_time_idx
  ON public.final_exams (exam_date, start_time, sort_order);

ALTER TABLE public.final_exams ENABLE ROW LEVEL SECURITY;

GRANT SELECT, INSERT, UPDATE, DELETE ON public.final_exams TO authenticated;

DROP POLICY IF EXISTS "Students can view published final exams" ON public.final_exams;
CREATE POLICY "Students can view published final exams"
  ON public.final_exams
  FOR SELECT
  TO authenticated
  USING (is_published = true OR public.is_admin_or_moderator());

DROP POLICY IF EXISTS "Admins manage final exams" ON public.final_exams;
CREATE POLICY "Admins manage final exams"
  ON public.final_exams
  FOR ALL
  TO authenticated
  USING (public.is_admin_or_moderator())
  WITH CHECK (public.is_admin_or_moderator());

CREATE OR REPLACE FUNCTION public.set_final_exams_updated_at()
RETURNS trigger
LANGUAGE plpgsql
AS $$
BEGIN
  NEW.updated_at = now();
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS final_exams_set_updated_at ON public.final_exams;
CREATE TRIGGER final_exams_set_updated_at
  BEFORE UPDATE ON public.final_exams
  FOR EACH ROW
  EXECUTE FUNCTION public.set_final_exams_updated_at();
