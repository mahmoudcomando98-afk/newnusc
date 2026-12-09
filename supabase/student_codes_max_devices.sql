-- حد أقصى للأجهزة لكل كود طالب (قابل للتعديل من الأدمن)
-- نفّذ مرة واحدة من Supabase → SQL Editor

ALTER TABLE public.student_codes
  ADD COLUMN IF NOT EXISTS max_devices INT;

-- الافتراضي: طالب = 2، أدمن/مشرف = 1
UPDATE public.student_codes
SET max_devices = CASE
  WHEN lower(COALESCE(role, 'student')) IN ('admin', 'super_admin') THEN 1
  WHEN lower(COALESCE(role, 'student')) = 'moderator' THEN 1
  ELSE 2
END
WHERE max_devices IS NULL;

ALTER TABLE public.student_codes
  ALTER COLUMN max_devices SET DEFAULT 2;

-- قيود منطقية: من 1 إلى 10
DO $$
BEGIN
  ALTER TABLE public.student_codes
    DROP CONSTRAINT IF EXISTS student_codes_max_devices_range;
  ALTER TABLE public.student_codes
    ADD CONSTRAINT student_codes_max_devices_range
    CHECK (max_devices IS NULL OR (max_devices >= 1 AND max_devices <= 10));
EXCEPTION WHEN OTHERS THEN
  RAISE NOTICE 'constraint skip: %', SQLERRM;
END $$;

NOTIFY pgrst, 'reload schema';
