/**
 * عدد الأجهزة لكل كود طالب — واجهة الأدمن
 */
import { supabase } from './supabase.js';
import { escapeHtml, showToast } from './utils.js';

function resolveMax(r) {
  const n = Number(r && r.max_devices);
  if (Number.isFinite(n) && n >= 1) return Math.min(2000000, Math.floor(n));
  if (String((r && r.role) || '').toLowerCase() === 'admin') return 1;
  return 2;
}

function boundCount(r) {
  if (Array.isArray(r && r.device_ids) && r.device_ids.length) {
    return r.device_ids.filter(Boolean).length;
  }
  return r && r.device_id ? 1 : 0;
}

function cellHtml(r) {
  const max = resolveMax(r);
  const used = boundCount(r);
  return (
    '<div class="max-dev-cell" style="display:flex;align-items:center;gap:6px;flex-wrap:wrap">' +
      '<input type="number" class="form-input max-devices-input" min="1" max="2000000" value="' +
      max +
      '" data-id="' +
      escapeHtml(r.id) +
      '" style="width:64px;min-height:32px;padding:4px 6px;font-size:.8rem" title="عدد الأجهزة المسموح" />' +
      '<span class="text-xs text-muted" style="white-space:nowrap">' +
      used +
      ' / ' +
      max +
      '</span></div>'
  );
}

const cache = new Map();

async function loadMeta() {
  try {
    const { data, error } = await supabase
      .from('student_codes')
      .select('id, max_devices, device_id, device_ids, role')
      .limit(10000);
    if (error) throw error;
    cache.clear();
    (data || []).forEach((r) => cache.set(r.id, r));
  } catch (e) {
    console.warn('[devices]', e);
  }
}

function enhance() {
  document.querySelectorAll('#codes-list tr[data-id]').forEach((tr) => {
    if (tr.querySelector('.max-devices-input')) return;
    const id = tr.getAttribute('data-id');
    const meta = cache.get(id) || { id };
    const td = document.createElement('td');
    td.innerHTML = cellHtml(meta);
    const cells = tr.querySelectorAll('td');
    if (cells.length >= 5) cells[3].after(td);
    else tr.insertBefore(td, cells[cells.length - 1] || null);
  });
  document.querySelectorAll('article.code-card[data-id]').forEach((card) => {
    if (card.querySelector('.max-devices-input')) return;
    const id = card.getAttribute('data-id');
    const meta = cache.get(id) || { id };
    const div = document.createElement('div');
    div.style.marginBottom = '10px';
    div.innerHTML = cellHtml(meta);
    const metaEl = card.querySelector('.code-card-meta');
    if (metaEl) metaEl.after(div);
    else card.prepend(div);
  });
}

document.addEventListener('change', async (e) => {
  const input = e.target && e.target.closest && e.target.closest('.max-devices-input');
  if (!input) return;
  const id = input.getAttribute('data-id');
  if (!id) return;
  let n = parseInt(String(input.value || ''), 10);
  if (!Number.isFinite(n) || n < 1) n = 1;
  if (n > 2000000) n = 2000000;
  input.value = String(n);
  input.disabled = true;
  try {
    const { error } = await supabase
      .from('student_codes')
      .update({ max_devices: n, updated_at: new Date().toISOString() })
      .eq('id', id);
    if (error) {
      showToast('تعذر تحديث عدد الأجهزة: ' + error.message, 'error');
    } else {
      const prev = cache.get(id) || { id };
      prev.max_devices = n;
      cache.set(id, prev);
      showToast('تم ضبط الحد على ' + n + ' جهاز', 'success');
      enhance();
    }
  } catch (err) {
    showToast('تعذر التحديث', 'error');
  } finally {
    input.disabled = false;
  }
});

document.getElementById('add-form')?.addEventListener(
  'submit',
  () => {
    const codeEl = document.getElementById('code');
    const maxEl = document.getElementById('max_devices');
    const code = codeEl ? String(codeEl.value || '').trim() : '';
    let max = maxEl ? parseInt(String(maxEl.value || '2'), 10) : 2;
    if (!Number.isFinite(max) || max < 1) max = 2;
    if (max > 2000000) max = 2000000;
    if (!code) return;
    setTimeout(async () => {
      try {
        await supabase
          .from('student_codes')
          .update({ max_devices: max })
          .ilike('code', code);
        await loadMeta();
        enhance();
      } catch (_) {}
    }, 1800);
  },
  true
);

(async function initDevicesUi() {
  await loadMeta();
  enhance();
  const list = document.getElementById('codes-list');
  const mob = document.getElementById('codes-mobile');
  const obs = new MutationObserver(() => enhance());
  if (list) obs.observe(list, { childList: true, subtree: true });
  if (mob) obs.observe(mob, { childList: true, subtree: true });
  setInterval(async () => {
    await loadMeta();
    enhance();
  }, 20000);
})();
