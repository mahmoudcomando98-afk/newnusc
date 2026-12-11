/**
 * يضمن ظهور نافذة إذن الإشعارات فور ضغط «تفعيل».
 * لا يعتمد على مسار Vite المشفّر لـ push.js.
 */
(function () {
  var VAPID_PUBLIC =
    'BAg77p6sVYswYMKLOxr2JrYRfk4COFIf8PT3Eu3YC_b6zb5RoLT6h6mzi_dtWNJ1r7LPovk9wtbKE-XIC5EMyJ8';

  function $(id) {
    return document.getElementById(id);
  }

  function toast(msg, type) {
    import('/assets/js/utils.js')
      .then(function (m) {
        if (m.showToast) m.showToast(msg, type || 'info');
      })
      .catch(function () {
        try {
          alert(msg);
        } catch (e) {}
      });
  }

  function urlBase64ToUint8Array(base64String) {
    var padding = '='.repeat((4 - (base64String.length % 4)) % 4);
    var base64 = (base64String + padding).replace(/-/g, '+').replace(/_/g, '/');
    var raw = atob(base64);
    var out = new Uint8Array(raw.length);
    for (var i = 0; i < raw.length; i++) out[i] = raw.charCodeAt(i);
    return out;
  }

  async function saveSub(subscription, userId, supabase) {
    var json = subscription.toJSON();
    var row = {
      user_id: userId,
      endpoint: json.endpoint,
      p256dh: (json.keys && json.keys.p256dh) || '',
      auth: (json.keys && json.keys.auth) || '',
      user_agent: String(navigator.userAgent || '').slice(0, 300),
      updated_at: new Date().toISOString()
    };
    var res = await supabase.from('push_subscriptions').upsert(row, { onConflict: 'endpoint' });
    if (res.error) {
      await supabase.from('push_subscriptions').delete().eq('endpoint', row.endpoint);
      res = await supabase.from('push_subscriptions').insert(row);
    }
    return !res.error;
  }

  async function completeSubscribe(userId) {
    var supabaseMod = await import('/assets/js/supabase.js');
    var supabase = supabaseMod.supabase;
    var reg = await navigator.serviceWorker.register('/sw.js', { scope: '/' });
    await navigator.serviceWorker.ready;
    var sub = await reg.pushManager.getSubscription();
    if (!sub) {
      try {
        sub = await reg.pushManager.subscribe({
          userVisibleOnly: true,
          applicationServerKey: urlBase64ToUint8Array(VAPID_PUBLIC)
        });
      } catch (e) {
        try {
          var old = await reg.pushManager.getSubscription();
          if (old) await old.unsubscribe();
        } catch (e2) {}
        sub = await reg.pushManager.subscribe({
          userVisibleOnly: true,
          applicationServerKey: urlBase64ToUint8Array(VAPID_PUBLIC)
        });
      }
    }
    var ok = await saveSub(sub, userId, supabase);
    if (ok) {
      try {
        await reg.showNotification('تم تفعيل الإشعارات', {
          body: 'سيتم ارسال الاشعارات المهمه اليك',
          icon: '/nusc.png.jpeg',
          badge: '/nusc.png.jpeg',
          tag: 'comando-welcome',
          dir: 'rtl',
          lang: 'ar'
        });
      } catch (e) {}
    }
    return ok;
  }

  async function handleEnable(ev) {
    try {
      if (ev) {
        ev.preventDefault();
        ev.stopPropagation();
      }
    } catch (e) {}

    var btn = $('enable-push-btn');
    var banner = $('push-enable-banner');
    if (btn) {
      btn.disabled = true;
      btn.textContent = 'جاري الطلب...';
    }

    try {
      if (!('Notification' in window) || !('serviceWorker' in navigator) || !('PushManager' in window)) {
        toast('المتصفح ده مش بيدعم إشعارات الويب. افتح من Chrome.', 'error');
        if (btn) {
          btn.disabled = false;
          btn.textContent = 'تفعيل';
        }
        return;
      }

      /* أهم خطوة: طلب الإذن فور ضغطة المستخدم */
      var perm = Notification.permission;
      if (perm === 'default') {
        try {
          perm = await Notification.requestPermission();
        } catch (e) {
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
            : 'لازم تضغط «سماح» في النافذة عشان الإشعارات تشتغل.',
          'error'
        );
        if (btn) {
          btn.disabled = false;
          btn.textContent = 'تفعيل';
        }
        return;
      }

      var userId = null;
      try {
        var sm = await import('/assets/js/supabase.js');
        var sess = await sm.supabase.auth.getSession();
        userId = (sess.data && sess.data.session && sess.data.session.user && sess.data.session.user.id) || null;
      } catch (e) {}

      if (!userId) {
        toast('سجّل دخول الأول ثم فعّل الإشعارات.', 'error');
        if (btn) {
          btn.disabled = false;
          btn.textContent = 'تفعيل';
        }
        return;
      }

      var ok = await completeSubscribe(userId);
      if (ok) {
        if (banner) banner.classList.add('hidden');
        toast('سيتم ارسال الاشعارات المهمه اليك', 'success');
      } else {
        toast('تم السماح، لكن حفظ الاشتراك فشل. حدّث الصفحة وجرب تاني.', 'error');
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
    var btn = $('enable-push-btn');
    if (!btn || btn.dataset.pushBootBound === '1') return;
    btn.dataset.pushBootBound = '1';
    btn.addEventListener('click', handleEnable, true);
    try {
      if (typeof Notification !== 'undefined' && Notification.permission !== 'granted') {
        var banner = $('push-enable-banner');
        if (banner) banner.classList.remove('hidden');
      }
    } catch (e) {}
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', bind, { once: true });
  } else {
    bind();
  }
  setTimeout(bind, 600);
  setTimeout(bind, 1800);
})();
