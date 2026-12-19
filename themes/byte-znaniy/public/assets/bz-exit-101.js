'use strict';
(() => {
  const script = document.currentScript;
  if (!document.querySelector('link[data-bz-exit-101]')) {
    const css = document.createElement('link');
    css.rel = 'stylesheet';
    css.href = new URL('bz-exit-101.css', script?.src || location.href).href;
    css.dataset.bzExit101 = '';
    document.head.appendChild(css);
  }
  if (document.getElementById('bz-exit-101')) return;
  const comic = location.pathname.includes('/comics/');
  const target = comic
    ? document.querySelector('header a[href*="index.html"], header .brand')
    : document.querySelector('.title a, header a[href*="index.html"]');
  if (!target) return;
  const exit = document.createElement('a');
  exit.id = 'bz-exit-101';
  exit.href = target.href;
  exit.textContent = '× Выйти';
  exit.setAttribute('aria-label', 'Выйти из читалки и вернуться к материалам');
  exit.setAttribute('aria-keyshortcuts', 'Escape');
  exit.style.cssText = 'background:#1646be;color:#fff;border:0;border-radius:12px;padding:9px 14px;white-space:nowrap;display:inline-flex;align-items:center;justify-content:center;min-height:42px;font:700 15px/1.1 system-ui,sans-serif;text-decoration:none;box-shadow:0 3px 12px #0b2f7b33;z-index:20';
  const comicRail = document.querySelector('body>header .rail');
  const tools = document.querySelector('.tools');
  if (comicRail) comicRail.insertBefore(exit, document.getElementById('full'));
  else if (tools) tools.insertBefore(exit, tools.firstChild);
  else document.body.prepend(exit);
  document.addEventListener('keydown', event => {
    if (event.key !== 'Escape' || event.defaultPrevented || event.repeat) return;
    if (document.querySelector('dialog[open]')) return;
    if (document.fullscreenElement) {
      event.preventDefault();
      document.exitFullscreen?.();
      return;
    }
    if (document.body.classList.contains('wide')) return;
    event.preventDefault();
    exit.click();
  });
})();
