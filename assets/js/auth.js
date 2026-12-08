/**
 * NUSC Student Hub — الدخول/التسجيل بالكود الجامعي (Supabase Auth)
 * لا توجد كلمات مرور: الكود يكافئ الهوية. الجلسة حقيقية من Supabase.
 */

import { supabase, getSession, getProfile } from './supabase.js';
import { reportPlatformIssue } from './report-issue.js';

import {
  showToast,
  withLoading
} from './utils.js';

function getErrorMessage(error, fallback = 'حدث خطأ، حاول مرة أخرى') {
  const message = String(error?.message || error || '').toLowerCase();
  if (
    error?.status === 429 ||
    message.includes('rate') ||
    message.includes('too many')
  ) {
    return 'محاولات كتير. استنى شوية وحاول تاني.';
  }
  if (message.includes('non-2xx') || message.includes('edge function')) {
    return 'الخدمة مش متاحة دلوقتي. تأكد من نشر دالة code-login على Supabase.';
  }
  if (message.includes('failed to send') || message.includes('functions')) {
    return 'الخدمة مش متاحة دلوقتي. تأكد من نشر دالة code-login على Supabase.';
  }
  if (message.includes('network') || message.includes('fetch')) {
    return 'مفيش اتصال مستقر. تأكد من النت وحاول تاني.';
  }
  return error?.message || fallback;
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
    let detail;
    try { detail = await error.context?.json?.(); } catch { /* غير JSON أو غير متاح */ }
    if (detail?.error) {
      reportPlatformIssue({ type: 'login_failed', title: 'فشل تسجيل الدخول', details: detail.error, pagePath: '/login.html' });
      throw new Error(detail.error);
    }
    const _msg = getErrorMessage(error, 'تعذر تسجيل الدخول. حاول مرة أخرى.');
    reportPlatformIssue({ type: 'login_failed', title: 'فشل تسجيل الدخول', details: _msg, pagePath: '/login.html' });
    throw new Error(_msg);
  }
  if (data?.error) {
    reportPlatformIssue({ type: 'login_failed', title: 'فشل تسجيل الدخول', details: data.error, pagePath: '/login.html' });
    const err = new Error(data.error);
    throw err;
  }

  const token_hash = data?.token_hash;
  const email = data?.email;
  if (!token_hash || !email) {
    throw new Error('رد غير مكتمل من خادم الدخول.');
  }

  const { data: verifyData, error: verifyError } = await supabase.auth.verifyOtp({
    type: 'magiclink',
    token_hash,
    email
  });
  if (verifyError) throw new Error(getErrorMessage(verifyError, 'تعذر تأكيد الجلسة.'));
  return verifyData;
}

export async function lookupStudentCode(query) {
  const { data, error } = await supabase.functions.invoke('code-login', {
    body: { action: 'lookup', name: String(query || '').trim() }
  });
  if (error) {
    let detail;
    try { detail = await error.context?.json?.(); } catch { /* غير JSON */ }
    if (detail?.error) throw new Error(detail.error);
    throw new Error(getErrorMessage(error, 'تعذر البحث الآن. حاول مرة أخرى.'));
  }
  if (data?.error) throw new Error(data.error);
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
      const next = (window.location.pathname || '') + (window.location.search || '');
      if (next && next.startsWith('/') && !next.startsWith('//') && !/login\.html/i.test(next)) {
        sessionStorage.setItem('nusc_next', next);
      }
    } catch {
      /* ignore */
    }
    window.location.replace('/login.html');
    return null;
  }
  const profile = await getProfile(session.user.id);

  if (profile && (profile.is_active === false || profile.is_banned === true) && !adminOnly) {
    const path = (window.location.pathname || '').toLowerCase();
    if (!path.endsWith('/banned.html')) {
      window.location.replace('/banned.html');
    }
    return null;
  }

  if (adminOnly) {
    const isAuthorizedAdmin = !!profile && profile.role === 'admin' && profile.is_active === true;
    if (!isAuthorizedAdmin) {
      window.location.replace(session?.user ? '/home.html' : '/login.html');
      return null;
    }
    document.documentElement.classList.remove('admin-auth-pending');
  }
  try {
    const uid = session.user?.id || profile?.id;
    if (uid && !adminOnly) {
      import('./push.js')
        .then((m) => m.initPushNotifications(uid))
        .catch(() => {});
    }
  } catch {
    /* ignore */
  }
  return { session, user: session.user, profile };
}

export async function protectAdminPage() {
  return await protectPage({ adminOnly: true });
}

function renderLookupResults(container, results, onPick) {
  if (!results.length) {
    container.innerHTML = '<p class="auth-lookup-empty">مفيش نتائج مطابقة. حاول تكتب الاسم بطريقة تانية.</p>';
    return;
  }
  container.innerHTML = '';
  for (const item of results) {
    const row = document.createElement('button');
    row.type = 'button';
    row.className = 'auth-lookup-item';
    row.innerHTML =
      '<span class="auth-lookup-name">' +
      escapeHtmlSafe(item.name || item.full_name || 'طالب') +
      '</span>' +
      '<span class="auth-lookup-code" dir="ltr">' +
      escapeHtmlSafe(item.code) +
      '</span>';
    row.addEventListener('click', () => onPick(item));
    container.appendChild(row);
  }
}

function escapeHtmlSafe(value) {
  return String(value || '')
    .replace(/&/g, '&')
    .replace(/</g, '<')
    .replace(/>/g, '>')
    .replace(/"/g, '"');
}

export function initLoginPage() {
  const form = document.getElementById('code-login-form');
  if (!form) return;
  const codeInput = document.getElementById('student-code');
  const errorBox = document.getElementById('login-error');
  const submitBtn = form.querySelector('[type="submit"]');

  form.addEventListener('submit', async (e) => {
    e.preventDefault();
    if (errorBox) errorBox.textContent = '';
    const rawCode = codeInput?.value || '';
    const run = withLoading(submitBtn, async () => {
      const data = await loginWithCode(rawCode);
      const uid = data?.user?.id || data?.session?.user?.id;
      if (uid && (await checkBannedAndGo(uid))) return;
      window.location.replace(resolveNextPath());
    });
    try {
      await run();
    } catch (err) {
      const msg = err?.message || 'تعذر تسجيل الدخول.';
      if (errorBox) errorBox.textContent = msg;
      else showToast(msg, 'error');
    }
  });
}

export default {
  loginWithCode,
  lookupStudentCode,
  logout,
  protectPage,
  protectAdminPage,
  initLoginPage,
  getOrCreateDeviceId
};
