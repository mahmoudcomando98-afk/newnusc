-- تذكيرات امتحانات الفاينل على السيرفر (اختياري — يحتاج pg_cron)
-- يعمل جنب التذكير المحلي في assets/js/due-reminders.js
-- نفّذ مرة في Supabase SQL Editor بعد final_exams.sql

ALTER TABLE public.final_exams
  ADD COLUMN IF NOT EXISTS reminder_sent_24h BOOLEAN NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS reminder_sent_12h BOOLEAN NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS reminder_sent_3h BOOLEAN NOT NULL DEFAULT false;

CREATE OR REPLACE FUNCTION public.due_final_exam_reminders()
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  r RECORD;
  exam_ts TIMESTAMPTZ;
BEGIN
  -- 24 ساعة
  FOR r IN
    SELECT f.id, f.title, f.subject_id, f.exam_date, f.start_time, f.location, s.name AS subject_name
    FROM public.final_exams f
    LEFT JOIN public.subjects s ON s.id = f.subject_id
    WHERE COALESCE(f.is_published, true) = true
      AND COALESCE(f.reminder_sent_24h, false) = false
      AND f.exam_date IS NOT NULL
  LOOP
    exam_ts := (r.exam_date::timestamp + COALESCE(r.start_time, time '09:00')) AT TIME ZONE 'Africa/Cairo';
    IF exam_ts BETWEEN now() AND now() + interval '26 hours'
       AND exam_ts > now() + interval '20 hours' THEN
      INSERT INTO public.notifications (user_id, title, body, type, link, is_global)
      VALUES (
        NULL,
        'تذكير فاينل',
        'امتحان «' || COALESCE(r.title, r.subject_name, 'فاينل') || '» قرب (حوالي يوم). راجع جدول الفاينل.',
        'warning',
        '/final-exams.html',
        true
      );
      UPDATE public.final_exams SET reminder_sent_24h = true WHERE id = r.id;
    END IF;
  END LOOP;

  -- 12 ساعة (يوم الامتحان)
  FOR r IN
    SELECT f.id, f.title, f.subject_id, f.exam_date, f.start_time, f.location, s.name AS subject_name
    FROM public.final_exams f
    LEFT JOIN public.subjects s ON s.id = f.subject_id
    WHERE COALESCE(f.is_published, true) = true
      AND COALESCE(f.reminder_sent_12h, false) = false
      AND f.exam_date IS NOT NULL
  LOOP
    exam_ts := (r.exam_date::timestamp + COALESCE(r.start_time, time '09:00')) AT TIME ZONE 'Africa/Cairo';
    IF exam_ts BETWEEN now() AND now() + interval '13.5 hours'
       AND exam_ts > now() + interval '10 hours' THEN
      INSERT INTO public.notifications (user_id, title, body, type, link, is_global)
      VALUES (
        NULL,
        'فاينل النهاردة',
        'امتحان «' || COALESCE(r.title, r.subject_name, 'فاينل') || '» النهاردة. بالتوفيق!',
        'warning',
        '/final-exams.html',
        true
      );
      UPDATE public.final_exams SET reminder_sent_12h = true WHERE id = r.id;
    END IF;
  END LOOP;

  -- 3 ساعات
  FOR r IN
    SELECT f.id, f.title, f.subject_id, f.exam_date, f.start_time, f.location, s.name AS subject_name
    FROM public.final_exams f
    LEFT JOIN public.subjects s ON s.id = f.subject_id
    WHERE COALESCE(f.is_published, true) = true
      AND COALESCE(f.reminder_sent_3h, false) = false
      AND f.exam_date IS NOT NULL
  LOOP
    exam_ts := (r.exam_date::timestamp + COALESCE(r.start_time, time '09:00')) AT TIME ZONE 'Africa/Cairo';
    IF exam_ts BETWEEN now() AND now() + interval '3.75 hours' THEN
      INSERT INTO public.notifications (user_id, title, body, type, link, is_global)
      VALUES (
        NULL,
        'امتحان قرب!',
        'باقي حوالي 3 ساعات على «' || COALESCE(r.title, r.subject_name, 'فاينل') || '»' ||
          CASE WHEN r.location IS NOT NULL AND r.location <> '' THEN ' — ' || r.location ELSE '' END,
        'warning',
        '/final-exams.html',
        true
      );
      UPDATE public.final_exams SET reminder_sent_3h = true WHERE id = r.id;
    END IF;
  END LOOP;
END;
$$;

REVOKE ALL ON FUNCTION public.due_final_exam_reminders() FROM PUBLIC, anon, authenticated;

DO $$
BEGIN
  PERFORM cron.unschedule('due-final-exam-reminders') FROM cron.job WHERE jobname = 'due-final-exam-reminders';
EXCEPTION WHEN OTHERS THEN
  NULL;
END $$;

-- كل ساعة (لو امتداد pg_cron مفعّل)
SELECT cron.schedule(
  'due-final-exam-reminders',
  '15 * * * *',
  $$SELECT public.due_final_exam_reminders()$$
);
