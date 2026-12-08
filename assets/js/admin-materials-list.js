/**
 * عرض محتوى المواد منظم حسب المادة (قائمة مواد → محتويات المادة)
 */
import { supabase } from './supabase.js';
import { escapeHtml, showEmpty, showError, showToast, initIcons } from './utils.js';

const typeLabels = {
  lecture: 'المحاضرات',
  section: 'السكاشن',
  assignment: 'الواجبات',
  past_exam: 'امتحانات سابقة',
  summary: 'ملخصات المادة',
  notes: 'المحاضرات',
  exam: 'المحاضرات',
  other: 'المحاضرات',
  pdf: 'المحاضرات',
  slides: 'المحاضرات'
};

function isMissingMaterialColumn(error, column) {
  const text = `${error?.message || ''} ${error?.details || ''}`.toLowerCase();
  return (
    text.includes(`could not find the '${column.toLowerCase()}' column`) ||
    text.includes(`column "${column.toLowerCase()}" does not exist`) ||
    text.includes(`column ${column.toLowerCase()} does not exist`) ||
    text.includes(`materials.${column.toLowerCase()}`)
  );
}

export function renderMaterialsBySubject(ctx) {
  const {
    el,
    materialsCache,
    subjectNames,
    selectedSubjectId,
    setSelectedSubjectId,
    reload,
    openEditForm,
    onAttachSolutionRequest
  } = ctx;

  if (!materialsCache.length) {
    setSelectedSubjectId(null);
    showEmpty(el, 'لسه مفيش ملفات مرفوعة. اضغط «رفع ملف» عشان تبدأ.');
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
    <p class="text-sm text-muted mb-2">اختار المادة عشان تشوف محتواها منظم.</p>
    <div class="flex flex-col gap-2">
      ${ordered
        .map((id) => {
          const items = groups.get(id) || [];
          const name =
            id === '__none__'
              ? 'بدون مادة محددة'
              : subjectNames.get(id) || 'مادة غير معروفة';
          const count = items.length;
          return `
        <button type="button" class="card text-right" data-open-subject="${escapeHtml(String(id))}" style="cursor:pointer;width:100%;border:1px solid var(--border);">
          <div class="flex justify-between items-center gap-2 flex-wrap">
            <div>
              <h3 class="card-title" style="margin:0">${escapeHtml(name)}</h3>
              <p class="text-sm text-muted" style="margin:4px 0 0">${count ? `${count} ملف` : 'مفيش ملفات لسه'}</p>
            </div>
            <span class="badge badge-primary">${count}</span>
          </div>
        </button>`;
        })
        .join('')}
    </div>`;

  el.querySelectorAll('[data-open-subject]').forEach((btn) => {
    btn.addEventListener('click', () => {
      setSelectedSubjectId(btn.dataset.openSubject);
      renderMaterialsBySubject({ ...ctx, selectedSubjectId: btn.dataset.openSubject });
      window.scrollTo({ top: 0, behavior: 'smooth' });
    });
  });
  initIcons();
}

function renderMaterialCard(item) {
  const label = typeLabels[item.material_type] || 'المحاضرات';
  const isAssignment = item.material_type === 'assignment';
  const hasSolution = !!item.solution_image_path;
  const hasSubmitLink = !!item.submission_url;
  let statusBadge = '<span class="badge badge-success">منشور</span>';
  if (item.is_published === false) statusBadge = '<span class="badge badge-warning">مسودة</span>';
  else if (item.publish_at && new Date(item.publish_at).getTime() > Date.now()) {
    statusBadge =
      '<span class="badge badge-primary">مجدول: ' +
      escapeHtml(new Date(item.publish_at).toLocaleString('ar-EG', { dateStyle: 'short', timeStyle: 'short' })) +
      '</span>';
  }
  return `<article class="card mb-2">
          <div class="flex justify-between items-center flex-wrap gap-1">
            <div>
              <h3 class="card-title">${item.is_pinned ? '📌 ' : ''}${escapeHtml(item.title)}</h3>
              <p class="text-sm text-muted">${escapeHtml(label)}</p>
              <div class="flex gap-1 flex-wrap mt-1">${statusBadge}</div>
              ${item.description ? `<p class="text-sm mt-1">${escapeHtml(item.description)}</p>` : ''}
              ${item.admin_note ? `<p class="text-sm mt-1 text-muted">ملاحظة: ${escapeHtml(item.admin_note)}</p>` : ''}
              ${item.due_at ? `<p class="text-sm mt-1">آخر موعد: ${escapeHtml(new Date(item.due_at).toLocaleString('ar-EG'))}</p>` : ''}
              ${isAssignment && item.is_delivered ? '<p class="text-sm mt-1"><span class="badge">تم التسليم</span></p>' : ''}
              ${hasSolution ? '<p class="text-sm mt-1"><span class="badge badge-success">فيه صورة حل</span></p>' : ''}
              ${hasSubmitLink ? '<p class="text-sm mt-1"><span class="badge badge-primary">فيه رابط تسليم</span></p>' : ''}
              ${item.download_count ? `<p class="text-sm mt-1 text-muted">تنزيلات: ${escapeHtml(String(item.download_count))}</p>` : ''}
            </div>
            <div class="flex gap-1 flex-wrap">
              ${isAssignment ? (item.is_delivered
                ? `<button type="button" class="btn btn-sm btn-outline" data-toggle-delivered="${item.id}" data-delivered="1">إلغاء تم التسليم</button>`
                : `<button type="button" class="btn btn-sm btn-primary" data-toggle-delivered="${item.id}" data-delivered="0">تم التسليم</button>`) : ''}
              ${isAssignment ? `<button type="button" class="btn btn-sm btn-outline" data-edit-due="${item.id}">تعديل الموعد</button>` : ''}
              <button type="button" class="btn btn-sm btn-outline" data-pin="${item.id}" data-pinned="${item.is_pinned ? '1' : '0'}">${item.is_pinned ? 'إلغاء التثبيت' : 'تثبيت'}</button>
              <button type="button" class="btn btn-sm btn-outline" data-edit="${item.id}">تعديل</button>
              ${isAssignment && !hasSolution ? `<button type="button" class="btn btn-sm btn-outline" data-attach-solution="${item.id}">صورة الحل</button>` : ''}
              <button type="button" class="btn btn-sm btn-danger" data-delete="${item.id}">حذف</button>
            </div>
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

  const typeOrder = ['lecture', 'section', 'assignment', 'summary', 'past_exam', 'notes', 'exam', 'other', 'pdf', 'slides'];
  const byType = new Map();
  for (const item of items) {
    const t = item.material_type || 'other';
    if (!byType.has(t)) byType.set(t, []);
    byType.get(t).push(item);
  }
  const typeKeys = [
    ...typeOrder.filter((t) => byType.has(t)),
    ...Array.from(byType.keys()).filter((t) => !typeOrder.includes(t))
  ];

  let body = '';
  if (!items.length) {
    body = '<p class="text-sm text-muted">مفيش ملفات جوه المادة دي لسه.</p>';
  } else {
    body = typeKeys
      .map((t) => {
        const list = byType.get(t) || [];
        const label = typeLabels[t] || t;
        return `
        <section class="mb-3">
          <h3 class="text-sm mb-1" style="font-weight:700;color:var(--text-muted)">${escapeHtml(label)} · ${list.length}</h3>
          ${list.map((item) => renderMaterialCard(item)).join('')}
        </section>`;
      })
      .join('');
  }

  el.innerHTML = `
    <div class="flex items-center gap-2 mb-2 flex-wrap">
      <button type="button" class="btn btn-sm btn-outline" id="back-to-subjects">← كل المواد</button>
      <div>
        <h2 style="font-size:1.05rem;margin:0">${escapeHtml(name)}</h2>
        <p class="text-sm text-muted" style="margin:2px 0 0">${items.length} ملف</p>
      </div>
    </div>
    ${body}`;

  document.getElementById('back-to-subjects')?.addEventListener('click', () => {
    setSelectedSubjectId(null);
    renderMaterialsBySubject({ ...ctx, selectedSubjectId: null });
    window.scrollTo({ top: 0, behavior: 'smooth' });
  });

  bindMaterialActions(ctx, el);
}
