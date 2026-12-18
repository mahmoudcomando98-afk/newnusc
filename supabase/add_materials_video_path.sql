-- مسار فيديو مرفوع على Storage (bucket: materials) بجانب video_url للروابط الخارجية
ALTER TABLE public.materials
  ADD COLUMN IF NOT EXISTS video_url TEXT,
  ADD COLUMN IF NOT EXISTS video_path TEXT;

COMMENT ON COLUMN public.materials.video_path IS
  'Optional path in materials storage bucket for an uploaded video file.';

NOTIFY pgrst, 'reload schema';
