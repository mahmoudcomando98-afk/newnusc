/**
 * يثبّت ثيم البنات من كاش البروفايل بأسرع ما يمكن (قبل باقي السكربتات)
 */
(function () {
  try {
    var p = localStorage.getItem('comando-palette');
    if (p !== 'girl') {
      var raw = localStorage.getItem('comando-last-profile');
      if (raw) {
        var j = JSON.parse(raw);
        var g = String((j && j.profile && j.profile.gender) || '').toLowerCase();
        if (
          g === 'female' ||
          g === 'f' ||
          g === 'girl' ||
          g === 'أنثى' ||
          g === 'انثى' ||
          g === 'بنت' ||
          g === 'شابة'
        ) {
          p = 'girl';
          try {
            localStorage.setItem('comando-palette', 'girl');
          } catch (e) {}
        }
      }
    }
    var path = String(location.pathname || '').toLowerCase();
    var skip = /login|register|signup|sign-up/.test(path);
    if (p === 'girl' && !skip) {
      document.documentElement.setAttribute('data-palette', 'girl');
    } else if (!skip && p !== 'girl') {
      document.documentElement.removeAttribute('data-palette');
    }
  } catch (e) {}
})();
