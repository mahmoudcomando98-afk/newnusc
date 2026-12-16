-- =============================================================================
-- تذكيرات فاينل على التليفون (Web Push) — شغّال والتطبيق مقفول
-- نفّذ مرة في Supabase → SQL Editor بعد final_exams.sql
-- =============================================================================

-- 1) أعمدة منع التكرار
ALTER TABLE public.final_exams
  ADD COLUMN IF NOT EXISTS reminder_sent_24h BOOLEAN NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS reminder_sent_12h BOOLEAN NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS reminder_sent_3h BOOLEAN NOT NULL DEFAULT false;

-- 2) مفتاح cron (غيّر القيمة بعد التنفيذ لو حابب)
CREATE TABLE IF NOT EXISTS public.ai_cron_config (
  key TEXT PRIMARY KEY,
  value TEXT NOT NULL,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

INSERT INTO public.ai_cron_config (key, value)
VALUES ('final_exam_cron_key', 'comando-final-exam-cron-change-me')
ON CONFLICT (key) DO NOTHING;

-- لو عندك reminder_cron_key بالفعل، الدالة بتقلبه برضه

-- 3) تأكد إشعارات الهاتف مش متوقفة
INSERT INTO public.platform_settings (key, value)
VALUES ('phone_notifications_enabled', 'true')
ON CONFLICT (key) DO NOTHING;

-- 4) جدولة استدعاء Edge Function كل 15 دقيقة
-- يتطلب: Database → Extensions → pg_cron + pg_net (أو http)
CREATE EXTENSION IF NOT EXISTS pg_cron WITH SCHEMA pg_catalog;
CREATE EXTENSION IF NOT EXISTS pg_net WITH SCHEMA extensions;

-- احذف جدولة قديمة
DO $$
BEGIN
  PERFORM cron.unschedule(jobid)
  FROM cron.job
  WHERE jobname IN ('final-exam-push', 'due-final-exam-reminders');
EXCEPTION WHEN OTHERS THEN
  NULL;
END $$;

-- مهم: بدّل PROJECT_REF و المفتاح بنفس قيمة final_exam_cron_key فوق
-- PROJECT_REF للمنصة: bmqqacvgtevogcuqfryq
SELECT cron.schedule(
  'final-exam-push',
  '*/15 * * * *',
  $$
  SELECT net.http_post(
    url := 'https://bmqqacvgtevogcuqfryq.supabase.co/functions/v1/final-exam-push',
    headers := jsonb_build_object(
      'Content-Type', 'application/json',
      'X-CRON-KEY', (SELECT value FROM public.ai_cron_config WHERE key = 'final_exam_cron_key' LIMIT 1)
    ),
    body := '{}'::jsonb,
    timeout_milliseconds := 30000
  );
  $$
);

-- تحقق:
-- SELECT * FROM cron.job WHERE jobname = 'final-exam-push';
-- اختبار يدوي من Terminal:
-- curl -X POST 'https://bmqqacvgtevogcuqfryq.supabase.co/functions/v1/final-exam-push' \
--   -H 'Content-Type: application/json' \
--   -H 'X-CRON-KEY: comando-final-exam-cron-change-me'
