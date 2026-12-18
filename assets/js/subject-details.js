/**
 * COMANDO Student Hub - Subject Details
 * Assignments: last deadline + live countdown
 * Storage: signed URLs cached; no auto-fetch of file bodies in lists
 * In-app view only when file_size <= 1MB; solution images always allowed
 */
import { supabase } from './supabase.js';
import { protectPage } from './auth.js';
import { escapeHtml, formatDate, timeAgo, showEmpty, showError, initIcons, formatFileSize, showToast } from './utils.js';
import { downloadMaterialFile } from './material-download.js';
import { getSignedMaterialUrl } from './signed-url-cache.js';
import { resolveSolutionUrl, decodeDataSolution, normalizeStoragePath } from './solution-helpers.js';
import { freshnessBadgesHtml } from './freshness.js';

const VIEW_MAX_BYTES = 1024 * 1024;

function canViewMaterialInApp(fileSize) {
  const n = Number(fileSize) || 0;
  return n > 0 && n <= VIEW_MAX_BYTES;
}

function safeHttpUrl(raw) {
  if (raw && typeof raw === 'object') raw = raw.url || raw.href || '';
  if (typeof raw !== 'string' || !raw.trim()) return '';
  try {
    const url = new URL(raw.trim());
    return ['http:', 'https:'].includes(url.protocol) ? url.href : '';
  } catch {
    return '';
  }
}

function announcementJoinUrl(item) {
  const storedUrl =
    item.link_url ||
    item.session_url ||
    item.section_url ||
    item.meeting_url ||
    item.join_url ||
    item.external_url;
  const directUrl = safeHttpUrl(storedUrl);
  if (directUrl) return directUrl;
  const text = String(item.content || item.body || '');
  const match = text.match(/https?:\/\/[^\s<>"']+/i);
  return match ? safeHttpUrl(match[0].replace(/[),.،؛]+$/, '')) : '';
}

function isPinnedFlag(row) {
  return row?.is_pinned === true || row?.is_pinned === 'true' || row?.is_pinned === 1 || row?.is_pinned === '1';
}

const params = new URLSearchParams(window.location.search);
const subjectId = params.get('id');
let profile = null;
let currentTab = 'lectures';

function formatCountdown(ms) {
  if (ms <= 0) return null;
  const total = Math.floor(ms / 1000);
  const d = Math.floor(total / 86400);
  const h = Math.floor((total % 86400) / 3600);
  const m = Math.floor((total % 3600) / 60);
  const s = total % 60;
  if (d > 0) return d + ' يوم و ' + h + ' ساعة و ' + m + ' دقيقة';
  if (h > 0) return h + ' ساعة و ' + m + ' دقيقة و ' + s + ' ثانية';
  if (m > 0) return m + ' دقيقة و ' + s + ' ثانية';
  return s + ' ثانية';
}

function startDueCountdowns(root) {
  const nodes = (root || document).querySelectorAll('[data-due-at]');
  if (!nodes.length) return;
  const tick = () => {
    nodes.forEach((el) => {
      const end = new Date(el.getAttribute('data-due-at')).getTime();
      if (Number.isNaN(end)) return;
      const left = end - Date.now();
      if (left <= 0) {
        el.textContent = 'تم انتهاء موعد التسليم';
        el.classList.add('due-expired');
        el.classList.remove('due-soon');
        const wrap = el.closest('[data-due-wrap]');
        if (wrap) wrap.classList.add('assignment-due-ended');
      } else {
        el.textContent = 'متبقي: ' + formatCountdown(left);
        el.classList.toggle('due-soon', left < 24 * 60 * 60 * 1000);
        el.classList.remove('due-expired');
      }
    });
  };
  tick();
  if (window.__nuscDueTimer) clearInterval(window.__nuscDueTimer);
  window.__nuscDueTimer = setInterval(tick, 1000);
}

function ensureSolutionModal() {
  let modal = document.getElementById('solution-modal');
  if (modal) return modal;
  modal = document.createElement('div');
  modal.id = 'solution-modal';
  modal.setAttribute('role', 'dialog');
  modal.setAttribute('aria-modal', 'true');
  modal.style.cssText =
    'display:none;position:fixed;inset:0;z-index:10000;background:rgba(0,0,0,.72);padding:16px;align-items:center;justify-content:center';
  modal.innerHTML = `
    <div style="background:#fff;border-radius:12px;max-width:min(96vw,720px);max-height:92vh;overflow:auto;padding:16px;width:100%;position:relative">
      <div class="flex justify-between items-center mb-2">
        <h3 style="margin:0;font-size:1.05rem">عرض الحل</h3>
        <button type="button" class="btn btn-sm btn-secondary" id="solution-modal-close">إغلاق</button>
      </div>
      <div id="solution-modal-body" style="text-align:center">
        <p class="text-sm text-muted">جاري التحميل...</p>
      </div>
    </div>`;
  document.body.appendChild(modal);
  modal.addEventListener('click', (e) => {
    if (e.target === modal) hideSolutionModal();
  });
  document.getElementById('solution-modal-close').addEventListener('click', hideSolutionModal);
  return modal;
}

function hideSolutionModal() {
  const modal = document.getElementById('solution-modal');
  if (modal) modal.style.display = 'none';
}

async function showSolutionImage(path) {
  const cleaned = normalizeStoragePath(path || '');
  if (!cleaned && !path) {
    showToast('مفيش صورة حل متاحة دلوقتي.', 'info');
    return;
  }
  const modal = ensureSolutionModal();
  const body = document.getElementById('solution-modal-body');
  body.innerHTML = '<p class="text-sm text-muted">جاري تحميل صورة الحل...</p>';
  modal.style.display = 'flex';
  try {
    let url = await resolveSolutionUrl(cleaned || path);
    if (!url) {
      try {
        url = await getSignedMaterialUrl(cleaned || path, 3600);
      } catch {
        url = null;
      }
    }
    if (!url) {
      body.innerHTML =
        '<p class="text-sm" style="color:var(--danger)">مش قادرين نعرض صورة الحل دلوقتي. لو المشكلة مستمرة، كلّم الأدمن يعيد رفع صورة الحل.</p>';
      return;
    }
    const img = document.createElement('img');
    img.alt = 'صورة الحل';
    img.loading = 'eager';
    img.decoding = 'async';
    img.style.cssText = 'max-width:100%;height:auto;border-radius:8px;display:block;margin:0 auto';
    img.onerror = () => {
      body.innerHTML =
        '<p class="text-sm" style="color:var(--danger)">تم فتح الرابط لكن الصورة مش محمّلة. جرّب شبكة تانية أو كلّم الأدمن.</p>';
    };
    img.src = url;
    body.innerHTML = '';
    body.appendChild(img);
  } catch (error) {
    console.error('Solution image load failed:', error);
    body.innerHTML =
      '<p class="text-sm" style="color:var(--danger)">مش قادرين نعرض صورة الحل دلوقتي. حاول مرة تانية.</p>';
  }
}

async function init() {
  if (!subjectId) {
    window.location.href = '/subjects.html';
    return;
  }
  const result = await protectPage();
  if (!result) return;
  profile = result.profile;
  initIcons();
  setupTabs();
  document.getElementById('fav-btn')?.addEventListener('click', toggleFavorite);
  await loadSubject();
  await loadTab(currentTab);
  await checkFavorite();
}

function setupTabs() {
  document.querySelectorAll('#tabs [data-tab]').forEach((tab) => {
    tab.addEventListener('click', () => {
      document.querySelectorAll('#tabs [data-tab]').forEach((item) => item.classList.remove('active'));
      tab.classList.add('active');
      currentTab = tab.dataset.tab;
      loadTab(currentTab);
    });
  });
}

async function loadSubject() {
  const el = document.getElementById('subject-header');
  try {
    let { data, error } = await supabase
      .from('subjects')
      .select('id, name, code, instructor, description, is_published, is_active')
      .eq('id', subjectId)
      .maybeSingle();
    if (error) {
      ({ data, error } = await supabase.from('subjects').select('*').eq('id', subjectId).maybeSingle());
    }
    if (error || !data || data.is_active === false || data.is_published === false) {
      showError(el, 'المادة دي مش موجودة أو لسه مش منشورة.');
      return;
    }
    document.getElementById('page-title').textContent = data.name;
    document.title = `${data.name} | COMANDO`;
    el.innerHTML = `
      <h1 style="font-size:1.35rem;margin-bottom:8px">${escapeHtml(data.name)}</h1>
      <div class="flex flex-wrap gap-1 items-center">
        ${data.code ? `<span class="badge badge-primary">${escapeHtml(data.code)}</span>` : ''}
        ${data.instructor ? `<span class="text-sm text-muted">${escapeHtml(data.instructor)}</span>` : ''}
      </div>
      ${data.description ? `<p class="text-sm text-muted mt-2">${escapeHtml(data.description)}</p>` : ''}`;
  } catch (error) {
    console.error('Subject details load failed:', error);
    showError(el, 'مش قادرين نحمّل بيانات المادة. جرّب تاني.');
  }
}

async function loadTab(tab) {
  const el = document.getElementById('tab-content');
  el.innerHTML =
    '<div class="skeleton-card"><div class="skeleton skeleton-title"></div><div class="skeleton skeleton-text"></div></div>';
  try {
    if (tab === 'lectures') await loadLectures(el);
    else if (tab === 'sections') await loadMaterialsByType(el, 'section', 'مفيش ملفات للسكاشن لسه.');
    else if (tab === 'assignments') await loadMaterialsByType(el, 'assignment', 'مفيش ملفات للواجبات لسه.');
    else if (tab === 'summaries') await loadMaterialsByType(el, 'summary', 'مفيش ملخصات للمادة لسه.');
    else if (tab === 'announcements') await loadAnnouncements(el);
  } catch (error) {
    console.error('Subject content load failed:', error);
    showRetryState(el, tab, 'مش قادرين نحمّل المحتوى دلوقتي. اضغط إعادة المحاولة.');
  }
}

function showRetryState(el, tab, message) {
  el.innerHTML = `
    <div class="card text-center" role="status" style="padding:24px">
      <p class="text-sm text-muted mb-2">${escapeHtml(message)}</p>
      <button type="button" class="btn btn-primary" data-retry-content>إعادة المحاولة</button>
    </div>`;
  el.querySelector('[data-retry-content]')?.addEventListener('click', () => loadTab(tab));
}

async function loadSubjectMaterials() {
  let data = null;
  let error = null;
  const preferred =
    'id, title, description, subject_id, material_type, file_type, file_name, file_size, file_path, solution_image_path, due_at, created_at, is_published, is_pinned, is_delivered, submission_url, video_url, video_path, publish_at, download_count';
  ({ data, error } = await supabase.from('materials').select(preferred).eq('subject_id', subjectId));
  if (error) {
    ({ data, error } = await supabase.from('materials').select('*').eq('subject_id', subjectId));
  }
  if (error) throw error;
  return (data || [])
    .filter((item) => {
      if (item.is_published === false || item.is_published === 'false' || item.is_published === 0) return false;
      if (item.is_active === false || item.is_active === 'false') return false;
      if (item.publish_at) {
        const ts = new Date(item.publish_at).getTime();
        if (!Number.isNaN(ts) && ts > Date.now()) return false;
      }
      return true;
    })
    .map((item) => ({ ...item, material_type: item.material_type || 'lecture' }))
    .sort((a, b) => {
      const pinA = isPinnedFlag(a) ? 1 : 0;
      const pinB = isPinnedFlag(b) ? 1 : 0;
      if (pinA !== pinB) return pinB - pinA;
      return new Date(b.created_at || 0) - new Date(a.created_at || 0);
    });
}

function shortFileType(raw) {
  if (!raw) return '';
  const s = String(raw).toLowerCase();
  if (s.includes('pdf')) return 'PDF';
  if (s.includes('word') || s.includes('doc')) return 'Word';
  if (s.includes('powerpoint') || s.includes('ppt')) return 'PowerPoint';
  if (s.includes('sheet') || s.includes('xls')) return 'Excel';
  if (s.includes('zip') || s.includes('rar')) return 'أرشيف';
  if (s.includes('image') || s.includes('png') || s.includes('jpg') || s.includes('jpeg') || s.includes('webp'))
    return 'صورة';
  if (s.includes('/')) return s.split('/').pop().toUpperCase().slice(0, 8);
  return String(raw).slice(0, 12);
}

function materialCard(material, badgeLabel) {
  const hasSolution = !!(material.solution_image_path || material.solution_image_url || material.solution_url);
  const solutionPath = material.solution_image_path || material.solution_image_url || material.solution_url || '';
  const isAssignment = badgeLabel === 'واجب' || material.material_type === 'assignment';
  let submitLink = '';
  if (isAssignment && material.submission_url) submitLink = safeHttpUrl(material.submission_url);
  const isDelivered = isAssignment && !!material.is_delivered;
  const dueRaw = material.due_at || material.deadline_at || material.due_date || null;
  let dueDate = '';
  if (isAssignment && dueRaw) {
    try {
      dueDate = new Date(dueRaw).toLocaleString('ar-EG', { dateStyle: 'medium', timeStyle: 'short' });
    } catch {
      dueDate = '';
    }
  }
  const typeLabel = shortFileType(material.file_type);
  const solutionBtn = hasSolution
    ? `<button type="button" class="btn btn-sm btn-primary material-action-btn" data-solution="${escapeHtml(encodeURIComponent(solutionPath))}" aria-label="عرض الحل">عرض الحل</button>`
    : '';
  const platformLink = `${window.location.origin}/file-view.html?id=${encodeURIComponent(material.id || '')}`;
  const dueBlock = isDelivered
    ? `<p class="material-card-due"><span class="badge badge-success">تم التسليم</span></p>`
    : dueRaw
      ? `<p class="material-card-due" data-due-wrap="${escapeHtml(String(material.id || ''))}">
          <strong>آخر موعد للتسليم:</strong> ${escapeHtml(dueDate || '')}
          <br /><span class="due-countdown" data-due-at="${escapeHtml(new Date(dueRaw).toISOString())}">جاري الحساب…</span>
        </p>`
      : '';
  const viewBtn = canViewMaterialInApp(material.file_size)
    ? `<button type="button" class="btn btn-sm btn-primary material-action-btn" data-view="${escapeHtml(material.id || '')}">عرض</button>`
    : '';
  const videoUrl = normalizeMaterialVideoUrl(material.video_url);
  const videoPath = String(material.video_path || '').trim();
  const videoBtn =
    videoPath || videoUrl
      ? `<button type="button" class="btn btn-sm btn-primary material-action-btn" data-video-url="${escapeHtml(videoUrl)}" data-video-path="${escapeHtml(videoPath)}" data-video-title="${escapeHtml(material.title || 'فيديو')}">عرض الفيديو</button>`
      : '';
  return `
    <div class="material-card">
      <div class="material-card-top">
        <div class="material-card-icon" data-icon="file"></div>
        <div class="material-card-body">
          <div class="material-card-title">${isPinnedFlag(material) ? '<span data-icon="pin" class="pin-icon"></span>' : ''}${escapeHtml(material.title || 'ملف')} ${freshnessBadgesHtml(material)}</div>
          <div class="material-card-meta">
            <span class="badge">${escapeHtml(badgeLabel)}</span>
            ${isPinnedFlag(material) ? '<span class="badge badge-primary">مثبّت</span>' : ''}
            ${typeLabel ? `<span>${escapeHtml(typeLabel)}</span>` : ''}
            ${material.file_size ? `<span>${escapeHtml(formatFileSize(material.file_size))}</span>` : ''}
            ${material.created_at ? `<span>${escapeHtml(timeAgo(material.created_at))}</span>` : ''}
          </div>
          ${material.description ? `<p class="material-card-desc">${escapeHtml(material.description)}</p>` : ''}
          ${material.admin_note ? `<p class="material-card-note"><span class="material-note-badge">${escapeHtml(material.admin_note)}</span></p>` : ''}
          ${dueBlock}
        </div>
      </div>
      <div class="material-card-actions">
        ${videoBtn}
        ${viewBtn}
        ${solutionBtn}
        ${submitLink ? `<a class="btn btn-sm btn-primary material-action-btn" href="${escapeHtml(submitLink)}" target="_blank" rel="noopener noreferrer">تسليم الواجب</a>` : ''}
        <button type="button" class="btn btn-sm btn-outline material-action-btn" data-copy-link="${escapeHtml(platformLink)}">نسخ الرابط</button>
        <button type="button" class="btn btn-sm btn-outline material-action-btn" data-share-link="${escapeHtml(platformLink)}" data-title="${escapeHtml(material.title || 'ملف')}">مشاركة</button>
        <button type="button" class="btn btn-sm btn-secondary material-action-btn" data-download="${escapeHtml(material.id)}" data-path="${escapeHtml(material.file_path || '')}" data-size="${material.file_size || 0}" aria-label="تنزيل الملف" title="تنزيل">
          <span class="dl-spinner hidden" aria-hidden="true"></span>
          <span data-icon="download"></span>
          <span class="material-dl-label">تنزيل</span>
        </button>
      </div>
    </div>`;
}


function normalizeMaterialVideoUrl(raw) {
  const s = String(raw || '').trim();
  if (!s) return '';
  try {
    const u = new URL(s);
    if (!/^https?:$/i.test(u.protocol)) return '';
    return u.href;
  } catch {
    return '';
  }
}

/** YouTube / Vimeo → embed URL، وإلا نفس الرابط (mp4 مباشر) */
function resolveVideoEmbed(url) {
  const s = normalizeMaterialVideoUrl(url);
  if (!s) return null;
  try {
    const u = new URL(s);
    const host = u.hostname.replace(/^www\./, '').toLowerCase();
    if (host === 'youtu.be') {
      const id = u.pathname.split('/').filter(Boolean)[0];
      if (id) return { type: 'iframe', src: 'https://www.youtube.com/embed/' + encodeURIComponent(id) };
    }
    if (host.includes('youtube.com')) {
      let id = u.searchParams.get('v');
      if (!id && u.pathname.startsWith('/embed/')) id = u.pathname.split('/')[2];
      if (!id && u.pathname.startsWith('/shorts/')) id = u.pathname.split('/')[2];
      if (id) return { type: 'iframe', src: 'https://www.youtube.com/embed/' + encodeURIComponent(id) };
    }
    if (host.includes('vimeo.com')) {
      const id = u.pathname.split('/').filter(Boolean)[0];
      if (id && /^\d+$/.test(id)) return { type: 'iframe', src: 'https://player.vimeo.com/video/' + id };
    }
  } catch {
    /* fall through */
  }
  // رابط مباشر لفيديو
  if (/\.(mp4|webm|ogg)(\?|$)/i.test(s)) return { type: 'video', src: s };
  // أي رابط آخر نفتحه في iframe بحذر أو نافذة
  return { type: 'iframe', src: s };
}

function ensureVideoModal() {
  let modal = document.getElementById('material-video-modal');
  if (modal) return modal;
  modal = document.createElement('div');
  modal.id = 'material-video-modal';
  modal.setAttribute('role', 'dialog');
  modal.setAttribute('aria-modal', 'true');
  modal.style.cssText =
    'display:none;position:fixed;inset:0;z-index:9999;background:rgba(0,0,0,.72);align-items:center;justify-content:center;padding:16px;';
  modal.innerHTML =
    '<div style="background:var(--surface,#fff);border-radius:14px;max-width:920px;width:100%;max-height:90vh;overflow:auto;padding:12px">' +
    '<div style="display:flex;justify-content:space-between;align-items:center;gap:8px;margin-bottom:10px">' +
    '<strong id="material-video-title" style="font-size:.95rem">الفيديو</strong>' +
    '<button type="button" class="btn btn-sm btn-secondary" id="material-video-close">إغلاق</button></div>' +
    '<div id="material-video-body" style="position:relative;width:100%;aspect-ratio:16/9;background:#000;border-radius:10px;overflow:hidden"></div>' +
    '<p style="margin:10px 0 0;text-align:center"><a id="material-video-open" class="btn btn-sm btn-outline" href="#" target="_blank" rel="noopener noreferrer">فتح في تبويب جديد</a></p>' +
    '</div>';
  document.body.appendChild(modal);
  modal.addEventListener('click', (e) => {
    if (e.target === modal) hideVideoModal();
  });
  document.getElementById('material-video-close').addEventListener('click', hideVideoModal);
  return modal;
}

function hideVideoModal() {
  const modal = document.getElementById('material-video-modal');
  const body = document.getElementById('material-video-body');
  if (body) body.innerHTML = '';
  if (modal) modal.style.display = 'none';
}

async function showMaterialVideo(url, title, path) {
  const modal = ensureVideoModal();
  const body = document.getElementById('material-video-body');
  const titleEl = document.getElementById('material-video-title');
  const openLink = document.getElementById('material-video-open');
  if (titleEl) titleEl.textContent = title || 'الفيديو';
  body.innerHTML = '<p style="color:#fff;text-align:center;padding:24px;margin:0">جاري تحميل الفيديو…</p>';
  modal.style.display = 'flex';

  let playUrl = normalizeMaterialVideoUrl(url);
  const storagePath = String(path || '').trim();
  if (storagePath) {
    try {
      playUrl = await getSignedMaterialUrl(storagePath, 3600);
    } catch (err) {
      console.warn('[video] signed url', err);
      body.innerHTML = '<p style="color:#fff;text-align:center;padding:24px">تعذر فتح الفيديو المرفوع.</p>';
      return;
    }
  }

  const resolved = storagePath
    ? { type: 'video', src: playUrl }
    : resolveVideoEmbed(playUrl);

  if (!resolved || !resolved.src) {
    body.innerHTML = '<p style="color:#fff;text-align:center;padding:24px">رابط الفيديو غير صالح.</p>';
    return;
  }
  if (openLink) {
    openLink.href = resolved.src || '#';
    openLink.style.display = resolved.src ? '' : 'none';
  }
  if (resolved.type === 'video') {
    body.innerHTML =
      '<video controls playsinline autoplay style="width:100%;height:100%;object-fit:contain" src="' +
      escapeHtml(resolved.src) +
      '"></video>';
  } else {
    body.innerHTML =
      '<iframe title="video" allow="accelerometer; autoplay; clipboard-write; encrypted-media; gyroscope; picture-in-picture; web-share" allowfullscreen style="position:absolute;inset:0;width:100%;height:100%;border:0" src="' +
      escapeHtml(resolved.src) +
      '"></iframe>';
  }
}

function bindDownloads(el) {
  initIcons();
  startDueCountdowns(el);
  el.querySelectorAll('[data-download]').forEach((button) => {
    button.addEventListener('click', () =>
      downloadMaterial(button.dataset.download, button.dataset.path, button)
    );
  });
  el.querySelectorAll('[data-view]').forEach((button) => {
    button.addEventListener('click', () => {
      const id = button.dataset.view;
      if (id) window.location.href = `/file-view.html?id=${encodeURIComponent(id)}`;
    });
  });
  el.querySelectorAll('[data-video-url], [data-video-path]').forEach((button) => {
    button.addEventListener('click', () => {
      showMaterialVideo(button.dataset.videoUrl, button.dataset.videoTitle, button.dataset.videoPath);
    });
  });
  el.querySelectorAll('[data-solution]').forEach((button) => {
    button.addEventListener('click', () => showSolutionImage(decodeDataSolution(button)));
  });
  el.querySelectorAll('[data-copy-link]').forEach((button) => {
    button.addEventListener('click', () => copyPlatformLink(button.dataset.copyLink));
  });
  el.querySelectorAll('[data-share-link]').forEach((button) => {
    button.addEventListener('click', () => sharePlatformLink(button.dataset.shareLink, button.dataset.title));
  });
}

async function loadLectures(el) {
  let lecturesResult;
  try {
    lecturesResult = await supabase
      .from('lectures')
      .select('id, title, description, subject_id, lecture_number, lecture_date, notes, video_url, is_published, created_at')
      .eq('subject_id', subjectId);
    if (lecturesResult.error) {
      lecturesResult = await supabase.from('lectures').select('*').eq('subject_id', subjectId);
    }
  } catch (err) {
    lecturesResult = { data: null, error: err };
  }
  const lecturesError = lecturesResult?.error;
  if (lecturesError) console.warn('[subject-details] lectures query failed:', lecturesError);

  let materialsRaw;
  try {
    const data = await loadSubjectMaterials();
    materialsRaw = { data, error: null };
  } catch (err) {
    materialsRaw = { data: [], error: err };
  }
  const materialsError = materialsRaw?.error;
  if (materialsError) console.warn('[subject-details] materials query failed:', materialsError);

  const lectures = (lecturesResult?.data || [])
    .filter((item) => item.is_published !== false && item.is_active !== false)
    .sort((a, b) => {
      const numberA = Number(a.lecture_number ?? 999999);
      const numberB = Number(b.lecture_number ?? 999999);
      if (numberA !== numberB) return numberA - numberB;
      return (
        new Date(a.lecture_date || a.published_at || a.created_at || 0) -
        new Date(b.lecture_date || b.published_at || b.created_at || 0)
      );
    });
  const materials = materialsRaw?.data || [];
  const lectureFiles = materials.filter(
    (m) => !['section', 'assignment', 'past_exam', 'summary'].includes(m.material_type)
  );

  const hasData = lectures.length > 0 || lectureFiles.length > 0;
  const hasError = !!lecturesError || !!materialsError;

  if (!hasData) {
    if (hasError) {
      showRetryState(el, 'lectures', 'تعذر الاتصال بمحتوى المحاضرات أو الملفات. جرّب مرة تانية.');
    } else {
      showEmpty(el, 'لسه مفيش محاضرات أو ملفات للمادة دي.');
    }
    return;
  }

  const partialWarning = hasError
    ? '<p class="text-sm text-muted mb-2">جزء من المحتوى تعذر تحميله مؤقتًا؛ يعرض ما هو متاح.</p>'
    : '';

  const lectureHtml = lectures
    .map(
      (lecture) => `
    <a href="/lecture-details.html?id=${encodeURIComponent(lecture.id)}" class="list-item" style="text-decoration:none;color:inherit">
      <div class="list-item-icon" data-icon="book-open"></div>
      <div class="list-item-body">
        <div class="list-item-title">
          ${lecture.lecture_number ? `<span class="badge badge-primary">محاضرة ${lecture.lecture_number}</span> ` : ''}${escapeHtml(lecture.title || 'محاضرة')}
        </div>
        <div class="list-item-desc">${escapeHtml(timeAgo(lecture.created_at || lecture.lecture_date))}</div>
      </div>
    </a>`
    )
    .join('');

  el.innerHTML =
    partialWarning +
    (lectureHtml ? `<div class="card mb-2">${lectureHtml}</div>` : '') +
    (lectureFiles.length
      ? lectureFiles.map((m) => materialCard(m, 'محاضرة')).join('')
      : '');
  bindDownloads(el);
}

async function loadMaterialsByType(el, type, emptyMsg) {
  let materials;
  try {
    materials = await loadSubjectMaterials();
  } catch (error) {
    console.warn('[subject-details] materials query failed:', error);
    showRetryState(el, type === 'assignment' ? 'assignments' : type === 'section' ? 'sections' : 'summaries', 'تعذر تحميل الملفات. جرّب مرة تانية.');
    return;
  }
  const selected = materials.filter((item) => item.material_type === type);
  if (!selected.length) {
    showEmpty(el, emptyMsg);
    return;
  }
  const labels = { section: 'سكشن', assignment: 'واجب', summary: 'ملخص', lecture: 'محاضرة' };
  el.innerHTML = selected.map((m) => materialCard(m, labels[type] || type)).join('');
  bindDownloads(el);
}

async function downloadMaterial(id, path, button) {
  try {
    await downloadMaterialFile({ id, path, button });
  } catch (err) {
    console.error(err);
    showToast('تعذر تنزيل الملف. حاول مرة أخرى.', 'error');
  }
}

async function copyPlatformLink(url) {
  try {
    await navigator.clipboard.writeText(url);
    showToast('تم نسخ الرابط.', 'success');
  } catch {
    showToast('تعذر النسخ.', 'error');
  }
}

async function sharePlatformLink(url, title) {
  try {
    if (navigator.share) {
      await navigator.share({ title: title || 'COMANDO', url });
      return;
    }
  } catch {
    /* fall through */
  }
  copyPlatformLink(url);
}

async function loadAnnouncements(el) {
  let data = null;
  let error = null;
  ({ data, error } = await supabase
    .from('announcements')
    .select('id, title, content, body, is_pinned, is_published, created_at, link_url, session_url, join_url')
    .eq('subject_id', subjectId)
    .order('created_at', { ascending: false })
    .limit(40));
  if (error) {
    ({ data, error } = await supabase
      .from('announcements')
      .select('*')
      .eq('subject_id', subjectId)
      .order('created_at', { ascending: false })
      .limit(40));
  }
  if (error) throw error;
  const rows = (data || []).filter((a) => a.is_published !== false);
  if (!rows.length) {
    showEmpty(el, 'مفيش إعلانات للمادة دي حالياً.');
    return;
  }
  el.innerHTML = `<div class="card">${rows
    .map((a) => {
      const join = announcementJoinUrl(a);
      return `
      <div class="list-item">
        <div class="list-item-icon" data-icon="megaphone"></div>
        <div class="list-item-body">
          <div class="list-item-title">${isPinnedFlag(a) ? '<span data-icon="pin" class="pin-icon"></span>' : ''}${escapeHtml(a.title || 'إعلان')}</div>
          <div class="list-item-desc">${escapeHtml((a.content || a.body || '').slice(0, 160))} · ${timeAgo(a.created_at)}</div>
          ${join ? `<a class="btn btn-sm btn-outline mt-1" href="${escapeHtml(join)}" target="_blank" rel="noopener">فتح الرابط</a>` : ''}
        </div>
      </div>`;
    })
    .join('')}</div>`;
  initIcons();
}

async function checkFavorite() {
  const btn = document.getElementById('fav-btn');
  if (!btn || !profile?.id) return;
  try {
    const { data } = await supabase
      .from('favorites')
      .select('id')
      .eq('user_id', profile.id)
      .eq('item_type', 'subject')
      .eq('item_id', subjectId)
      .maybeSingle();
    if (data) btn.classList.add('is-fav');
  } catch {
    /* optional table */
  }
}

async function toggleFavorite() {
  const btn = document.getElementById('fav-btn');
  if (!profile?.id) return;
  try {
    const { data: existing } = await supabase
      .from('favorites')
      .select('id')
      .eq('user_id', profile.id)
      .eq('item_type', 'subject')
      .eq('item_id', subjectId)
      .maybeSingle();
    if (existing?.id) {
      await supabase.from('favorites').delete().eq('id', existing.id);
      btn?.classList.remove('is-fav');
      showToast('اتشال من المفضلة.', 'success');
    } else {
      await supabase.from('favorites').insert({
        user_id: profile.id,
        item_type: 'subject',
        item_id: subjectId
      });
      btn?.classList.add('is-fav');
      showToast('اتضاف للمفضلة.', 'success');
    }
  } catch (err) {
    showToast('تعذر تحديث المفضلة.', 'error');
  }
}

init();
