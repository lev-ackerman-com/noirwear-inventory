/* =============================================
   NOIRWEAR — Scroll Animations & Nav Behavior
   ============================================= */
(function () {

  /* ── 1. NAV: hide on scroll down, show on scroll up ── */
  const nav = document.querySelector('.nav');
  if (nav) {
    let lastY       = window.scrollY;
    let ticking     = false;
    let isHidden    = false;
    let scrollDelta = 0;
    let locked      = false; // true while navigating — freezes hide/show logic

    const HIDE_AFTER_PX = 80;
    const HIDE_DELTA    = 60; // bigger threshold = nav won't hide on tiny scroll jolts
    const SHOW_DELTA    = 4;

    function showNav() {
      if (isHidden) {
        isHidden = false;
        nav.style.transform = 'translateY(0)';
      }
    }

    function hideNav() {
      if (!isHidden) {
        isHidden = true;
        nav.style.transform = 'translateY(-110%)';
        closeMobileMenu(); // always close drawer when nav hides
      }
    }

    function onScroll() {
      ticking = false;
      if (locked) return; // ignore scroll events triggered by page navigation

      const curY = window.scrollY;
      const diff = curY - lastY;

      if (curY <= 0) {
        showNav();
        nav.classList.remove('nav-shadow');
        scrollDelta = 0;
        lastY = 0;
        return;
      }

      // Reset accumulator when scroll direction flips — prevents jitter from
      // momentum or browser-restored scroll positions on navigation
      if ((diff > 0 && scrollDelta < 0) || (diff < 0 && scrollDelta > 0)) {
        scrollDelta = 0;
      }

      scrollDelta += diff;

      if (scrollDelta < -SHOW_DELTA) {
        showNav();
        scrollDelta = 0;
      } else if (scrollDelta > HIDE_DELTA && curY > HIDE_AFTER_PX) {
        hideNav();
        scrollDelta = 0;
      }

      nav.classList.toggle('nav-shadow', curY > 10);
      lastY = curY;
    }

    window.addEventListener('scroll', function () {
      if (!ticking) {
        requestAnimationFrame(onScroll);
        ticking = true;
      }
    }, { passive: true });

    // Lock the nav visible whenever the user clicks a navigation link.
    // This prevents the hide-on-scroll logic from reacting to the scroll
    // position jump the browser makes when loading the next page, which
    // is what causes the visible "jolt" when clicking nav links rapidly.
    document.addEventListener('click', function (e) {
      const link = e.target.closest('a[href]');
      if (!link) return;
      locked = true;
      showNav();
      scrollDelta = 0;
      setTimeout(function () {
        lastY  = window.scrollY;
        locked = false;
      }, 400);
    });
  }

  /* ── 2. BURGER / MOBILE MENU ── */
  function closeMobileMenu() {
    const burger  = document.querySelector('.nav-burger');
    const drawer  = document.querySelector('.nav-drawer');
    const overlay = document.querySelector('.nav-overlay');
    if (!drawer) return;
    burger && burger.classList.remove('open');
    drawer.classList.remove('open');
    overlay && overlay.classList.remove('open');
    document.body.style.overflow = '';
  }

  function initBurger() {
    const burger  = document.querySelector('.nav-burger');
    const drawer  = document.querySelector('.nav-drawer');
    const overlay = document.querySelector('.nav-overlay');
    if (!burger || !drawer) return;

    burger.addEventListener('click', function (e) {
      e.stopPropagation();
      const isOpen = drawer.classList.toggle('open');
      burger.classList.toggle('open', isOpen);
      overlay && overlay.classList.toggle('open', isOpen);
      document.body.style.overflow = isOpen ? 'hidden' : '';
    });

    overlay && overlay.addEventListener('click', closeMobileMenu);

    // Close on drawer link click
    drawer.querySelectorAll('.nav-drawer-link').forEach(function (link) {
      link.addEventListener('click', closeMobileMenu);
    });
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', initBurger);
  } else {
    initBurger();
  }

  /* ── 3. SCROLL REVEAL ── */
  const SELECTORS = [
    '.fade-up', '.fade-in',
    '.stat-card', '.panel',
    '.a-stat-card', '.a-panel',
    '.inv-header', '.filters-bar', '.toolbar', '.products-table-wrap',
    '.settings-nav', '.settings-section',
    '.di-header', '.conn-panel', '.xml-preview-panel', '.val-result',
    '.viewer-header',
    '.form-page-header', '.form-section',
  ];

  const els = document.querySelectorAll(SELECTORS.join(','));

  if (els.length) {
    const io = new IntersectionObserver(function (entries) {
      entries.forEach(function (e) {
        if (e.isIntersecting) {
          e.target.classList.add('visible');
          io.unobserve(e.target);
        }
      });
    }, { threshold: 0.08 });

    els.forEach(function (el) { io.observe(el); });
  }

  /* ── 4. TICKER: pause on hover ── */
  const ticker = document.querySelector('.ticker-track');
  if (ticker) {
    ticker.addEventListener('mouseenter', function () { ticker.style.animationPlayState = 'paused'; });
    ticker.addEventListener('mouseleave', function () { ticker.style.animationPlayState = 'running'; });
  }

})();