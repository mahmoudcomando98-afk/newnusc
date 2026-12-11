/**
 * يثبّت ثيم البنات من كاش البروفايل بأسرع ما يمكن (قبل باقي السكربتات)
 * Non-module IIFE — safe in <head> and before theme.js
 */
(function () {
  try {
    var p = null;
    try {
      p = localStorage.getItem('comando-palette');
    } catch (e0) {}

    if (p !== 'girl') {
      try {
        var raw = localStorage.getItem('comando-last-profile');
        if (raw) {
          var j = JSON.parse(raw);
          var profile = (j && j.profile) || j || {};
          var g = String(profile.gender || '').toLowerCase();
          if (
            g === 'female' ||
            g === 'f' ||
            g === 'girl' ||
            g === 'أنثى' ||
            g === 'انثى' ||
            g === 'بنت' ||
            g === 'شابة' ||
            g === 'أنثي' ||
            g === 'انثي'
          ) {
            p = 'girl';
            try {
              localStorage.setItem('comando-palette', 'girl');
            } catch (e1) {}
          }
        }
      } catch (e2) {}
    }

    var path = String((typeof location !== 'undefined' && location.pathname) || '').toLowerCase();
    var skip = /login|register|signup|sign-up/.test(path);

    if (p === 'girl' && !skip) {
      document.documentElement.setAttribute('data-palette', 'girl');
    } else if (!skip && p !== 'girl') {
      /* keep default (boys) — do not force-remove if already set by head script */
    }
  } catch (e) {}
})();
