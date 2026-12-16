/**
 * Admin — جدول امتحانات الفاينل (CRUD)
 */
import { supabase } from './supabase.js';
import { protectAdminPage } from './auth.js';
import { escapeHtml, formatTime, showEmpty, showError, showToast, initIcons } from './utils.js';

let editingId = null;
let subjects = [];

const $ = (id) => document.getElementById(id);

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

function subjectName(id) {
  if (!id) return '';
  const s = subjects.find((x) => String(x.id) === String(id));
  return s?.name || '';
}

function resetForm() {
  editingId = null;
  const form = $('exam-form');
  if (form) form.reset();
  if ($('is_published')) $('is_published').checked = true;
  if ($('sort_order')) $('sort_order').value = '0';
  if ($('form-panel')) $('form-panel').classList.add('hidden');
}

function openForm(item) {
  if ($('form-panel')) $('form-panel').classList.remove('hidden');
  if (!item) {
    editingId = null;
    if ($('exam-form')) $('exam-form').reset();
    if ($('is_published')) $('is_published').checked = true;
    if ($('sort_order')) $('sort_order').value = '0';
    $('title')?.focus();
    return;
  }
  editingId = item.id;
  if ($('subject_id')) $('subject_id').value = item.subject_id || '';
  if ($('title')) $('title').value = item.title || '';
  if ($('exam_date')) $('exam_date').value = String(item.exam_date || '').slice(0, 10);
  if ($('start_time')) $('start_time').value = String(item.start_time || '').slice(0, 5);
  if ($('end_time')) $('end_time').value = String(item.end_time || '').slice(0, 5);
  if ($('location')) $('location').value = item.location || '';
  if ($('instructor')) $('instructor').value = item.instructor || '';
  if ($('notes')) $('notes').value = item.notes || '';
  if ($('sort_order')) $('sort_order').value = String(item.sort_order ?? 0);
  if ($('is_published')) $('is_published').checked = item.is_published !== false;
  $('title')?.focus();
}

function collectPayload() {
  const title = String($('title')?.value || '').trim();
  const exam_date = String($('exam_date')?.value || '').trim();
  if (!title) throw new Error('اكتب عنوان الامتحان.');
  if (!exam_date) throw new Error('اختار تاريخ الامتحان.');

  const start_time = String($('start_time')?.value || '').trim() || null;
  const end_time = String($('end_time')?.value || '').trim() || null;
  if (start_time && end_time && end_time < start_time) {
    throw new Error('وقت النهاية لازم يكون بعد وقت البداية.');
  }

  const subject_id = String($('subject_id')?.value || '').trim() || null;
  const sort_order = Number($('sort_order')?.value);
  return {
    title,
    exam_date,
    start_time,
    end_time,
    location: String($('location')?.value || '').trim() || null,
    instructor: String($('instructor')?.value || '').trim() || null,
    notes: String($('notes')?.value || '').trim() || null,
    subject_id,
    sort_order: Number.isFinite(sort_order) ? sort_order : 0,
    is_published: !!$('is_published')?.checked
  };
}

async function loadSubjects() {
  const sel = $('subject_id');
  if (!sel) return;
  try {
    const { data, error } = await supabase
      .from('subjects')
      .select('id, name, is_published, is_active')
      .order('name', { ascending: true })
      .limit(300);
    if (error) throw error;
    subjects = data || [];
    const options =
      '<option value="">— بدون مادة مرتبطة —</option>' +
      subjects
        .map(
          (s) =>
            '<option value="' +
            escapeHtml(s.id) +
            '">' +
            escapeHtml(s.name || 'مادة') +
            (s.is_published === false || s.is_active === false ? ' (مخفية)' : '') +
            '</option>'
        )
        .join('');
    sel.innerHTML = options;
  } catch (err) {
    console.warn('[admin-final-exams] subjects', err);
  }
}

async function saveExam(e) {
  e.preventDefault();
  try {
    const payload = collectPayload();
    let error;
    if (editingId) {
      ({ error } = await supabase.from('final_exams').update(payload).eq('id', editingId));
    } else {
      ({ error } = await supabase.from('final_exams').insert(payload));
    }
    if (error) throw error;
    showToast(editingId ? 'تم تحديث الامتحان.' : 'تمت إضافة الامتحان.', 'success');
    resetForm();
    await loadList();
  } catch (err) {
    console.error(err);
    showToast(err?.message || 'تعذر الحفظ. تأكد من تنفيذ SQL وإن عندك صلاحية أدمن.', 'error');
  }
}

async function togglePublished(id, next) {
  const { error } = await supabase.from('final_exams').update({ is_published: next }).eq('id', id);
  if (error) {
    showToast(error.message || 'تعذر تغيير حالة النشر', 'error');
    return;
  }
  showToast(next ? 'اتنشر للطلاب.' : 'اتخفى عن الطلاب.', 'success');
  await loadList();
}

async function deleteExam(id) {
  if (!confirm('تحذف الامتحان ده من جدول الفاينل؟')) return;
  const { error } = await supabase.from('final_exams').delete().eq('id', id);
  if (error) {
    showToast(error.message || 'تعذر الحذف', 'error');
    return;
  }
  showToast('اتحذف.', 'success');
  if (editingId && String(editingId) === String(id)) resetForm();
  await loadList();
}

function renderList(rows) {
  const el = $('list');
  if (!el) return;
  if (!rows?.length) {
    showEmpty(el, 'لسه مفيش امتحانات. اضغط «+ امتحان» وأضف أول موعد.');
    return;
  }

  const sorted = [...rows].sort(
    (a, b) =>
      String(a.exam_date || '').localeCompare(String(b.exam_date || '')) ||
      String(a.start_time || '').localeCompare(String(b.start_time || '')) ||
      Number(a.sort_order || 0) - Number(b.sort_order || 0)
  );

  const groups = new Map();
  for (const row of sorted) {
    const key = String(row.exam_date || '').slice(0, 10) || 'بدون تاريخ';
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key).push(row);
  }

  el.innerHTML = [...groups.entries()]
    .map(([dateKey, exams]) => {
      const date = parseExamDate(dateKey);
      const dayLabel = date
        ? date.toLocaleDateString('ar-EG', {
            weekday: 'long',
            day: 'numeric',
            month: 'long',
            year: 'numeric'
          })
        : dateKey;
      const rel = relativeLabel(date);
      const cards = exams
        .map((item) => {
          const sub = subjectName(item.subject_id);
          const time =
            [formatTime(item.start_time), formatTime(item.end_time)].filter(Boolean).join(' – ') ||
            'بدون وقت';
          const published = item.is_published !== false;
          return (
            '<article class="exam-card">' +
            '<div class="exam-card-main">' +
            '<div class="exam-card-top">' +
            '<h4>' +
            escapeHtml(item.title || 'امتحان فاينل') +
            '</h4>' +
            '<span class="badge ' +
            (published ? 'badge-published' : 'badge-draft') +
            '">' +
            (published ? 'منشور' : 'مسودة') +
            '</span>' +
            '</div>' +
            '<div class="exam-card-meta">' +
            '<span>' +
            escapeHtml(time) +
            '</span>' +
            (sub ? '<span>' + escapeHtml(sub) + '</span>' : '') +
            (item.location ? '<span>' + escapeHtml(item.location) + '</span>' : '') +
            (item.instructor ? '<span>' + escapeHtml(item.instructor) + '</span>' : '') +
            '</div>' +
            (item.notes
              ? '<span class="exam-card-notes">' + escapeHtml(item.notes) + '</span>'
              : '') +
            '</div>' +
            '<div class="exam-card-actions">' +
            '<button type="button" class="btn btn-sm btn-outline" data-edit="' +
            escapeHtml(item.id) +
            '">تعديل</button>' +
            '<button type="button" class="btn btn-sm btn-secondary" data-toggle="' +
            escapeHtml(item.id) +
            '" data-pub="' +
            (published ? '0' : '1') +
            '">' +
            (published ? 'إخفاء' : 'نشر') +
            '</button>' +
            '<button type="button" class="btn btn-sm btn-danger" data-del="' +
            escapeHtml(item.id) +
            '">حذف</button>' +
            '</div>' +
            '</article>'
          );
        })
        .join('');

      return (
        '<div class="exam-day-title">' +
        '<span>' +
        escapeHtml(dayLabel) +
        '</span>' +
        '<span class="exam-day-count">' +
        exams.length +
        ' امتحان</span>' +
        (rel ? '<span class="exam-day-relative">' + escapeHtml(rel) + '</span>' : '') +
        '</div>' +
        cards
      );
    })
    .join('');

  el.querySelectorAll('[data-edit]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const item = rows.find((x) => String(x.id) === String(btn.dataset.edit));
      if (item) openForm(item);
    });
  });
  el.querySelectorAll('[data-toggle]').forEach((btn) => {
    btn.addEventListener('click', () => {
      togglePublished(btn.dataset.toggle, btn.dataset.pub === '1');
    });
  });
  el.querySelectorAll('[data-del]').forEach((btn) => {
    btn.addEventListener('click', () => deleteExam(btn.dataset.del));
  });
}

async function loadList() {
  const el = $('list');
  if (!el) return;
  try {
    const { data, error } = await supabase
      .from('final_exams')
      .select(
        'id, title, subject_id, exam_date, start_time, end_time, location, instructor, notes, is_published, sort_order, created_at'
      )
      .order('exam_date', { ascending: true })
      .order('start_time', { ascending: true })
      .order('sort_order', { ascending: true })
      .limit(300);
    if (error) throw error;
    renderList(data || []);
  } catch (err) {
    console.error(err);
    showError(
      el,
      'تعذر تحميل جدول الفاينل. نفّذ الملف supabase/final_exams.sql في Supabase ثم حدّث الصفحة.'
    );
  }
}

async function init() {
  const ok = await protectAdminPage();
  if (!ok) return;
  document.documentElement.classList.remove('admin-auth-pending');
  initIcons();

  $('add-btn')?.addEventListener('click', () => openForm(null));
  $('cancel-btn')?.addEventListener('click', resetForm);
  $('exam-form')?.addEventListener('submit', saveExam);

  await loadSubjects();
  await loadList();
}

init();
