/**
 * أزرار إخفاء/إظهار المواد في لوحة الأدمن
 */
import { supabase } from './supabase.js';
import { showToast } from './utils.js';

function enhanceList() {
  const el = document.getElementById('subjects-list');
  if (!el) return;
  el.querySelectorAll('.card').forEach((card) => {
    if (card.querySelector('[data-toggle-vis]')) return;
    const del = card.querySelector('[data-delete]');
    if (!del) return;
    const id = del.getAttribute('data-delete');
    const badge = card.querySelector('.badge-success, .badge-warning');
    const visible = badge ? badge.classList.contains('badge-success') : true;
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'btn btn-sm ' + (visible ? 'btn-secondary' : 'btn-primary');
    btn.setAttribute('data-toggle-vis', id);
    btn.setAttribute('data-visible', visible ? '1' : '0');
    btn.textContent = visible ? 'إخفاء' : 'إظهار';
    const actions = del.parentElement;
    if (actions) actions.insertBefore(btn, actions.firstChild);
    if (badge) badge.textContent = visible ? 'ظاهرة' : 'مخفية';
  });
}

async function toggleVisibility(id, next) {
  let { error } = await supabase.from('subjects').update({ is_published: next, is_active: next }).eq('id', id);
  if (error) {
    const r2 = await supabase.from('subjects').update({ is_published: next }).eq('id', id);
    error = r2.error;
  }
  if (error) {
    const r3 = await supabase.from('subjects').update({ is_active: next }).eq('id', id);
    error = r3.error;
  }
  if (error) throw error;
}

document.addEventListener('click', async (e) => {
  const btn = e.target.closest?.('[data-toggle-vis]');
  if (!btn) return;
  e.preventDefault();
  e.stopPropagation();
  const id = btn.getAttribute('data-toggle-vis');
  const next = btn.getAttribute('data-visible') !== '1';
  btn.disabled = true;
  try {
    await toggleVisibility(id, next);
    showToast(next ? 'المادة ظهرت للطلاب مع مواردها' : 'المادة اختفت من عند الطلاب مع مواردها', 'success');
    location.reload();
  } catch (err) {
    showToast(err?.message || 'تعذر تغيير الظهور', 'error');
  } finally {
    btn.disabled = false;
  }
});

const list = document.getElementById('subjects-list');
if (list) {
  const obs = new MutationObserver(() => enhanceList());
  obs.observe(list, { childList: true, subtree: true });
  enhanceList();
}
