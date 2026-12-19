/**
 * NUSC Student Hub - Profile
 */

import { supabase, signOut, readProfileCache, patchProfileCache } from './supabase.js';
import { protectPage, resolveStaffProfile, isStaffRole } from './auth.js';
import {
  escapeHtml,
  formatDate,
  showToast,
  withLoading,
  initIcons,
  setActiveNav
} from './utils.js';
import { avatarInitial, uploadProfileAvatar } from './profile-avatar.js';

let profile = null;
let cachedProfileShown = false;
let avatarBusy = false;

function setAvatarStatus(message, type = '') {
  const status = document.getElementById('profile-avatar-status');
  if (!status) return;
  status.textContent = message || '';
  status.className = `profile-avatar-status${type ? ` is-${type}` : ''}`;
}

function setAvatarBusy(busy) {
  avatarBusy = busy;
  const btn = document.getElementById('profile-avatar-btn');
  const label = document.getElementById('profile-avatar-btn-label');
  if (btn) btn.setAttribute('aria-disabled', String(busy));
  if (label) label.textContent = busy ? 'جاري الرفع...' : profile?.avatar_url ? 'تغيير الصورة' : 'أضف صورتك';
}

function bindAvatarUpload() {
  const card = document.getElementById('profile-card');
  if (!card || card.dataset.avatarBound === '1') return;
  card.dataset.avatarBound = '1';

  card.addEventListener('click', (event) => {
    if (event.target.closest('#profile-avatar-btn')) {
      event.preventDefault();
      const currentInput = document.getElementById('profile-avatar-input');
      if (!avatarBusy && profile?.id) currentInput?.click();
    }
  });

  card.addEventListener('error', (event) => {
    const image = event.target;
    if (image?.matches?.('.profile-avatar-image')) image.remove();
  }, true);

  card.addEventListener('change', async (event) => {
    const input = event.target;
    if (input?.id !== 'profile-avatar-input') return;
    const file = input.files?.[0] || null;
    input.value = '';
    if (!file || !profile?.id || avatarBusy) return;
    setAvatarBusy(true);
    setAvatarStatus('جاري تجهيز الصورة ورفعها إلى حسابك...');
    try {
      const avatarUrl = await uploadProfileAvatar(file, profile.id);
      profile = { ...profile, avatar_url: avatarUrl };
      renderProfile();
      setAvatarStatus('تم حفظ صورتك الشخصية بنجاح.', 'success');
      showToast('تم حفظ صورتك الشخصية', 'success');
    } catch (error) {
      console.warn('[profile] avatar upload failed:', error?.message || error);
      setAvatarStatus(error?.message || 'تعذر رفع الصورة. جرّب مرة أخرى.', 'error');
      showToast(error?.message || 'تعذر رفع الصورة', 'error');
      renderProfile();
      setAvatarStatus(error?.message || 'تعذر رفع الصورة. جرّب مرة أخرى.', 'error');
    } finally {
      setAvatarBusy(false);
    }
  });
}

/* ارسم البروفايل من الكاش المحلي فورًا — البيانات مش بتستنى الشبكة */
function showCachedProfile() {
  try {
    const cached = readProfileCache();
    if (!cached?.id || cachedProfileShown) return;
    profile = { ...profile, ...cached, code: cached.code || profile?.code || null };
    renderProfile();
    document.getElementById('full_name').value = profile.full_name || '';
    document.getElementById('email').value = profile.code || '—';
    cachedProfileShown = true;
  } catch {
    /* ignore */
  }
}

async function fetchMyCode() {
  try {
    const { data } = await supabase
      .from('student_codes')
      .select('code')
      .eq('linked_user_id', profile?.id)
      .maybeSingle();
    return data?.code ? String(data.code).trim() : null;
  } catch {
    return null;
  }
}

async function init() {
  /* البيانات تظهر فورًا من الكاش المحلي قبل أي نداء شبكة */
  showCachedProfile();
  bindAvatarUpload();
  const result = await protectPage();
  if (!result) return;
  profile = result.profile || null;
  if (!profile) {
    const el = document.getElementById('profile-card');
    if (el) {
      el.innerHTML =
        '<p class="text-muted">تعذر تحميل بيانات الحساب. حدّث الصفحة أو سجّل دخول مرة أخرى.</p>';
    }
    setActiveNav('profile');
    initIcons();
    return;
  }

  setActiveNav('profile');
  initIcons();
  profile.code = await fetchMyCode();
  if (profile.code) patchProfileCache({ code: profile.code });
  // توحيد الصلاحية من الكود الجامعي (حل اختفاء لوحة الإدارة)
  try {
    const uid = profile.id || null;
    if (uid) profile = await resolveStaffProfile(uid, profile);
  } catch (e) {
    console.warn('[profile] resolveStaffProfile', e);
  }
  renderProfile();
  setupForms();

  if (isStaffRole(profile?.role)) {
    document.getElementById('admin-link')?.classList.remove('hidden');
  }

  document.getElementById('logout-btn')?.addEventListener('click', async () => {
    try {
      await signOut();
    } catch {
      window.location.href = '/login.html';
    }
  });
}

function renderProfile() {
  const el = document.getElementById('profile-card');
  const initial = avatarInitial(profile.full_name);

  el.innerHTML = `
    <div class="profile-avatar-layout flex items-center gap-2 mb-2">
      <div class="user-avatar" role="img" aria-label="الصورة الشخصية">
        <span aria-hidden="true">${escapeHtml(initial)}</span>
        ${profile.avatar_url ? `<img class="profile-avatar-image" src="${escapeHtml(profile.avatar_url)}" alt="${escapeHtml(profile.full_name ? `صورة ${profile.full_name}` : 'الصورة الشخصية')}" />` : ''}
      </div>
      <div class="profile-avatar-actions">
        <div>
          <h2 style="font-size:1.2rem;margin:0">${escapeHtml(profile.full_name || '')}</h2>
          ${profile.code ? `<p class="text-sm text-muted" dir="ltr" style="text-align:right;margin:4px 0 0">كود: <strong>${escapeHtml(profile.code)}</strong></p>` : ''}
        </div>
        <button type="button" id="profile-avatar-btn" class="btn btn-sm btn-outline profile-avatar-btn">
          <span data-icon="camera" aria-hidden="true"></span>
          <span id="profile-avatar-btn-label">${profile.avatar_url ? 'تغيير الصورة' : 'أضف صورتك'}</span>
        </button>
        <input id="profile-avatar-input" type="file" accept="image/jpeg,image/png,image/webp,image/heic,image/heif,image/*" hidden />
        <p id="profile-avatar-status" class="profile-avatar-status" role="status" aria-live="polite"></p>
      </div>
    </div>
    <div class="card-meta">
      <span>${escapeHtml(profile.college || '')}</span>
      <span>${escapeHtml(profile.academic_year || '')}</span>
      ${profile.created_at ? `<span>منذ ${formatDate(profile.created_at)}</span>` : ''}
    </div>
  `;

  document.getElementById('full_name').value = profile.full_name || '';
  document.getElementById('email').value = profile.code || '—';
}

function setupForms() {
  const profileForm = document.getElementById('profile-form');
  profileForm?.addEventListener('submit', async (e) => {
    e.preventDefault();
    const btn = profileForm.querySelector('[type="submit"]');
    const handler = withLoading(btn, async () => {
      const full_name = document.getElementById('full_name').value.trim();

      if (!full_name) {
        showToast('الاسم مطلوب', 'error');
        return;
      }

      const { error } = await supabase
        .from('profiles')
        .update({ full_name })
        .eq('id', profile.id);

      if (error) {
        showToast(error.message || 'فشل التحديث', 'error');
        return;
      }

      profile.full_name = full_name;
      renderProfile();
      showToast('تم حفظ البيانات', 'success');
    });
    await handler();
  });
}

init();
