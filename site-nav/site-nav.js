/* Общий модуль шапки-навигации (ФИКС 11.12: бургер на мобилке, ≤768px).
 * Идемпотентен: можно подключить любой странице и вызывать повторно
 * (SiteNav.enhance()) — ссылки-разделы собираются в выпадающий список ☰.
 * Десктоп не меняется (контейнер ссылок display:contents).
 */
(function () {
  'use strict';

  function sectionLinks(header) {
    // ссылки-разделы: ведут на другие .html страницы; служебные nav (chips/tabbar)
    // и уже перенесённые — не трогаем
    return Array.prototype.filter.call(header.querySelectorAll('a[href]'), function (a) {
      if (a.closest('.site-nav-links')) return false;
      if (a.closest('nav.chips, nav.tabbar')) return false;
      var href = a.getAttribute('href') || '';
      return /\.html($|#|\?)/.test(href);
    });
  }

  // --- PWA-метки (ФИКС 12.12): страховка для новых страниц, чтобы добавление
  // страницы не теряло метки; канон — site-nav/inject_pwa.py (статика в <head>) ---
  function addMeta(name, content) {
    var m = document.createElement('meta');
    m.setAttribute('name', name);
    m.setAttribute('content', content);
    document.head.appendChild(m);
  }

  function ensurePwaMeta() {
    var head = document.head;
    if (!head) return;
    if (!document.querySelector('meta[name="apple-mobile-web-app-capable"]')) {
      addMeta('apple-mobile-web-app-capable', 'yes');
      addMeta('mobile-web-app-capable', 'yes');
    }
    if (!document.querySelector('meta[name="apple-mobile-web-app-status-bar-style"]')) {
      addMeta('apple-mobile-web-app-status-bar-style', 'default');
    }
    var vp = document.querySelector('meta[name="viewport"]');
    if (vp && (vp.getAttribute('content') || '').indexOf('viewport-fit') === -1) {
      vp.setAttribute('content', vp.getAttribute('content') + ', viewport-fit=cover');
    }
    if (!document.querySelector('meta[name="theme-color"]')) {
      addMeta('theme-color', '#f7f5f2');
    }
    if (!document.querySelector('link[rel="manifest"]')) {
      var lm = document.createElement('link');
      lm.rel = 'manifest';
      lm.href = 'manifest.webmanifest';
      head.appendChild(lm);
    }
    if (!document.querySelector('link[rel="apple-touch-icon"]')) {
      var li = document.createElement('link');
      li.rel = 'apple-touch-icon';
      li.href = 'site-nav/icons/icon-180.png';
      head.appendChild(li);
    }
  }

  // внутренние ссылки — только same-tab (webapp не должен уезжать в Safari)
  function sameTabGuard() {
    Array.prototype.forEach.call(document.querySelectorAll('a[href]'), function (a) {
      var href = a.getAttribute('href') || '';
      if (/^https?:\/\//.test(href)) return;      // внешние — как угодно (noopener есть)
      if (/\.html($|#|\?)/.test(href) && a.getAttribute('target')) {
        a.removeAttribute('target');
      }
    });
  }

  function enhance() {
    Array.prototype.forEach.call(document.querySelectorAll('header'), function (header) {
      var links = header.querySelector(':scope > .site-nav-links');
      if (!links) {
        links = document.createElement('div');
        links.className = 'site-nav-links';
        header.appendChild(links);
      }
      var burger = header.querySelector(':scope > .site-nav-burger, :scope .topbar-main > .site-nav-burger');
      if (!burger) {
        burger = document.createElement('button');
        burger.type = 'button';
        burger.className = 'site-nav-burger';
        burger.setAttribute('aria-label', 'Меню разделов');
        burger.textContent = '☰';
        burger.addEventListener('click', function () {
          var open = header.classList.toggle('nav-open');
          burger.textContent = open ? '✕' : '☰';
        });
        var anchor = header.querySelector('.topbar-main') || header;
        anchor.appendChild(burger);
      }
      sectionLinks(header).forEach(function (a) {
        links.appendChild(a);   // порядок сохраняется (append по порядку документа)
      });
    });
    ensurePwaMeta();
    sameTabGuard();
  }

  // страницы рисуют шапку/ссылки после загрузки (index/avito) — добираем повторно
  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', enhance);
  } else {
    enhance();
  }
  window.addEventListener('load', enhance);
  [800, 2500].forEach(function (ms) { setTimeout(enhance, ms); });

  window.SiteNav = { enhance: enhance };
})();
