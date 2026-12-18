-- السماح برفع فيديو على bucket materials
-- نفّذ مرة في Supabase → SQL Editor
-- السبب: الخطأ "mime type video/mp4 is not supported"

UPDATE storage.buckets
SET
  file_size_limit = COALESCE(file_size_limit, 209715200),
  allowed_mime_types = (
    SELECT ARRAY(
      SELECT DISTINCT unnest(
        COALESCE(allowed_mime_types, ARRAY[]::text[])
        || ARRAY[
          'video/mp4',
          'video/webm',
          'video/quicktime',
          'video/x-msvideo',
          'video/mpeg',
          'video/x-matroska',
          'application/octet-stream'
        ]
      )
    )
  )
WHERE id = 'materials';

-- لو الـ bucket مش موجود أصلًا
INSERT INTO storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
VALUES (
  'materials',
  'materials',
  false,
  209715200,
  ARRAY[
    'application/pdf',
    'application/vnd.ms-powerpoint',
    'application/vnd.openxmlformats-officedocument.presentationml.presentation',
    'application/msword',
    'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
    'application/zip',
    'application/x-rar-compressed',
    'application/vnd.rar',
    'application/x-7z-compressed',
    'image/jpeg',
    'image/png',
    'image/webp',
    'video/mp4',
    'video/webm',
    'video/quicktime',
    'video/x-msvideo',
    'video/mpeg',
    'video/x-matroska',
    'application/octet-stream'
  ]
)
ON CONFLICT (id) DO NOTHING;

-- تحقق
SELECT id, file_size_limit, allowed_mime_types
FROM storage.buckets
WHERE id = 'materials';
