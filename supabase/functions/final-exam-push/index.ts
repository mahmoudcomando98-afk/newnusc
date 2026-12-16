// Deploy:
//   npx supabase functions deploy final-exam-push --no-verify-jwt --project-ref bmqqacvgtevogcuqfryq
//
// يُستدعى من pg_cron كل 15 دقيقة عبر X-CRON-KEY
// يرسل Web Push على تليفون كل طالب مشترك لما امتحان فاينل منشور يقرب
// (24 ساعة / 12 ساعة / 3 ساعات) — حتى لو التطبيق مقفول.

import { createClient } from 'https://esm.sh/@supabase/supabase-js@2';
import webpush from 'npm:web-push@3.6.7';

const cors = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'content-type, x-cron-key, authorization, apikey',
  'Access-Control-Allow-Methods': 'POST, OPTIONS'
};

function json(body: Record<string, unknown>, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { ...cors, 'Content-Type': 'application/json' }
  });
}

type ExamRow = {
  id: string;
  title: string | null;
  subject_id: string | null;
  exam_date: string;
  start_time: string | null;
  location: string | null;
  reminder_sent_24h?: boolean | null;
  reminder_sent_12h?: boolean | null;
  reminder_sent_3h?: boolean | null;
  subject_name?: string | null;
};

function examTimestampMs(examDate: string, startTime: string | null): number {
  const datePart = String(examDate || '').slice(0, 10);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(datePart)) return NaN;
  let h = 9;
  let m = 0;
  const t = String(startTime || '').trim();
  if (t) {
    const p = t.split(':');
    h = Number(p[0]);
    m = Number(p[1] || 0);
    if (!Number.isFinite(h)) h = 9;
    if (!Number.isFinite(m)) m = 0;
  }
  // Africa/Cairo ≈ UTC+2/+3 — نبني كـ local components ثم نصحح بفرق بسيط:
  // الأفضل: اعتبر التاريخ/الوقت بتوقيت مصر كـ ISO مع +02:00 الافتراضي
  const iso = `${datePart}T${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}:00+02:00`;
  const ms = Date.parse(iso);
  return Number.isNaN(ms) ? NaN : ms;
}

function inWindow(examMs: number, now: number, minHours: number, maxHours: number): boolean {
  const left = examMs - now;
  const minMs = minHours * 3600 * 1000;
  const maxMs = maxHours * 3600 * 1000;
  return left > minMs && left <= maxMs;
}

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') {
    return new Response('ok', { headers: cors });
  }
  if (req.method !== 'POST') {
    return json({ error: 'Method not allowed' }, 405);
  }

  const cronKey = (req.headers.get('X-CRON-KEY') || '').trim();

  try {
    const supabaseUrl = (Deno.env.get('SUPABASE_URL') || '').trim();
    const serviceKey = (Deno.env.get('SUPABASE_SERVICE_ROLE_KEY') || '').trim();
    const vapidPublic = (Deno.env.get('VAPID_PUBLIC_KEY') || '').trim();
    const vapidPrivate = (Deno.env.get('VAPID_PRIVATE_KEY') || '').trim();
    const vapidSubject =
      (Deno.env.get('VAPID_SUBJECT') || '').trim() || 'mailto:mahmoudcomando98@gmail.com';
    const envCron = (Deno.env.get('CRON_SECRET') || Deno.env.get('REMINDER_CRON_KEY') || '').trim();

    if (!supabaseUrl || !serviceKey) {
      return json({ error: 'إعدادات السيرفر ناقصة' }, 500);
    }
    if (!vapidPublic || !vapidPrivate) {
      return json({ error: 'مفاتيح VAPID مش متضبوطة على السيرفر' }, 503);
    }

    const admin = createClient(supabaseUrl, serviceKey, {
      auth: { autoRefreshToken: false, persistSession: false }
    });

    // إيقاف عام لإشعارات الهاتف من لوحة الأدمن
    try {
      const { data: toggleRow } = await admin
        .from('platform_settings')
        .select('value')
        .eq('key', 'phone_notifications_enabled')
        .maybeSingle();
      const enabled = toggleRow ? toggleRow.value === true || toggleRow.value === 'true' : true;
      if (!enabled) {
        return json({ ok: true, sent: 0, skipped: 'phone_notifications_disabled' });
      }
    } catch {
      /* continue */
    }

    // مصادقة cron: env أو جدول ai_cron_config
    let keyOk = !!(envCron && cronKey && cronKey === envCron);
    if (!keyOk && cronKey) {
      try {
        const { data: cfg } = await admin
          .from('ai_cron_config')
          .select('value')
          .in('key', ['reminder_cron_key', 'final_exam_cron_key'])
          .limit(5);
        keyOk = !!(cfg || []).some((r: { value?: string }) => String(r.value) === cronKey);
      } catch {
        keyOk = false;
      }
    }
    if (!keyOk) {
      return json({ error: 'Unauthorized cron' }, 401);
    }

    try {
      webpush.setVapidDetails(vapidSubject, vapidPublic, vapidPrivate);
    } catch (e) {
      return json({ error: 'VAPID غير صالحة', detail: String((e as Error)?.message || e) }, 503);
    }

    // أعمدة التذكير (لو مش موجودة الدالة هتفشل بلطف)
    const { data: exams, error: examErr } = await admin
      .from('final_exams')
      .select(
        'id, title, subject_id, exam_date, start_time, location, reminder_sent_24h, reminder_sent_12h, reminder_sent_3h'
      )
      .eq('is_published', true)
      .order('exam_date', { ascending: true })
      .limit(200);

    if (examErr) {
      return json({
        error: 'تعذر قراءة final_exams',
        detail: examErr.message,
        hint: 'نفّذ supabase/final_exams.sql ثم supabase/final_exam_reminders.sql'
      }, 500);
    }

    const now = Date.now();
    const due: { row: ExamRow; kind: '24h' | '12h' | '3h'; title: string; body: string }[] = [];

    for (const row of (exams || []) as ExamRow[]) {
      const examMs = examTimestampMs(row.exam_date, row.start_time);
      if (Number.isNaN(examMs) || examMs <= now) continue;

      const name = String(row.title || 'امتحان فاينل').trim();
      const place = row.location ? ` — ${row.location}` : '';
      const when = new Date(examMs).toLocaleString('ar-EG', {
        weekday: 'long',
        day: 'numeric',
        month: 'short',
        hour: 'numeric',
        minute: '2-digit',
        timeZone: 'Africa/Cairo'
      });

      // نوافذ زمنية متداخلة بأولوية الأقرب
      if (!row.reminder_sent_3h && inWindow(examMs, now, 0, 3.75)) {
        due.push({
          row,
          kind: '3h',
          title: 'امتحان قرب!',
          body: `باقي حوالي 3 ساعات على «${name}»${place}. الموعد: ${when}`
        });
        continue;
      }
      if (!row.reminder_sent_12h && inWindow(examMs, now, 10, 13.5)) {
        due.push({
          row,
          kind: '12h',
          title: 'فاينل النهاردة',
          body: `امتحان «${name}» النهاردة (${when})${place}. بالتوفيق!`
        });
        continue;
      }
      if (!row.reminder_sent_24h && inWindow(examMs, now, 20, 26.5)) {
        due.push({
          row,
          kind: '24h',
          title: 'تذكير فاينل',
          body: `امتحان «${name}» قرب (حوالي يوم). الموعد: ${when}${place}`
        });
      }
    }

    if (!due.length) {
      return json({ ok: true, sent: 0, exams_due: 0, message: 'مفيش امتحانات في نافذة التذكير دلوقتي' });
    }

    const { data: subs, error: subErr } = await admin
      .from('push_subscriptions')
      .select('id, endpoint, p256dh, auth');

    if (subErr) {
      return json({ error: 'push_subscriptions غير جاهز', detail: subErr.message }, 500);
    }
    if (!subs?.length) {
      // علّم التذكيرات عشان متتكررش كل ربع ساعة بدون مشترين؟ لا — سيبها لحد ما حد يشترك
      return json({ ok: true, sent: 0, exams_due: due.length, skipped: 'no_subscribers' });
    }

    let totalSent = 0;
    let totalFailed = 0;
    const results: Record<string, unknown>[] = [];

    for (const item of due) {
      const payload = JSON.stringify({
        title: item.title,
        body: item.body.slice(0, 180),
        url: '/final-exams.html',
        tag: `final-${item.row.id}-${item.kind}`,
        icon: '/nusc.png.jpeg',
        badge: '/nusc.png.jpeg'
      });

      let sent = 0;
      let failed = 0;
      for (const sub of subs) {
        try {
          await webpush.sendNotification(
            {
              endpoint: sub.endpoint,
              keys: { p256dh: sub.p256dh, auth: sub.auth }
            },
            payload,
            { TTL: 60 * 60 * 12, urgency: 'high' }
          );
          sent++;
          totalSent++;
        } catch (e: any) {
          failed++;
          totalFailed++;
          const code = e?.statusCode || e?.status;
          if (code === 404 || code === 410) {
            try {
              await admin.from('push_subscriptions').delete().eq('id', sub.id);
            } catch {
              /* ignore */
            }
          }
        }
      }

      // علّم إن التذكير اتبعت (حتى لو جزء فشل) عشان متتكررش لكل الأجهزة كل ربع ساعة
      if (sent > 0) {
        const patch: Record<string, boolean> = {};
        if (item.kind === '3h') patch.reminder_sent_3h = true;
        if (item.kind === '12h') patch.reminder_sent_12h = true;
        if (item.kind === '24h') patch.reminder_sent_24h = true;
        await admin.from('final_exams').update(patch).eq('id', item.row.id);

        // إشعار داخل التطبيق (عام)
        try {
          await admin.from('notifications').insert({
            user_id: null,
            title: item.title,
            body: item.body.slice(0, 240),
            type: 'warning',
            link: '/final-exams.html',
            is_global: true
          });
        } catch {
          /* optional */
        }
      }

      results.push({
        exam_id: item.row.id,
        kind: item.kind,
        title: item.row.title,
        sent,
        failed
      });
    }

    return json({
      ok: true,
      exams_due: due.length,
      sent: totalSent,
      failed: totalFailed,
      subscribers: subs.length,
      results
    });
  } catch (err) {
    return json({ error: String((err as Error)?.message || err) }, 500);
  }
});
