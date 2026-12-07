-- إصدار المنصة (زر البحث عن تحديثات + نشر تحديث من الأدمن)
-- شغّل الملف مرة واحدة من Supabase → SQL Editor

INSERT INTO public.platform_settings (key, value, description)
VALUES (
  'platform_release',
  '{"version": 1, "message": "", "published_at": null}'::jsonb,
  'إصدار المنصة — يستخدمه زر البحث عن تحديثات عند الطلاب'
)
ON CONFLICT (key) DO NOTHING;
