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
