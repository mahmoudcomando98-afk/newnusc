/**
 * ربط كودات الطلاب بالفرق الدراسية — يُحمَّل بعد admin-codes.js
 */
import { loadCohorts, defaultCohortId } from './cohort.js';
import { supabase } from './supabase.js';

(async function () {
  const $ = (id) => document.getElementById(id);
  let cohortMap = {};
  try {
    const cohorts = await loadCohorts({ activeOnly: false });
    cohortMap = Object.fromEntries(cohorts.map((c) => [c.id, c.name]));
    const opts = cohorts.map((c) => `<option value="${c.id}">${c.name || c.slug}</option>`).join('');
    const addSel = $('cohort_id');
    if (addSel) {
      addSel.innerHTML = '<option value="">— اختر الفرقة —</option>' + opts;
      const def = await defaultCohortId().catch(() => null);
      if (def) addSel.value = def;
    }
    const filterSel = $('filter-cohort');
    if (filterSel) {
      filterSel.innerHTML = '<option value="">كل الفرق</option>' + opts;
    }
  } catch (e) {
    console.warn('cohort boot', e);
  }

  const form = $('add-form');
  if (form && !form.dataset.cohortHooked) {
    form.dataset.cohortHooked = '1';
    form.addEventListener('submit', () => {
      setTimeout(async () => {
        const code = ($('code') && $('code').value) || '';
        const cid = ($('cohort_id') && $('cohort_id').value) || '';
        if (!code || !cid) return;
        try {
          await supabase.from('student_codes').update({ cohort_id: cid }).eq('code', code.trim());
        } catch {}
      }, 1500);
    }, true);
  }
})();
