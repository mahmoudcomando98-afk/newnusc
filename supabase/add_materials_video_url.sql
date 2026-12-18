-- رابط فيديو اختياري لأي ملف (محاضرة / سكشن / ملخص / امتحان سابق / واجب)
-- نفّذ مرة في Supabase SQL Editor

ALTER TABLE public.materials
  ADD COLUMN IF NOT EXISTS video_url TEXT;

COMMENT ON COLUMN public.materials.video_url IS
  'Optional video link (YouTube/Vimeo/direct mp4). Students see Watch Video only when set.';

NOTIFY pgrst, 'reload schema';
