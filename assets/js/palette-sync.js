/** Sync girl palette when profile is cached */
export function syncPaletteFromProfile(profile) {
  try {
    const g = String(profile?.gender || '').trim().toLowerCase();
    const girl = ['female','f','girl','أنثى','انثى','بنت','شابة','أنثي','انثي'].includes(g);
    if (girl) {
      localStorage.setItem('comando-palette', 'girl');
      const path = String(location.pathname || '').toLowerCase();
      if (!/login|register|signup|sign-up/.test(path)) {
        document.documentElement.setAttribute('data-palette', 'girl');
      }
    } else if (g) {
      localStorage.removeItem('comando-palette');
      document.documentElement.removeAttribute('data-palette');
    }
  } catch { /* ignore */ }
}
