-- ============================================================
-- COMANDO: السماح لكل طالب مسجّل يشوف صور حلول الواجبات
-- نفّذ الملف مرة واحدة من Supabase → SQL Editor على المشروع الحالي
-- ============================================================

ALTER TABLE public.materials
  ADD COLUMN IF NOT EXISTS solution_image_path TEXT;

ALTER TABLE public.quizzes
  ADD COLUMN IF NOT EXISTS solution_image_path TEXT;

-- قراءة كل ملفات باكت materials لأي مستخدم مسجّل (يشمل solutions/)
DROP POLICY IF EXISTS "Authenticated users can read materials" ON storage.objects;
CREATE POLICY "Authenticated users can read materials"
  ON storage.objects
  FOR SELECT
  TO authenticated
  USING (bucket_id = 'materials');

DROP POLICY IF EXISTS "Students can read solution images" ON storage.objects;
CREATE POLICY "Students can read solution images"
  ON storage.objects
  FOR SELECT
  TO authenticated
  USING (
    bucket_id = 'materials'
    AND (name LIKE 'solutions/%' OR name LIKE '%/solutions/%')
  );
