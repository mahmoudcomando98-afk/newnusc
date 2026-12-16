import { protectPage } from './auth.js';
import {
  escapeHtml,
  formatTime,
  showEmpty,
  showError,
  initIcons,
  setActiveNav
} from './utils.js';
import { fetchFinalExams, fetchSubjectNames } from './data-api.js';
import { cachedStaleWhileRevalidate } from './cache.js';

const TTL = 3 * 60 * 1000;

function parseExamDate(value) {
  const raw = String(value || '').slice(0, 10);
  const match = raw.match(/^(\d{4})-(\d{2})-(\d{2})$/);
  if (!match) return null;
  const date = new Date(Number(match[1]), Number(match[2]) - 1, Number(match[3]));
  return Number.isNaN(date.getTime()) ? null : date;
}

function relativeLabel(date) {
  if (!date) return '';
  const today = new Date();
  today.setHours(0, 0, 0, 0);
  const target = new Date(date);
  target.setHours(0, 0, 0, 0);
  const diffDays = Math.round((target - today) / 86400000);
  if (diffDays === 0) return 'اليوم';
  if (diffDays === 1) return 'غدًا';
  if (diffDays === 2) return 'بعد يومين';
  if (diffDays > 2) return `بعد ${diffDays} يوم`;
  if (diffDays === -1) return 'أمس';
  return `منذ ${Math.abs(diffDays)} يوم`;
}

function metaItem(icon, label) {
  const text = String(label || '').trim();
  if (!text) return '';
  return (
    '<span class="final-exam-meta-item"><span data-icon="' +
    escapeHtml(icon) +
    '" aria-hidden="true"></span><span>' +
    escapeHtml(text) +
    '</span></span>'
  );
}

function setSummary(rows) {
  const totalEl = document.getElementById('final-total');
  const upcomingEl = document.getElementById('final-upcoming');
  const nextEl = document.getElementById('final-next');
  if (!totalEl || !upcomingEl || !nextEl) return;

  const today = new Date();
  today.setHours(0, 0, 0, 0);
  const upcoming = rows.filter((exam) => {
    const date = parseExamDate(exam.exam_date);
    return date && date >= today;
  });
  totalEl.textContent = String(rows.length);
  upcomingEl.textContent = String(upcoming.length);
  if (upcoming.length) {
    const next = upcoming[0];
    const date = parseExamDate(next.exam_date);
    const dateLabel = date
      ? date.toLocaleDateString('ar-EG', { day: 'numeric', month: 'short' })
      : '';
    nextEl.textContent = `${next.title || 'امتحان فاينل'}${dateLabel ? ' · ' + dateLabel : ''}`;
  } else {
    nextEl.textContent = '—';
  }
}

function renderFinalExams(rows, subjectNames) {
  const el = document.getElementById('final-exams-content');
  if (!el) return;
  el.setAttribute('aria-busy', 'false');
  setSummary(rows || []);

  const sorted = [...(rows || [])].sort((a, b) => {
    return (
      String(a.exam_date || '').localeCompare(String(b.exam_date || '')) ||
      String(a.start_time || '').localeCompare(String(b.start_time || '')) ||
      Number(a.sort_order || 0) - Number(b.sort_order || 0)
    );
  });

  if (!sorted.length) {
    showEmpty(el, 'لسه مفيش جدول فاينل منشور.');
    return;
  }

  const groups = new Map();
  for (const row of sorted) {
    const key = String(row.exam_date || '').slice(0, 10) || 'بدون تاريخ';
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key).push(row);
  }

  el.innerHTML = [...groups.entries()]
    .map(([dateKey, exams]) => {
      const date = parseExamDate(dateKey);
      const weekday = date ? date.toLocaleDateString('ar-EG', { weekday: 'long' }) : 'بدون تاريخ';
      const dayMonth = date
        ? date.toLocaleDateString('ar-EG', { day: 'numeric', month: 'long', year: 'numeric' })
        : dateKey;
      const relative = relativeLabel(date);
      const rowsHtml = exams
        .map((exam) => {
          const subjectName =
            (subjectNames && subjectNames[exam.subject_id]) || exam.subject_name || '';
          const title = exam.title || subjectName || 'امتحان فاينل';
          const meta =
            metaItem('book', subjectName && subjectName !== title ? subjectName : '') +
            metaItem('pin', exam.location) +
            metaItem('user', exam.instructor);
          return (
            '<div class="final-exam-row">' +
            '<div class="final-exam-time"><strong>' +
            escapeHtml(formatTime(exam.start_time) || '—') +
            '</strong>' +
            (exam.end_time ? '<small>لحد ' + escapeHtml(formatTime(exam.end_time)) + '</small>' : '') +
            '</div>' +
            '<div class="final-exam-main"><div class="final-exam-title">' +
            escapeHtml(title) +
            '</div>' +
            (meta ? '<div class="final-exam-meta">' + meta + '</div>' : '') +
            (exam.notes ? '<div class="final-exam-notes">' + escapeHtml(exam.notes) + '</div>' : '') +
            '</div>' +
            '<span class="final-exam-badge">فاينل</span>' +
            '</div>'
          );
        })
        .join('');

      return (
        '<section class="final-day-block" aria-label="' +
        escapeHtml(dayMonth) +
        '"><div class="final-day-head"><span class="final-day-date"><strong>' +
        escapeHtml(date ? String(date.getDate()).padStart(2, '0') : '—') +
        '</strong><span>' +
        escapeHtml(weekday + ' · ' + dayMonth) +
        '</span></span>' +
        '<span class="final-day-count">' +
        exams.length +
        (exams.length === 1 ? ' امتحان' : ' امتحانات') +
        '</span>' +
        (relative ? '<span class="final-day-relative">' + escapeHtml(relative) + '</span>' : '') +
        '</div>' +
        rowsHtml +
        '</section>'
      );
    })
    .join('');
  initIcons();
}

async function loadFinalExams() {
  const el = document.getElementById('final-exams-content');
  if (!el) return;
  try {
    const data = await cachedStaleWhileRevalidate(
      'final_exams_page_v1',
      async () => {
        const rows = await fetchFinalExams(100);
        const ids = [...new Set(rows.map((exam) => exam.subject_id).filter(Boolean))];
        const names = await fetchSubjectNames(ids);
        return { rows, names };
      },
      { ttlMs: TTL, onUpdate: (fresh) => renderFinalExams(fresh.rows, fresh.names) }
    );
    renderFinalExams(data.rows, data.names);
  } catch (error) {
    console.error('[final-exams] load failed:', error);
    el.setAttribute('aria-busy', 'false');
    setSummary([]);
    showError(el, 'تعذر تحميل جدول الفاينل.');
  }
}

async function init() {
  const result = await protectPage();
  if (!result) return;
  setActiveNav('schedule');
  initIcons();
  // إشعار محلي لما امتحان الفاينل يقرب (24س / 12س / 3س)
  import('./due-reminders.js')
    .then((m) => m.runFinalExamRemindersOnce())
    .catch(() => {});
  await loadFinalExams();
}

init();
