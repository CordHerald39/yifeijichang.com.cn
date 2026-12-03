/*!
 * ad.js — 一飞机场 · 全站广告位控制（yifeijichang.com.cn）
 *
 * 核心需求：每次打开页面、每次刷新都弹窗，不做任何频次记忆。
 *
 * 实现要点：
 *   1. 每次打开页面都弹：首访、搜索落地页、直接输网址，一律弹。
 *   2. 每次刷新都重新弹：F5 / Ctrl+R / Ctrl+F5 / 地址栏回车，都是新文档实例，重弹。
 *   3. 从 bfcache 返回（前进后退、手机返回手势）也重新弹。
 *   4. 关键实现：全程不写 localStorage / sessionStorage / document.cookie /
 *      IndexedDB / Cache，没有任何跨文档记忆 —— 关闭只影响"当前这一次"。
 *   5. 符合 SEO：
 *      - 弹窗节点写在 HTML 里且默认 [hidden]，爬虫拿到的是不遮挡正文的 DOM；
 *      - 正文、内链、结构化数据在首屏 HTML 里就完整输出；
 *      - 弹窗挂载延迟到首屏渲染之后，不抢 LCP / FCP，不阻塞抓取与索引；
 *      - 广告链接 rel="sponsored noopener noreferrer"，广告位有可见「广告」标识；
 *      - 弹窗不放进 <body> 开头，避免爬虫把广告文案当正文首段。
 *   6. 无障碍：Esc 关闭、Tab 焦点锁在弹窗内、关闭后焦点还原、点击遮罩关闭、
 *      aria-modal / aria-labelledby 齐全。
 *   7. 无 JS 兜底：<noscript> 内联样式同样展示广告，行为一致。
 */
(function () {
  'use strict';

  var CONFIG = {
    popupDelay: 700,      // 首屏渲染后再弹，避开 LCP 关键窗口
    bfcacheDelay: 250,    // bfcache 恢复后的重弹延迟
    cornerDelay: 2600,    // 侧角悬浮广告
    stickyDelay: 3400,    // 移动端底部贴片
    topOffset: 620        // 回到顶部按钮出现阈值
  };

  function ready(fn) {
    if (document.readyState !== 'loading') { fn(); return; }
    document.addEventListener('DOMContentLoaded', fn, { once: true });
  }

  /* --------------------------------------------------------- 弹窗广告 */
  function initPopup() {
    var mask = document.getElementById('siteAdPopup');
    if (!mask) { return; }

    var box = mask.querySelector('.popup-content');
    var closeBtn = mask.querySelector('.popup-close');
    var opened = false;
    var lastFocus = null;
    var timer = null;

    function onKeydown(e) {
      if (e.key === 'Escape' || e.key === 'Esc') { e.preventDefault(); close(); return; }
      if (e.key !== 'Tab' || !box) { return; }
      var f = box.querySelectorAll(
        'a[href], button:not([disabled]), [tabindex]:not([tabindex="-1"])'
      );
      if (!f.length) { return; }
      var first = f[0], last = f[f.length - 1];
      if (e.shiftKey && document.activeElement === first) { e.preventDefault(); last.focus(); }
      else if (!e.shiftKey && document.activeElement === last) { e.preventDefault(); first.focus(); }
    }

    function onMaskClick(e) { if (e.target === mask) { close(); } }

    function open() {
      if (opened) { return; }
      opened = true;
      lastFocus = document.activeElement;
      mask.hidden = false;
      mask.removeAttribute('aria-hidden');
      void mask.offsetWidth;                        /* 触发重排，让动画生效 */
      mask.classList.add('is-open');
      document.body.classList.add('ad-open');
      if (closeBtn) { closeBtn.focus({ preventScroll: true }); }
      document.addEventListener('keydown', onKeydown);
      mask.addEventListener('click', onMaskClick);
      pushEvent('ad_view', 'popup');
    }

    function close() {
      if (!opened) { return; }
      opened = false;
      mask.classList.remove('is-open');
      mask.hidden = true;
      mask.setAttribute('aria-hidden', 'true');
      document.body.classList.remove('ad-open');
      document.removeEventListener('keydown', onKeydown);
      mask.removeEventListener('click', onMaskClick);
      if (lastFocus && typeof lastFocus.focus === 'function') {
        try { lastFocus.focus({ preventScroll: true }); } catch (e) { /* noop */ }
      }
      pushEvent('ad_close', 'popup');
      /* 注意：这里不写任何存储，刷新 / 重开页面会作为新文档重新弹出 */
    }

    function schedule(delay) {
      window.clearTimeout(timer);
      timer = window.setTimeout(open, delay);
    }

    if (closeBtn) {
      closeBtn.addEventListener('click', function (e) {
        e.preventDefault(); e.stopPropagation(); close();
      });
    }

    /* 首屏之后弹出，不抢 LCP */
    schedule(CONFIG.popupDelay);

    /* 刷新 / 前进后退：都保证重新弹一次 */
    window.addEventListener('pageshow', function (e) {
      if (e.persisted) {                 /* 从 bfcache 恢复：先收起再重弹 */
        opened = false;
        mask.classList.remove('is-open');
        mask.hidden = true;
        mask.setAttribute('aria-hidden', 'true');
        document.body.classList.remove('ad-open');
        schedule(CONFIG.bfcacheDelay);
        return;
      }
      if (!opened) { schedule(CONFIG.popupDelay); }   /* 新文档兜底 */
    });

    /* 极老浏览器没有 pageshow 时用 load 兜底 */
    window.addEventListener('load', function () {
      if (!opened) { schedule(CONFIG.popupDelay); }
    }, { once: true });

    /* 进 bfcache 前收起，避免返回时看到残留遮罩 */
    window.addEventListener('pagehide', function () {
      window.clearTimeout(timer);
      if (opened) {
        opened = false;
        mask.classList.remove('is-open');
        mask.hidden = true;
        document.body.classList.remove('ad-open');
      }
    });

    /* 主图兜底：本地图不可用时回退远端原图（三级） */
    var img = mask.querySelector('.popup-image');
    if (img) {
      img.addEventListener('error', function () {
        var step = img.getAttribute('data-fallback-step') || '0';
        if (step === '0') {
          img.setAttribute('data-fallback-step', '1');
          var fb = img.getAttribute('data-fallback');
          if (fb) { img.src = fb; }
        } else if (step === '1') {
          img.setAttribute('data-fallback-step', '2');
          var remote = img.getAttribute('data-remote');
          if (remote) { img.src = remote; }
        }
      });
    }

    /* 广告点击埋点（不拦截跳转） */
    var links = mask.querySelectorAll('a[href]');
    Array.prototype.forEach.call(links, function (a) {
      a.addEventListener('click', function () { pushEvent('ad_click', 'popup', a.href); });
    });
  }

  /* ------------------------------------------------------ 侧角悬浮广告 */
  function initCorner() {
    var corner = document.getElementById('cornerAd');
    if (!corner) { return; }
    var btn = corner.querySelector('.corner-close');
    var timer = window.setTimeout(function () {
      corner.hidden = false;
      pushEvent('ad_view', 'corner');
    }, CONFIG.cornerDelay);

    if (btn) {
      btn.addEventListener('click', function (e) {
        e.preventDefault(); e.stopPropagation();
        window.clearTimeout(timer);
        corner.hidden = true;
      });
    }

    window.addEventListener('pageshow', function (e) {
      if (e.persisted) {
        window.clearTimeout(timer);
        corner.hidden = true;
        timer = window.setTimeout(function () { corner.hidden = false; }, CONFIG.cornerDelay);
      }
    });
  }

  /* ------------------------------------------------------- 底部贴片广告 */
  function initSticky() {
    var bar = document.getElementById('stickyAd');
    if (!bar) { return; }
    var btn = bar.querySelector('.sa-close');
    var timer = window.setTimeout(function () {
      bar.hidden = false;
      document.body.classList.add('has-sticky-ad');
      pushEvent('ad_view', 'sticky');
    }, CONFIG.stickyDelay);

    if (btn) {
      btn.addEventListener('click', function (e) {
        e.preventDefault();
        window.clearTimeout(timer);
        bar.hidden = true;
        document.body.classList.remove('has-sticky-ad');
      });
    }
  }

  /* ---------------------------------------------------- 正文广告位埋点 */
  function initSlots() {
    var slots = document.querySelectorAll('.ad-inline a[href]');
    Array.prototype.forEach.call(slots, function (a) {
      a.addEventListener('click', function () { pushEvent('ad_click', 'inline', a.href); });
    });
  }

  /* ------------------------------------------------------------ 回到顶部 */
  function initToTop() {
    var btn = document.querySelector('.to-top');
    if (!btn) { return; }
    function onScroll() { btn.classList.toggle('is-visible', window.scrollY > CONFIG.topOffset); }
    btn.addEventListener('click', function () { window.scrollTo({ top: 0, behavior: 'smooth' }); });
    window.addEventListener('scroll', onScroll, { passive: true });
    window.setTimeout(onScroll, 300);
  }

  /* ---------------------------------------------------------------- 埋点 */
  function pushEvent(name, slot, href) {
    if (window.dataLayer && typeof window.dataLayer.push === 'function') {
      var p = { event: name, ad_slot: slot };
      if (href) { p.ad_href = href; }
      window.dataLayer.push(p);
    }
  }

  ready(function () {
    initPopup();
    initCorner();
    initSticky();
    initSlots();
    initToTop();
  });

  /* 调试 / 手动控制接口 */
  window.SiteAdPopup = {
    open: function () {
      var m = document.getElementById('siteAdPopup');
      if (m) { m.hidden = false; document.body.classList.add('ad-open'); }
    },
    close: function () {
      var m = document.getElementById('siteAdPopup');
      if (m) { m.hidden = true; document.body.classList.remove('ad-open'); }
    }
  };
})();
