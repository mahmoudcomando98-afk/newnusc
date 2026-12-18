/**
 * محتوى المواد: قائمة مواد → داخل المادة تبويبات (محاضرات/سكاشن/...)
 * تصميم مناسب للموبايل
 */
import { supabase } from './supabase.js';
import { escapeHtml, showEmpty, showToast, initIcons } from './utils.js';

const typeLabels = {
  lecture: 'المحاضرات',
  section: 'السكاشن',
  assignment: 'الواجبات',
  past_exam: 'امتحانات سابقة',
  summary: 'ملخصات',
  notes: 'المحاضرات',
  exam: 'المحاضرات',
  other: 'أخرى',
  pdf: 'المحاضرات',
  slides: 'المحاضرات'
};

/** أنواع التبويبات الثابتة بالترتيب */
const TAB_TYPES = [
  { key: 'all', label: 'الكل' },
  { key: 'lecture', label: 'محاضرات', match: ['lecture', 'notes', 'exam', 'pdf', 'slides'] },
  { key: 'section', label: 'سكاشن', match: ['section'] },
  { key: 'assignment', label: 'واجبات', match: ['assignment'] },
  { key: 'summary', label: 'ملخصات', match: ['summary'] },
  { key: 'past_exam', label: 'امتحانات', match: ['past_exam'] }
];

/** تبويب النوع الحالي لكل مادة مفتوحة */
const activeTypeBySubject = new Map();

function isMissingMaterialColumn(error, column) {
  const text = `${error?.message || ''} ${error?.details || ''}`.toLowerCase();
  return (
    text.includes(`could not find the '${column.toLowerCase()}' column`) ||
    text.includes(`column "${column.toLowerCase()}" does not exist`) ||
    text.includes(`column ${column.toLowerCase()} does not exist`) ||
    text.includes(`materials.${column.toLowerCase()}`)
  );
}

function normalizeType(t) {
  return String(t || 'other').toLowerCase();
}

function matchesTab(item, tabKey) {
  if (tabKey === 'all') return true;
  const tab = TAB_TYPES.find((t) => t.key === tabKey);
  if (!tab || !tab.match) return normalizeType(item.material_type) === tabKey;
  return tab.match.includes(normalizeType(item.material_type));
}

function countForTab(items, tabKey) {
  return items.filter((item) => matchesTab(item, tabKey)).length;
}

export function renderMaterialsBySubject(ctx) {
  const { materialsCache, setSelectedSubjectId, selectedSubjectId } = ctx;

  if (!materialsCache.length) {
    setSelectedSubjectId(null);
    showEmpty(ctx.el, 'لسه مفيش ملفات مرفوعة. اضغط «رفع ملف» عشان تبدأ.');
    return;
  }

  if (selectedSubjectId) {
    renderSubjectMaterials(ctx, selectedSubjectId);
    return;
  }
  renderSubjectsOverview(ctx);
}

function groupMaterialsBySubject(materialsCache) {
  const groups = new Map();
  for (const item of materialsCache) {
    const key = item.subject_id || '__none__';
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key).push(item);
  }
  return groups;
}

function renderSubjectsOverview(ctx) {
  const { el, materialsCache, subjectNames, setSelectedSubjectId } = ctx;
  const groups = groupMaterialsBySubject(materialsCache);

  const subjectIds = Array.from(subjectNames.keys());
  const ordered = [];
  for (const id of subjectIds) {
    if (groups.has(id)) ordered.push(id);
  }
  for (const id of groups.keys()) {
    if (!ordered.includes(id)) ordered.push(id);
  }
  for (const id of subjectIds) {
    if (!ordered.includes(id)) ordered.push(id);
  }

  el.innerHTML = `
    <p class="am-hint">اختار المادة عشان تشوف محتواها.</p>
    <div class="am-subject-list">
      ${ordered
        .map((id) => {
          const items = groups.get(id) || [];
          const name =
            id === '__none__'
              ? 'بدون مادة محددة'
              : subjectNames.get(id) || 'مادة غير معروفة';
          const count = items.length;
          const lectures = countForTab(items, 'lecture');
          const sections = countForTab(items, 'section');
          const assignments = countForTab(items, 'assignment');
          return `
        <button type="button" class="am-subject-card" data-open-subject="${escapeHtml(String(id))}">
          <div class="am-subject-card-main">
            <span class="am-subject-name">${escapeHtml(name)}</span>
            <span class="am-subject-count">${count}</span>
          </div>
          <div class="am-subject-meta">
            ${lectures ? `<span>محاضرات ${lectures}</span>` : ''}
            ${sections ? `<span>سكاشن ${sections}</span>` : ''}
            ${assignments ? `<span>واجبات ${assignments}</span>` : ''}
            ${!count ? '<span>مفيش ملفات</span>' : ''}
          </div>
        </button>`;
        })
        .join('')}
    </div>`;

  el.querySelectorAll('[data-open-subject]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const id = btn.dataset.openSubject;
      if (!activeTypeBySubject.has(id)) activeTypeBySubject.set(id, 'all');
      setSelectedSubjectId(id);
      renderMaterialsBySubject({ ...ctx, selectedSubjectId: id });
      window.scrollTo({ top: 0, behavior: 'smooth' });
    });
  });
  initIcons();
}

function renderMaterialCard(item) {
  const isAssignment = normalizeType(item.material_type) === 'assignment';
  const hasSolution = !!item.solution_image_path;
  const hasSubmitLink = !!item.submission_url;
  let statusBadge = '<span class="badge badge-success">منشور</span>';
  if (item.is_published === false) statusBadge = '<span class="badge badge-warning">مسودة</span>';
  else if (item.publish_at && new Date(item.publish_at).getTime() > Date.now()) {
    statusBadge =
      '<span class="badge badge-primary">مجدول</span>';
  }

  return `<article class="am-file-card">
    <div class="am-file-head">
      <h3 class="am-file-title">${item.is_pinned ? '📌 ' : ''}${escapeHtml(item.title)}</h3>
      <div class="am-file-badges">${statusBadge}</div>
    </div>
    ${item.description ? `<p class="am-file-desc">${escapeHtml(item.description)}</p>` : ''}
    ${item.admin_note ? `<p class="am-file-note">${escapeHtml(item.admin_note)}</p>` : ''}
    ${item.due_at ? `<p class="am-file-meta">آخر موعد: ${escapeHtml(new Date(item.due_at).toLocaleString('ar-EG'))}</p>` : ''}
    ${isAssignment && item.is_delivered ? '<p class="am-file-meta"><span class="badge">تم التسليم</span></p>' : ''}
    ${hasSolution ? '<p class="am-file-meta"><span class="badge badge-success">صورة حل</span></p>' : ''}
    ${hasSubmitLink ? '<p class="am-file-meta"><span class="badge badge-primary">رابط تسليم</span></p>' : ''}
    ${(item.video_url || item.video_path) ? '<p class="am-file-meta"><span class="badge badge-primary">فيديو</span></p>' : ''}
    <div class="am-file-actions">
      ${isAssignment
        ? item.is_delivered
          ? `<button type="button" class="btn btn-sm btn-outline" data-toggle-delivered="${item.id}" data-delivered="1">إلغاء تم التسليم</button>`
          : `<button type="button" class="btn btn-sm btn-primary" data-toggle-delivered="${item.id}" data-delivered="0">تم التسليم</button>`
        : ''}
      ${isAssignment ? `<button type="button" class="btn btn-sm btn-outline" data-edit-due="${item.id}">تعديل الموعد</button>` : ''}
      <button type="button" class="btn btn-sm btn-outline" data-pin="${item.id}" data-pinned="${item.is_pinned ? '1' : '0'}">${item.is_pinned ? 'إلغاء التثبيت' : 'تثبيت'}</button>
      <button type="button" class="btn btn-sm btn-outline" data-edit="${item.id}">تعديل</button>
      ${isAssignment && !hasSolution ? `<button type="button" class="btn btn-sm btn-outline" data-attach-solution="${item.id}">صورة الحل</button>` : ''}
      <button type="button" class="btn btn-sm btn-danger" data-delete="${item.id}">حذف</button>
    </div>
  </article>`;
}

function bindMaterialActions(ctx, el) {
  const { materialsCache, reload, openEditForm, onAttachSolutionRequest } = ctx;

  el.querySelectorAll('[data-pin]').forEach((button) => {
    button.addEventListener('click', async () => {
      const id = button.dataset.pin;
      const currently = button.dataset.pinned === '1';
      const next = !currently;
      button.disabled = true;
      try {
        const { error } = await supabase.from('materials').update({ is_pinned: next }).eq('id', id);
        if (error) {
          if (isMissingMaterialColumn(error, 'is_pinned')) {
            showToast('نفّذ SQL: ALTER TABLE materials ADD COLUMN is_pinned BOOLEAN DEFAULT false;', 'error');
          } else showToast(error.message || 'تعذر تحديث التثبيت.', 'error');
          return;
        }
        showToast(next ? 'الملف اتثبّت فوق.' : 'اتشال التثبيت.', 'success');
        await reload();
      } catch (err) {
        console.error(err);
        showToast('تعذر تحديث التثبيت.', 'error');
      } finally {
        button.disabled = false;
      }
    });
  });

  el.querySelectorAll('[data-edit]').forEach((button) => {
    button.addEventListener('click', () => {
      const item = materialsCache.find((entry) => String(entry.id) === String(button.dataset.edit));
      if (item) openEditForm(item);
    });
  });

  el.querySelectorAll('[data-toggle-delivered]').forEach((button) => {
    button.addEventListener('click', async () => {
      const id = button.dataset.toggleDelivered;
      const currently = button.dataset.delivered === '1';
      const next = !currently;
      button.disabled = true;
      try {
        const { error } = await supabase.from('materials').update({ is_delivered: next }).eq('id', id);
        if (error) {
          if (isMissingMaterialColumn(error, 'is_delivered')) showToast('لازم تضيف عمود is_delivered في Supabase.', 'error');
          else showToast(error.message || 'تعذر تحديث الحالة.', 'error');
          return;
        }
        showToast(next ? 'اتعلّم: تم التسليم.' : 'اتشالت حالة تم التسليم.', 'success');
        await reload();
      } catch (err) {
        console.error(err);
        showToast('تعذر تحديث الحالة.', 'error');
      } finally {
        button.disabled = false;
      }
    });
  });

  el.querySelectorAll('[data-edit-due]').forEach((button) => {
    button.addEventListener('click', () => {
      const item = materialsCache.find((entry) => String(entry.id) === String(button.dataset.editDue));
      if (item) openEditForm(item);
    });
  });

  el.querySelectorAll('[data-attach-solution]').forEach((button) => {
    button.addEventListener('click', () => {
      onAttachSolutionRequest(button.dataset.attachSolution);
    });
  });

  el.querySelectorAll('[data-delete]').forEach((button) => {
    button.addEventListener('click', async () => {
      const id = button.dataset.delete;
      if (!confirm('حذف الملف؟')) return;
      button.disabled = true;
      try {
        const item = materialsCache.find((entry) => String(entry.id) === String(id));
        const { error } = await supabase.from('materials').delete().eq('id', id);
        if (error) {
          showToast(error.message || 'تعذر الحذف.', 'error');
          return;
        }
        const paths = [];
        if (item?.file_path) paths.push(item.file_path);
        if (item?.solution_image_path) paths.push(item.solution_image_path);
        if (paths.length) await supabase.storage.from('materials').remove(paths).catch(() => {});
        showToast('تم حذف الملف.', 'success');
        await reload();
      } catch (err) {
        console.error(err);
        showToast('تعذر الحذف.', 'error');
      } finally {
        button.disabled = false;
      }
    });
  });

  initIcons();
}

function renderSubjectMaterials(ctx, subjectId) {
  const { el, materialsCache, subjectNames, setSelectedSubjectId } = ctx;
  const name =
    subjectId === '__none__'
      ? 'بدون مادة محددة'
      : subjectNames.get(subjectId) || 'مادة';
  const items = materialsCache.filter((m) => String(m.subject_id || '__none__') === String(subjectId));

  let activeTab = activeTypeBySubject.get(subjectId) || 'all';
  // لو التبويب الحالي فاضي، رجّع للكل
  if (activeTab !== 'all' && countForTab(items, activeTab) === 0) {
    activeTab = 'all';
    activeTypeBySubject.set(subjectId, 'all');
  }

  const filtered = items.filter((item) => matchesTab(item, activeTab));

  const tabsHtml = TAB_TYPES.map((tab) => {
    const n = countForTab(items, tab.key);
    // نخفي تبويب فاضي ما عدا «الكل»
    if (tab.key !== 'all' && n === 0) return '';
    const active = tab.key === activeTab ? ' is-active' : '';
    return `<button type="button" class="am-type-tab${active}" data-type-tab="${tab.key}">${escapeHtml(tab.label)}${tab.key === 'all' ? '' : ` (${n})`}</button>`;
  }).join('');

  let body = '';
  if (!items.length) {
    body = '<p class="am-empty">مفيش ملفات جوه المادة دي لسه.</p>';
  } else if (!filtered.length) {
    body = '<p class="am-empty">مفيش ملفات في القسم ده.</p>';
  } else {
    body = `<div class="am-file-list">${filtered.map((item) => renderMaterialCard(item)).join('')}</div>`;
  }

  el.innerHTML = `
    <div class="am-subject-header">
      <button type="button" class="btn btn-sm btn-outline am-back-btn" id="back-to-subjects">← رجوع</button>
      <div class="am-subject-header-text">
        <h2 class="am-subject-title">${escapeHtml(name)}</h2>
        <p class="am-subject-sub">${items.length} ملف</p>
      </div>
    </div>
    <div class="am-type-tabs" role="tablist" aria-label="أقسام المحتوى">${tabsHtml}</div>
    ${body}`;

  document.getElementById('back-to-subjects')?.addEventListener('click', () => {
    setSelectedSubjectId(null);
    renderMaterialsBySubject({ ...ctx, selectedSubjectId: null });
    window.scrollTo({ top: 0, behavior: 'smooth' });
  });

  el.querySelectorAll('[data-type-tab]').forEach((btn) => {
    btn.addEventListener('click', () => {
      activeTypeBySubject.set(subjectId, btn.dataset.typeTab);
      renderSubjectMaterials(ctx, subjectId);
    });
  });

  bindMaterialActions(ctx, el);
}
