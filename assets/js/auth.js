/**
 * NUSC Student Hub — الدخول/التسجيل بالكود الجامعي (Supabase Auth)
 * لا توجد كلمات مرور: الكود يكافئ الهوية. الجلسة حقيقية من Supabase.
 */

import { supabase, getSession, getProfile, readProfileCache, patchProfileCache } from './supabase.js';
import { applyPaletteFromProfile, applyPaletteFromGender } from './palette.js';
import { reportPlatformIssue } from './report-issue.js';

import {
  showToast,
  withLoading
} from './utils.js';

function getErrorMessage(error, fallback = 'حدث خطأ، حاول مرة أخرى') {
  const raw = String(error?.message || error || '');
  const message = raw.toLowerCase();
  // لو الرسالة عربي أصلًا من السيرفر — اعرضها
  if (/[\u0600-\u06FF]/.test(raw) && raw.length < 220 && !message.includes('non-2xx')) {
    return raw;
  }
  if (
    error?.status === 429 ||
    message.includes('rate') ||
    message.includes('too many')
  ) {
    return 'محاولات كتير. استنى شوية وحاول تاني.';
  }
  if (
    message.includes('invalid') ||
    message.includes('not found') ||
    message.includes('wrong code') ||
    message.includes('غير صحيح') ||
    message.includes('مش موجود')
  ) {
    return 'الكود غير صحيح. تأكد من الكود وحاول مرة أخرى.';
  }
  if (message.includes('device') || message.includes('جهاز')) {
    return raw.length < 200 ? raw : 'الحساب مربوط بأجهزة تانية. اطلب إعادة الضبط من الإدارة.';
  }
  if (message.includes('network') || message.includes('fetch') || message.includes('failed to fetch')) {
    return 'مفيش اتصال مستقر. تأكد من النت وحاول تاني.';
  }
  if (message.includes('is not a function')) {
    return 'حصل خطأ تقني في صفحة الدخول. حدّث الصفحة وحاول تاني.';
  }
  if (message.includes('non-2xx') || message.includes('edge function') || message.includes('failed to send')) {
    return 'تعذر الوصول لخدمة الدخول. لو المشكلة مستمرة تواصل مع الإدارة.';
  }
  return raw || fallback;
}

/** استخراج جسم الخطأ من FunctionsHttpError */
async function extractFunctionsError(error) {
  try {
    if (error?.context && typeof error.context.json === 'function') {
      const detail = await error.context.json();
      if (detail?.error) return String(detail.error);
      if (detail?.message) return String(detail.message);
    }
  } catch { /* ignore */ }
  try {
    if (error?.context && typeof error.context.text === 'function') {
      const t = await error.context.text();
      if (t) {
        try {
          const j = JSON.parse(t);
          if (j?.error) return String(j.error);
        } catch {
          if (t.length < 180) return t;
        }
      }
    }
  } catch { /* ignore */ }
  return null;
}

function isInvalidCodeMessage(msg) {
  const m = String(msg || '').toLowerCase();
  return (
    m.includes('غير صحيح') ||
    m.includes('invalid') ||
    m.includes('not found') ||
    m.includes('wrong') ||
    m.includes('غلط') ||
    m.includes('مش موجود')
  );
}

function resolveNextPath() {
  try {
    const stored = sessionStorage.getItem('nusc_next');
    sessionStorage.removeItem('nusc_next');
    if (stored && stored.startsWith('/') && !stored.startsWith('//') && !/login\.html/i.test(stored)) {
      return stored;
    }
  } catch {
    /* ignore */
  }
  return '/home.html';
}

async function checkBannedAndGo(uid) {
  try {
    const p = await getProfile(uid);
    if (p?.is_active === false || p?.is_banned === true) {
      window.location.replace('/banned.html');
      return true;
    }
  } catch {
    /* ignore */
  }
  return false;
}


const STAFF_ROLES = new Set(['admin', 'super_admin', 'owner', 'moderator']);
const OWNER_ROLES = new Set(['owner', 'super_admin']);

function normalizeStaffRole(role) {
  const r = String(role || '').trim().toLowerCase();
  if (r === 'owner' || r === 'super_admin') return 'super_admin';
  if (r === 'admin') return 'admin';
  if (r === 'moderator') return 'moderator';
  return r || 'student';
}

export function isStaffRole(role) {
  return STAFF_ROLES.has(normalizeStaffRole(role)) || STAFF_ROLES.has(String(role || '').toLowerCase());
}

/**
 * يوحّد الصلاحية من profiles + student_codes (المصدر الأقوى للكود الجامعي)
 * ويحاول مزامنة profiles.role لو مختلف.
 */
export async function resolveStaffProfile(userId, profile) {
  const base = profile && typeof profile === 'object' ? { ...profile } : {};
  let role = normalizeStaffRole(base.role);
  if (!userId) {
    base.role = role || 'student';
    return base;
  }
  try {
    const { data: codeRow } = await supabase
      .from('student_codes')
      .select('role, full_name, gender')
      .eq('linked_user_id', userId)
      .limit(1)
      .maybeSingle();
    if (codeRow) {
      const codeRole = normalizeStaffRole(codeRow.role);
      // لو الكود أدمن/مسؤول — اعتبره حتى لو البروفايل طالب
      if (isStaffRole(codeRole) && (!isStaffRole(role) || rankRole(codeRole) >= rankRole(role))) {
        role = codeRole;
      }
      if (!base.full_name && codeRow.full_name) base.full_name = codeRow.full_name;
      if (!base.gender && codeRow.gender) base.gender = codeRow.gender;
    }
  } catch (e) {
    console.warn('[auth] resolveStaffProfile codes', e);
  }
  base.role = role || 'student';
  // مزامنة صامتة للبروفايل لو مختلف
  try {
    const current = normalizeStaffRole(profile?.role);
    if (base.role !== current && isStaffRole(base.role)) {
      await supabase.from('profiles').update({ role: base.role }).eq('id', userId);
    }
  } catch {
    /* ignore sync errors */
  }
  try {
    patchProfileCache({ role: base.role, full_name: base.full_name, gender: base.gender });
  } catch {
    /* ignore cache */
  }
  return base;
}

function rankRole(role) {
  const r = normalizeStaffRole(role);
  if (r === 'super_admin') return 3;
  if (r === 'admin') return 2;
  if (r === 'moderator') return 1;
  return 0;
}


export function getOrCreateDeviceId() {
  try {
    const key = 'nusc_device_id';
    let id = localStorage.getItem(key);
    if (!id) {
      id =
        (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function'
          ? crypto.randomUUID()
          : String(Date.now()) + '-' + Math.random().toString(16).slice(2));
      localStorage.setItem(key, id);
    }
    return id;
  } catch {
    return '';
  }
}

export async function loginWithCode(code) {
  const normalized = String(code || '').trim().replace(/\s+/g, ' ').toUpperCase();
  if (!normalized) throw new Error('اكتب الكود الجامعي.');

  const { data, error } = await supabase.functions.invoke('code-login', {
    body: { action: 'login', code: normalized, device_id: getOrCreateDeviceId() || '' }
  });
  if (error) {
    const extracted = await extractFunctionsError(error);
    const _msg = extracted
      ? ( /[\u0600-\u06FF]/.test(extracted) ? extracted : getErrorMessage({ message: extracted }, extracted) )
      : getErrorMessage(error, 'تعذر تسجيل الدخول. حاول مرة أخرى.');
    reportPlatformIssue({ type: 'login_failed', title: 'فشل تسجيل الدخول', details: _msg, pagePath: '/login.html' });
    throw new Error(_msg);
  }
  if (data?.error) {
    reportPlatformIssue({ type: 'login_failed', title: 'فشل تسجيل الدخول', details: data.error, pagePath: '/login.html' });
    throw new Error(data.error);
  }

  const token_hash = data?.token_hash || data?.hashed_token || null;
  if (!token_hash) {
    throw new Error('رد غير مكتمل من خادم الدخول. انشر دالة code-login المحدّثة على Supabase.');
  }

  // عند استخدام token_hash: type + token_hash فقط (بدون email)
  const { data: verifyData, error: verifyError } = await supabase.auth.verifyOtp({
    type: 'magiclink',
    token_hash
  });
  if (verifyError) throw new Error(getErrorMessage(verifyError, 'تعذر تأكيد الجلسة.'));

  // نمرّر الاسم من رد الخادم لرسالة الترحيب
  const fullName = String(data?.full_name || '').trim();
  if (fullName && verifyData && typeof verifyData === 'object') {
    verifyData.full_name = fullName;
  }
  return verifyData;
}

export async function lookupStudentCode(query) {
  const { data, error } = await supabase.functions.invoke('code-login', {
    body: { action: 'lookup', name: String(query || '').trim() }
  });
  if (error) {
    let detail;
    try {
      if (error.context && typeof error.context.json === 'function') {
        detail = await error.context.json();
      }
    } catch { /* غير JSON */ }
    if (detail?.error) throw new Error(detail.error);
    throw new Error(getErrorMessage(error, 'تعذر البحث الآن. حاول مرة أخرى.'));
  }
  if (data?.error) throw new Error(data.error);
  // results: { full_name, code_hint } — الكود مقنّع عمدًا (أمان)
  return Array.isArray(data?.results) ? data.results : [];
}

export async function logout() {
  const { error } = await supabase.auth.signOut();
  if (error) throw error;
  window.location.href = '/login.html';
}

export async function protectPage({ adminOnly = false } = {}) {
  let session = await getSession();
  if (!session) {
    try {
      const { data } = await supabase.auth.refreshSession();
      session = data?.session || null;
    } catch {
      /* ignore */
    }
  }
  if (!session) {
    try {
      sessionStorage.setItem('nusc_next', window.location.pathname + window.location.search);
    } catch {
      /* ignore */
    }
    window.location.replace('/login.html');
    return null;
  }
  const profile = await getProfile(session.user.id);
  if (profile?.is_active === false || profile?.is_banned === true) {
    window.location.replace('/banned.html');
    return null;
  }
  if (profile && session?.user?.id) {
    try {
      profile = await resolveStaffProfile(session.user.id, profile);
    } catch {
      /* ignore */
    }
  }
  if (adminOnly) {
    const role = String(profile?.role || '').toLowerCase();
    if (!isStaffRole(role)) {
      // محاولة أخيرة مباشرة من الكود
      try {
        const { data: codeRow } = await supabase
          .from('student_codes')
          .select('role')
          .eq('linked_user_id', session.user.id)
          .limit(1)
          .maybeSingle();
        if (codeRow && isStaffRole(codeRow.role)) {
          profile = await resolveStaffProfile(session.user.id, { ...(profile || {}), role: codeRow.role });
        }
      } catch { /* ignore */ }
    }
    if (!isStaffRole(profile?.role)) {
      window.location.replace('/home.html');
      return null;
    }
  }
  try { applyPaletteFromProfile(profile || readProfileCache()); } catch {}
  return { session, profile, user: session.user };
}

export async function protectAdminPage() {
  return protectPage({ adminOnly: true });
}

/** صفحة للمسؤول فقط (owner / super_admin) */
export async function protectOwnerPage() {
  const result = await protectPage({ adminOnly: true });
  if (!result) return null;
  const role = normalizeStaffRole(result.profile?.role);
  if (role !== 'super_admin') {
    window.location.replace('/admin/index.html');
    return null;
  }
  return result;
}

export function initLoginPage() {
  const form = document.getElementById('code-login-form');
  if (!form) return;
  const codeInput = document.getElementById('student-code');
  const errorBox = document.getElementById('login-error');
  const submitBtn = form.querySelector('[type="submit"]');
  const requestBtn = document.getElementById('request-code-btn');
  const requestPanel = document.getElementById('request-code-panel');
  const closeRequestBtn = document.getElementById('close-request-panel');

  function escapeText(s) {
    return String(s || '').replace(/[<>&"']/g, (c) => ({
      '<': '&lt;', '>': '&gt;', '&': '&amp;', '"': '&quot;', "'": '&#39;'
    })[c] || c);
  }

  function setStatus(kind, html) {
    if (!errorBox) return;
    errorBox.classList.remove('auth-error-rich', 'auth-status-loading', 'auth-status-success');
    if (kind === 'error') errorBox.classList.add('auth-error-rich');
    if (kind === 'loading') errorBox.classList.add('auth-status-loading');
    if (kind === 'success') errorBox.classList.add('auth-status-success');
    errorBox.innerHTML = html || '';
  }

  function showRequestPanel(open) {
    if (!requestPanel) return;
    requestPanel.hidden = !open;
    requestPanel.classList.toggle('show', !!open);
    if (open) {
      try { requestPanel.scrollIntoView({ behavior: 'smooth', block: 'nearest' }); } catch {}
    }
  }

  requestBtn?.addEventListener('click', (e) => {
    e.preventDefault();
    showRequestPanel(true);
  });
  closeRequestBtn?.addEventListener('click', (e) => {
    e.preventDefault();
    showRequestPanel(false);
  });

  form.addEventListener('submit', async (e) => {
    e.preventDefault();
    setStatus(null, '');
    const rawCode = (codeInput?.value || '').trim();
    if (!rawCode) {
      setStatus('error', '<strong>اكتب الكود الجامعي.</strong>');
      if (!errorBox) showToast('اكتب الكود الجامعي.', 'error');
      codeInput?.focus();
      return;
    }

    setStatus('loading', '<strong>جاري التسجيل...</strong><span>ثواني ونكمّل.</span>');

    try {
      await withLoading(submitBtn, async () => {
        const data = await loginWithCode(rawCode);
        const uid = data?.user?.id || data?.session?.user?.id;
        if (uid && (await checkBannedAndGo(uid))) return;

        let name = String(data?.full_name || '').trim();
        if (uid) {
          try {
            const p = await getProfile(uid);
            if (p) {
              applyPaletteFromProfile(p);
              if (!name) name = String(p?.full_name || p?.name || '').trim();
            }
          } catch { /* ignore */ }
        }
        if (!name && uid) {
          try {
            const p = readProfileCache();
            name = String(p?.full_name || p?.name || '').trim();
          } catch { /* ignore */ }
        }
        if (!name) {
          try {
            name = String(data?.user?.user_metadata?.full_name || data?.session?.user?.user_metadata?.full_name || '').trim();
          } catch { /* ignore */ }
        }
        if (!name) name = 'طالب';

        setStatus(
          'success',
          `<strong>أهلاً بك يا ${escapeText(name)}</strong><span>جارٍ تحويلك للمنصة...</span>`
        );
        await new Promise((r) => setTimeout(r, 900));
        window.location.replace(resolveNextPath());
      });
    } catch (err) {
      const msg = err?.message || 'تعذر تسجيل الدخول.';
      if (isInvalidCodeMessage(msg)) {
        setStatus(
          'error',
          `<strong>الكود غير صحيح</strong><span>تأكد من الكود وحاول مرة أخرى.</span>`
        );
      } else {
        setStatus('error', `<strong>${escapeText(msg)}</strong>`);
      }
      if (!errorBox) showToast(msg, 'error');
    }
  });
}

export default {
  loginWithCode,
  resolveStaffProfile,
  isStaffRole,
  lookupStudentCode,
  logout,
  protectPage,
  protectAdminPage,
  initLoginPage,
  getOrCreateDeviceId
};
