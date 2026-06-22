/**
 * Quiet Corners of Australia — Main JavaScript
 * Rooms: Single Room | Double Room A | Double Room B (Woody House By QCOA)
 * Matches OTA platform naming exactly.
 */

(function () {
  'use strict';

  /* ─────────────────────────────────────────
     ROOM CONFIGURATION
     Keys match server inventory keys exactly.
  ───────────────────────────────────────── */
  var ROOMS = {
    single: {
      key: 'single',
      label: 'Single Room',
      otaLabel: 'Single Room | Woody House By QCOA',
      maxGuests: 1,
      byoDiscount: 25,
      // 1 guest pricing
      nightly: 100,
      baseWeekly: 700,
      short:  { weekly: 420,  saving: 280 },
      long:   { weekly: 350,  saving: 350 },
      vlong:  { weekly: 280,  saving: 420 }
    },
    double_a: {
      key: 'double_a',
      label: 'Double Room A',
      otaLabel: 'Double Room A | Woody House By QCOA',
      maxGuests: 2,
      byoDiscount: 35,
      // 1 guest pricing
      nightly: 120,
      baseWeekly: 840,
      short:  { weekly: 504,  saving: 336 },
      long:   { weekly: 420,  saving: 420 },
      vlong:  { weekly: 336,  saving: 504 },
      // 2 guest pricing
      nightly2: 160,
      baseWeekly2: 1120,
      short2:  { weekly: 672,  saving: 448 },
      long2:   { weekly: 560,  saving: 560 },
      vlong2:  { weekly: 448,  saving: 672 }
    },
    double_b: {
      key: 'double_b',
      label: 'Double Room B',
      otaLabel: 'Double Room B | Woody House By QCOA',
      maxGuests: 2,
      byoDiscount: 35,
      nightly: 120,
      baseWeekly: 840,
      short:  { weekly: 504,  saving: 336 },
      long:   { weekly: 420,  saving: 420 },
      vlong:  { weekly: 336,  saving: 504 },
      nightly2: 160,
      baseWeekly2: 1120,
      short2:  { weekly: 672,  saving: 448 },
      long2:   { weekly: 560,  saving: 560 },
      vlong2:  { weekly: 448,  saving: 672 }
    }
  };

  // Legacy alias for backward compat
  var RATES = {
    single:  ROOMS.single,
    doubleA: ROOMS.double_a,
    doubleB: ROOMS.double_b,
    double_a: ROOMS.double_a,
    double_b: ROOMS.double_b
  };

  var ROOM_LABELS = {
    single:   'Single Room',
    double:   'Double Room',
    double_a: 'Double Room A',
    double_b: 'Double Room B',
    doubleA:  'Double Room A',
    doubleB:  'Double Room B'
  };

  var MAX_GUESTS = {
    single:   1,
    double:   2,
    double_a: 2,
    double_b: 2
  };

  var PET_FEE = 30; // per stay, configurable


  var WHATSAPP = (function () {
    var meta = document.querySelector('meta[name="qc-whatsapp"]');
    return (meta && meta.content) ? meta.content.replace(/\D/g, '') : '61402745853';
  })();

  var API_BASE = (function () {
    if (window.QC_API_BASE) return window.QC_API_BASE;
    if (location.protocol === 'file:') return 'http://localhost:3000/api';
    return '/api';
  })();

  function apiFetch(path) {
    return fetch(API_BASE + path).then(function (r) {
      if (!r.ok) throw new Error('API error');
      return r.json();
    });
  }

  /* ─────────────────────────────────────────
     PRICING ENGINE HELPERS
  ───────────────────────────────────────── */
  function daysBetween(a, b) {
    return Math.round((b - a) / 86400000);
  }

  function getTier(days) {
    if (days >= 84) return 'vlong';
    if (days >= 28) return 'long';
    if (days >= 7)  return 'short';
    return 'nightly';
  }

  var TIER_LABELS = {
    nightly: 'Nightly Rate',
    short:   '1+ Week (−40%)',
    long:    '1+ Month (−50%)',
    vlong:   '3+ Months (−60%)'
  };

  function getRoomRate(roomKey, guests) {
    var room = ROOMS[roomKey];
    if (!room) return null;
    var twoGuests = (guests === 2 || guests === '2') && room.nightly2;
    return {
      nightly:    twoGuests ? room.nightly2    : room.nightly,
      baseWeekly: twoGuests ? room.baseWeekly2 : room.baseWeekly,
      short:      twoGuests ? room.short2      : room.short,
      long:       twoGuests ? room.long2       : room.long,
      vlong:      twoGuests ? room.vlong2      : room.vlong,
      byoDiscount: room.byoDiscount
    };
  }

  function calcEstimate(roomKey, checkin, checkout, byo, guests, hasPet) {
    var rate = getRoomRate(roomKey, guests || 1);
    if (!rate) return null;
    var days = daysBetween(checkin, checkout);
    if (days <= 0) return null;
    var weeks = days / 7;
    var tier  = getTier(days);
    var total, weeklyRate, saving, perNight;

    if (tier === 'nightly') {
      perNight = byo ? rate.nightly - rate.byoDiscount : rate.nightly;
      total    = perNight * days;
      saving   = 0;
      weeklyRate = null;
    } else {
      weeklyRate = rate[tier].weekly;
      saving     = rate[tier].saving;
      var byoSave    = byo ? rate.byoDiscount : 0;
      var finalWeekly = weeklyRate - byoSave;
      total = finalWeekly * weeks;
      perNight = null;
    }

    var petFeeTotal = hasPet ? PET_FEE : 0;
    total += petFeeTotal;

    return {
      days: days, weeks: weeks, tier: tier,
      total: total, weeklyRate: weeklyRate,
      saving: saving, perNight: perNight, byo: byo,
      byoDiscount: rate.byoDiscount,
      petFee: petFeeTotal, guests: guests || 1
    };
  }

  function fmt(n) {
    return '$' + Math.round(n).toLocaleString('en-AU');
  }

  /* ─────────────────────────────────────────
     LOAD RATES FROM API & SYNC TO ROOMS
  ───────────────────────────────────────── */
  function applyInventoryRate(invKey, inv) {
    var room = ROOMS[invKey];
    if (!room || !inv) return;
    room.nightly      = Number(inv.nightly_price)  || room.nightly;
    room.byoDiscount  = Number(inv.byo_discount)   || room.byoDiscount;
    room.baseWeekly   = Number(inv.base_weekly)    || room.baseWeekly;
    room.short.weekly = Number(inv.short_weekly)   || room.short.weekly;
    room.short.saving = Math.max(0, room.baseWeekly - room.short.weekly);
    room.long.weekly  = Number(inv.long_weekly)    || room.long.weekly;
    room.long.saving  = Math.max(0, room.baseWeekly - room.long.weekly);
    room.vlong.weekly = Number(inv.vlong_weekly)   || room.vlong.weekly;
    room.vlong.saving = Math.max(0, room.baseWeekly - room.vlong.weekly);
    // Keep legacy RATES in sync
    RATES[invKey] = room;
    if (invKey === 'double_a') RATES.doubleA = room;
    if (invKey === 'double_b') RATES.doubleB = room;
  }

  function updatePricingCardStaticPrices() {
    [
      { sel: '.pricing-card[data-room="single"] .js-price',   key: 'single' },
      { sel: '.pricing-card[data-room="double_a"] .js-price', key: 'double_a' },
      { sel: '.pricing-card[data-room="double_b"] .js-price', key: 'double_b' }
    ].forEach(function (item) {
      var el = document.querySelector(item.sel);
      if (el && ROOMS[item.key]) el.textContent = '$' + ROOMS[item.key].nightly;
    });
  }

  function loadRatesFromApi(done) {
    apiFetch('/rates')
      .then(function (data) {
        (data.rates || []).forEach(function (inv) { applyInventoryRate(inv.key, inv); });
        updatePricingCardStaticPrices();
      })
      .catch(function () { /* use built-in defaults */ })
      .then(function () { if (done) done(); }, function () { if (done) done(); });
  }

  /* ─────────────────────────────────────────
     PRICING CARDS — OCC TOGGLE + STAY TABS
  ───────────────────────────────────────── */
  function initPricingCardTabs() {
    document.querySelectorAll('.pricing-card[data-room]').forEach(function (card) {
      var roomKey   = card.getAttribute('data-room');
      var room      = ROOMS[roomKey];
      if (!room) return;

      var tabs      = card.querySelectorAll('.pricing-card__tab');
      var occBtns   = card.querySelectorAll('.occ-btn');
      var priceEl   = card.querySelector('.js-price');
      var periodEl  = card.querySelector('.js-period');
      var savingEl  = card.querySelector('.js-saving');
      var byoCheck  = card.querySelector('.js-byo-check');
      var noteEl    = card.querySelector('.js-base-note');

      if (!priceEl || !periodEl) return;

      var activeTier  = 'nightly';
      var activeGuests = 1;

      function update() {
        var byo  = byoCheck ? byoCheck.checked : false;
        var rate = getRoomRate(roomKey, activeGuests);
        if (!rate) return;

        if (activeTier === 'nightly') {
          var p = byo ? rate.nightly - rate.byoDiscount : rate.nightly;
          priceEl.textContent  = '$' + p;
          periodEl.textContent = '/ night';
          if (savingEl) savingEl.hidden = true;
          if (noteEl) noteEl.textContent = '$' + rate.byoDiscount + ' off when you bring your own linen and towels.';
        } else {
          var tierData = rate[activeTier];
          var byoOff   = byo ? rate.byoDiscount : 0;
          var wk       = tierData.weekly - byoOff;
          priceEl.textContent  = '$' + wk;
          periodEl.textContent = '/ week';
          if (savingEl) {
            var totalSave = tierData.saving + byoOff;
            savingEl.textContent = 'Saving $' + totalSave + '/wk vs nightly';
            savingEl.hidden = false;
          }
          if (noteEl) noteEl.textContent = byo
            ? '$' + rate.byoDiscount + '/wk BYO linen discount applied.'
            : '$' + rate.byoDiscount + ' off when you bring your own linen and towels.';
        }
      }

      // Stay-length tabs
      tabs.forEach(function (tab) {
        tab.addEventListener('click', function () {
          tabs.forEach(function (t) { t.classList.remove('is-active'); t.setAttribute('aria-selected', 'false'); });
          tab.classList.add('is-active');
          tab.setAttribute('aria-selected', 'true');
          activeTier = tab.getAttribute('data-tier');
          update();
        });
      });

      // Occupancy toggle (Double rooms only)
      occBtns.forEach(function (btn) {
        btn.addEventListener('click', function () {
          occBtns.forEach(function (b) { b.classList.remove('is-active'); });
          btn.classList.add('is-active');
          activeGuests = parseInt(btn.getAttribute('data-occ'), 10) || 1;
          update();
        });
      });

      if (byoCheck) byoCheck.addEventListener('change', update);
      update();
    });
  }

  /* ─────────────────────────────────────────
     NAVIGATION
  ───────────────────────────────────────── */
  var header      = document.getElementById('header');
  var nav         = document.getElementById('nav');
  var navToggle   = document.getElementById('navToggle');
  var navBackdrop = document.getElementById('navBackdrop');
  var navLinks    = document.querySelectorAll('.nav__link');
  var MOBILE_NAV_BREAKPOINT = 1100;
  var scrollPosition = 0;
  var headerInner = header ? header.querySelector('.header__inner') : null;

  function syncHeaderHeight() {
    if (!headerInner || isMobileNav()) return;
    if (nav && nav.classList.contains('is-open')) return;
    var h = Math.round(headerInner.getBoundingClientRect().height);
    h = Math.min(Math.max(h, 64), 100);
    document.documentElement.style.setProperty('--header-height', h + 'px');
  }
  function scheduleHeaderHeightSync() { syncHeaderHeight(); window.requestAnimationFrame(syncHeaderHeight); }
  function isMobileNav() { return window.innerWidth <= MOBILE_NAV_BREAKPOINT; }
  function handleScroll() { if (header) header.classList.toggle('is-scrolled', window.scrollY > 50); }

  function lockBodyScroll() {
    scrollPosition = window.scrollY || window.pageYOffset;
    document.documentElement.classList.add('nav-open');
    document.body.classList.add('nav-open');
    document.body.style.top = '-' + scrollPosition + 'px';
    document.body.style.position = 'fixed';
    document.body.style.left = document.body.style.right = document.body.style.width = '100%';
    document.body.style.overflow = 'hidden';
  }
  function unlockBodyScroll() {
    if (!document.body.classList.contains('nav-open')) return;
    document.documentElement.classList.remove('nav-open');
    document.body.classList.remove('nav-open');
    document.body.style.position = document.body.style.top = document.body.style.left = '';
    document.body.style.right = document.body.style.width = document.body.style.overflow = '';
    window.scrollTo(0, scrollPosition);
  }
  function setNavOpen(isOpen) {
    if (!nav || !navToggle) return;
    nav.classList.toggle('is-open', isOpen);
    navToggle.classList.toggle('is-active', isOpen);
    navToggle.setAttribute('aria-expanded', isOpen ? 'true' : 'false');
    navToggle.setAttribute('aria-label', isOpen ? 'Close navigation menu' : 'Toggle navigation menu');
    if (header) header.classList.toggle('is-nav-open', isOpen);
    if (navBackdrop) { navBackdrop.classList.toggle('is-visible', isOpen); navBackdrop.setAttribute('aria-hidden', isOpen ? 'false' : 'true'); }
    if (isOpen && isMobileNav()) lockBodyScroll(); else { unlockBodyScroll(); scheduleHeaderHeightSync(); }
  }
  function toggleNav() { if (nav) setNavOpen(!nav.classList.contains('is-open')); }
  function closeNav()  { setNavOpen(false); }

  if (navToggle) navToggle.addEventListener('click', function (e) { e.preventDefault(); e.stopPropagation(); toggleNav(); });
  if (navBackdrop) navBackdrop.addEventListener('click', closeNav);
  navLinks.forEach(function (link) {
    link.addEventListener('click', function () {
      if (isMobileNav()) closeNav();
      navLinks.forEach(function (l) { l.classList.remove('active'); });
      link.classList.add('active');
    });
  });
  document.addEventListener('keydown', function (e) { if (e.key === 'Escape' && nav && nav.classList.contains('is-open')) closeNav(); });
  window.addEventListener('resize', function () { scheduleHeaderHeightSync(); if (!isMobileNav()) closeNav(); });
  window.addEventListener('scroll', handleScroll, { passive: true });
  window.addEventListener('load', scheduleHeaderHeightSync);
  if (headerInner && typeof ResizeObserver !== 'undefined') new ResizeObserver(scheduleHeaderHeightSync).observe(headerInner);
  if (document.fonts && document.fonts.ready) document.fonts.ready.then(scheduleHeaderHeightSync).catch(function () {});
  scheduleHeaderHeightSync();
  handleScroll();

  /* ─────────────────────────────────────────
     SCROLL ANIMATIONS
  ───────────────────────────────────────── */
  var animatedElements = document.querySelectorAll('[data-animate]');
  var animationObserver = null;
  function revealAboveFold() {
    var vH = window.innerHeight || document.documentElement.clientHeight;
    animatedElements.forEach(function (el) {
      if (el.classList.contains('is-visible')) return;
      if (el.getBoundingClientRect().top < vH * 0.92) {
        el.classList.add('is-visible');
        if (animationObserver) animationObserver.unobserve(el);
      }
    });
  }
  if ('IntersectionObserver' in window) {
    animationObserver = new IntersectionObserver(function (entries) {
      entries.forEach(function (entry) {
        if (entry.isIntersecting) {
          var delay = entry.target.dataset.delay || 0;
          setTimeout(function () { entry.target.classList.add('is-visible'); }, parseInt(delay, 10));
          animationObserver.unobserve(entry.target);
        }
      });
    }, { threshold: 0.12, rootMargin: '0px 0px -40px 0px' });
    animatedElements.forEach(function (el) { if (!el.classList.contains('is-visible')) animationObserver.observe(el); });
    revealAboveFold();
    window.addEventListener('load', revealAboveFold);
  } else {
    animatedElements.forEach(function (el) { el.classList.add('is-visible'); });
  }

  /* ─────────────────────────────────────────
     ACTIVE NAV ON SCROLL
  ───────────────────────────────────────── */
  var sections = document.querySelectorAll('section[id]');
  function highlightNav() {
    var scrollPos = window.scrollY + 120;
    sections.forEach(function (section) {
      var top = section.offsetTop, height = section.offsetHeight, id = section.getAttribute('id');
      if (scrollPos >= top && scrollPos < top + height) {
        navLinks.forEach(function (link) {
          link.classList.remove('active');
          if (link.getAttribute('href') === '#' + id) link.classList.add('active');
        });
      }
    });
  }
  window.addEventListener('scroll', highlightNav, { passive: true });

  /* ─────────────────────────────────────────
     TESTIMONIALS SLIDER
  ───────────────────────────────────────── */
  var track         = document.getElementById('testimonialTrack');
  var prevBtn       = document.getElementById('testimonialPrev');
  var nextBtn       = document.getElementById('testimonialNext');
  var dotsContainer = document.getElementById('testimonialDots');
  if (track && prevBtn && nextBtn && dotsContainer) {
    var slides = track.querySelectorAll('.testimonial-card');
    var currentIndex = 0;
    var autoplayInterval;
    slides.forEach(function (_, i) {
      var dot = document.createElement('button');
      dot.classList.add('testimonials__dot');
      dot.setAttribute('aria-label', 'Go to testimonial ' + (i + 1));
      if (i === 0) dot.classList.add('active');
      dot.addEventListener('click', function () { goToSlide(i); resetAutoplay(); });
      dotsContainer.appendChild(dot);
    });
    var dots = dotsContainer.querySelectorAll('.testimonials__dot');
    function goToSlide(index) {
      currentIndex = (index + slides.length) % slides.length;
      track.style.transform = 'translateX(-' + (currentIndex * 100) + '%)';
      dots.forEach(function (dot, i) { dot.classList.toggle('active', i === currentIndex); });
    }
    function resetAutoplay() {
      clearInterval(autoplayInterval);
      autoplayInterval = setInterval(function () { goToSlide(currentIndex + 1); }, 6000);
    }
    prevBtn.addEventListener('click', function () { goToSlide(currentIndex - 1); resetAutoplay(); });
    nextBtn.addEventListener('click', function () { goToSlide(currentIndex + 1); resetAutoplay(); });
    resetAutoplay();
    track.addEventListener('mouseenter', function () { clearInterval(autoplayInterval); });
    track.addEventListener('mouseleave', resetAutoplay);
  }

  /* ─────────────────────────────────────────
     CONTACT FORM (WhatsApp quick enquiry)
  ───────────────────────────────────────── */
  function getSelectedOptionText(select) {
    if (!select || select.selectedIndex < 0) return '';
    return select.options[select.selectedIndex].text.trim();
  }
  function formatDateAU(v) {
    if (!v) return '';
    var p = v.split('-');
    return p.length === 3 ? p[2] + '-' + p[1] + '-' + p[0] : v;
  }
  function buildContactMessage(form) {
    var nameEl     = form.querySelector('[name="name"]');
    var emailEl    = form.querySelector('[name="email"]');
    var phoneEl    = form.querySelector('[name="phone"]');
    var roomEl     = form.querySelector('[name="room"]');
    var checkinEl  = form.querySelector('[name="checkin"]');
    var durationEl = form.querySelector('[name="duration"]');
    var notesEl    = form.querySelector('[name="notes"]');
    var lines = [
      'Hello, I would like to submit an enquiry for Quiet Corners of Australia.', '',
      '*Full Name:* '         + (nameEl     ? nameEl.value.trim()              : ''),
      '*Email:* '             + (emailEl    ? emailEl.value.trim()             : ''),
      '*Phone:* '             + (phoneEl    ? phoneEl.value.trim()             : ''),
      '*Room Type:* '         + (roomEl     ? getSelectedOptionText(roomEl)    : ''),
      '*Preferred Check-in:* '+ (checkinEl  ? formatDateAU(checkinEl.value)   : ''),
      '*Stay Duration:* '     + (durationEl ? getSelectedOptionText(durationEl): '')
    ];
    if (notesEl && notesEl.value.trim()) lines.push('*Additional Notes:* ' + notesEl.value.trim());
    lines.push('', 'Thank you.');
    return lines.join('\n');
  }
  var bookingForm        = document.getElementById('bookingForm');
  var bookingWhatsAppBtn = document.getElementById('bookingWhatsAppBtn');
  if (bookingForm && bookingWhatsAppBtn) {
    bookingWhatsAppBtn.addEventListener('click', function () {
      var number = (bookingForm.dataset.whatsapp || '61402745853').replace(/\D/g, '');
      window.open('https://wa.me/' + number + '?text=' + encodeURIComponent(buildContactMessage(bookingForm)), '_blank', 'noopener,noreferrer');
      bookingForm.reset();
    });
  }
  if (bookingForm) bookingForm.addEventListener('submit', function (e) { e.preventDefault(); });

  /* ─────────────────────────────────────────
     SELECT ROOM BUTTONS → scroll to engine
  ───────────────────────────────────────── */
  function initSelectRoomBtns() {
    document.querySelectorAll('.js-select-room').forEach(function (btn) {
      btn.addEventListener('click', function () {
        var roomKey    = btn.getAttribute('data-room');
        var maxGuests  = parseInt(btn.getAttribute('data-max-guests'), 10) || 1;
        var bkRoom     = document.getElementById('bkRoom');
        var bkGuests   = document.getElementById('bkGuests');
        if (bkRoom) {
          bkRoom.value = roomKey;
          bkRoom.dispatchEvent(new Event('change', { bubbles: true }));
        }
        // Pre-select max guests
        if (bkGuests && maxGuests > 1) {
          bkGuests.value = '1';
          bkGuests.dispatchEvent(new Event('change', { bubbles: true }));
        }
        var engine = document.getElementById('engineWrap');
        if (engine) {
          var hh = parseInt(getComputedStyle(document.documentElement).getPropertyValue('--header-height'), 10) || 72;
          window.scrollTo({ top: engine.getBoundingClientRect().top + window.scrollY - hh - 12, behavior: 'smooth' });
        }
      });
    });
  }

  /* ─────────────────────────────────────────
     MULTI-STEP BOOKING ENGINE
  ───────────────────────────────────────── */
  function initBookingEngine() {
    var bkCheckin   = document.getElementById('bkCheckin');
    var bkCheckout  = document.getElementById('bkCheckout');
    var bkRoom      = document.getElementById('bkRoom');
    var bkGuests    = document.getElementById('bkGuests');
    var bkAvailWarn = document.getElementById('bkAvailWarn');
    var bkBYO       = document.getElementById('bkBYO');
    var bkBYOBadge  = document.getElementById('bkBYOBadge');
    var bkPetNo     = document.getElementById('bkPetNo');
    var bkPetYes    = document.getElementById('bkPetYes');
    var bkPetDetails= document.getElementById('bkPetDetails');
    var bkPetCount  = document.getElementById('bkPetCount');
    var bkPetType   = document.getElementById('bkPetType');
    var bkPetNotes  = document.getElementById('bkPetNotes');
    var bkResult    = document.getElementById('bkResult');
    var toStep2Btn  = document.getElementById('toStep2');
    var toStep1Back = document.getElementById('toStep1Back');
    var toStep3Btn  = document.getElementById('toStep3');
    var toStep2Back = document.getElementById('toStep2Back');
    var confirmWA   = document.getElementById('confirmWA');
    var engReset    = document.getElementById('engReset');
    var engSuccess  = document.getElementById('engSuccess');
    var engineBody  = document.getElementById('engineBody');
    var reviewGrid  = document.getElementById('reviewGrid');
    var reviewEst   = document.getElementById('reviewEst');
    var bkName      = document.getElementById('bkName');
    var bkEmail     = document.getElementById('bkEmail');
    var bkPhone     = document.getElementById('bkPhone');
    var bkCountry   = document.getElementById('bkCountry');
    var bkNotes     = document.getElementById('bkNotes');
    var petYesLabel = document.getElementById('petYesLabel');
    var petNoLabel  = document.getElementById('petNoLabel');

    if (!bkCheckin || !toStep2Btn) return;

    var todayStr = new Date().toISOString().split('T')[0];
    bkCheckin.min = bkCheckout.min = todayStr;

    /* ── Helpers ── */
    function getSelectedGuests() { return parseInt(bkGuests ? bkGuests.value : '1', 10) || 1; }
    function hasPet() { return bkPetYes && bkPetYes.checked; }

    /* ── Resolve virtual "double" to a physical rate key for pricing ── */
    /* Public key "double" maps to double_a rates for display; allocation
       happens server-side based on live availability                     */
    function getRateKey(roomVal, guests) {
      if (roomVal === 'single')   return 'single';
      if (roomVal === 'double')   return guests >= 2 ? 'double_b' : 'double_a';
      if (roomVal === 'double_a') return guests >= 2 ? 'double_b' : 'double_a';
      if (roomVal === 'double_b') return guests >= 2 ? 'double_b' : 'double_a';
      return roomVal;
    }

    /* ── Update guest options based on virtual room selection (spec §1) ── */
    function updateGuestOptions() {
      if (!bkRoom || !bkGuests) return;
      var key  = bkRoom.value;
      var maxG = (key === 'single') ? 1 : 2;
      var current = getSelectedGuests();
      bkGuests.innerHTML = '';

      if (key === 'single') {
        // Single Room: locked to 1 guest only (spec §1)
        var opt1 = document.createElement('option');
        opt1.value = '1';
        opt1.textContent = '1 Guest';
        bkGuests.appendChild(opt1);
        bkGuests.value = '1';
        bkGuests.disabled = true;
      } else {
        bkGuests.disabled = false;
        // Double Room: 1 Guest ($120/night) or 2 Guests ($160/night) — spec §1
        var optA = document.createElement('option');
        optA.value = '1';
        optA.textContent = '1 Guest — Single Occupancy ($120/night)';
        var optB = document.createElement('option');
        optB.value = '2';
        optB.textContent = '2 Guests ($160/night)';
        bkGuests.appendChild(optA);
        bkGuests.appendChild(optB);
        bkGuests.value = Math.min(current, 2);
      }
    }

    /* ── Live price result ── */
    function refreshResult() {
      if (!bkResult) return;
      var ci  = bkCheckin.value  ? new Date(bkCheckin.value)  : null;
      var co  = bkCheckout.value ? new Date(bkCheckout.value) : null;
      var rk  = bkRoom ? bkRoom.value : '';
      var byo = bkBYO ? bkBYO.checked : false;
      var g   = getSelectedGuests();
      var pet = hasPet();
      if (!ci || !co || !rk || co <= ci) { bkResult.hidden = true; bkResult.innerHTML = ''; return; }

      /* Map virtual "double" to a physical rate key for pricing calculation */
      var rateKey = getRateKey(rk, g);
      var est = calcEstimate(rateKey, ci, co, byo, g, pet);
      if (!est) { bkResult.hidden = true; return; }
      var rate = getRoomRate(rateKey, g);

      /* Display label: "Double Room" for both virtual double options */
      var displayLabel = rk === 'double' ? 'Double Room' : (ROOM_LABELS[rk] || rk);

      var rows = '';
      if (est.tier === 'nightly') {
        rows += pe2row('Rate', fmt(est.perNight) + '/night' + (byo ? ' (BYO)' : ''));
        rows += pe2row('Nights', est.days);
      } else {
        var wks = Math.floor(est.days / 7), rem = est.days % 7;
        var byoOff = byo ? rate.byoDiscount : 0;
        rows += pe2row('Weekly Rate', fmt(est.weeklyRate) + '/wk (' + TIER_LABELS[est.tier] + ')');
        if (byo) rows += pe2row('BYO Linen', '−' + fmt(byoOff) + '/wk');
        rows += pe2row('Duration', wks + ' wk' + (rem ? ' + ' + rem + 'd' : ''));
      }
      rows += pe2row('Guests', g + ' guest' + (g > 1 ? 's' : ''));
      if (pet) rows += pe2row('Pet Fee', fmt(PET_FEE) + ' (outside areas only)');
      rows += pe2row('Utilities', 'Included');
      var savingLine = (est.saving > 0 || byo)
        ? '<div class="pe2-saving">You\'re saving ' + fmt(est.saving + (byo ? rate.byoDiscount * (est.weeks || 0) : 0)) + ' vs nightly rate</div>'
        : '';
      bkResult.innerHTML =
        '<div class="pe2">' +
          '<div class="pe2-head"><span class="pe2-tb ' + est.tier + '">' + TIER_LABELS[est.tier] + '</span>' +
          '<span class="pe2-room">' + displayLabel + ' &middot; ' + g + ' guest' + (g > 1 ? 's' : '') + ' &middot; ' + est.days + ' night' + (est.days !== 1 ? 's' : '') + '</span></div>' +
          '<div class="pe2-breakdown">' + rows + '</div>' +
          '<div class="pe2-total"><span>Estimated Total</span><span class="pe2-total-amt">' + fmt(est.total) + '</span></div>' +
          savingLine +
        '</div>';
      bkResult.hidden = false;
    }

    function pe2row(label, value) {
      return '<div class="pe2-row"><span>' + label + '</span><strong>' + value + '</strong></div>';
    }

    /* ── Availability check ── */
    function checkAvailability() {
      if (!bkAvailWarn) return;
      var rk = bkRoom ? bkRoom.value : '';
      var ci = bkCheckin ? bkCheckin.value : '';
      var co = bkCheckout ? bkCheckout.value : '';
      if (!rk || !ci || !co || co <= ci) { bkAvailWarn.hidden = true; return; }
      apiFetch('/availability/check?room=' + encodeURIComponent(rk) + '&checkin=' + ci + '&checkout=' + co)
        .then(function (data) {
          if (!data.available) {
            bkAvailWarn.textContent = 'Those dates are unavailable for ' + (ROOM_LABELS[rk] || rk) + '. Please choose different dates or another room.';
            bkAvailWarn.hidden = false;
          } else { bkAvailWarn.hidden = true; }
        })
        .catch(function () { bkAvailWarn.hidden = true; });
    }

    /* ── Event bindings ── */
    bkCheckin.addEventListener('change', function () {
      if (bkCheckin.value) { bkCheckout.min = bkCheckin.value; if (bkCheckout.value && bkCheckout.value <= bkCheckin.value) bkCheckout.value = ''; }
      refreshResult(); checkAvailability();
    });
    bkCheckout.addEventListener('change', function () { refreshResult(); checkAvailability(); });
    if (bkRoom) bkRoom.addEventListener('change', function () { updateGuestOptions(); refreshResult(); checkAvailability(); });
    if (bkGuests) bkGuests.addEventListener('change', function () { refreshResult(); checkAvailability(); });
    if (bkBYO) bkBYO.addEventListener('change', function () {
      if (bkBYOBadge) {
        var rk = bkRoom ? bkRoom.value : '';
        var r  = ROOMS[rk];
        bkBYOBadge.textContent = r ? 'Save $' + r.byoDiscount + '/wk' : 'Save up to $35/wk';
      }
      refreshResult();
    });

    // Pet toggle
    [bkPetNo, bkPetYes].forEach(function (radio) {
      if (!radio) return;
      radio.addEventListener('change', function () {
        var isPet = bkPetYes && bkPetYes.checked;
        if (bkPetDetails) bkPetDetails.hidden = !isPet;
        if (petYesLabel) petYesLabel.style.borderColor = isPet ? 'var(--color-gold)' : '';
        if (petNoLabel) petNoLabel.style.borderColor = !isPet ? 'var(--color-accent)' : '';
        refreshResult();
      });
    });
    if (bkPetCount) bkPetCount.addEventListener('change', refreshResult);

    updateGuestOptions();

    /* ── Step navigation ── */
    function goToStep(n) {
      document.querySelectorAll('.step-panel').forEach(function (p) { p.classList.remove('is-active'); });
      var panel = document.getElementById('step' + n);
      if (panel) panel.classList.add('is-active');
      [1, 2, 3].forEach(function (i) {
        var ind = document.getElementById('step-ind-' + i);
        if (!ind) return;
        ind.classList.toggle('is-active', i === n);
        ind.classList.toggle('is-done', i < n);
      });
    }

    /* ── Review builder ── */
    function buildReview() {
      if (!reviewGrid) return;
      var ci  = bkCheckin ? bkCheckin.value : '';
      var co  = bkCheckout ? bkCheckout.value : '';
      var rk  = bkRoom ? bkRoom.value : '';
      var g   = getSelectedGuests();
      var byo = bkBYO ? bkBYO.checked : false;
      var pet = hasPet();
      var petCountVal = bkPetCount ? bkPetCount.value : '1';
      var petTypeVal  = bkPetType  ? bkPetType.options[bkPetType.selectedIndex].text : '';
      var petNotesVal = bkPetNotes ? bkPetNotes.value : '';

      var items = [
        { lbl: 'Room',      val: (ROOM_LABELS[rk] || rk || '—') + ' | Woody House By QCOA' },
        { lbl: 'Guests',    val: g + ' guest' + (g > 1 ? 's' : '') },
        { lbl: 'Check-in',  val: ci || '—' },
        { lbl: 'Check-out', val: co || '—' },
        { lbl: 'BYO Linen', val: byo ? 'Yes (discount applied)' : 'No' },
        { lbl: 'Pet',       val: pet ? petCountVal + ' × ' + petTypeVal + (petNotesVal ? ' — ' + petNotesVal : '') : 'No' },
        { lbl: 'Name',      val: bkName    ? bkName.value    : '—' },
        { lbl: 'Email',     val: bkEmail   ? bkEmail.value   : '—' },
        { lbl: 'Phone',     val: (bkPhone  && bkPhone.value)   ? bkPhone.value   : '—' },
        { lbl: 'Country',   val: (bkCountry && bkCountry.value) ? bkCountry.value : '—' },
        { lbl: 'Notes',     val: (bkNotes  && bkNotes.value)   ? bkNotes.value   : '—' }
      ];
      reviewGrid.innerHTML = items.map(function (it) {
        return '<div class="review-item"><div class="review-item__lbl">' + it.lbl + '</div><div class="review-item__val">' + it.val + '</div></div>';
      }).join('');
      if (reviewEst && ci && co && rk) {
        var est = calcEstimate(rk, new Date(ci), new Date(co), byo, g, pet);
        if (est) reviewEst.innerHTML =
          '<div class="pe2-total" style="border-radius:var(--radius-md)"><span>Estimated Total</span><span class="pe2-total-amt">' + fmt(est.total) + '</span></div>';
      }
    }

    /* ── WhatsApp message ── */
    function buildWAMessage() {
      var ci  = bkCheckin  ? bkCheckin.value  : '';
      var co  = bkCheckout ? bkCheckout.value : '';
      var rk  = bkRoom     ? bkRoom.value     : '';
      var g   = getSelectedGuests();
      var byo = bkBYO ? bkBYO.checked : false;
      var pet = hasPet();
      var rateKey = getRateKey(rk, g);
      var est = (ci && co && rk) ? calcEstimate(rateKey, new Date(ci), new Date(co), byo, g, pet) : null;
      var countryVal  = bkCountry ? bkCountry.value : 'Australia';
      var displayRoom = rk === 'double' ? 'Double Room' : (ROOM_LABELS[rk] || rk);
      var lines = [
        'Hello Anoop, I would like to make a booking enquiry for Quiet Corners of Australia.', '',
        '*Room:* '    + displayRoom + ' | Woody House By QCOA',
        '*Guests:* '  + g,
        '*Check-in:* '  + ci,
        '*Check-out:* ' + co,
        '*Nights:* '    + (est ? est.days : '?'),
        '*BYO Linen:* ' + (byo ? 'Yes' : 'No'),
        '*Pet:* '       + (pet ? 'Yes — ' + (bkPetCount ? bkPetCount.value : '1') + ' × ' + (bkPetType ? bkPetType.options[bkPetType.selectedIndex].text : '') : 'No'),
        '*Estimated Total:* ' + (est ? fmt(est.total) : 'TBD'),
        '',
        '*Guest Name:* '   + (bkName    ? bkName.value    : ''),
        '*Email:* '        + (bkEmail   ? bkEmail.value   : ''),
        '*Phone:* '        + (bkPhone   && bkPhone.value   ? bkPhone.value   : 'Not provided'),
        '*Country:* '      + countryVal
      ];
      if (bkNotes && bkNotes.value.trim()) lines.push('*Notes:* ' + bkNotes.value.trim());
      if (pet && bkPetNotes && bkPetNotes.value.trim()) lines.push('*Pet Notes:* ' + bkPetNotes.value.trim());
      lines.push('', 'Thank you!');
      return lines.join('\n');
    }

    /* ── Step button handlers ── */
    toStep2Btn.addEventListener('click', function () {
      var ok = bkCheckin.value && bkCheckout.value && bkRoom.value;
      if (!ok) {
        if (!bkCheckin.value)  bkCheckin.classList.add('err');
        if (!bkCheckout.value) bkCheckout.classList.add('err');
        if (!bkRoom.value)     bkRoom.classList.add('err');
        return;
      }
      if (bkAvailWarn && !bkAvailWarn.hidden) return;
      [bkCheckin, bkCheckout, bkRoom].forEach(function (el) { if (el) el.classList.remove('err'); });
      goToStep(2);
    });

    if (toStep1Back) toStep1Back.addEventListener('click', function () { goToStep(1); });

    if (toStep3Btn) toStep3Btn.addEventListener('click', function () {
      if (!bkName || !bkName.value.trim()) { if (bkName) bkName.classList.add('err'); return; }
      if (!bkEmail || !bkEmail.value.trim() || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(bkEmail.value)) {
        if (bkEmail) bkEmail.classList.add('err'); return;
      }
      if (bkName)  bkName.classList.remove('err');
      if (bkEmail) bkEmail.classList.remove('err');
      buildReview();
      goToStep(3);
    });

    if (toStep2Back) toStep2Back.addEventListener('click', function () { goToStep(2); });

    if (confirmWA) confirmWA.addEventListener('click', function (e) {
      e.preventDefault();
      window.open('https://wa.me/' + WHATSAPP + '?text=' + encodeURIComponent(buildWAMessage()), '_blank', 'noopener,noreferrer');
      if (engineBody) engineBody.style.display = 'none';
      if (engSuccess) engSuccess.classList.add('is-visible');
    });

    if (engReset) engReset.addEventListener('click', function () {
      if (engineBody) engineBody.style.display = '';
      if (engSuccess) engSuccess.classList.remove('is-visible');
      goToStep(1);
      [bkCheckin, bkCheckout].forEach(function (el) { if (el) el.value = ''; });
      if (bkRoom)   { bkRoom.value = ''; updateGuestOptions(); }
      if (bkBYO)    bkBYO.checked = false;
      if (bkPetNo)  bkPetNo.checked = true;
      if (bkPetDetails) bkPetDetails.hidden = true;
      [bkName, bkEmail, bkPhone, bkNotes].forEach(function (el) { if (el) el.value = ''; });
      if (bkCountry) bkCountry.value = 'Australia';
      if (bkResult) { bkResult.hidden = true; bkResult.innerHTML = ''; }
      if (bkAvailWarn) bkAvailWarn.hidden = true;
    });
  }

  /* ─────────────────────────────────────────
     AVAILABILITY CALENDAR
  ───────────────────────────────────────── */
  function initCalendar() {
    var calDays     = document.getElementById('calDays');
    var calPrev     = document.getElementById('calPrev');
    var calNext     = document.getElementById('calNext');
    var calMonthNav = document.getElementById('calMonthNav');
    var calMonthLbl = document.getElementById('calMonthLabel');
    var calRoomSel  = document.getElementById('calRoomSel');
    if (!calDays) return;

    var today    = new Date();
    var curYear  = today.getFullYear();
    var curMonth = today.getMonth();
    var MONTHS   = ['January','February','March','April','May','June','July','August','September','October','November','December'];
    var calendarDays = [];

    function loadCalendarData() {
      var room = calRoomSel ? calRoomSel.value : 'all';
      return apiFetch('/calendar?room=' + encodeURIComponent(room) + '&year=' + curYear + '&month=' + curMonth)
        .then(function (data) { calendarDays = data.days || []; renderCalendar(); })
        .catch(function () { calendarDays = []; renderCalendar(); });
    }

    function dayStatus(day) {
      var dateStr = curYear + '-' + String(curMonth + 1).padStart(2, '0') + '-' + String(day).padStart(2, '0');
      for (var i = 0; i < calendarDays.length; i++) {
        if (calendarDays[i].date === dateStr) return calendarDays[i];
      }
      return { available: true, source: null };
    }

    function renderCalendar() {
      var label = MONTHS[curMonth] + ' ' + curYear;
      if (calMonthNav) calMonthNav.textContent = label;
      if (calMonthLbl) calMonthLbl.textContent = label;
      var firstDay    = new Date(curYear, curMonth, 1).getDay();
      var daysInMonth = new Date(curYear, curMonth + 1, 0).getDate();
      var html = '';
      for (var e = 0; e < firstDay; e++) html += '<div class="cal-day is-empty" aria-hidden="true"></div>';
      for (var d = 1; d <= daysInMonth; d++) {
        var dateObj = new Date(curYear, curMonth, d);
        var isPast  = dateObj < new Date(today.getFullYear(), today.getMonth(), today.getDate());
        var isToday = (d === today.getDate() && curMonth === today.getMonth() && curYear === today.getFullYear());
        var status  = dayStatus(d);
        var classes = 'cal-day';
        var tip = '';
        if (isPast)  classes += ' is-past';
        if (isToday) classes += ' is-today';
        if (!status.available) { classes += ' is-booked airbnb'; tip = '<span class="cal-tip">Booked</span>'; }
        else if (status.source === 'partial') tip = '<span class="cal-tip">Limited availability</span>';
        html += '<div class="' + classes + '" role="gridcell" aria-label="' + MONTHS[curMonth] + ' ' + d + '">' + d + tip + '</div>';
      }
      calDays.innerHTML = html;
    }

    loadCalendarData();
    if (calPrev) calPrev.addEventListener('click', function () { curMonth--; if (curMonth < 0) { curMonth = 11; curYear--; } loadCalendarData(); });
    if (calNext) calNext.addEventListener('click', function () { curMonth++; if (curMonth > 11) { curMonth = 0; curYear++; } loadCalendarData(); });
    if (calRoomSel) calRoomSel.addEventListener('change', loadCalendarData);
  }

  /* ─────────────────────────────────────────
     GALLERY (categories + lightbox)
  ───────────────────────────────────────── */
  var galleryData = [
    { id: 'bedrooms', title: 'Bedrooms', cover: 'assets/images/qca-frontview.jpeg', photos: [
      { src: 'assets/images/qca-frontview.jpeg', alt: 'Furnished bedroom at Quiet Corners', caption: 'Furnished bedroom' },
      { src: 'assets/images/primary.jpeg',       alt: 'Front view of property',             caption: 'Property front view' },
      { src: 'assets/images/primary.jpg',        alt: 'Quiet room with natural light',       caption: 'Bright private room' }
    ]},
    { id: 'kitchen',   title: 'Shared Kitchen',    cover: 'assets/images/qca-frontview.jpeg',   photos: [{ src: 'assets/images/qca-frontview.jpeg', alt: 'Shared kitchen area', caption: 'Shared kitchen area' }, { src: 'assets/images/qca-lakesidebench.jpeg', alt: 'Dining space', caption: 'Dining space' }]},
    { id: 'lounge',    title: 'Lounge',             cover: 'assets/images/qca-lakesidebench.jpeg', photos: [{ src: 'assets/images/qca-lakesidebench.jpeg', alt: 'Shared lounge area', caption: 'Shared lounge' }, { src: 'assets/images/qca-walkarea.jpeg', alt: 'Outdoor seating', caption: 'Outdoor lounge seating' }]},
    { id: 'creekside', title: 'Creekside Area',     cover: 'assets/images/primary.jpg',          photos: [{ src: 'assets/images/primary.jpg', alt: 'Creekside outlook', caption: 'Creekside outlook' }, { src: 'assets/images/qca-walkarea.jpeg', alt: 'Creekside walk', caption: 'Creekside walk' }, { src: 'assets/images/qca-kayakin.jpeg', alt: 'Kayaking on the creek', caption: 'Kayaking on the creek' }]},
    { id: 'pine-grove',title: 'Pine Grove',         cover: 'assets/images/qca-pinetrees.jpeg',   photos: [{ src: 'assets/images/qca-pinetrees.jpeg', alt: 'Pine grove & swing', caption: 'Pine grove & swing' }, { src: 'assets/images/qca-openwalk.jpeg', alt: 'Pine grove walk', caption: 'Pine grove walk' }]},
    { id: 'bbq',       title: 'BBQ Setup',          cover: 'assets/images/qca-openwalk.jpeg',    photos: [{ src: 'assets/images/qca-openwalk.jpeg', alt: 'Outdoor BBQ setup', caption: 'BBQ area' }, { src: 'assets/images/qca-walkarea.jpeg', alt: 'Outdoor cooking & dining', caption: 'Outdoor dining' }]},
    { id: 'outdoor',   title: 'Outdoor Seating',    cover: 'assets/images/qca-lakesidebench.jpeg', photos: [{ src: 'assets/images/qca-lakesidebench.jpeg', alt: 'Lakeside bench seating', caption: 'Lakeside bench' }, { src: 'assets/images/qca-walkarea.jpeg', alt: 'Garden seating', caption: 'Garden seating' }]},
    { id: 'nature',    title: 'Nature Surroundings', cover: 'assets/images/qca-kayakin.jpeg',    photos: [{ src: 'assets/images/qca-kayakin.jpeg', alt: 'Creek & bushland', caption: 'Creek & bushland' }, { src: 'assets/images/qca-pinetrees.jpeg', alt: 'Pine tree canopy', caption: 'Pine tree canopy' }, { src: 'assets/images/qca-openwalk.jpeg', alt: 'Bush walking trails', caption: 'Bush walking trails' }]}
  ];

  function initGallery() {
    var galleryCategoriesGrid   = document.getElementById('galleryCategoriesGrid');
    var galleryCategoriesPanel  = document.getElementById('galleryCategoriesPanel');
    var galleryAlbum            = document.getElementById('galleryAlbum');
    var galleryAlbumGrid        = document.getElementById('galleryAlbumGrid');
    var galleryAlbumTitle       = document.getElementById('galleryAlbumTitle');
    var galleryAlbumCount       = document.getElementById('galleryAlbumCount');
    var galleryAlbumBack        = document.getElementById('galleryAlbumBack');
    var galleryLightbox         = document.getElementById('galleryLightbox');
    var galleryLightboxImg      = document.getElementById('galleryLightboxImg');
    var galleryLightboxCaption  = document.getElementById('galleryLightboxCaption');
    var galleryLightboxCategory = document.getElementById('galleryLightboxCategory');
    var galleryLightboxCounter  = document.getElementById('galleryLightboxCounter');
    var galleryLightboxStage    = document.getElementById('galleryLightboxStage');
    var galleryLightboxClose    = document.getElementById('galleryLightboxClose');
    var galleryLightboxPrev     = document.getElementById('galleryLightboxPrev');
    var galleryLightboxNext     = document.getElementById('galleryLightboxNext');
    var galleryLightboxZoomIn   = document.getElementById('galleryLightboxZoomIn');
    var galleryLightboxZoomOut  = document.getElementById('galleryLightboxZoomOut');
    if (!galleryCategoriesGrid || !galleryLightbox || !galleryLightboxImg || !galleryLightboxStage) return;

    var activeCategory = null, activePhotos = [], galleryIndex = 0;
    var galleryZoom = 1, galleryPanX = 0, galleryPanY = 0, galleryLightboxScrollY = 0;
    var isDragging = false, dragStartX = 0, dragStartY = 0, panStartX = 0, panStartY = 0;
    var MIN_ZOOM = 1, MAX_ZOOM = 3, ZOOM_STEP = 0.25;

    function photoLabel(n) { return n === 1 ? '1 photo' : n + ' photos'; }
    function renderCategoryCards() {
      galleryCategoriesGrid.innerHTML = galleryData.map(function (cat) {
        return '<button type="button" class="gallery__category" data-category-id="' + cat.id + '" aria-label="View ' + cat.title + '">' +
          '<span class="gallery__category-media"><img src="' + cat.cover + '" alt="" width="600" height="450" loading="lazy"></span>' +
          '<span class="gallery__category-body"><span class="gallery__category-title">' + cat.title + '</span><span class="gallery__category-count">' + photoLabel(cat.photos.length) + '</span></span>' +
          '</button>';
      }).join('');
      galleryCategoriesGrid.querySelectorAll('.gallery__category').forEach(function (btn) {
        btn.addEventListener('click', function () { openCategoryAlbum(btn.getAttribute('data-category-id')); });
      });
    }
    function renderAlbumPhotos(cat) {
      galleryAlbumGrid.innerHTML = cat.photos.map(function (photo, i) {
        return '<figure class="gallery__item" data-photo-index="' + i + '" tabindex="0" role="button" aria-label="View ' + photo.caption + '">' +
          '<img src="' + photo.src + '" alt="' + photo.alt + '" width="600" height="450" loading="lazy">' +
          '<figcaption class="gallery__caption">' + photo.caption + '</figcaption></figure>';
      }).join('');
      galleryAlbumGrid.querySelectorAll('.gallery__item').forEach(function (item) {
        var idx = parseInt(item.getAttribute('data-photo-index'), 10);
        item.addEventListener('click', function () { openGallery(idx); });
        item.addEventListener('keydown', function (e) { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); openGallery(idx); } });
      });
    }
    function openCategoryAlbum(categoryId) {
      var cat = galleryData.find(function (c) { return c.id === categoryId; });
      if (!cat) return;
      activeCategory = cat; activePhotos = cat.photos.slice();
      galleryAlbumTitle.textContent = cat.title;
      galleryAlbumCount.textContent = photoLabel(cat.photos.length);
      renderAlbumPhotos(cat);
      galleryCategoriesPanel.hidden = true; galleryAlbum.hidden = false;
      galleryAlbumBack.focus();
      var hh = parseInt(getComputedStyle(document.documentElement).getPropertyValue('--header-height'), 10) || 80;
      window.scrollTo({ top: Math.max(0, galleryAlbum.getBoundingClientRect().top + window.scrollY - hh - 12), behavior: 'smooth' });
    }
    function closeCategoryAlbum() { galleryAlbum.hidden = true; galleryCategoriesPanel.hidden = false; galleryAlbumGrid.innerHTML = ''; activeCategory = null; activePhotos = []; }
    if (galleryAlbumBack) galleryAlbumBack.addEventListener('click', closeCategoryAlbum);
    function applyGalleryTransform() { galleryLightboxImg.style.setProperty('--zoom', galleryZoom); galleryLightboxImg.style.setProperty('--pan-x', galleryPanX + 'px'); galleryLightboxImg.style.setProperty('--pan-y', galleryPanY + 'px'); }
    function resetGalleryView() { galleryZoom = 1; galleryPanX = 0; galleryPanY = 0; applyGalleryTransform(); }
    function showGalleryImage(index) {
      if (!activePhotos.length) return;
      galleryIndex = (index + activePhotos.length) % activePhotos.length;
      var photo = activePhotos[galleryIndex];
      galleryLightboxImg.src = photo.src; galleryLightboxImg.alt = photo.alt || '';
      if (galleryLightboxCategory) galleryLightboxCategory.textContent = activeCategory ? activeCategory.title : '';
      if (galleryLightboxCaption)  galleryLightboxCaption.textContent  = photo.caption;
      if (galleryLightboxCounter)  galleryLightboxCounter.textContent  = 'Photo ' + (galleryIndex + 1) + ' of ' + activePhotos.length;
      resetGalleryView();
    }
    function openGallery(index) {
      if (!activePhotos.length) return;
      showGalleryImage(index);
      galleryLightboxScrollY = window.scrollY;
      galleryLightbox.hidden = false; galleryLightbox.setAttribute('aria-hidden', 'false');
      document.body.style.position = 'fixed'; document.body.style.top = '-' + galleryLightboxScrollY + 'px'; document.body.style.width = '100%'; document.body.style.overflow = 'hidden';
      galleryLightboxClose.focus();
    }
    function closeGallery() {
      galleryLightbox.hidden = true; galleryLightbox.setAttribute('aria-hidden', 'true');
      document.body.style.position = document.body.style.top = document.body.style.width = document.body.style.overflow = '';
      window.scrollTo(0, galleryLightboxScrollY); resetGalleryView(); galleryLightboxImg.removeAttribute('src');
    }
    function setGalleryZoom(nz) { galleryZoom = Math.min(MAX_ZOOM, Math.max(MIN_ZOOM, nz)); if (galleryZoom === 1) { galleryPanX = 0; galleryPanY = 0; } applyGalleryTransform(); }
    renderCategoryCards();
    if (galleryLightboxClose) galleryLightboxClose.addEventListener('click', closeGallery);
    galleryLightbox.querySelectorAll('[data-lightbox-close]').forEach(function (el) { el.addEventListener('click', closeGallery); });
    if (galleryLightboxPrev) galleryLightboxPrev.addEventListener('click', function (e) { e.stopPropagation(); showGalleryImage(galleryIndex - 1); });
    if (galleryLightboxNext) galleryLightboxNext.addEventListener('click', function (e) { e.stopPropagation(); showGalleryImage(galleryIndex + 1); });
    if (galleryLightboxZoomIn)  galleryLightboxZoomIn.addEventListener('click',  function (e) { e.stopPropagation(); setGalleryZoom(galleryZoom + ZOOM_STEP); });
    if (galleryLightboxZoomOut) galleryLightboxZoomOut.addEventListener('click', function (e) { e.stopPropagation(); setGalleryZoom(galleryZoom - ZOOM_STEP); });
    galleryLightboxStage.addEventListener('wheel', function (e) { e.preventDefault(); setGalleryZoom(galleryZoom + (e.deltaY < 0 ? ZOOM_STEP : -ZOOM_STEP)); }, { passive: false });
    galleryLightboxStage.addEventListener('dblclick', function (e) { e.preventDefault(); setGalleryZoom(galleryZoom > 1 ? 1 : 2); });
    galleryLightboxStage.addEventListener('pointerdown', function (e) {
      if (galleryZoom <= 1) return; isDragging = true; dragStartX = e.clientX; dragStartY = e.clientY; panStartX = galleryPanX; panStartY = galleryPanY;
      galleryLightboxStage.classList.add('is-dragging'); galleryLightboxStage.setPointerCapture(e.pointerId);
    });
    galleryLightboxStage.addEventListener('pointermove', function (e) { if (!isDragging) return; galleryPanX = panStartX + (e.clientX - dragStartX); galleryPanY = panStartY + (e.clientY - dragStartY); applyGalleryTransform(); });
    function endGalleryDrag(e) { if (!isDragging) return; isDragging = false; galleryLightboxStage.classList.remove('is-dragging'); try { galleryLightboxStage.releasePointerCapture(e.pointerId); } catch (_) {} }
    galleryLightboxStage.addEventListener('pointerup', endGalleryDrag);
    galleryLightboxStage.addEventListener('pointercancel', endGalleryDrag);
    document.addEventListener('keydown', function (e) {
      if (!galleryAlbum.hidden && e.key === 'Escape' && galleryLightbox.hidden) { closeCategoryAlbum(); return; }
      if (galleryLightbox.hidden) return;
      if      (e.key === 'Escape')     closeGallery();
      else if (e.key === 'ArrowLeft')  showGalleryImage(galleryIndex - 1);
      else if (e.key === 'ArrowRight') showGalleryImage(galleryIndex + 1);
      else if (e.key === '+' || e.key === '=') setGalleryZoom(galleryZoom + ZOOM_STEP);
      else if (e.key === '-') setGalleryZoom(galleryZoom - ZOOM_STEP);
    });
  }

  /* ─────────────────────────────────────────
     SMOOTH ANCHOR SCROLL
  ───────────────────────────────────────── */
  document.querySelectorAll('a[href^="#"]').forEach(function (anchor) {
    anchor.addEventListener('click', function (e) {
      var targetId = this.getAttribute('href');
      if (targetId === '#') return;
      var target = document.querySelector(targetId);
      if (target) {
        e.preventDefault();
        var hh = parseInt(getComputedStyle(document.documentElement).getPropertyValue('--header-height'), 10) || 80;
        window.scrollTo({ top: target.getBoundingClientRect().top + window.scrollY - hh, behavior: 'smooth' });
      }
    });
  });

  /* ─────────────────────────────────────────
     FOOTER YEAR
  ───────────────────────────────────────── */
  function initFooterYear() { var el = document.getElementById('footerYear'); if (el) el.textContent = new Date().getFullYear(); }

  /* ─────────────────────────────────────────
     BOOT
  ───────────────────────────────────────── */
  function boot() {
    loadRatesFromApi(function () {
      initPricingCardTabs();
      initSelectRoomBtns();
      initBookingEngine();
      initCalendar();
      initGallery();
      initFooterYear();
    });
  }

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', boot);
  else boot();

})();

  /* ─────────────────────────────────────────
     INFO MODALS
  ───────────────────────────────────────── */
  (function initInfoModals() {
    var openModal = null;
    var lastFocus = null;

    function open(id) {
      var el = document.getElementById(id);
      if (!el) return;
      lastFocus = document.activeElement;
      openModal = el;
      el.classList.add('is-open');
      el.setAttribute('aria-hidden', 'false');
      document.body.style.overflow = 'hidden';
      // focus first focusable inside
      var first = el.querySelector('button,a,[tabindex]');
      if (first) setTimeout(function () { first.focus(); }, 50);
    }

    function close() {
      if (!openModal) return;
      openModal.classList.remove('is-open');
      openModal.setAttribute('aria-hidden', 'true');
      document.body.style.overflow = '';
      openModal = null;
      if (lastFocus) { lastFocus.focus(); lastFocus = null; }
    }

    // Open via data-modal attribute on any element
    document.addEventListener('click', function (e) {
      var trigger = e.target.closest('[data-modal]');
      if (trigger) { e.preventDefault(); open(trigger.getAttribute('data-modal')); return; }
      var closeBtn = e.target.closest('[data-close-modal]');
      if (closeBtn) { close(); return; }
      // Click on backdrop (outside .info-modal)
      if (openModal && e.target === openModal) { close(); return; }
    });

    // Keyboard: Escape to close, Tab trap
    document.addEventListener('keydown', function (e) {
      if (!openModal) return;
      if (e.key === 'Escape') { close(); return; }
      if (e.key === 'Tab') {
        var focusable = Array.from(openModal.querySelectorAll('button,a,input,[tabindex]:not([tabindex="-1"])'));
        if (!focusable.length) return;
        var first = focusable[0], last = focusable[focusable.length - 1];
        if (e.shiftKey) { if (document.activeElement === first) { e.preventDefault(); last.focus(); } }
        else            { if (document.activeElement === last)  { e.preventDefault(); first.focus(); } }
      }
    });
  })();

  /* ─────────────────────────────────────────
     BOOKING FORM — RULES AGREE CHECKBOX
  ───────────────────────────────────────── */
  (function initRulesAgree() {
    var waBtn = document.getElementById('bookingWhatsAppBtn');
    if (!waBtn) return;

    waBtn.addEventListener('click', function (e) {
      var checkbox = document.getElementById('bookingRulesAgree');
      if (checkbox && !checkbox.checked) {
        e.stopImmediatePropagation();
        // Shake the checkbox label
        var label = checkbox.closest('.rules-agree');
        if (label) {
          label.style.outline = '2px solid #c53030';
          label.style.outlineOffset = '2px';
          setTimeout(function () { label.style.outline = ''; label.style.outlineOffset = ''; }, 2000);
        }
        // Show inline error
        var existing = document.getElementById('rulesAgreeError');
        if (!existing) {
          var err = document.createElement('p');
          err.id = 'rulesAgreeError';
          err.style.cssText = 'font-size:.8rem;color:#c53030;margin-top:.35rem;font-weight:500;';
          err.textContent = 'Please read and agree to the House Rules before submitting.';
          if (label && label.parentNode) label.parentNode.insertBefore(err, label.nextSibling);
          setTimeout(function () { var e2 = document.getElementById('rulesAgreeError'); if (e2) e2.remove(); }, 3500);
        }
        return;
      }
      // Checkbox is checked — let existing WhatsApp handler run
    }, true); // useCapture so we intercept before the original handler
  })();

