/**
 * NUSC Student Hub - Home Page
 */
import { protectPage } from './auth.js';
import {
  escapeHtml,
  timeAgo,
  formatTime,
  formatDate,
  formatFileSize,
  materialTypeLabel,
  showEmpty,
  showError,
  showToast,
  initIcons,
  setActiveNav,
  onConnectivityChange,
  quizStatusLabel,
  computeQuizStatus
} from './utils.js';
import { supabase, readProfileCache } from './supabase.js';
import { applyPaletteFromProfile } from './palette.js';
import { avatarInitial, uploadProfileAvatar } from './profile-avatar.js';
import { freshnessBadgesHtml, touchLastVisit } from './freshness.js';
import { cachedStaleWhileRevalidate, cacheRemove } from './cache.js';
import {
  fetchSubjects,
  fetchAnnouncements,
  fetchMaterials,
  fetchQuizzes,
  fetchLectureFeed,
  fetchSubjectNames,
  fetchAssignmentsDue,
  filterByVisibleSubjects
} from './data-api.js';

const TTL = 3 * 60 * 1000;
const ANN_LIMIT = 12;
let profile = null;
let homeAvatarBusy = false;

function renderHomeAvatar(sourceProfile) {
  const wrap = document.getElementById('home-user-avatar');
  const placeholder = document.getElementById('home-avatar-placeholder');
  const image = document.getElementById('home-user-avatar-image');
  const initial = document.getElementById('home-user-avatar-initial');
  if (!wrap || !image || !initial) return;
  const name = sourceProfile?.full_name || profile?.full_name || 'طالب';
  initial.textContent = avatarInitial(name);
  const avatarUrl = String(sourceProfile?.avatar_url || '').trim();
  if (avatarUrl) {
    if (placeholder) placeholder.hidden = true;
    wrap.hidden = false;
    image.onerror = () => {
      image.hidden = true;
      image.removeAttribute('src');
      wrap.hidden = true;
      if (placeholder) placeholder.hidden = false;
    };
    image.src = avatarUrl;
    image.alt = name ? `صورة ${name}` : 'الصورة الشخصية';
    image.hidden = false;
  } else {
    image.hidden = true;
    image.removeAttribute('src');
    image.alt = '';
    wrap.hidden = true;
    if (placeholder) placeholder.hidden = false;
  }
}

function setupHomeAvatarUpload() {
  const placeholder = document.getElementById('home-avatar-placeholder');
  const input = document.getElementById('home-avatar-input');
  if (!placeholder || !input || input.dataset.bound === '1') return;
  input.dataset.bound = '1';

  placeholder.addEventListener('click', () => {
    if (homeAvatarBusy || !profile?.id) return;
    input.click();
  });

  input.addEventListener('change', async () => {
    const file = input.files?.[0] || null;
    input.value = '';
    if (!file || !profile?.id || homeAvatarBusy) return;
    homeAvatarBusy = true;
    placeholder.disabled = true;
    placeholder.setAttribute('aria-busy', 'true');
    try {
      const avatarUrl = await uploadProfileAvatar(file, profile.id);
      profile = { ...profile, avatar_url: avatarUrl };
      renderHomeAvatar(profile);
      showToast('تم حفظ صورتك الشخصية بنجاح.', 'success');
    } catch (error) {
      console.warn('[home] avatar upload failed:', error?.message || error);
      showToast(error?.message || 'تعذر رفع الصورة. جرّب مرة أخرى.', 'error');
      renderHomeAvatar(profile);
    } finally {
      homeAvatarBusy = false;
      placeholder.disabled = false;
      placeholder.removeAttribute('aria-busy');
    }
  });
}

async function init() {
  try {
    try {
      const cached = readProfileCache();
      if (cached) applyPaletteFromProfile(cached);
      const welcomeEarly = document.getElementById('welcome-name');
      if (cached?.full_name && welcomeEarly && welcomeEarly.textContent === 'مرحبًا') {
        welcomeEarly.textContent = 'أهلاً، ' + cached.full_name;
      }
      if (cached) renderHomeAvatar(cached);
    } catch {
      /* ignore */
    }
    const result = await protectPage();
    if (!result) return;
    profile = result.profile || null;
    try { if (profile) applyPaletteFromProfile(profile); } catch {}
    setActiveNav('home');
    initIcons();
    setupUserChip();
    setupPushBanner(result.user?.id || result.session?.user?.id);
    onConnectivityChange((online) => {
      const banner = document.getElementById('offline-banner');
      if (banner) banner.classList.toggle('hidden', online);
    });
    const name = (profile?.full_name || profile?.name || 'طالب').trim() || 'طالب';
    const welcomeName = document.getElementById('welcome-name');
    if (welcomeName) welcomeName.textContent = 'أهلاً، ' + name;
    const welcomeText = document.getElementById('welcome-text');
    if (welcomeText) welcomeText.textContent = 'أهلاً، ' + name;
    const short = document.getElementById('user-name-short');
    if (short) short.textContent = name.split(' ')[0] || name;
    renderHomeAvatar(profile);
    setupHomeAvatarUpload();
    await Promise.all([
      loadSubjects(),
      loadImportantNotice(),
      loadLiveOnlineSections(),
      loadDueReminders()
    ]);
    await Promise.all([loadLectures(), loadQuizzes(), loadMaterials(), loadNotifCount()]);
    import('./due-reminders.js')
      .then((m) => m.runDueRemindersOnce())
      .catch(() => {});
    import('./weekly-report.js')
      .then((m) => m.runWeeklyReportOnce())
      .catch(() => {});
  } catch (error) {
    console.error('[NUSC] home init:', error);
  }
}

function deniedInstructions() {
  const ua = String(navigator.userAgent || '').toLowerCase();
  const isAndroid = /android/.test(ua);
  const isIOS =
    /iphone|ipad|ipod/.test(ua) ||
    (navigator.platform === 'MacIntel' && Number(navigator.maxTouchPoints || 0) > 1);
  const isEdge = /edg/.test(ua);
  const isFirefox = /firefox|fxios/.test(ua);
  const isSafari = /safari/.test(ua) && !/chrome|chromium|android|edg/.test(ua);
  const browserName = isEdge ? 'Microsoft Edge' : isFirefox ? 'Firefox' : isSafari ? 'Safari' : 'Chrome';
  let standalone = false;
  try { standalone = window.matchMedia('(display-mode: standalone)').matches; } catch {}
  let nativeApp = standalone;
  try { nativeApp = nativeApp || Boolean(window.Capacitor?.isNativePlatform?.()) || Boolean(window.NUSCNative?.isNative?.()); } catch {}

  const intro = 'الإشعارات مرفوضة أو مغلقة. لازم تسمح بالإشعارات من إعدادات الموقع أو التطبيق.';
  const retry = 'بعدين ارجع للموقع؛ التطبيق هيحاول يكمل تلقائيًا، أو اضغط تفعيل.';

  if (isAndroid) {
    return intro + ' Android: افتح إعدادات ' + browserName + ' → الإشعارات وشغّلها. جوّه المتصفح: ⋮ → الإعدادات → إعدادات الموقع → الإشعارات → ابحث عن الموقع → سماح. بعض الهواتف: إعدادات الهاتف → التطبيقات → ' + browserName + ' → الإشعارات → السماح. ' + retry;
  }

  if (isIOS) {
    return intro + ' iPhone / iPad: الإعدادات → الإشعارات، اختر ' + browserName + ' أو COMANDO واسمح. بداخل ' + browserName + ': الإعدادات → ' + browserName + ' → الإشعارات، واسمح لهذا الموقع/التطبيق. إذا الموقع مثبت على الشاشة الرئيسية: الإعدادات → الإشعارات → COMANDO → السماح. ' + retry;
  }

  if (nativeApp) {
    return intro + ' التطبيق المثبت: افتح إعدادات الجهاز → الإشعارات → COMANDO / ' + browserName + ' → السماح. بداخل التطبيق اسمح بالإشعارات لهذا الموقع أو التطبيق. ' + retry;
  }

  if (isFirefox) {
    return intro + ' Firefox: افتح الإعدادات → الخصوصية والحماية / الأذونات → الإشعارات، احذف هذا الموقع من المحظورين أو اسمح له. وتأكد من إشعارات Firefox في إعدادات النظام. ' + retry;
  }

  if (isEdge) {
    return intro + ' Edge: القفل بجانب الرابط → الإشعارات → سماح. أو Edge → الإعدادات → Cookies وأذونات الموقع → الإشعارات → اسمح للموقع؛ والسماح بإشعارات Edge في إعدادات النظام. ' + retry;
  }

  if (isSafari) {
    return intro + ' Safari: الإعدادات → Safari → الإشعارات، ابحث عن الموقع واسمح. وتأكد من إعدادات النظام → الإشعارات → Safari. ' + retry;
  }

  return intro + ' Browser: القفل بجانب الرابط → الإشعارات → سماح. تأكد كمان من إعدادات ' + browserName + ' → الإشعارات + إشعارات النظام. ' + retry;
}

function setupPushBanner(userId) {
  const banner = document.getElementById('push-enable-banner');
  const btn = document.getElementById('enable-push-btn');
  if (!banner || !btn || !userId) return;
  const setDeniedHelp = (showFeedback = false) => {
    banner.classList.remove('hidden');
    banner.dataset.pushState = 'denied';
    btn.disabled = false;
    btn.textContent = 'تفعيل';
    btn.setAttribute('aria-describedby', 'push-enable-help');
    const help = banner.querySelector('.push-enable-inner p');
    if (help) {
      help.textContent = deniedInstructions();
      help.classList.add('push-enable-help--denied');
      help.setAttribute('role', 'alert');
    }
    if (showFeedback) {
      try { banner.scrollIntoView({ block: 'nearest', behavior: 'smooth' }); } catch {}
      import('./utils.js')
        .then(({ showToast }) => {
          showToast('الإشعارات مرفوضة. افتح إعدادات الموقع أو التطبيق واسمح بالإشعارات، بعدين اضغط تفعيل.', 'error');
        })
        .catch(() => {});
    }
  };
  import('./push.js')
    .then(async (m) => {
      if (!m.pushSupported()) {
        banner.classList.add('hidden');
        return;
      }
      const perm = m.notificationPermission();
      if (perm === 'granted') {
        m.initPushNotifications(userId, { welcome: false }).catch(() => {});
        banner.classList.add('hidden');
        return;
      }
      let permissionSyncing = false;
      const resetActivation = () => {
        btn.disabled = false;
        btn.textContent = 'تفعيل';
      };
      const syncPermission = async () => {
        if (permissionSyncing) return;
        permissionSyncing = true;
        try {
          const perm = m.notificationPermission();
          if (perm === 'granted') {
            const res = await m.initPushNotifications(userId, { welcome: false, requestPermission: false });
            if (res?.ok) {
              banner.classList.add('hidden');
              try {
                const { showToast } = await import('./utils.js');
                showToast('تم تفعيل الإشعارات', 'success');
              } catch {}
            } else if (res?.reason === 'denied') {
              setDeniedHelp();
            } else {
              resetActivation();
              banner.classList.remove('hidden');
              try {
                const { showToast } = await import('./utils.js');
                showToast('تم السماح بالإشعارات، لكن الاشتراك لم يكتمل. اضغط تفعيل.', 'error');
              } catch {}
            }
          } else if (perm === 'denied') {
            setDeniedHelp();
          } else {
            banner.classList.remove('hidden');
            resetActivation();
          }
        } catch {
          resetActivation();
          banner.classList.remove('hidden');
        } finally {
          permissionSyncing = false;
        }
      };
      const onReturn = () => {
        if (!document.hidden) void syncPermission();
      };
      const onVisibilityChange = () => {
        if (!document.hidden) void syncPermission();
      };

      const requestPush = async () => {
        btn.disabled = true;
        btn.textContent = '...';
        try {
          const res = await m.enablePushFromUserGesture(userId);
          if (res.ok) {
            banner.classList.add('hidden');
            try {
              const { showToast } = await import('./utils.js');
              showToast('سيتم ارسال الاشعارات المهمه اليك', 'success');
            } catch {}
          } else if (res.reason === 'denied') {
            setDeniedHelp(true);
          } else {
            btn.disabled = false;
            btn.textContent = 'تفعيل';
            try {
              const { showToast } = await import('./utils.js');
              showToast('تعذر التفعيل. جرّب من Chrome وحدّث الصفحة.', 'error');
            } catch {}
          }
        } catch {
          btn.disabled = false;
          btn.textContent = 'تفعيل';
          try {
            const { showToast } = await import('./utils.js');
            showToast('تعذر التفعيل. جرّب من Chrome وحدّث الصفحة.', 'error');
          } catch {}
        }
      };

      document.addEventListener('visibilitychange', onVisibilityChange);
      window.addEventListener('focus', onReturn);
      window.addEventListener('pageshow', onReturn);
      try {
        if (navigator.permissions?.query) {
          const permissionStatus = await navigator.permissions.query({ name: 'notifications' });
          if (typeof permissionStatus.addEventListener === 'function') {
            permissionStatus.addEventListener('change', onReturn);
          } else {
            permissionStatus.onchange = onReturn;
          }
        }
      } catch {}

      if (perm === 'denied') {
        setDeniedHelp();
        btn.onclick = requestPush;
      } else {
        banner.classList.remove('hidden');
        btn.disabled = false;
        btn.textContent = 'تفعيل';
        btn.onclick = requestPush;
      }
    })
    .catch(() => {});
}

function setupUserChip() {
  const chip = document.getElementById('user-chip');
  if (!chip) return;
  chip.addEventListener('click', () => {
    window.location.href = '/profile.html';
  });
}

function formatCountdownShort(ms) {
  if (ms <= 0) return 'تم انتهاء موعد التسليم';
  const total = Math.floor(ms / 1000);
  const d = Math.floor(total / 86400);
  const h = Math.floor((total % 86400) / 3600);
  const m = Math.floor((total % 3600) / 60);
  if (d > 0) return 'متبقي ' + d + ' يوم و ' + h + ' ساعة';
  if (h > 0) return 'متبقي ' + h + ' ساعة و ' + m + ' دقيقة';
  return 'متبقي ' + m + ' دقيقة';
}

async function fetchAssignmentsWithDue() {
  // من data-api: يخفي واجبات المواد المخفية تلقائيًا
  return fetchAssignmentsDue(30);
}

function setHomeBusy(el, busy) {
  if (el) el.setAttribute('aria-busy', String(Boolean(busy)));
}

function skeletonFeedRowsHtml(count = 3) {
  const row =
    '<div class="home-skeleton-row" aria-hidden="true"><span class="home-skeleton-row__rail"><span class="home-skeleton-block home-skeleton-circle"></span></span><span class="home-skeleton-row__main"><span class="home-skeleton-bar home-skeleton-row__title-bar"></span><span class="home-skeleton-row__meta"><span class="home-skeleton-bar"></span><span class="home-skeleton-bar"></span></span></span><span class="home-skeleton-row__end"><span class="home-skeleton-bar home-skeleton-row__badge"></span><span class="home-skeleton-bar home-skeleton-row__cta"></span></span></div>';
  return row.repeat(Math.max(1, count));
}

function skeletonDueHtml() {
  const item =
    '<div class="home-skeleton-due-row" aria-hidden="true"><span><span class="home-skeleton-bar" style="width:170px;max-width:44vw"></span><span class="home-skeleton-bar" style="width:110px;max-width:32vw;margin-top:7px"></span></span><span class="home-skeleton-bar" style="width:92px"></span></div>';
  return (
    '<div class="due-reminders-card home-skeleton-due" aria-hidden="true"><span class="home-skeleton-bar home-skeleton-bar--heading"></span>' +
    item.repeat(3) +
    '</div>'
  );
}

function skeletonLiveHtml() {
  const item =
    '<div class="home-skeleton-live-row" aria-hidden="true"><span class="home-skeleton-block home-skeleton-circle"></span><span style="flex:1;min-width:0"><span class="home-skeleton-bar" style="width:min(220px,60%)"></span><span class="home-skeleton-bar" style="width:min(150px,42%);margin-top:7px"></span></span><span class="home-skeleton-bar" style="width:76px"></span></div>';
  return '<div class="list-group home-skeleton-live" aria-hidden="true">' + item.repeat(2) + '</div>';
}

async function loadDueReminders() {
  const el = document.getElementById('due-reminders');
  if (!el) return;
  el.classList.remove('hidden');
  setHomeBusy(el, true);
  el.innerHTML = skeletonDueHtml();
  try {
    cacheRemove('home:due_assignments');
    const pack = await cachedStaleWhileRevalidate(
      'home:due_assignments_v3',
      async () => {
        const assignments = await fetchAssignmentsWithDue();
        const ids = [...new Set(assignments.map((a) => a.subject_id).filter(Boolean))];
        const names = await fetchSubjectNames(ids);
        return { assignments, names };
      },
      { ttlMs: TTL }
    );
    const now = Date.now();
    const items = (pack.assignments || [])
      .map((a) => {
        const due = new Date(a.due_at).getTime();
        if (Number.isNaN(due)) return null;
        const left = due - now;
        if (left < -7 * 24 * 60 * 60 * 1000) return null;
        if (left > 14 * 24 * 60 * 60 * 1000) return null;
        return { ...a, due, left, subjectName: pack.names[a.subject_id] || '' };
      })
      .filter(Boolean)
      .sort((a, b) => a.due - b.due)
      .slice(0, 8);
    if (!items.length) {
      el.classList.add('hidden');
      el.innerHTML = '';
      setHomeBusy(el, false);
      return;
    }
    setHomeBusy(el, false);
    el.classList.remove('hidden');
    el.innerHTML =
      '<div class="due-reminders-card"><h2>تذكير بمواعيد التسليم</h2><ul class="due-reminders-list">' +
      items
        .map((item) => {
          const ended = item.left <= 0;
          const soon = !ended && item.left < 24 * 60 * 60 * 1000;
          const href = item.subject_id
            ? '/subject-details.html?id=' + encodeURIComponent(item.subject_id)
            : '/subjects.html';
          const status = ended ? 'تم انتهاء موعد التسليم' : formatCountdownShort(item.left);
          const cls = ended ? 'is-ended' : soon ? 'is-soon' : '';
          return (
            '<a class="due-reminders-item ' +
            cls +
            '" href="' +
            escapeHtml(href) +
            '"><div><div class="due-reminders-title">' +
            escapeHtml(item.title || 'واجب') +
            '</div><div class="due-reminders-meta">' +
            escapeHtml(item.subjectName || 'مادة') +
            '</div></div><div class="due-reminders-status">' +
            escapeHtml(status) +
            '</div></a>'
          );
        })
        .join('') +
      '</ul></div>';
  } catch (error) {
    console.warn('[NUSC] loadDueReminders:', error);
    el.classList.add('hidden');
    el.innerHTML = '';
    setHomeBusy(el, false);
  }
}

function renderSubjects(rows) {
  const el = document.getElementById('subjects-list');
  if (!el) return;
  setHomeBusy(el, false);
  const list = (rows || []).slice(0, 6);
  if (!list.length) {
    showEmpty(el, 'لا توجد مواد حالياً.');
    return;
  }
  el.innerHTML = list
    .map((s) => {
      const title = s.name || s.title || 'مادة';
      const code = s.code || s.subject_code || '';
      const instructor = s.instructor || s.doctor_name || '';
      return (
        '<a class="card subject-card home-subject-card" href="/subject-details.html?id=' +
        encodeURIComponent(s.id) +
        '"><div class="home-subject-card-top"><span class="home-subject-symbol" aria-hidden="true"><span data-icon="book"></span></span>' +
        (code
          ? '<span class="subject-code-badge">' + escapeHtml(code) + '</span>'
          : '<span class="subject-code-badge">مادة دراسية</span>') +
        '</div><h3 class="card-title">' +
        escapeHtml(title) +
        '</h3>' +
        (instructor
          ? '<p class="text-sm text-muted home-subject-meta">' + escapeHtml(instructor) + '</p>'
          : '<p class="home-subject-meta home-subject-meta-empty">المحتوى الدراسي والمحاضرات</p>') +
        '<span class="home-subject-open"><span>فتح المادة</span><span class="home-subject-arrow" aria-hidden="true">←</span></span></a>'
      );
    })
    .join('');
  initIcons();
}

async function loadSubjects() {
  const el = document.getElementById('subjects-list');
  if (!el) return;
  try {
    const data = await cachedStaleWhileRevalidate('home:subjects_v3', () => fetchSubjects(8), {
      ttlMs: TTL,
      onUpdate: renderSubjects
    });
    renderSubjects(data);
  } catch (error) {
    console.error('[NUSC] loadSubjects:', error);
    setHomeBusy(el, false);
    showError(el, 'تعذر تحميل المواد.');
  }
}

function feedChip(icon, label) {
  const text = String(label || '').trim();
  if (!text) return '';
  return (
    '<span class="home-feed-chip"><span data-icon="' +
    escapeHtml(icon) +
    '" aria-hidden="true"></span><span>' +
    escapeHtml(text) +
    '</span></span>'
  );
}

function feedDateLabel(value) {
  if (!value) return '';
  return formatDate(value, { weekday: 'short', day: 'numeric', month: 'short' });
}

function quizTimeLabel(q) {
  const raw = q?.start_at || q?.quiz_date || '';
  const match = String(raw).match(/[T ](\d{2}:\d{2})/);
  return match ? formatTime(match[1]) : '';
}

function friendlyFileType(material) {
  const raw = String(material?.file_type || '').trim();
  const mime = raw.toLowerCase();
  if (mime === 'application/pdf' || mime === 'pdf') return 'PDF';
  if (mime.startsWith('image/')) return 'صورة';
  if (mime.includes('presentation') || mime.includes('powerpoint')) return 'عرض تقديمي';
  if (mime.includes('word') || mime.includes('document')) return 'مستند Word';
  if (mime.includes('spreadsheet') || mime.includes('excel')) return 'Excel';
  if (raw && raw.length <= 12) return raw.toUpperCase();
  return materialTypeLabel(material?.material_type) || raw || 'ملف';
}

function renderLectures(feed) {
  const el = document.getElementById('lectures-list');
  if (!el) return;
  setHomeBusy(el, false);
  const list = (feed || []).slice(0, 3);
  if (!list.length) {
    showEmpty(el, 'لا توجد محاضرات حديثة.');
    return;
  }
  el.innerHTML = list
    .map((item) => {
      const href =
        item._kind === 'lecture' && item.id
          ? '/lecture-details.html?id=' + encodeURIComponent(item.id)
          : item.subject_id
            ? '/subject-details.html?id=' + encodeURIComponent(item.subject_id)
            : item.href || '/subjects.html';
      const lectureBadge = item.lecture_number
        ? 'محاضرة ' + escapeHtml(item.lecture_number)
        : item._kind === 'lecture'
          ? 'محاضرة'
          : 'ملف محاضرة';
      const dateLabel = item.lecture_date
        ? feedDateLabel(item.lecture_date)
        : timeAgo(item.created_at);
      return (
        '<a class="home-feed-row home-feed-row--lecture" href="' +
        escapeHtml(href) +
        '" aria-label="' +
        escapeHtml(item.title || 'محاضرة') +
        '"><span class="home-feed-row__rail" aria-hidden="true"><span class="home-feed-row__icon" data-icon="book-open"></span></span><span class="home-feed-row__main"><span class="home-feed-row__title-line"><span class="home-feed-row__title">' +
        escapeHtml(item.title || 'محاضرة') +
        '</span>' +
        freshnessBadgesHtml(item) +
        '</span><span class="home-feed-row__meta">' +
        feedChip('book', item.subject) +
        feedChip('clock', dateLabel) +
        '</span></span><span class="home-feed-row__end"><span class="home-feed-badge">' +
        lectureBadge +
        '</span><span class="home-feed-row__cta"><span>افتح المحاضرة</span><span class="home-feed-row__arrow" aria-hidden="true">←</span></span></span></a>'
      );
    })
    .join('');
  initIcons();
}

async function loadLectures() {
  const el = document.getElementById('lectures-list');
  if (!el) return;
  try {
    cacheRemove('home:lectures');
    const data = await cachedStaleWhileRevalidate(
      'home:lectures_v4',
      async () => {
        const rows = await fetchLectureFeed(12);
        const ids = [...new Set(rows.map((item) => item.subject_id).filter(Boolean))];
        const names = await fetchSubjectNames(ids);
        return rows.map((item) => ({
          ...item,
          subject: names[item.subject_id] || item.subject || ''
        }));
      },
      { ttlMs: TTL, onUpdate: renderLectures }
    );
    renderLectures(data);
  } catch (error) {
    console.error('[NUSC] loadLectures:', error);
    setHomeBusy(el, false);
    showError(el, 'تعذر تحميل المحاضرات.');
  }
}

function renderQuizzes(rows, subjectNames) {
  const el = document.getElementById('quizzes-list');
  if (!el) return;
  setHomeBusy(el, false);
  const ranked = (rows || [])
    .map((q) => ({ q, st: computeQuizStatus(q) }))
    .sort((a, b) => {
      const order = { open: 0, upcoming: 1, closed: 2 };
      const d = (order[a.st] ?? 9) - (order[b.st] ?? 9);
      if (d !== 0) return d;
      const sa = new Date(a.q.start_at || a.q.quiz_date || a.q.created_at || 0).getTime();
      const sb = new Date(b.q.start_at || b.q.quiz_date || b.q.created_at || 0).getTime();
      return sa - sb;
    });
  const preferred = ranked.filter((x) => x.st === 'open' || x.st === 'upcoming');
  const list = (preferred.length ? preferred : ranked).slice(0, 3);
  if (!list.length) {
    showEmpty(el, 'لا توجد كويزات حالياً.');
    return;
  }
  el.innerHTML = list
    .map(({ q, st }) => {
      const statusLabel = quizStatusLabel(st);
      const cta =
        st === 'open' ? 'ابدأ الآن' : st === 'upcoming' ? 'شوف الموعد' : 'عرض الكويز';
      const dateLabel = feedDateLabel(q.start_at || q.quiz_date || q.created_at);
      const timeLabel = quizTimeLabel(q);
      const durationLabel =
        q.duration_minutes && Number(q.duration_minutes) > 0
          ? Number(q.duration_minutes) + ' دقيقة'
          : '';
      return (
        '<a class="home-feed-row home-feed-row--quiz home-feed-row--quiz-' +
        escapeHtml(st) +
        '" href="/quizzes.html" aria-label="' +
        escapeHtml((q.title || 'كويز') + (statusLabel ? ' - ' + statusLabel : '')) +
        '"><span class="home-feed-row__rail" aria-hidden="true"><span class="home-feed-row__icon" data-icon="clipboard"></span></span><span class="home-feed-row__main"><span class="home-feed-row__title-line"><span class="home-feed-row__title">' +
        escapeHtml(q.title || 'كويز') +
        '</span></span><span class="home-feed-row__meta">' +
        feedChip('book', (subjectNames && subjectNames[q.subject_id]) || '') +
        feedChip('calendar', dateLabel) +
        feedChip('clock', timeLabel || durationLabel) +
        '</span></span><span class="home-feed-row__end"><span class="home-feed-badge home-feed-badge--' +
        escapeHtml(st) +
        '">' +
        escapeHtml(statusLabel) +
        '</span><span class="home-feed-row__cta"><span>' +
        escapeHtml(cta) +
        '</span><span class="home-feed-row__arrow" aria-hidden="true">←</span></span></span></a>'
      );
    })
    .join('');
  initIcons();
}

async function loadQuizzes() {
  const el = document.getElementById('quizzes-list');
  if (!el) return;
  try {
    const data = await cachedStaleWhileRevalidate(
      'home:quizzes_v4',
      async () => {
        const rows = await fetchQuizzes(40);
        const ids = [...new Set(rows.map((q) => q.subject_id).filter(Boolean))];
        const names = await fetchSubjectNames(ids);
        return { rows, names };
      },
      { ttlMs: TTL, onUpdate: (fresh) => renderQuizzes(fresh.rows, fresh.names) }
    );
    renderQuizzes(data.rows, data.names);
  } catch (error) {
    console.error('[NUSC] loadQuizzes:', error);
    setHomeBusy(el, false);
    showError(el, 'تعذر تحميل الكويزات.');
  }
}

function announcementsLoader() {
  return fetchAnnouncements(ANN_LIMIT);
}

async function loadImportantNotice() {
  const box = document.getElementById('important-notice');
  if (!box) return;
  try {
    const data = await cachedStaleWhileRevalidate('home:announcements_v3', announcementsLoader, {
      ttlMs: TTL
    });
    const visible = (data || []).filter((n) => n && n.is_published !== false);
    let notice = visible.find((n) => {
      const level = String(n.importance || n.priority || '');
      return n.is_pinned || ['high', 'urgent'].includes(level);
    });
    if (!notice && visible.length) notice = visible[0];
    if (!notice) {
      box.classList.add('hidden');
      return;
    }
    box.classList.remove('hidden');
    const t = document.getElementById('notice-title') || document.getElementById('important-notice-title');
    const c = document.getElementById('notice-text') || document.getElementById('important-notice-content');
    const tm = document.getElementById('important-notice-time');
    if (t) t.textContent = notice.title || 'إشعار مهم';
    if (c) c.textContent = notice.content || notice.body || '';
    if (tm) tm.textContent = timeAgo(notice.created_at);
    try {
      initIcons();
    } catch {}
  } catch (error) {
    console.warn('[NUSC] loadImportantNotice:', error);
  }
}

function renderMaterials(rows, subjectNames) {
  const el = document.getElementById('materials-list');
  if (!el) return;
  setHomeBusy(el, false);
  const list = (rows || []).slice(0, 3);
  if (!list.length) {
    showEmpty(el, 'لا توجد ملفات مضافة بعد');
    return;
  }
  el.innerHTML = list
    .map((material) => {
      const subjectName = (subjectNames && subjectNames[material.subject_id]) || '';
      const href = material.subject_id
        ? '/subject-details.html?id=' + encodeURIComponent(material.subject_id)
        : '/subjects.html';
      const typeLabel = friendlyFileType(material);
      const sizeLabel = material.file_size ? formatFileSize(material.file_size) : '';
      const pinnedLabel = material.is_pinned ? 'مثبّت' : '';
      return (
        '<a class="home-feed-row home-feed-row--material" href="' +
        escapeHtml(href) +
        '" aria-label="' +
        escapeHtml(material.title || 'ملف') +
        '"><span class="home-feed-row__rail" aria-hidden="true"><span class="home-feed-row__icon" data-icon="file"></span></span><span class="home-feed-row__main"><span class="home-feed-row__title-line"><span class="home-feed-row__title">' +
        escapeHtml(material.title || 'ملف') +
        '</span>' +
        freshnessBadgesHtml(material) +
        '</span><span class="home-feed-row__meta">' +
        feedChip('book', subjectName) +
        feedChip('clock', timeAgo(material.created_at)) +
        feedChip('file', sizeLabel) +
        feedChip('pin', pinnedLabel) +
        '</span></span><span class="home-feed-row__end"><span class="home-feed-badge">' +
        escapeHtml(typeLabel) +
        '</span><span class="home-feed-row__cta"><span>عرض الملف</span><span class="home-feed-row__arrow" aria-hidden="true">←</span></span></span></a>'
      );
    })
    .join('');
  initIcons();
  touchLastVisit();
}

async function loadMaterials() {
  const el = document.getElementById('materials-list');
  if (!el) return;
  try {
    const data = await cachedStaleWhileRevalidate(
      'home:materials_v3',
      async () => {
        const rows = await fetchMaterials(8);
        const ids = [...new Set(rows.map((m) => m.subject_id).filter(Boolean))];
        const names = await fetchSubjectNames(ids);
        return { rows, names };
      },
      { ttlMs: TTL, onUpdate: (fresh) => renderMaterials(fresh.rows, fresh.names) }
    );
    renderMaterials(data.rows, data.names);
  } catch (error) {
    console.error('[NUSC] loadMaterials:', error);
    setHomeBusy(el, false);
    showError(el, 'تعذر تحميل الملفات. حاول مرة أخرى.');
  }
}

function parseTimeToMinutes(t) {
  if (!t) return null;
  const s = String(t).slice(0, 8);
  const parts = s.split(':').map(Number);
  if (parts.length < 2 || Number.isNaN(parts[0])) return null;
  return parts[0] * 60 + (parts[1] || 0);
}

function isSectionLiveNow(row, now) {
  now = now || new Date();
  const day = Number(row.day_of_week);
  if (!Number.isInteger(day) || day < 0 || day > 6) return false;
  if (now.getDay() !== day) return false;
  const start = parseTimeToMinutes(row.start_time);
  if (start == null) return false;
  let end = parseTimeToMinutes(row.end_time);
  if (end == null) end = start + 120;
  if (end <= start) end += 24 * 60;
  const nowM = now.getHours() * 60 + now.getMinutes();
  return nowM >= start - 15 && nowM <= end + 10;
}

async function loadLiveOnlineSections() {
  const el = document.getElementById('live-online-sections');
  if (!el) return;
  el.classList.remove('hidden');
  setHomeBusy(el, true);
  el.innerHTML = skeletonLiveHtml();
  try {
    const data = await cachedStaleWhileRevalidate(
      'home:online_sections',
      async () => {
        const { data: rows, error } = await supabase
          .from('online_sections')
          .select('id, day_of_week, start_time, end_time, course_name, instructor, join_url, is_published, is_cancelled')
          .eq('is_published', true)
          .limit(40);
        if (error) throw error;
        return rows || [];
      },
      { ttlMs: TTL }
    );
    const live = (data || []).filter((r) => r.is_cancelled !== true && isSectionLiveNow(r));
    if (!live.length) {
      el.classList.add('hidden');
      el.innerHTML = '';
      setHomeBusy(el, false);
      return;
    }
    setHomeBusy(el, false);
    el.classList.remove('hidden');
    el.innerHTML =
      '<div class="list-group">' +
      live
        .slice(0, 4)
        .map((r) => {
          const href = r.join_url || '/online-sections.html';
          return (
            '<a class="list-item" href="' +
            escapeHtml(href) +
            '" ' +
            (r.join_url ? 'target="_blank" rel="noopener noreferrer"' : '') +
            ' style="text-decoration:none;color:inherit"><div class="list-item-icon" data-icon="video"></div><div class="list-item-body"><div class="list-item-title">' +
            escapeHtml(r.course_name || 'سكشن') +
            '</div><div class="list-item-desc">' +
            escapeHtml(r.instructor || '') +
            (r.start_time ? ' · ' + escapeHtml(String(r.start_time).slice(0, 5)) : '') +
            '</div></div></a>'
          );
        })
        .join('') +
      '</div>';
    initIcons();
  } catch (error) {
    console.warn('[NUSC] loadLiveOnlineSections:', error);
    el.classList.add('hidden');
    el.innerHTML = '';
    setHomeBusy(el, false);
  }
}

async function loadNotifCount() {
  const badge = document.getElementById('notif-dot');
  if (!badge) return;
  try {
    const { count, error } = await supabase
      .from('notifications')
      .select('id', { count: 'exact', head: true })
      .eq('is_read', false);
    if (error) throw error;
    if (count && count > 0) {
      badge.classList.remove('hidden');
    } else {
      badge.classList.add('hidden');
    }
  } catch (error) {
    console.warn('[NUSC] loadNotifCount:', error);
    badge.classList.add('hidden');
  }
}

init();
