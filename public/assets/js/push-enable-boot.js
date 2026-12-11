/**
 * يضمن ظهور نافذة إذن الإشعارات فور ضغط «تفعيل» في الرئيسية.
 * يعمل حتى لو تأخر تحميل home.js أو حصل تعارض في الـ gesture.
 */
(function () {
  function $(id) {
    return document.getElementById(id);
  }

  function toast(msg, type) {
    import('./utils.js')
      .then((m) => m.showToast && m.showToast(msg, type || 'info'))
      .catch(() => {
        try {
          alert(msg);
        } catch {}
      });
  }

  async function handleEnable(ev) {
    try {
      if (ev) {
        ev.preventDefault();
        ev.stopPropagation();
      }
    } catch {}

    const btn = $('enable-push-btn');
    const banner = $('push-enable-banner');
    if (btn) {
      btn.disabled = true;
      btn.textContent = 'جاري الطلب...';
    }

    try {
      if (!('Notification' in window)) {
        toast('المتصفح ده مش بيدعم الإشعارات. افتح من Chrome.', 'error');
        if (btn) {
          btn.disabled = false;
          btn.textContent = 'تفعيل';
        }
        return;
      }

      let perm = Notification.permission;
      if (perm === 'default') {
        try {
          perm = await Notification.requestPermission();
        } catch {
          toast('تعذر فتح نافذة الإذن. جرّب Chrome وحدّث الصفحة.', 'error');
          if (btn) {
            btn.disabled = false;
            btn.textContent = 'تفعيل';
          }
          return;
        }
      }

      if (perm !== 'granted') {
        toast(
          perm === 'denied'
            ? 'الإشعارات مرفوضة من الإعدادات. اسمح للموقع من إعدادات المتصفح ثم اضغط تفعيل.'
            : 'لازم تضغط «سماح» عشان الإشعارات تشتغل.',
          'error'
        );
        if (btn) {
          btn.disabled = false;
          btn.textContent = 'تفعيل';
        }
        return;
      }

      const mod = await import('/assets/js/push.js');
      let userId = null;
      try {
        const { supabase } = await import('/assets/js/supabase.js');
        const { data } = await supabase.auth.getSession();
        userId = data?.session?.user?.id || null;
      } catch {}

      if (!userId) {
        toast('سجّل دخول الأول ثم فعّل الإشعارات.', 'error');
        if (btn) {
          btn.disabled = false;
          btn.textContent = 'تفعيل';
        }
        return;
      }

      const res = await mod.enablePushFromUserGesture(userId);
      if (res && res.ok) {
        if (banner) banner.classList.add('hidden');
        toast('سيتم ارسال الاشعارات المهمه اليك', 'success');
      } else if (res && res.reason === 'denied') {
        toast('الإشعارات مرفوضة من الإعدادات. اسمح للموقع ثم حاول تاني.', 'error');
        if (btn) {
          btn.disabled = false;
          btn.textContent = 'تفعيل';
        }
      } else {
        toast('تم السماح، لكن الاشتراك لم يكتمل. حدّث الصفحة وجرب تاني.', 'error');
        if (btn) {
          btn.disabled = false;
          btn.textContent = 'تفعيل';
        }
      }
    } catch (err) {
      toast('تعذر التفعيل. جرّب من Chrome وحدّث الصفحة.', 'error');
      if (btn) {
        btn.disabled = false;
        btn.textContent = 'تفعيل';
      }
    }
  }

  function bind() {
    const btn = $('enable-push-btn');
    if (!btn || btn.dataset.pushBootBound === '1') return;
    btn.dataset.pushBootBound = '1';
    btn.addEventListener('click', handleEnable, true);
    try {
      if (typeof Notification !== 'undefined' && Notification.permission !== 'granted') {
        const banner = $('push-enable-banner');
        if (banner) banner.classList.remove('hidden');
      }
    } catch {}
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', bind, { once: true });
  } else {
    bind();
  }
  setTimeout(bind, 800);
  setTimeout(bind, 2000);
})();
