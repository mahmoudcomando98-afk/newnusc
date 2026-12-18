import { supabase } from './supabase.js';
import { protectAdminPage } from './auth.js';
import { escapeHtml, formatFileSize, showEmpty, showError, showToast, withLoading, initIcons, timeAgo } from './utils.js';
import { MAX_UPLOAD_BYTES, formatBytes, uploadWithProgress, hideUploadProgress } from './upload-with-progress.js';
import { renderMaterialsBySubject } from './admin-materials-list.js';

let profile = null;
let subjectNames = new Map();
let attachTargetId = null;
let materialsCache = [];
let selectedSubjectId = null;
let editingId = null;
let editingOriginal = null;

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

async function notifyAssignmentSafe(opts) {
  try {
    const mod = await import('./assignment-notify.js');
    if (typeof mod.notifyAssignmentToStudents === 'function') {
      await mod.notifyAssignmentToStudents(opts);
    }
  } catch (err) {
    console.warn('[NUSC] assignment notify skipped:', err);
  }
}

function normalizeVideoUrl(raw) {
  const s = String(raw || '').trim();
  if (!s) return null;
  try {
    const u = new URL(s);
    if (!/^https?:$/i.test(u.protocol)) return null;
    return u.href.slice(0, 800);
  } catch {
    return null;
  }
}

function updateDueDateVisibility() {
  const isAssignment = document.getElementById('material_type').value === 'assignment';
  document.getElementById('due-date-group').classList.toggle('hidden', !isAssignment);
}

function formatDateTimeLocal(value) {
  if (!value) return '';
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return '';
  return new Date(date.getTime() - date.getTimezoneOffset() * 60000).toISOString().slice(0, 16);
}

function setDeliveredUI(delivered) {
  const flag = document.getElementById('is_delivered');
  const hint = document.getElementById('delivered-hint');
  const dueHint = document.getElementById('due-hint');
  const btn = document.getElementById('mark-delivered');
  if (flag) flag.value = delivered ? '1' : '0';
  if (hint) hint.classList.toggle('hidden', !delivered);
  if (dueHint) dueHint.classList.toggle('hidden', !!delivered);
  if (btn) {
    btn.textContent = delivered ? 'إلغاء تم التسليم' : 'تم التسليم';
    btn.classList.toggle('btn-primary', !delivered);
    btn.classList.toggle('btn-outline', !!delivered);
  }
}

function isDeliveredFlag() {
  return document.getElementById('is_delivered')?.value === '1';
}

function normalizeSubmissionUrl(raw) {
  const s = String(raw || '').trim();
  if (!s) return null;
  try {
    const u = new URL(s);
    if (u.protocol !== 'http:' && u.protocol !== 'https:') return null;
    return u.href;
  } catch {
    return null;
  }
}

function readPublishState() {
  const published = document.getElementById('is_published')?.checked !== false;
  const raw = document.getElementById('publish_at')?.value || '';
  let publishAt = null;
  if (raw) {
    const d = new Date(raw);
    if (!Number.isNaN(d.getTime())) publishAt = d.toISOString();
  }
  return { is_published: published, publish_at: publishAt };
}

function resetFormMode() {
  editingId = null;
  editingOriginal = null;
  document.getElementById('edit_id').value = '';
  document.getElementById('form-heading').textContent = 'رفع ملف جديد';
  document.getElementById('submit-btn').textContent = 'ارفع الملف';
  document.getElementById('file-label').textContent = 'الملف *';
  document.getElementById('file').required = true;
  document.getElementById('mat-form').reset();
  const v = document.getElementById('video_url');
  if (v) v.value = '';
  const vf = document.getElementById('video_file');
  if (vf) vf.value = '';
  const cv = document.getElementById('clear_video');
  if (cv) cv.checked = false;
  const noteReset = document.getElementById('admin_note');
  if (noteReset) noteReset.value = '';
  document.getElementById('material_type').value = 'lecture';
  document.getElementById('due_at').value = '';
  const subUrlReset = document.getElementById('submission_url');
  if (subUrlReset) subUrlReset.value = '';
  const pub = document.getElementById('is_published');
  if (pub) pub.checked = true;
  const pat = document.getElementById('publish_at');
  if (pat) pat.value = '';
  setDeliveredUI(false);
  updateDueDateVisibility();
}

function openCreateForm() {
  resetFormMode();
  document.getElementById('form-panel').classList.remove('hidden');
  document.getElementById('title').focus();
}

function openEditForm(item) {
  editingId = item.id;
  editingOriginal = item;
  document.getElementById('edit_id').value = item.id;
  document.getElementById('form-heading').textContent = 'تعديل ملف';
  document.getElementById('submit-btn').textContent = 'حفظ التعديلات';
  document.getElementById('file-label').textContent = 'استبدال الملف (اختياري)';
  document.getElementById('file').required = false;
  document.getElementById('file').value = '';
  document.getElementById('solution_image').value = '';
  document.getElementById('title').value = item.title || '';
  document.getElementById('subject_id').value = item.subject_id || '';
  document.getElementById('material_type').value = item.material_type || 'lecture';
  document.getElementById('description').value = item.description || '';
  const noteEl = document.getElementById('admin_note');
  if (noteEl) noteEl.value = item.admin_note || '';
  document.getElementById('due_at').value = formatDateTimeLocal(item.due_at);
  const subUrlEdit = document.getElementById('submission_url');
  if (subUrlEdit) subUrlEdit.value = item.submission_url || '';
  const videoEdit = document.getElementById('video_url');
  if (videoEdit) videoEdit.value = item.video_url || '';
  const vfEdit = document.getElementById('video_file');
  if (vfEdit) vfEdit.value = '';
  const cvEdit = document.getElementById('clear_video');
  if (cvEdit) cvEdit.checked = false;
  const videoHint = document.getElementById('video-file-hint');
  if (videoHint) {
    videoHint.textContent = item.video_path
      ? 'في فيديو مرفوع حالياً. ارفع ملف جديد للاستبدال، أو فعّل «حذف الفيديو».'
      : 'الحد الأقصى 200 ميجا (mp4 / webm / mov). عند التعديل: اتركه فاضي لو مش عايز تغيّر الفيديو المرفوع.';
  }
  const pubEdit = document.getElementById('is_published');
  if (pubEdit) pubEdit.checked = item.is_published !== false;
  const patEdit = document.getElementById('publish_at');
  if (patEdit) patEdit.value = formatDateTimeLocal(item.publish_at);
  setDeliveredUI(!!item.is_delivered);
  updateDueDateVisibility();
  document.getElementById('form-panel').classList.remove('hidden');
  document.getElementById('form-panel').scrollIntoView({ behavior: 'smooth', block: 'start' });
  const isAssignment = (item.material_type || '') === 'assignment';
  if (isAssignment) document.getElementById('due_at')?.focus();
  else document.getElementById('title').focus();
}

async function uploadSolutionImage(file) {
  const safeName = file.name.replace(/[^a-zA-Z0-9._-]/g, '_');
  const path = `solutions/${profile.id}/${Date.now()}_${safeName}`;
  await uploadWithProgress(path, file, 'رفع صورة الحل');
  return path;
}

async function uploadMaterialVideo(file, subjectId) {
  const safeName = file.name.replace(/[^a-zA-Z0-9._-]/g, '_');
  const path = `videos/${subjectId || 'general'}/${Date.now()}_${safeName}`;
  await uploadWithProgress(path, file, 'رفع الفيديو');
  return path;
}

function readVideoFileFromForm() {
  return document.getElementById('video_file')?.files?.[0] || null;
}

async function init() {
  try { document.documentElement.classList.remove('admin-auth-pending'); } catch {}
  const result = await protectAdminPage();
  if (!result) return;
  try { document.documentElement.classList.remove('admin-auth-pending'); } catch {}
  profile = result.profile;
  initIcons();

  document.getElementById('add-btn')?.addEventListener('click', openCreateForm);
  document.getElementById('cancel-btn')?.addEventListener('click', () => {
    document.getElementById('form-panel').classList.add('hidden');
    resetFormMode();
  });
  document.getElementById('mat-form').addEventListener('submit', save);
  document.getElementById('file')?.addEventListener('change', () => {
    const f = document.getElementById('file')?.files?.[0];
    const hint = document.getElementById('file-hint');
    if (!hint) return;
    if (!f) {
      hint.textContent = 'الحد الأقصى 200 ميجا. عند التعديل: اتركه فاضي لو مش عايز تغيّر الملف.';
      return;
    }
    const tooBig = f.size > MAX_UPLOAD_BYTES;
    hint.textContent = f.name + ' · ' + formatBytes(f.size) + (tooBig ? ' — أكبر من الحد!' : '');
  });
  document.getElementById('material_type').addEventListener('change', updateDueDateVisibility);
  document.getElementById('clear-due-at')?.addEventListener('click', () => {
    document.getElementById('due_at').value = '';
    showToast('اتمسّح الموعد من النموذج. احفظ التعديلات عشان يثبت.', 'info');
  });
  document.getElementById('mark-delivered')?.addEventListener('click', () => {
    const next = !isDeliveredFlag();
    setDeliveredUI(next);
    showToast(next ? 'اتعلّم الحالة «تم التسليم». احفظ التعديلات عشان تظهر للطالب.' : 'اتشالت حالة «تم التسليم». احفظ التعديلات.', 'info');
  });
  document.getElementById('solution-attach-input')?.addEventListener('change', onAttachSolution);
  try { await loadSubjects(); } catch (err) { console.error(err); showToast('تعذر تحميل قائمة المواد.', 'error'); }
  try { await load(); } catch (err) { console.error(err); showError(document.getElementById('list'), 'مش قادرين نحمّل الملفات.'); }
  try { document.documentElement.classList.remove('admin-auth-pending'); } catch {}
}

async function loadSubjects() {
  let result = await supabase.from('subjects').select('id, name, code').order('name');
  if (result.error) {
    result = await supabase.from('subjects').select('id, name').order('name');
  }
  if (result.error) throw result.error;
  const select = document.getElementById('subject_id');
  select.innerHTML = '<option value="">— اختار المادة —</option>';
  subjectNames.clear();
  (result.data || []).forEach((subject) => {
    const label = subject.code ? `${subject.name} (${subject.code})` : subject.name;
    subjectNames.set(subject.id, subject.name);
    const option = document.createElement('option');
    option.value = subject.id;
    option.textContent = label;
    select.appendChild(option);
  });
}

function isMissingMaterialColumn(error, column) {
  const text = `${error?.message || ''} ${error?.details || ''}`.toLowerCase();
  return (
    text.includes(`could not find the '${column.toLowerCase()}' column`) ||
    text.includes(`column "${column.toLowerCase()}" does not exist`) ||
    text.includes(`column ${column.toLowerCase()} does not exist`) ||
    text.includes(`materials.${column.toLowerCase()}`)
  );
}

async function insertMaterial(payload) {
  const candidate = { ...payload };
  for (let attempt = 0; attempt < 10; attempt += 1) {
    const result = await supabase.from('materials').insert(candidate).select('id, title, subject_id').single();
    if (!result.error) return result;
    if (candidate.created_by && isMissingMaterialColumn(result.error, 'created_by')) {
      candidate.uploaded_by = candidate.created_by;
      delete candidate.created_by;
      continue;
    }
    if (String(result.error.message || '').toLowerCase().includes('uploaded_by') && result.error.code === '23502' && profile?.id) {
      candidate.uploaded_by = profile.id;
      continue;
    }
    if (isMissingMaterialColumn(result.error, 'uploaded_by') && Object.prototype.hasOwnProperty.call(candidate, 'uploaded_by')) {
      delete candidate.uploaded_by;
      continue;
    }
    const optionalColumns = [
      'description', 'admin_note', 'file_name', 'file_type', 'file_size', 'material_type',
      'is_published', 'publish_at', 'created_by', 'solution_image_path', 'due_at', 'is_delivered', 'is_pinned', 'submission_url', 'video_url', 'video_path'
    ];
    const missingOptional = optionalColumns.find(
      (column) => Object.prototype.hasOwnProperty.call(candidate, column) && isMissingMaterialColumn(result.error, column)
    );
    if (missingOptional) {
      delete candidate[missingOptional];
      continue;
    }
    return result;
  }
  return { data: null, error: { message: 'تعذر حفظ سجل الملف بسبب اختلاف أعمدة قاعدة البيانات.' } };
}

async function updateMaterial(id, payload) {
  const candidate = { ...payload };
  for (let attempt = 0; attempt < 10; attempt += 1) {
    const result = await supabase.from('materials').update(candidate).eq('id', id).select('id').single();
    if (!result.error) return result;
    const optionalColumns = [
      'description', 'admin_note', 'file_name', 'file_type', 'file_size', 'material_type',
      'is_published', 'publish_at', 'solution_image_path', 'file_path', 'due_at', 'is_delivered', 'is_pinned', 'submission_url', 'video_url', 'video_path'
    ];
    const missingOptional = optionalColumns.find(
      (column) => Object.prototype.hasOwnProperty.call(candidate, column) && isMissingMaterialColumn(result.error, column)
    );
    if (missingOptional) {
      delete candidate[missingOptional];
      continue;
    }
    return result;
  }
  return { data: null, error: { message: 'تعذر تحديث سجل الملف.' } };
}

async function load() {
  const el = document.getElementById('list');
  try {
    try { document.documentElement.classList.remove('admin-auth-pending'); } catch {}
    let result = await supabase
      .from('materials')
      .select('id, title, description, admin_note, subject_id, material_type, file_type, file_path, file_name, file_size, solution_image_path, due_at, is_delivered, is_pinned, submission_url, video_url, video_path, created_at, is_published, publish_at, download_count')
      .order('created_at', { ascending: false })
      .limit(500);

    if (result.error && /description|file_name|due_at|is_delivered|admin_note|is_pinned|submission_url|publish_at|download_count/i.test(String(result.error.message || ''))) {
      result = await supabase
        .from('materials')
        .select('id, title, subject_id, material_type, file_type, file_path, file_size, solution_image_path, created_at, is_published')
        .order('created_at', { ascending: false })
        .limit(500);
    }
    if (result.error) throw result.error;

    let data = result.data || [];
    data = data.slice().sort((a, b) => {
      const pinA = a.is_pinned ? 1 : 0;
      const pinB = b.is_pinned ? 1 : 0;
      if (pinA !== pinB) return pinB - pinA;
      return new Date(b.created_at || 0) - new Date(a.created_at || 0);
    });
    materialsCache = data;

    renderMaterialsBySubject({
      el,
      materialsCache,
      subjectNames,
      selectedSubjectId,
      setSelectedSubjectId: (id) => { selectedSubjectId = id; },
      reload: load,
      openEditForm,
      onAttachSolutionRequest: (id) => {
        attachTargetId = id;
        document.getElementById('solution-attach-input').value = '';
        document.getElementById('solution-attach-input').click();
      }
    });
  } catch (err) {
    console.error(err);
    try { document.documentElement.classList.remove('admin-auth-pending'); } catch {}
    showError(el, 'مش قادرين نحمّل الملفات. حدّث الصفحة وجرب تاني.');
  }
}

async function onAttachSolution(e) {
  const file = e.target.files?.[0];
  if (!file || !attachTargetId) return;
  try {
    if (!file.type.startsWith('image/')) {
      showToast('ارفع صورة للحل (jpg / png / webp).', 'error');
      return;
    }
    const path = await uploadSolutionImage(file);
    const { error } = await updateMaterial(attachTargetId, { solution_image_path: path });
    if (error) {
      showToast(error.message || 'تعذر حفظ صورة الحل.', 'error');
      return;
    }
    showToast('تم رفع صورة الحل.', 'success');
    await load();
  } catch (err) {
    console.error(err);
    showToast(err?.message || 'تعذر رفع صورة الحل.', 'error');
  } finally {
    attachTargetId = null;
    hideUploadProgress();
    e.target.value = '';
  }
}

async function save(event) {
  event.preventDefault();
  const title = document.getElementById('title').value.trim();
  const subjectId = document.getElementById('subject_id').value;
  const materialType = document.getElementById('material_type').value || 'lecture';
  const description = document.getElementById('description').value.trim() || null;
  const adminNote = document.getElementById('admin_note')?.value.trim() || null;
  const dueRaw = document.getElementById('due_at').value;
  const dueAt = dueRaw ? new Date(dueRaw).toISOString() : null;
  const submissionUrl = normalizeSubmissionUrl(document.getElementById('submission_url')?.value);
  const { is_published, publish_at } = readPublishState();
  const file = document.getElementById('file').files?.[0];
  const solutionFile = document.getElementById('solution_image').files?.[0];
  const isAssignment = materialType === 'assignment';

  if (!title) { showToast('اكتب اسم الملف.', 'error'); return; }
  if (!subjectId) { showToast('اختار المادة الأول.', 'error'); return; }

  const submitBtn = document.getElementById('submit-btn');
  submitBtn.disabled = true;

  try {
    if (editingId) {
      const clearVideo = !!document.getElementById('clear_video')?.checked;
      const videoFile = readVideoFileFromForm();
      let videoUrl = normalizeVideoUrl(document.getElementById('video_url')?.value);
      const payload = {
        title,
        subject_id: subjectId,
        material_type: materialType,
        description,
        admin_note: adminNote,
        due_at: isAssignment ? dueAt : null,
        is_delivered: isAssignment ? isDeliveredFlag() : false,
        submission_url: isAssignment ? submissionUrl : null,
        is_published,
        publish_at
      };

      if (clearVideo) {
        payload.video_url = null;
        payload.video_path = null;
      } else {
        payload.video_url = videoUrl;
        if (videoFile) {
          if (videoFile.size > MAX_UPLOAD_BYTES) {
            showToast('ملف الفيديو أكبر من الحد المسموح (' + formatBytes(MAX_UPLOAD_BYTES) + ').', 'error');
            return;
          }
          try {
            payload.video_path = await uploadMaterialVideo(videoFile, subjectId);
          } catch (vidErr) {
            showToast(vidErr?.message || 'تعذر رفع الفيديو.', 'error');
            return;
          }
        }
      }

      if (file) {
        if (file.size > MAX_UPLOAD_BYTES) {
          showToast('الملف أكبر من الحد المسموح.', 'error');
          return;
        }
        const safeName = file.name.replace(/[^a-zA-Z0-9._-]/g, '_');
        const newPath = `${subjectId}/${Date.now()}_${safeName}`;
        try {
          await uploadWithProgress(newPath, file, 'رفع الملف');
        } catch (uploadError) {
          showToast(uploadError?.message || 'تعذر رفع الملف.', 'error');
          return;
        }
        payload.file_path = newPath;
        payload.file_name = file.name;
        payload.file_type = file.type || file.name.split('.').pop().toLowerCase();
        payload.file_size = file.size;
      }

      if (solutionFile) {
        let newSolutionPath;
        try {
          newSolutionPath = await uploadSolutionImage(solutionFile);
          payload.solution_image_path = newSolutionPath;
        } catch (solErr) {
          showToast(solErr?.message || 'تعذر رفع صورة الحل.', 'error');
          return;
        }
      }

      const { error } = await updateMaterial(editingId, payload);
      if (error) {
        showToast(error.message || 'تعذر حفظ التعديلات.', 'error');
        return;
      }

      if (isAssignment) {
        await notifyAssignmentSafe({
          title,
          subjectId,
          subjectName: subjectNames.get(subjectId) || '',
          dueAt: payload.due_at,
          hasSolution: !!(payload.solution_image_path || editingOriginal?.solution_image_path)
        });
      }

      showToast('تم حفظ التعديلات.', 'success');
      document.getElementById('form-panel').classList.add('hidden');
      resetFormMode();
      await load();
    } else {
      if (!file) {
        showToast('اختار ملف للرفع.', 'error');
        return;
      }
      if (file.size > MAX_UPLOAD_BYTES) {
        showToast('الملف أكبر من الحد المسموح.', 'error');
        return;
      }
      const safeName = file.name.replace(/[^a-zA-Z0-9._-]/g, '_');
      const path = `${subjectId}/${Date.now()}_${safeName}`;
      try {
        await uploadWithProgress(path, file, 'رفع الملف');
      } catch (uploadError) {
        showToast(uploadError?.message || 'تعذر رفع الملف.', 'error');
        return;
      }

      let solutionPath = null;
      if (solutionFile) {
        try {
          solutionPath = await uploadSolutionImage(solutionFile);
        } catch (solErr) {
          showToast(solErr?.message || 'تعذر رفع صورة الحل.', 'error');
          return;
        }
      }

      let videoPath = null;
      const videoFile = readVideoFileFromForm();
      if (videoFile) {
        if (videoFile.size > MAX_UPLOAD_BYTES) {
          showToast('ملف الفيديو أكبر من الحد المسموح (' + formatBytes(MAX_UPLOAD_BYTES) + ').', 'error');
          return;
        }
        try {
          videoPath = await uploadMaterialVideo(videoFile, subjectId);
        } catch (vidErr) {
          showToast(vidErr?.message || 'تعذر رفع الفيديو.', 'error');
          return;
        }
      }

      const payload = {
        title,
        subject_id: subjectId,
        material_type: materialType,
        description,
        admin_note: adminNote,
        file_path: path,
        file_name: file.name,
        file_type: file.type || file.name.split('.').pop().toLowerCase(),
        file_size: file.size,
        solution_image_path: solutionPath,
        due_at: isAssignment ? dueAt : null,
        is_delivered: false,
        submission_url: isAssignment ? submissionUrl : null,
        video_url: normalizeVideoUrl(document.getElementById('video_url')?.value),
        video_path: videoPath,
        is_published,
        publish_at,
        created_by: profile?.id || null
      };

      const { error } = await insertMaterial(payload);
      if (error) {
        showToast(error.message || 'تعذر حفظ الملف.', 'error');
        return;
      }

      if (isAssignment) {
        await notifyAssignmentSafe({
          title,
          subjectId,
          subjectName: subjectNames.get(subjectId) || '',
          dueAt: payload.due_at,
          hasSolution: !!solutionPath
        });
      }

      showToast('تم رفع الملف.', 'success');
      document.getElementById('form-panel').classList.add('hidden');
      resetFormMode();
      await load();
    }
  } catch (err) {
    console.error(err);
    showToast(err?.message || 'حصل خطأ أثناء الحفظ.', 'error');
  } finally {
    hideUploadProgress();
    submitBtn.disabled = false;
  }
}

init().catch((error) => {
  console.error(error);
  try { document.documentElement.classList.remove('admin-auth-pending'); } catch {}
  showError(document.getElementById('list'), 'مش قادرين نجهّز صفحة رفع الملفات.');
});
