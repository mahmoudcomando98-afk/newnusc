/**
 * COMANDO — Gender palette (girl / default boys)
 * Applied early from profile cache so girls never see boys theme flash.
 */

const GIRL_GENDERS = new Set([
  'female',
  'f',
  'girl',
  'أنثى',
  'انثى',
  'بنت',
  'شابة',
  'أنثي',
  'انثي'
]);

export function isGirlGender(gender) {
  const g = String(gender || '').trim().toLowerCase();
  return GIRL_GENDERS.has(g);
}

export function applyPaletteFromGender(gender) {
  try {
    const path = String(typeof location !== 'undefined' ? location.pathname || '' : '').toLowerCase();
    const skip = /login|register|signup|sign-up/.test(path);
    if (isGirlGender(gender)) {
      try {
        localStorage.setItem('comando-palette', 'girl');
      } catch {
        /* private mode */
      }
      if (!skip && typeof document !== 'undefined') {
        document.documentElement.setAttribute('data-palette', 'girl');
      }
      return 'girl';
    }
    if (gender) {
      try {
        localStorage.removeItem('comando-palette');
      } catch {
        /* ignore */
      }
      if (!skip && typeof document !== 'undefined') {
        document.documentElement.removeAttribute('data-palette');
      }
    }
    return null;
  } catch {
    return null;
  }
}

export function applyPaletteFromProfile(profile) {
  if (!profile) return null;
  return applyPaletteFromGender(profile.gender);
}

/** Re-read cache / storage and apply now (safe to call anytime). */
export function syncPaletteNow() {
  try {
    let p = null;
    try {
      p = localStorage.getItem('comando-palette');
    } catch {
      /* ignore */
    }
    if (p === 'girl') {
      const path = String(location.pathname || '').toLowerCase();
      if (!/login|register|signup|sign-up/.test(path)) {
        document.documentElement.setAttribute('data-palette', 'girl');
      }
      return 'girl';
    }
    try {
      const raw = localStorage.getItem('comando-last-profile');
      if (raw) {
        const j = JSON.parse(raw);
        const profile = j?.profile || j;
        return applyPaletteFromProfile(profile);
      }
    } catch {
      /* ignore */
    }
    return null;
  } catch {
    return null;
  }
}

export default {
  isGirlGender,
  applyPaletteFromGender,
  applyPaletteFromProfile,
  syncPaletteNow
};
