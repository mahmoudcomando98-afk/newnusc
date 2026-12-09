-- رفع حد max_devices من 10 إلى 2000000
-- نفّذ لو كنت شغّلت الملف القديم قبل كده

ALTER TABLE public.student_codes
  DROP CONSTRAINT IF EXISTS student_codes_max_devices_range;

ALTER TABLE public.student_codes
  ADD CONSTRAINT student_codes_max_devices_range
  CHECK (max_devices IS NULL OR (max_devices >= 1 AND max_devices <= 2000000));

NOTIFY pgrst, 'reload schema';
