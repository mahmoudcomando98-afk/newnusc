/**
 * تذكيرات مواعيد تسليم الواجبات + امتحانات الفاينل.
 * تعمل على جهاز الطالب: إشعار محلي عبر الـ Service Worker.
 * نوافذ التذكير: ~24 ساعة و ~3 ساعات قبل الموعد.
 */
import { supabase } from './supabase.js';
import { showLocalNotification } from './push.js';

const FLAG_PREFIX = 'nusc_due_notified_';
const FINAL_FLAG_PREFIX = 'nusc_final_notified_';
const HOUR = 60 * 60 * 1000;

function windowHit(dueMs, targetHours, toleranceHours) {
  const left = dueMs - Date.now();
  const target = targetHours * HOUR;
  const tol = toleranceHours * HOUR;
  return left > 0 && left <= target + tol && left >= target - tol;
}

function flagGet(prefix, key) {
  try {
    return localStorage.getItem(prefix + key) === '1';
  } catch {
    return false;
  }
}

function flagMark(prefix, key) {
  try {
    localStorage.setItem(prefix + key, '1');
  } catch {
    /* private mode */
  }
}

/** exam_date (YYYY-MM-DD) + optional start_time (HH:MM[:SS]) → ms */
function examDateTimeMs(examDate, startTime) {
  const datePart = String(examDate || '').slice(0, 10);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(datePart)) return NaN;
  const timePart = String(startTime || '').trim();
  let h = 9;
  let m = 0;
  if (timePart) {
    const parts = timePart.split(':');
    h = parseInt(parts[0], 10);
    m = parseInt(parts[1] || '0', 10);
    if (!Number.isFinite(h)) h = 9;
    if (!Number.isFinite(m)) m = 0;
  }
  const d = new Date(
    Number(datePart.slice(0, 4)),
    Number(datePart.slice(5, 7)) - 1,
    Number(datePart.slice(8, 10)),
    h,
    m,
    0,
    0
  );
  return d.getTime();
}

export async function runAssignmentDueRemindersOnce() {
  try {
    const { data, error } = await supabase
      .from('materials')
      .select('id, title, subject_id, due_at, is_published, is_delivered, material_type')
      .eq('material_type', 'assignment')
      .not('due_at', 'is', null)
      .limit(40);

    if (error || !data?.length) return;

    const subjectIds = [...new Set(data.map((m) => m.subject_id).filter(Boolean))];
    let names = {};
    if (subjectIds.length) {
      const { data: subs } = await supabase.from('subjects').select('id, name').in('id', subjectIds);
      names = Object.fromEntries((subs || []).map((s) => [s.id, s.name]));
    }

    for (const row of data) {
      if (row.is_published === false || row.is_delivered) continue;
      const dueMs = new Date(row.due_at).getTime();
      if (Number.isNaN(dueMs) || dueMs <= Date.now()) continue;

      const subjectName = names[row.subject_id] || 'مادة';
      const link = row.subject_id
        ? '/subject-details.html?id=' + encodeURIComponent(row.subject_id)
        : '/subjects.html';
      const dueText = new Date(row.due_at).toLocaleString('ar-EG', {
        dateStyle: 'medium',
        timeStyle: 'short'
      });

      if (windowHit(dueMs, 3, 0.75)) {
        const key = `${row.id}_3h`;
        if (!flagGet(FLAG_PREFIX, key)) {
          flagMark(FLAG_PREFIX, key);
          await showLocalNotification(subjectName, {
            body: `تذكير: باقي حوالي 3 ساعات على تسليم «${row.title || 'الواجب'}». آخر موعد: ${dueText}`,
            url: link,
            tag: `due-${row.id}-3h`
          });
        }
        continue;
      }

      if (windowHit(dueMs, 24, 2)) {
        const key = `${row.id}_24h`;
        if (!flagGet(FLAG_PREFIX, key)) {
          flagMark(FLAG_PREFIX, key);
          await showLocalNotification(subjectName, {
            body: `تذكير: باقي يوم على تسليم «${row.title || 'الواجب'}». آخر موعد: ${dueText}`,
            url: link,
            tag: `due-${row.id}-24h`
          });
        }
      }
    }
  } catch (err) {
    console.warn('[NUSC] assignment due reminders:', err);
  }
}

/**
 * تذكير امتحانات الفاينل المنشورة — قبل يوم وقبل 3 ساعات.
 * يعتمد على exam_date + start_time (أو 9 صباحًا لو مفيش وقت).
 */
export async function runFinalExamRemindersOnce() {
  try {
    const { data, error } = await supabase
      .from('final_exams')
      .select(
        'id, title, subject_id, exam_date, start_time, end_time, location, is_published'
      )
      .eq('is_published', true)
      .order('exam_date', { ascending: true })
      .limit(80);

    if (error || !data?.length) return;

    const subjectIds = [...new Set(data.map((m) => m.subject_id).filter(Boolean))];
    let names = {};
    if (subjectIds.length) {
      const { data: subs } = await supabase.from('subjects').select('id, name').in('id', subjectIds);
      names = Object.fromEntries((subs || []).map((s) => [s.id, s.name]));
    }

    for (const row of data) {
      if (row.is_published === false) continue;
      const examMs = examDateTimeMs(row.exam_date, row.start_time);
      if (Number.isNaN(examMs) || examMs <= Date.now()) continue;

      const subjectName = names[row.subject_id] || '';
      const title = row.title || subjectName || 'امتحان فاينل';
      const whenText = new Date(examMs).toLocaleString('ar-EG', {
        weekday: 'long',
        day: 'numeric',
        month: 'short',
        hour: 'numeric',
        minute: '2-digit'
      });
      const place = row.location ? ` — ${row.location}` : '';
      const link = '/final-exams.html';

      // ~3 ساعات
      if (windowHit(examMs, 3, 0.9)) {
        const key = `${row.id}_3h`;
        if (!flagGet(FINAL_FLAG_PREFIX, key)) {
          flagMark(FINAL_FLAG_PREFIX, key);
          await showLocalNotification('امتحان قرب!', {
            body: `باقي حوالي 3 ساعات على «${title}»${place}. الموعد: ${whenText}`,
            url: link,
            tag: `final-${row.id}-3h`
          });
        }
        continue;
      }

      // ~24 ساعة
      if (windowHit(examMs, 24, 2.5)) {
        const key = `${row.id}_24h`;
        if (!flagGet(FINAL_FLAG_PREFIX, key)) {
          flagMark(FINAL_FLAG_PREFIX, key);
          await showLocalNotification('تذكير فاينل', {
            body: `امتحان «${title}» بكرة تقريبًا (${whenText})${place}. راجع جدول الفاينل.`,
            url: link,
            tag: `final-${row.id}-24h`
          });
        }
        continue;
      }

      // صباح يوم الامتحان (~12 ساعة قبل — لو الامتحان بعد الظهر/المساء)
      if (windowHit(examMs, 12, 1.5)) {
        const key = `${row.id}_12h`;
        if (!flagGet(FINAL_FLAG_PREFIX, key)) {
          flagMark(FINAL_FLAG_PREFIX, key);
          await showLocalNotification('فاينل النهاردة', {
            body: `امتحان «${title}» النهاردة (${whenText})${place}. بالتوفيق!`,
            url: link,
            tag: `final-${row.id}-12h`
          });
        }
      }
    }
  } catch (err) {
    console.warn('[NUSC] final exam reminders:', err);
  }
}

/** تشغيل كل التذكيرات مرة واحدة (واجبات + فاينل) */
export async function runDueRemindersOnce() {
  await runAssignmentDueRemindersOnce();
  await runFinalExamRemindersOnce();
}

export default {
  runDueRemindersOnce,
  runAssignmentDueRemindersOnce,
  runFinalExamRemindersOnce
};
