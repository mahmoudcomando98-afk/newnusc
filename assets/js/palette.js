/**
 * ثيم البنات/الأولاد حسب الجنس — يُطبَّق فورًا بدون وميض
 */
const PALETTE_KEY = 'comando-palette';
const PROFILE_CACHE_KEY = 'comando-last-profile';

function normGender(g) {
  const s = String(g || '').trim().toLowerCase();
  if (!s) return '';
  if (s === 'female' || s === 'f' || s === 'girl' || s === 'أنثى' || s === 'انثى' || s === 'بنت' || s === 'شابة') {
    return 'female';
  }
  if (s === 'male' || s === 'm' || s === 'boy' || s === 'ذكر' || s === 'ولد' || s === 'شاب') {
    return 'male';
  }
  return s;
}

export function isGirlGender(gender) {
  return normGender(gender) === 'female';
}

/** يطبّق ثيم البنات أو يشيله فورًا على الـ DOM + localStorage */
export function applyPaletteFromGender(gender, { skipLoginPages = true } = {}) {
  const root = typeof document !== 'undefined' ? document.documentElement : null;
  let path = '';
  try {
    path = String(window.location.pathname || '').toLowerCase();
  } catch {
    /* ignore */
  }
  const skip = skipLoginPages && /login|register|signup|sign-up/.test(path);
  const girl = isGirlGender(gender);

  try {
    if (girl) {
      localStorage.setItem(PALETTE_KEY, 'girl');
    } else if (gender != null && String(gender).trim() !== '') {
      /* جنس معروف مش بنت → ثيم أولاد صريح */
      localStorage.removeItem(PALETTE_KEY);
    }
  } catch {
    /* private mode */
  }

  if (!root || skip) return girl ? 'girl' : '';

  if (girl) {
    root.setAttribute('data-palette', 'girl');
  } else {
    root.removeAttribute('data-palette');
  }
  return girl ? 'girl' : '';
}

export function applyPaletteFromProfile(profile) {
  if (!profile) return '';
  return applyPaletteFromGender(profile.gender);
}

/** يقرأ الجنس من كاش البروفايل لو موجود */
export function genderFromProfileCache() {
  try {
    const raw = localStorage.getItem(PROFILE_CACHE_KEY);
    if (!raw) return '';
    const parsed = JSON.parse(raw);
    return parsed?.profile?.gender || '';
  } catch {
    return '';
  }
}

/** استدعاء مبكر من أي صفحة بعد ما نعرف البروفايل */
export function syncPaletteNow(profileOrGender) {
  if (profileOrGender && typeof profileOrGender === 'object') {
    return applyPaletteFromProfile(profileOrGender);
  }
  if (profileOrGender != null) {
    return applyPaletteFromGender(profileOrGender);
  }
  return applyPaletteFromGender(genderFromProfileCache());
}

export default {
  applyPaletteFromGender,
  applyPaletteFromProfile,
  genderFromProfileCache,
  syncPaletteNow,
  isGirlGender
};
