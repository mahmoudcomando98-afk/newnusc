import { defineConfig, loadEnv } from 'vite';
import { resolve } from 'path';

const CAIRO_HEAD_SNIPPET = `
  <link rel="preconnect" href="https://fonts.googleapis.com" />
  <link rel="preconnect" href="https://fonts.gstatic.com" crossorigin />
  <link rel="preconnect" href="https://cdn.jsdelivr.net" crossorigin />
  <link rel="stylesheet" href="/comando-cairo.css?v=3" />
  <link rel="stylesheet" href="https://cdn.jsdelivr.net/gh/mahmoudcomando98-afk/newnusc@d4c287642f0327f903a447de0c6cf37f484dedfb/assets/css/main.css" />
  <link rel="stylesheet" href="/assets/css/mobile-polish.css?v=2" />
  <link rel="stylesheet" href="/assets/css/app-compact.css?v=2" />
  <link rel="stylesheet" href="/assets/css/perf.css?v=2" />
  <style id="comando-cairo-boot">html,body,button,input,select,textarea{font-family:"Cairo",Tahoma,Arial,sans-serif!important}</style>
`;

const THEME_HEAD_SNIPPET = `
  <style id="comando-boot-hide">html.comando-booting{visibility:hidden!important}</style>
  <script id="comando-theme-init">(function(){try{document.documentElement.classList.add('comando-booting');}catch(e0){}try{var t=localStorage.getItem('comando-theme');if(t!=='dark'&&t!=='light'){t='light';}}catch(e){t='light';}document.documentElement.setAttribute('data-theme',t);try{var p=null;try{p=localStorage.getItem('comando-palette')}catch(e1){}if(p!=='girl'){try{var raw=localStorage.getItem('comando-last-profile');if(raw){var j=JSON.parse(raw);var prof=(j&&j.profile)||j||{};var g=String(prof.gender||'').toLowerCase();if(g==='female'||g==='f'||g==='girl'||g==='أنثى'||g==='انثى'||g==='بنت'||g==='شابة'||g==='أنثي'||g==='انثي'){p='girl';try{localStorage.setItem('comando-palette','girl')}catch(e2){}}}}catch(e3){}}var path=(window.location.pathname||'').toLowerCase();var skip=/login|register|signup|sign-up/.test(path);if(p==='girl'&&!skip){document.documentElement.setAttribute('data-palette','girl');}else if(!skip){document.documentElement.removeAttribute('data-palette');}}catch(e){}try{document.documentElement.classList.remove('comando-booting');var hs=document.getElementById('comando-boot-hide');if(hs)hs.remove();}catch(e4){}})();</script>
  <link rel="stylesheet" href="/assets/css/dark-theme.css?v=5" />
  <link rel="stylesheet" href="/assets/css/girl-theme.css?v=3" />
  <script src="/assets/js/girl-palette-boot.js?v=2"></script>
`;
const THEME_BODY_SNIPPET = `<script src="/assets/js/girl-palette-boot.js?v=2"></script>\n<script type="module" src="/assets/js/theme.js?v=5"></script>`;
