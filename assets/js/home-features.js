import { getFeatureFlag, FEATURE_TERM2 } from './feature-flags.js';

function ensureTerm2Shortcut() {
  const host = document.querySelector('.dashboard-shortcuts');
  if (!host) return null;
  let el = document.getElementById('feature-term2-shortcut');
  if (!el) {
    el = document.createElement('a');
    el.href = '/term2.html';
    el.className = 'shortcut-card hidden';
    el.id = 'feature-term2-shortcut';
    el.setAttribute('data-feature', 'term2');
    el.innerHTML =
      '<span class="shortcut-icon" data-icon="calendar"></span>' +
      '<span class="shortcut-text"><strong>الترم الثاني</strong><small>محتوى الترم الجديد</small></span>' +
      '<span class="shortcut-arrow">←</span>';
    host.appendChild(el);
  }
  return el;
}

export async function initHomeFeatures() {
  try {
    const el = ensureTerm2Shortcut();
    if (!el) return;
    const flag = await getFeatureFlag(FEATURE_TERM2);
    if (flag.enabled) el.classList.remove('hidden');
    else el.classList.add('hidden');
  } catch {
    /* silent */
  }
}

if (document.readyState === 'loading') {
  document.addEventListener('DOMContentLoaded', () => {
    initHomeFeatures();
  });
} else {
  initHomeFeatures();
}
