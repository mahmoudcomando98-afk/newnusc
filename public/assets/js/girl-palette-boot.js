/**
 * يثبّت ثيم البنات من كاش البروفايل بأسرع ما يمكن (قبل باقي السكربتات)
 * Non-module IIFE — safe in <head> and before theme.js
 * يكشف الصفحة فقط بعد تطبيق الـ palette عشان مفيش فلاش أزرق للبنات.
 */
(function () {
  function isGirlGender(raw) {
    var g = String(raw || '').trim().toLowerCase();
    return (
      g === 'female' ||
      g === 'f' ||
      g === 'girl' ||
      g === 'أنثى' ||
      g === 'انثى' ||
      g === 'بنت' ||
      g === 'شابة' ||
      g === 'أنثي' ||
      g === 'انثي'
    );
  }

  function reveal() {
    try {
      document.documentElement.classList.remove('comando-booting');
    } catch (e0) {}
    try {
      var hs = document.getElementById('comando-boot-hide');
      if (hs) hs.remove();
    } catch (e1) {}
  }

  try {
    var p = null;
    try {
      p = localStorage.getItem('comando-palette');
    } catch (e2) {}

    if (p !== 'girl') {
      try {
        var raw = localStorage.getItem('comando-last-profile');
        if (raw) {
          var j = JSON.parse(raw);
          var profile = (j && j.profile) || j || {};
          if (isGirlGender(profile.gender)) {
            p = 'girl';
            try {
              localStorage.setItem('comando-palette', 'girl');
            } catch (e3) {}
          }
        }
      } catch (e4) {}
    }

    var path = String((typeof location !== 'undefined' && location.pathname) || '').toLowerCase();
    var skip = /login|register|signup|sign-up/.test(path);

    if (p === 'girl' && !skip) {
      document.documentElement.setAttribute('data-palette', 'girl');
    }
  } catch (e5) {}

  reveal();
})();
