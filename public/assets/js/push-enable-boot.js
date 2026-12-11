/**
 * يضمن ظهور نافذة إذن الإشعارات فور ضغط «تفعيل» على الرئيسية.
 * مستقل عن مسارات Vite المشفّرة.
 */
(function () {
  var SUPABASE_URL = 'https://bmqqacvgtevogcuqfryq.supabase.co';
  var SUPABASE_ANON_KEY = 'sb_publishable_pg_buypRU6LXEbY1uIwNCw_ZatgDQjp';
  var SESSION_KEY = 'nusc-auth-token';
  var VAPID_PUBLIC =
    'BAg77p6sVYswYMKLOxr2JrYRfk4COFIf8PT3Eu3YC_b6zb5RoLT6h6mzi_dtWNJ1r7LPovk9wtbKE-XIC5EMyJ8';

  function $(id) {
    return document.getElementById(id);
  }

  function toast(msg, type) {
    try {
      if (window.showToast) {
        window.showToast(msg, type || 'info');
        return;
      }
    } catch (e) {}
    try {
      alert(msg);
    } catch (e2) {}
  }

  function getToken() {
    try {
      var raw = localStorage.getItem(SESSION_KEY) || sessionStorage.getItem(SESSION_KEY);
      if (!raw) return '';
      var parsed = JSON.parse(raw);
      if (parsed && parsed.access_token) return String(parsed.access_token);
      if (parsed && parsed.currentSession && parsed.currentSession.access_token) {
        return String(parsed.currentSession.access_token);
      }
      if (typeof parsed === 'string') return parsed;
    } catch (e) {}
    return '';
  }

  function getUserIdFromToken(token) {
    try {
      var parts = String(token || '').split('.');
      if (parts.length !== 3) return null;
      var payload = JSON.parse(atob(parts[1].replace(/-/g, '+').replace(/_/g, '/')));
      return payload && payload.sub ? String(payload.sub) : null;
    } catch (e) {
      return null;
    }
  }

  function urlBase64ToUint8Array(base64String) {
    var padding = '='.repeat((4 - (base64String.length % 4)) % 4);
    var base64 = (base64String + padding).replace(/-/g, '+').replace(/_/g, '/');
    var raw = atob(base64);
    var out = new Uint8Array(raw.length);
    for (var i = 0; i < raw.length; i++) out[i] = raw.charCodeAt(i);
    return out;
  }

  async function saveSubscription(sub, userId, token) {
    var json = sub.toJSON();
    var row = {
      user_id: userId,
      endpoint: json.endpoint,
      p256dh: (json.keys && json.keys.p256dh) || '',
      auth: (json.keys && json.keys.auth) || '',
      user_agent: String(navigator.userAgent || '').slice(0, 300),
      updated_at: new Date().toISOString()
    };
    var res = await fetch(SUPABASE_URL + '/rest/v1/push_subscriptions', {
      method: 'POST',
      headers: {
        apikey: SUPABASE_ANON_KEY,
        Authorization: 'Bearer ' + token,
        'Content-Type': 'application/json',
        Prefer: 'resolution=merge-duplicates,return=minimal'
      },
      body: JSON.stringify(row)
    });
    return res.ok;
  }

  async function completeSubscribe(userId, token) {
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
    var ok = await saveSubscription(sub, userId, token);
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
      if (!('Notification' in window)) {
        toast('المتصفح ده مش بيدعم الإشعارات. افتح من Chrome.', 'error');
        if (btn) {
          btn.disabled = false;
          btn.textContent = 'تفعيل';
        }
        return;
      }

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

      if (!('serviceWorker' in navigator) || !('PushManager' in window)) {
        toast('تم السماح، لكن هذا المتصفح لا يدعم إشعارات الويب بالكامل.', 'error');
        if (btn) {
          btn.disabled = false;
          btn.textContent = 'تفعيل';
        }
        return;
      }

      var token = getToken();
      var userId = getUserIdFromToken(token);
      if (!token || !userId) {
        toast('سجّل دخول الأول ثم فعّل الإشعارات.', 'error');
        if (btn) {
          btn.disabled = false;
          btn.textContent = 'تفعيل';
        }
        return;
      }

      var ok = await completeSubscribe(userId, token);
      if (ok) {
        if (banner) banner.classList.add('hidden');
        toast('سيتم ارسال الاشعارات المهمه اليك', 'success');
      } else {
        toast('تم السماح، لكن حفظ الاشتراك فشل. حدّث وجرب تاني.', 'error');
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
