/**
 * واجهة «البحث عن تحديثات» في الصفحة الرئيسية فقط.
 */
import {
  checkPlatformUpdate,
  applyClientUpdate
} from './platform-version.js';
import { showToast } from './utils.js';

function $(id) {
  return document.getElementById(id);
}

function showResult(html) {
  const box = $('platform-update-result');
  if (!box) return;
  box.innerHTML = html;
  box.classList.remove('hidden');
}

function setBusy(busy) {
  const btn = $('check-platform-update-btn');
  if (!btn) return;
  btn.disabled = busy;
  btn.textContent = busy ? 'جاري التحقق…' : 'البحث عن تحديثات';
}

function escapeText(s) {
  return String(s || '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

async function onCheck() {
  setBusy(true);
  try {
    const { hasUpdate, remote } = await checkPlatformUpdate();
    if (!hasUpdate) {
      showResult(
        '<div class="platform-update-card is-ok">' +
          '<strong>المنصة محدثة بالفعل</strong>' +
          '<p class="text-sm text-muted">مفيش تحديث جديد دلوقتي.</p>' +
        '</div>'
      );
      return;
    }

    const msg = remote.message
      ? '<p class="text-sm">' + escapeText(remote.message) + '</p>'
      : '<p class="text-sm text-muted">فيه نسخة أحدث من المنصة جاهزة للتحميل.</p>';

    showResult(
      '<div class="platform-update-card is-new">' +
        '<strong>تم التأكد من وجود تحديث</strong>' +
        msg +
        '<ul class="platform-update-list">' +
          '<li>إصدار جديد متاح على السيرفر</li>' +
          (remote.message ? '<li>' + escapeText(remote.message) + '</li>' : '') +
        '</ul>' +
        '<button type="button" class="btn btn-sm btn-primary" id="apply-platform-update-btn">تحديث</button>' +
      '</div>'
    );

    $('apply-platform-update-btn')?.addEventListener('click', async () => {
      const applyBtn = $('apply-platform-update-btn');
      if (applyBtn) {
        applyBtn.disabled = true;
        applyBtn.textContent = 'جاري التحديث…';
      }
      try {
        await applyClientUpdate(remote);
      } catch (err) {
        console.error(err);
        showToast('تعذر تطبيق التحديث. حاول مرة تانية.', 'error');
        if (applyBtn) {
          applyBtn.disabled = false;
          applyBtn.textContent = 'تحديث';
        }
      }
    });
  } catch (err) {
    console.error(err);
    showResult(
      '<div class="platform-update-card is-err">' +
        '<strong>تعذر التحقق من التحديثات</strong>' +
        '<p class="text-sm text-muted">اتأكد من الاتصال وحاول مرة تانية.</p>' +
      '</div>'
    );
  } finally {
    setBusy(false);
  }
}

export function initPlatformUpdateUI() {
  const btn = $('check-platform-update-btn');
  if (!btn) return;
  btn.addEventListener('click', onCheck);
}

if (document.readyState === 'loading') {
  document.addEventListener('DOMContentLoaded', initPlatformUpdateUI, { once: true });
} else {
  initPlatformUpdateUI();
}
