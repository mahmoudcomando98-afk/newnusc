import { getFeatureFlag, setFeatureFlag, FEATURE_TERM2 } from './feature-flags.js';
import { showToast } from './utils.js';

function ensureFeatureCard() {
  if (document.getElementById('feature-flags-card')) return;
  const publish = document.getElementById('publish-update-card');
  const card = document.createElement('div');
  card.className = 'card';
  card.id = 'feature-flags-card';
  card.style.gridColumn = '1 / -1';
  card.innerHTML = `
    <h3 class="card-title">التعديلات الجديدة</h3>
    <p class="text-sm text-muted mb-2">نشر أو إخفاء أزرار مؤقتة على الصفحة الرئيسية بضغطة واحدة. الطلاب مش هيشوفوا الزر إلا بعد النشر.</p>
    <div style="display:flex;flex-wrap:wrap;gap:12px;align-items:center;justify-content:space-between;padding:10px 0;border-top:1px solid var(--border,#ebe6e1)">
      <div>
        <strong>زر الترم الثاني</strong>
        <p class="text-sm text-muted" style="margin:2px 0 0" id="feature-term2-status">جاري التحميل…</p>
      </div>
      <button type="button" class="btn btn-primary" id="feature-term2-toggle">نشر</button>
    </div>`;
  if (publish && publish.parentNode) {
    publish.parentNode.insertBefore(card, publish);
  } else {
    document.querySelector('main .container')?.appendChild(card);
  }
}

async function refreshTerm2Flag() {
  const status = document.getElementById('feature-term2-status');
  const btn = document.getElementById('feature-term2-toggle');
  if (!status || !btn) return;
  try {
    const flag = await getFeatureFlag(FEATURE_TERM2);
    if (flag.enabled) {
      status.textContent = 'منشور — ظاهر في الصفحة الرئيسية';
      btn.textContent = 'إلغاء النشر';
      btn.classList.remove('btn-primary');
      btn.classList.add('btn-secondary');
    } else {
      status.textContent = 'مخفي — الطلاب مش شايفينه';
      btn.textContent = 'نشر الزر';
      btn.classList.add('btn-primary');
      btn.classList.remove('btn-secondary');
    }
    btn.dataset.enabled = flag.enabled ? '1' : '0';
  } catch (e) {
    status.textContent = 'تعذر قراءة الحالة: ' + (e?.message || e);
  }
}

export async function initAdminFeatureFlags() {
  ensureFeatureCard();
  const btn = document.getElementById('feature-term2-toggle');
  btn?.addEventListener('click', async () => {
    if (!btn) return;
    const next = btn.dataset.enabled !== '1';
    btn.disabled = true;
    try {
      await setFeatureFlag(FEATURE_TERM2, next, {
        title: 'الترم الثاني',
        description: 'زر الترم الثاني في الصفحة الرئيسية'
      });
      showToast(next ? 'تم نشر زر الترم الثاني' : 'تم إخفاء زر الترم الثاني', 'success');
      await refreshTerm2Flag();
    } catch (e) {
      showToast('فشل التحديث: ' + (e?.message || e), 'error');
    } finally {
      btn.disabled = false;
    }
  });
  await refreshTerm2Flag();
}

initAdminFeatureFlags();
