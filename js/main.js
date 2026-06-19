/**
 * Quiet Corners of Australia — Main JavaScript
 * Navigation, scroll animations, testimonials slider, form handling,
 * interactive pricing engine, and iCal booking feed parser.
 */

(function () {
  'use strict';

  /* ─────────────────────────────────────────
     RATE MATRIX
     All prices in AUD. Weekly rates reflect
     the exact discounted weekly totals.
  ───────────────────────────────────────── */
  var RATES = {
    single: {
      byoDiscount: 25,
      nightly: 100,
      baseWeekly: 700,
      short:  { weekly: 420,  saving: 280 },
      long:   { weekly: 350,  saving: 350 },
      vlong:  { weekly: 280,  saving: 420 }
    },
    doubleA: {
      byoDiscount: 35,
      nightly: 120,
      baseWeekly: 840,
      short:  { weekly: 504,  saving: 336 },
      long:   { weekly: 420,  saving: 420 },
      vlong:  { weekly: 336,  saving: 504 }
    },
    doubleB: {
      byoDiscount: 35,
      nightly: 160,
      baseWeekly: 1120,
      short:  { weekly: 672,  saving: 448 },
      long:   { weekly: 560,  saving: 560 },
      vlong:  { weekly: 448,  saving: 672 }
    }
  };

  var ROOM_LABELS = {
    single:  'Single Room',
    doubleA: 'Double Room (Single Occupancy)',
    doubleB: 'Double Room (2 People)',
    double:  'Double Room'
  };

  var WHATSAPP = (function () {
    var meta = document.querySelector('meta[name="qc-whatsapp"]');
    return (meta && meta.content) ? meta.content.replace(/\D/g, '') : '61434629664';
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
    var msPerDay = 86400000;
    return Math.round((b - a) / msPerDay);
  }

  function getTier(days) {
    if (days >= 84) return 'vlong';   // 3+ months (12 weeks)
    if (days >= 28) return 'long';    // 1+ month  (4 weeks)
    if (days >= 7)  return 'short';   // 1+ week
    return 'nightly';
  }

  var TIER_LABELS = {
    nightly: 'Nightly Rate',
    short:   '1+ Week (−40%)',
    long:    '1+ Month (−50%)',
    vlong:   '3+ Months (−60%)'
  };

  var TIER_BADGE_CLASS = {
    nightly: 'pe-tier-badge--nightly',
    short:   'pe-tier-badge--short',
    long:    'pe-tier-badge--long',
    vlong:   'pe-tier-badge--vlong'
  };

  function calcEstimate(roomKey, checkin, checkout, byo) {
    var rate = RATES[roomKey];
    if (!rate) return null;

    var days   = daysBetween(checkin, checkout);
    if (days <= 0) return null;

    var weeks  = days / 7;
    var tier   = getTier(days);

    var total, weeklyRate, saving, perNight;

    if (tier === 'nightly') {
      perNight = byo ? rate.nightly - rate.byoDiscount : rate.nightly;
      total    = perNight * days;
      saving   = 0;
      weeklyRate = null;
    } else {
      weeklyRate = rate[tier].weekly;
      saving     = rate[tier].saving;
      var byoSave = byo ? rate.byoDiscount : 0;
      var finalWeekly = weeklyRate - byoSave;
      total = finalWeekly * weeks;
      perNight = null;
    }

    return {
      days: days, weeks: weeks, tier: tier,
      total: total, weeklyRate: weeklyRate,
      saving: saving, perNight: perNight, byo: byo,
      byoDiscount: rate.byoDiscount
    };
  }

  function fmt(n) {
    return '$' + Math.round(n).toLocaleString('en-AU');
  }

  function applyInventoryRate(invKey, inv) {
    var rateKey = invKey === 'double_a' ? 'doubleA' : (invKey === 'double_b' ? 'doubleB' : 'single');
    var rate = RATES[rateKey];
    if (!rate || !inv) return;
    rate.nightly = Number(inv.nightly_price) || rate.nightly;
    rate.byoDiscount = Number(inv.byo_discount) || rate.byoDiscount;
    rate.baseWeekly = Number(inv.base_weekly) || rate.baseWeekly;
    rate.short.weekly = Number(inv.short_weekly) || rate.short.weekly;
    rate.short.saving = Math.max(0, rate.baseWeekly - rate.short.weekly);
    rate.long.weekly = Number(inv.long_weekly) || rate.long.weekly;
    rate.long.saving = Math.max(0, rate.baseWeekly - rate.long.weekly);
    rate.vlong.weekly = Number(inv.vlong_weekly) || rate.vlong.weekly;
    rate.vlong.saving = Math.max(0, rate.baseWeekly - rate.vlong.weekly);
  }

  function updatePricingCardStaticPrices() {
    var map = [
      { sel: '.pricing-card[data-room="single"] .js-price', key: 'single' },
      { sel: '.pricing-card[data-room="doubleB"] .js-price', key: 'doubleB' },
      { sel: '.pricing-card[data-room="doubleA"] .js-price', key: 'doubleA' }
    ];
    map.forEach(function (item) {
      var el = document.querySelector(item.sel);
      if (el && RATES[item.key]) el.textContent = '$' + RATES[item.key].nightly;
    });
  }

  function loadRatesFromApi(done) {
    apiFetch('/rates').then(function (data) {
      (data.rates || []).forEach(function (inv) { applyInventoryRate(inv.key, inv); });
      updatePricingCardStaticPrices();
    }).catch(function () { /* use built-in defaults */ })
      .then(function () { if (done) done(); }, function () { if (done) done(); });
  }

  /* ─────────────────────────────────────────
     PRICING ENGINE — DOM CONTROLLER
  ───────────────────────────────────────── */
  function initPricingEngine() {
    var checkinInput  = document.getElementById('peCheckin');
    var checkoutInput = document.getElementById('peCheckout');
    var roomSelect    = document.getElementById('peRoom');
    var byoCheckbox   = document.getElementById('peBYO');
    var resultDiv     = document.getElementById('peResult');

    if (!checkinInput || !checkoutInput || !roomSelect || !byoCheckbox || !resultDiv) return;

    // Set min date to today
    var today = new Date();
    var todayStr = today.toISOString().split('T')[0];
    checkinInput.min  = todayStr;
    checkoutInput.min = todayStr;

    checkinInput.addEventListener('change', function () {
      if (checkinInput.value) {
        checkoutInput.min = checkinInput.value;
        if (checkoutInput.value && checkoutInput.value <= checkinInput.value) {
          checkoutInput.value = '';
        }
      }
      renderResult();
    });

    checkoutInput.addEventListener('change', renderResult);
    roomSelect.addEventListener('change', renderResult);
    byoCheckbox.addEventListener('change', renderResult);

    function renderResult() {
      var checkin  = checkinInput.value  ? new Date(checkinInput.value)  : null;
      var checkout = checkoutInput.value ? new Date(checkoutInput.value) : null;
      var roomKey  = roomSelect.value;
      var byo      = byoCheckbox.checked;

      if (!checkin || !checkout || !roomKey || checkout <= checkin) {
        resultDiv.hidden = true;
        resultDiv.innerHTML = '';
        return;
      }

      var est = calcEstimate(roomKey, checkin, checkout, byo);
      if (!est) { resultDiv.hidden = true; return; }

      var breakdownRows = buildBreakdownRows(est, roomKey);
      var savingRow = est.saving > 0 || est.byo
        ? '<div class="pe-result-saving">🏷 You\'re saving ' + fmt(est.saving + (est.byo ? est.byoDiscount * (est.weeks || 0) : 0)) + ' vs nightly rate</div>'
        : '';

      resultDiv.innerHTML =
        '<div class="pe-result">' +
          '<div class="pe-result-header">' +
            '<span class="pe-tier-badge ' + TIER_BADGE_CLASS[est.tier] + '">' + TIER_LABELS[est.tier] + '</span>' +
            '<span class="pe-result-room">' + ROOM_LABELS[roomKey] + ' · ' + est.days + ' night' + (est.days !== 1 ? 's' : '') + '</span>' +
          '</div>' +
          '<div class="pe-breakdown">' + breakdownRows + '</div>' +
          '<div class="pe-result-total">' +
            '<span>Estimated Total</span>' +
            '<span class="pe-total-amount">' + fmt(est.total) + '</span>' +
          '</div>' +
          savingRow +
        '</div>';

      resultDiv.hidden = false;
    }

    function buildBreakdownRows(est, roomKey) {
      var rows = '';
      var rate = RATES[roomKey];

      if (est.tier === 'nightly') {
        rows += row('Rate', fmt(est.perNight) + '/night' + (est.byo ? ' (BYO applied)' : ''));
        rows += row('Nights', est.days);
      } else {
        var weeks  = Math.floor(est.days / 7);
        var rem    = est.days % 7;
        var byoSave = est.byo ? rate.byoDiscount : 0;
        var finalWeekly = est.weeklyRate - byoSave;

        rows += row('Weekly Rate', fmt(est.weeklyRate) + '/wk <em>(' + TIER_LABELS[est.tier] + ')</em>');
        if (est.byo) {
          rows += row('BYO Linen Discount', '−' + fmt(byoSave) + '/wk');
          rows += row('Your Weekly Rate', fmt(finalWeekly) + '/wk');
        }
        rows += row('Weeks', weeks + (rem > 0 ? ' + ' + rem + ' day' + (rem !== 1 ? 's' : '') : ''));
      }

      rows += row('Utilities', 'Included');
      return rows;
    }

    function row(label, value) {
      return '<div class="pe-breakdown-row"><span>' + label + '</span><strong>' + value + '</strong></div>';
    }
  }

  /* ─────────────────────────────────────────
     PRICING CARDS — STAY-LENGTH TABS
  ───────────────────────────────────────── */
  function initPricingCardTabs() {
    var cards = document.querySelectorAll('.pricing-card[data-room]');

    cards.forEach(function (card) {
      var roomKey = card.getAttribute('data-room');
      var rate    = RATES[roomKey];
      if (!rate) return;

      var tabs      = card.querySelectorAll('.pricing-card__tab');
      var priceEl   = card.querySelector('.js-price');
      var periodEl  = card.querySelector('.js-period');
      var savingEl  = card.querySelector('.js-saving');
      var savingTxt = card.querySelector('.js-saving-text');
      var byoCheck  = card.querySelector('.js-byo-check');
      var noteEl    = card.querySelector('.js-base-note');

      if (!priceEl || !periodEl) return;

      var activeTier = 'nightly';

      function update() {
        var byo = byoCheck ? byoCheck.checked : false;

        if (activeTier === 'nightly') {
          var p = byo ? rate.nightly - rate.byoDiscount : rate.nightly;
          priceEl.textContent = '$' + p;
          periodEl.textContent = '/ night';
          if (savingEl) savingEl.hidden = true;
          if (noteEl) noteEl.textContent = '$' + rate.byoDiscount + ' off when you bring your own linen and towels.';
        } else {
          var tierData = rate[activeTier];
          var byoOff   = byo ? rate.byoDiscount : 0;
          var wk       = tierData.weekly - byoOff;
          priceEl.textContent = '$' + wk;
          periodEl.textContent = '/ week';
          if (savingEl && savingTxt) {
            var totalSave = tierData.saving + byoOff;
            savingTxt.textContent = 'Saving $' + totalSave + '/wk vs nightly';
            savingEl.hidden = false;
          }
          if (noteEl) noteEl.textContent = byo
            ? '$' + rate.byoDiscount + '/wk BYO linen discount already applied.'
            : '$' + rate.byoDiscount + ' off when you bring your own linen and towels.';
        }
      }

      tabs.forEach(function (tab) {
        tab.addEventListener('click', function () {
          tabs.forEach(function (t) {
            t.classList.remove('is-active');
            t.setAttribute('aria-selected', 'false');
          });
          tab.classList.add('is-active');
          tab.setAttribute('aria-selected', 'true');
          activeTier = tab.getAttribute('data-tier');
          update();
        });
      });

      if (byoCheck) {
        byoCheck.addEventListener('change', update);
      }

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
    var height = Math.round(headerInner.getBoundingClientRect().height);
    height = Math.min(Math.max(height, 64), 100);
    document.documentElement.style.setProperty('--header-height', height + 'px');
  }

  function scheduleHeaderHeightSync() {
    syncHeaderHeight();
    window.requestAnimationFrame(syncHeaderHeight);
  }

  function isMobileNav() { return window.innerWidth <= MOBILE_NAV_BREAKPOINT; }

  function handleScroll() {
    if (header) header.classList.toggle('is-scrolled', window.scrollY > 50);
  }

  function lockBodyScroll() {
    scrollPosition = window.scrollY || window.pageYOffset;
    document.documentElement.classList.add('nav-open');
    document.body.classList.add('nav-open');
    document.body.style.top      = '-' + scrollPosition + 'px';
    document.body.style.position = 'fixed';
    document.body.style.left     = '0';
    document.body.style.right    = '0';
    document.body.style.width    = '100%';
    document.body.style.overflow = 'hidden';
  }

  function unlockBodyScroll() {
    if (!document.body.classList.contains('nav-open')) return;
    document.documentElement.classList.remove('nav-open');
    document.body.classList.remove('nav-open');
    document.body.style.position = '';
    document.body.style.top      = '';
    document.body.style.left     = '';
    document.body.style.right    = '';
    document.body.style.width    = '';
    document.body.style.overflow = '';
    window.scrollTo(0, scrollPosition);
  }

  function setNavOpen(isOpen) {
    if (!nav || !navToggle) return;
    nav.classList.toggle('is-open', isOpen);
    navToggle.classList.toggle('is-active', isOpen);
    navToggle.setAttribute('aria-expanded', isOpen ? 'true' : 'false');
    navToggle.setAttribute('aria-label', isOpen ? 'Close navigation menu' : 'Toggle navigation menu');
    if (header) header.classList.toggle('is-nav-open', isOpen);
    if (navBackdrop) {
      navBackdrop.classList.toggle('is-visible', isOpen);
      navBackdrop.setAttribute('aria-hidden', isOpen ? 'false' : 'true');
    }
    if (isOpen && isMobileNav()) lockBodyScroll();
    else { unlockBodyScroll(); scheduleHeaderHeightSync(); }
  }

  function toggleNav() { if (nav) setNavOpen(!nav.classList.contains('is-open')); }
  function closeNav()  { setNavOpen(false); }

  if (navToggle) {
    navToggle.addEventListener('click', function (e) { e.preventDefault(); e.stopPropagation(); toggleNav(); });
  }
  if (navBackdrop) navBackdrop.addEventListener('click', closeNav);

  navLinks.forEach(function (link) {
    link.addEventListener('click', function () {
      if (isMobileNav()) closeNav();
      navLinks.forEach(function (l) { l.classList.remove('active'); });
      link.classList.add('active');
    });
  });

  document.addEventListener('keydown', function (e) {
    if (e.key === 'Escape' && nav && nav.classList.contains('is-open')) closeNav();
  });

  window.addEventListener('resize', function () {
    scheduleHeaderHeightSync();
    if (!isMobileNav()) closeNav();
  });

  window.addEventListener('scroll', handleScroll, { passive: true });
  window.addEventListener('load', scheduleHeaderHeightSync);

  if (headerInner && typeof ResizeObserver !== 'undefined') {
    new ResizeObserver(scheduleHeaderHeightSync).observe(headerInner);
  }
  if (document.fonts && document.fonts.ready) {
    document.fonts.ready.then(scheduleHeaderHeightSync).catch(function () {});
  }

  scheduleHeaderHeightSync();
  handleScroll();

  /* ─────────────────────────────────────────
     SCROLL ANIMATIONS
  ───────────────────────────────────────── */
  var animatedElements = document.querySelectorAll('[data-animate]');
  var animationObserver = null;

  function revealAboveFoldAnimations() {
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

    animatedElements.forEach(function (el) {
      if (!el.classList.contains('is-visible')) animationObserver.observe(el);
    });

    revealAboveFoldAnimations();
    window.addEventListener('load', revealAboveFoldAnimations);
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
    var slides       = track.querySelectorAll('.testimonial-card');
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
     BOOKING FORM (WhatsApp / Messenger)
  ───────────────────────────────────────── */
  function validateForm(form, fields) {
    var valid = true;
    fields.forEach(function (field) {
      field.classList.remove('is-error');
      if (!field.value.trim()) { field.classList.add('is-error'); valid = false; }
    });
    var emailField = form.querySelector('input[type="email"]');
    if (emailField && emailField.value && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(emailField.value)) {
      emailField.classList.add('is-error'); valid = false;
    }
    return valid;
  }

  function getSelectedOptionText(select) {
    if (!select || select.selectedIndex < 0) return '';
    return select.options[select.selectedIndex].text.trim();
  }

  function formatDateAU(dateValue) {
    if (!dateValue) return '';
    var parts = dateValue.split('-');
    return parts.length === 3 ? parts[2] + '-' + parts[1] + '-' + parts[0] : dateValue;
  }

  function buildBookingMessage(form) {
    var nameEl     = form.querySelector('[name="name"]');
    var emailEl    = form.querySelector('[name="email"]');
    var phoneEl    = form.querySelector('[name="phone"]');
    var roomEl     = form.querySelector('[name="room"]');
    var checkinEl  = form.querySelector('[name="checkin"]');
    var durationEl = form.querySelector('[name="duration"]');
    var notesEl    = form.querySelector('[name="notes"]');

    var lines = [
      'Hello, I would like to submit a booking enquiry for Quiet Corners of Australia.', '',
      '*Full Name:* '      + (nameEl     ? nameEl.value.trim()                    : ''),
      '*Email:* '          + (emailEl    ? emailEl.value.trim()                   : ''),
      '*Phone:* '          + (phoneEl    ? phoneEl.value.trim()                   : ''),
      '*Room Type:* '      + (roomEl     ? getSelectedOptionText(roomEl)           : ''),
      '*Preferred Check-in:* ' + (checkinEl  ? formatDateAU(checkinEl.value)      : ''),
      '*Stay Duration:* '  + (durationEl ? getSelectedOptionText(durationEl)      : '')
    ];

    if (notesEl && notesEl.value.trim()) lines.push('*Additional Notes:* ' + notesEl.value.trim());
    lines.push('', 'Thank you.');
    return lines.join('\n');
  }

  function setBookingButtonLabel(btn, text) {
    var label = btn.querySelector('.booking__btn-label');
    if (label) label.textContent = text; else btn.textContent = text;
  }

  function resetBookingButton(btn, originalText) {
    setTimeout(function () { setBookingButtonLabel(btn, originalText); btn.disabled = false; }, 3500);
  }

  function handleBookingChannel(form, channel, btn) {
    var label = btn.querySelector('.booking__btn-label');
    var originalText = label ? label.textContent : btn.textContent;
    btn.disabled = true;

    if (channel === 'whatsapp') {
      var message = buildBookingMessage(form);
      var number  = (form.dataset.whatsapp || '61434629664').replace(/\D/g, '');
      window.open('https://wa.me/' + number + '?text=' + encodeURIComponent(message), '_blank', 'noopener,noreferrer');
      setBookingButtonLabel(btn, 'Opening WhatsApp…');
      form.reset();
      resetBookingButton(btn, originalText);
      return;
    }

    var messengerId = (form.dataset.messenger || '').trim().replace(/^@/, '');
    if (!messengerId) { btn.disabled = false; window.alert('Messenger is not configured. Please use WhatsApp.'); return; }
    window.open('https://m.me/' + messengerId, '_blank', 'noopener,noreferrer');
    setBookingButtonLabel(btn, 'Opening Messenger…');
    form.reset();
    resetBookingButton(btn, originalText);
  }

  var bookingForm         = document.getElementById('bookingForm');
  var bookingWhatsAppBtn  = document.getElementById('bookingWhatsAppBtn');
  var bookingMessengerBtn = document.getElementById('bookingMessengerBtn');

  if (bookingForm && bookingWhatsAppBtn) {
    bookingWhatsAppBtn.addEventListener('click', function () { handleBookingChannel(bookingForm, 'whatsapp', bookingWhatsAppBtn); });
  }
  if (bookingForm && bookingMessengerBtn) {
    bookingMessengerBtn.addEventListener('click', function () { handleBookingChannel(bookingForm, 'messenger', bookingMessengerBtn); });
  }
  if (bookingForm) {
    bookingForm.addEventListener('submit', function (e) { e.preventDefault(); });
  }

  var contactForm = document.getElementById('contactForm');
  if (contactForm) {
    contactForm.addEventListener('submit', function (e) {
      e.preventDefault();
      var requiredFields = contactForm.querySelectorAll('[required]');
      if (!validateForm(contactForm, requiredFields)) return;
      var btn = contactForm.querySelector('button[type="submit"]');
      var original = btn.textContent;
      btn.textContent = 'Message Sent!';
      btn.disabled = true;
      contactForm.reset();
      setTimeout(function () { btn.textContent = original; btn.disabled = false; }, 3500);
    });
  }

  /* ─────────────────────────────────────────
     GALLERY (categories + lightbox)
  ───────────────────────────────────────── */
  var galleryCategoriesGrid  = document.getElementById('galleryCategoriesGrid');
  var galleryCategoriesPanel = document.getElementById('galleryCategoriesPanel');
  var galleryAlbum           = document.getElementById('galleryAlbum');
  var galleryAlbumGrid       = document.getElementById('galleryAlbumGrid');
  var galleryAlbumTitle      = document.getElementById('galleryAlbumTitle');
  var galleryAlbumCount      = document.getElementById('galleryAlbumCount');
  var galleryAlbumBack       = document.getElementById('galleryAlbumBack');
  var galleryLightbox        = document.getElementById('galleryLightbox');
  var galleryLightboxImg     = document.getElementById('galleryLightboxImg');
  var galleryLightboxCaption = document.getElementById('galleryLightboxCaption');
  var galleryLightboxCategory = document.getElementById('galleryLightboxCategory');
  var galleryLightboxCounter = document.getElementById('galleryLightboxCounter');
  var galleryLightboxStage   = document.getElementById('galleryLightboxStage');
  var galleryLightboxClose   = document.getElementById('galleryLightboxClose');
  var galleryLightboxPrev    = document.getElementById('galleryLightboxPrev');
  var galleryLightboxNext    = document.getElementById('galleryLightboxNext');
  var galleryLightboxZoomIn  = document.getElementById('galleryLightboxZoomIn');
  var galleryLightboxZoomOut = document.getElementById('galleryLightboxZoomOut');

  var galleryData = [
    { id: 'bedrooms', title: 'Bedrooms', cover: 'assets/images/qca-frontview.jpeg', photos: [
      { src: 'assets/images/qca-frontview.jpeg', alt: 'Furnished bedroom at Quiet Corners', caption: 'Furnished bedroom' },
      { src: 'assets/images/primary.jpeg',       alt: 'Front view of property',             caption: 'Property front view' },
      { src: 'assets/images/primary.jpg',        alt: 'Quiet room with natural light',       caption: 'Bright private room' }
    ]},
    { id: 'kitchen', title: 'Shared Kitchen', cover: 'assets/images/qca-frontview.jpeg', photos: [
      { src: 'assets/images/qca-frontview.jpeg',   alt: 'Shared kitchen area',   caption: 'Shared kitchen area' },
      { src: 'assets/images/qca-lakesidebench.jpeg', alt: 'Dining space',        caption: 'Dining space' }
    ]},
    { id: 'lounge', title: 'Lounge', cover: 'assets/images/qca-lakesidebench.jpeg', photos: [
      { src: 'assets/images/qca-lakesidebench.jpeg', alt: 'Shared lounge area', caption: 'Shared lounge' },
      { src: 'assets/images/qca-walkarea.jpeg',       alt: 'Outdoor seating',    caption: 'Outdoor lounge seating' }
    ]},
    { id: 'creekside', title: 'Creekside Area', cover: 'assets/images/primary.jpg', photos: [
      { src: 'assets/images/primary.jpg',       alt: 'Creekside outlook',    caption: 'Creekside outlook' },
      { src: 'assets/images/qca-walkarea.jpeg', alt: 'Creekside walk',       caption: 'Creekside walk' },
      { src: 'assets/images/qca-kayakin.jpeg',  alt: 'Kayaking on the creek', caption: 'Kayaking on the creek' }
    ]},
    { id: 'pine-grove', title: 'Pine Grove', cover: 'assets/images/qca-pinetrees.jpeg', photos: [
      { src: 'assets/images/qca-pinetrees.jpeg', alt: 'Pine grove & swing',    caption: 'Pine grove & swing' },
      { src: 'assets/images/qca-openwalk.jpeg',  alt: 'Pine grove walk',       caption: 'Pine grove walk' }
    ]},
    { id: 'bbq', title: 'BBQ Setup', cover: 'assets/images/qca-openwalk.jpeg', photos: [
      { src: 'assets/images/qca-openwalk.jpeg', alt: 'Outdoor BBQ setup',       caption: 'BBQ area' },
      { src: 'assets/images/qca-walkarea.jpeg', alt: 'Outdoor cooking & dining', caption: 'Outdoor dining' }
    ]},
    { id: 'outdoor-seating', title: 'Outdoor Seating', cover: 'assets/images/qca-lakesidebench.jpeg', photos: [
      { src: 'assets/images/qca-lakesidebench.jpeg', alt: 'Lakeside bench seating', caption: 'Lakeside bench' },
      { src: 'assets/images/qca-walkarea.jpeg',       alt: 'Garden seating',         caption: 'Garden seating' }
    ]},
    { id: 'nature', title: 'Nature Surroundings', cover: 'assets/images/qca-kayakin.jpeg', photos: [
      { src: 'assets/images/qca-kayakin.jpeg',   alt: 'Creek & bushland',       caption: 'Creek & bushland' },
      { src: 'assets/images/qca-pinetrees.jpeg', alt: 'Pine tree canopy',       caption: 'Pine tree canopy' },
      { src: 'assets/images/qca-openwalk.jpeg',  alt: 'Bush walking trails',    caption: 'Bush walking trails' }
    ]}
  ];

  if (galleryCategoriesGrid && galleryLightbox && galleryLightboxImg && galleryLightboxStage) {
    var activeCategory = null, activePhotos = [], galleryIndex = 0;
    var galleryZoom = 1, galleryPanX = 0, galleryPanY = 0, galleryLightboxScrollY = 0;
    var isDragging = false, dragStartX = 0, dragStartY = 0, panStartX = 0, panStartY = 0;
    var MIN_ZOOM = 1, MAX_ZOOM = 3, ZOOM_STEP = 0.25;

    function photoLabel(count) { return count === 1 ? '1 photo' : count + ' photos'; }

    function renderCategoryCards() {
      galleryCategoriesGrid.innerHTML = galleryData.map(function (cat) {
        var count = cat.photos.length;
        return '<button type="button" class="gallery__category" data-category-id="' + cat.id + '" aria-label="View ' + cat.title + ' — ' + photoLabel(count) + '">' +
          '<span class="gallery__category-media"><img src="' + cat.cover + '" alt="" width="600" height="450" loading="lazy"></span>' +
          '<span class="gallery__category-body"><span class="gallery__category-title">' + cat.title + '</span><span class="gallery__category-count">' + photoLabel(count) + '</span></span>' +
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
      var headerOffset = parseInt(getComputedStyle(document.documentElement).getPropertyValue('--header-height'), 10) || 80;
      var top = galleryAlbum.getBoundingClientRect().top + window.scrollY - headerOffset - 12;
      window.scrollTo({ top: Math.max(0, top), behavior: 'smooth' });
    }

    function closeCategoryAlbum() {
      galleryAlbum.hidden = true; galleryCategoriesPanel.hidden = false;
      galleryAlbumGrid.innerHTML = ''; activeCategory = null; activePhotos = [];
    }

    if (galleryAlbumBack) galleryAlbumBack.addEventListener('click', closeCategoryAlbum);

    function applyGalleryTransform() {
      galleryLightboxImg.style.setProperty('--zoom', galleryZoom);
      galleryLightboxImg.style.setProperty('--pan-x', galleryPanX + 'px');
      galleryLightboxImg.style.setProperty('--pan-y', galleryPanY + 'px');
    }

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
      document.body.style.position = 'fixed'; document.body.style.top = '-' + galleryLightboxScrollY + 'px';
      document.body.style.width = '100%'; document.body.style.overflow = 'hidden';
      galleryLightboxClose.focus();
    }

    function closeGallery() {
      galleryLightbox.hidden = true; galleryLightbox.setAttribute('aria-hidden', 'true');
      document.body.style.position = ''; document.body.style.top = ''; document.body.style.width = ''; document.body.style.overflow = '';
      window.scrollTo(0, galleryLightboxScrollY); resetGalleryView(); galleryLightboxImg.removeAttribute('src');
    }

    function setGalleryZoom(nz) {
      galleryZoom = Math.min(MAX_ZOOM, Math.max(MIN_ZOOM, nz));
      if (galleryZoom === 1) { galleryPanX = 0; galleryPanY = 0; }
      applyGalleryTransform();
    }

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
      if (galleryZoom <= 1) return;
      isDragging = true; dragStartX = e.clientX; dragStartY = e.clientY;
      panStartX = galleryPanX; panStartY = galleryPanY;
      galleryLightboxStage.classList.add('is-dragging'); galleryLightboxStage.setPointerCapture(e.pointerId);
    });
    galleryLightboxStage.addEventListener('pointermove', function (e) {
      if (!isDragging) return;
      galleryPanX = panStartX + (e.clientX - dragStartX); galleryPanY = panStartY + (e.clientY - dragStartY);
      applyGalleryTransform();
    });
    function endGalleryDrag(e) {
      if (!isDragging) return; isDragging = false;
      galleryLightboxStage.classList.remove('is-dragging');
      if (e && e.pointerId !== undefined) { try { galleryLightboxStage.releasePointerCapture(e.pointerId); } catch (_) {} }
    }
    galleryLightboxStage.addEventListener('pointerup', endGalleryDrag);
    galleryLightboxStage.addEventListener('pointercancel', endGalleryDrag);

    document.addEventListener('keydown', function (e) {
      if (!galleryAlbum.hidden && e.key === 'Escape' && galleryLightbox.hidden) { closeCategoryAlbum(); return; }
      if (galleryLightbox.hidden) return;
      if      (e.key === 'Escape')      closeGallery();
      else if (e.key === 'ArrowLeft')   showGalleryImage(galleryIndex - 1);
      else if (e.key === 'ArrowRight')  showGalleryImage(galleryIndex + 1);
      else if (e.key === '+' || e.key === '=') setGalleryZoom(galleryZoom + ZOOM_STEP);
      else if (e.key === '-')           setGalleryZoom(galleryZoom - ZOOM_STEP);
    });
  }

  /* ─────────────────────────────────────────
     SMOOTH ANCHOR SCROLL (offset for header)
  ───────────────────────────────────────── */
  document.querySelectorAll('a[href^="#"]').forEach(function (anchor) {
    anchor.addEventListener('click', function (e) {
      var targetId = this.getAttribute('href');
      if (targetId === '#') return;
      var target = document.querySelector(targetId);
      if (target) {
        e.preventDefault();
        var headerOffset = parseInt(getComputedStyle(document.documentElement).getPropertyValue('--header-height'), 10) || 80;
        var top = target.getBoundingClientRect().top + window.scrollY - headerOffset;
        window.scrollTo({ top: top, behavior: 'smooth' });
      }
    });
  });

  /* ─────────────────────────────────────────
     SELECT ROOM BUTTONS → scroll to engine
  ───────────────────────────────────────── */
  function initSelectRoomBtns() {
    document.querySelectorAll('.js-select-room').forEach(function (btn) {
      btn.addEventListener('click', function () {
        var roomKey = btn.getAttribute('data-room');
        var occ = btn.getAttribute('data-occ');
        var bkRoom = document.getElementById('bkRoom');
        var bkOcc = document.getElementById('bkOcc');
        if (bkRoom) {
          bkRoom.value = roomKey;
          bkRoom.dispatchEvent(new Event('change', { bubbles: true }));
        }
        if (occ && bkOcc) {
          bkOcc.value = occ;
          bkOcc.dispatchEvent(new Event('change', { bubbles: true }));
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
    var bkCheckin  = document.getElementById('bkCheckin');
    var bkCheckout = document.getElementById('bkCheckout');
    var bkRoom     = document.getElementById('bkRoom');
    var bkOcc      = document.getElementById('bkOcc');
    var bkOccGroup = document.getElementById('bkOccGroup');
    var bkOccTwo   = document.getElementById('bkOccTwo');
    var bkAvailWarn= document.getElementById('bkAvailWarn');
    var bkBYO      = document.getElementById('bkBYO');
    var bkBYOBadge = document.getElementById('bkBYOBadge');
    var bkResult   = document.getElementById('bkResult');
    var toStep2Btn = document.getElementById('toStep2');
    var toStep1Back= document.getElementById('toStep1Back');
    var toStep3Btn = document.getElementById('toStep3');
    var toStep2Back= document.getElementById('toStep2Back');
    var confirmWA  = document.getElementById('confirmWA');
    var engReset   = document.getElementById('engReset');
    var engSuccess = document.getElementById('engSuccess');
    var engineBody = document.getElementById('engineBody');
    var reviewGrid = document.getElementById('reviewGrid');
    var reviewEst  = document.getElementById('reviewEst');
    var bkName     = document.getElementById('bkName');
    var bkEmail    = document.getElementById('bkEmail');
    var bkPhone    = document.getElementById('bkPhone');
    var bkNotes    = document.getElementById('bkNotes');

    if (!bkCheckin || !toStep2Btn) return;

    // Set min date
    var todayStr = new Date().toISOString().split('T')[0];
    bkCheckin.min  = todayStr;
    bkCheckout.min = todayStr;

    function getActiveRoomKey() {
      var base = bkRoom ? bkRoom.value : '';
      if (base === 'double' && bkOcc) {
        return bkOcc.value === '1' ? 'doubleA' : 'doubleB';
      }
      if (base === 'single') return 'single';
      return base;
    }

    function getBookingRoomProduct() {
      var base = bkRoom ? bkRoom.value : '';
      return base === 'single' ? 'single' : (base === 'double' ? 'double' : '');
    }

    function updateOccupancyUI() {
      var v = bkRoom ? bkRoom.value : '';
      if (!bkOccGroup || !bkOcc) return;
      if (v === 'single') {
        bkOccGroup.hidden = true;
        bkOcc.value = '1';
        if (bkOccTwo) { bkOccTwo.hidden = true; bkOccTwo.disabled = true; }
      } else if (v === 'double') {
        bkOccGroup.hidden = false;
        if (bkOccTwo) { bkOccTwo.hidden = false; bkOccTwo.disabled = false; }
        var opt1 = bkOcc.querySelector('option[value="1"]');
        if (opt1) opt1.textContent = '1 Guest (Single Occupancy)';
      } else {
        bkOccGroup.hidden = true;
      }
    }

    function checkAvailability() {
      if (!bkAvailWarn) return;
      var product = getBookingRoomProduct();
      var ci = bkCheckin ? bkCheckin.value : '';
      var co = bkCheckout ? bkCheckout.value : '';
      if (!product || !ci || !co || co <= ci) {
        bkAvailWarn.hidden = true;
        return;
      }
      apiFetch('/availability/check?room=' + encodeURIComponent(product) + '&checkin=' + ci + '&checkout=' + co)
        .then(function (data) {
          if (!data.available) {
            bkAvailWarn.textContent = 'Selected dates are not available for this room. Please choose different dates.';
            bkAvailWarn.hidden = false;
          } else {
            bkAvailWarn.hidden = true;
          }
        })
        .catch(function () { bkAvailWarn.hidden = true; });
    }

    function refreshResult() {
      if (!bkResult) return;
      var ci = bkCheckin.value ? new Date(bkCheckin.value) : null;
      var co = bkCheckout.value ? new Date(bkCheckout.value) : null;
      var rk = getActiveRoomKey();
      var byo = bkBYO ? bkBYO.checked : false;
      if (!ci || !co || !rk || co <= ci) { bkResult.hidden = true; bkResult.innerHTML = ''; return; }
      var est = calcEstimate(rk, ci, co, byo);
      if (!est) { bkResult.hidden = true; return; }
      var rate = RATES[rk];
      var savingLine = '';
      if (est.tier !== 'nightly' || est.byo) {
        var s = est.saving + (est.byo ? (rate.byoDiscount * (est.weeks || 0)) : 0);
        savingLine = '<div class="pe2-saving">You\'re saving ' + fmt(s) + ' vs nightly rate</div>';
      }
      var tierClass = est.tier;
      var rows = '';
      if (est.tier === 'nightly') {
        rows += '<div class="pe2-row"><span>Rate</span><strong>' + fmt(est.perNight) + '/night' + (est.byo ? ' (BYO)' : '') + '</strong></div>';
        rows += '<div class="pe2-row"><span>Nights</span><strong>' + est.days + '</strong></div>';
      } else {
        var wks = Math.floor(est.days / 7), rem = est.days % 7;
        var byoOff = est.byo ? rate.byoDiscount : 0;
        var finalWk = est.weeklyRate - byoOff;
        rows += '<div class="pe2-row"><span>Weekly Rate</span><strong>' + fmt(est.weeklyRate) + '/wk (' + TIER_LABELS[est.tier] + ')</strong></div>';
        if (est.byo) rows += '<div class="pe2-row"><span>BYO Discount</span><strong>−' + fmt(byoOff) + '/wk</strong></div>';
        rows += '<div class="pe2-row"><span>Duration</span><strong>' + wks + ' wk' + (rem ? ' + ' + rem + 'd' : '') + '</strong></div>';
      }
      rows += '<div class="pe2-row"><span>Utilities</span><strong>Included</strong></div>';
      bkResult.innerHTML =
        '<div class="pe2">' +
          '<div class="pe2-head"><span class="pe2-tb ' + tierClass + '">' + TIER_LABELS[est.tier] + '</span>' +
          '<span class="pe2-room">' + (ROOM_LABELS[rk] || rk) + ' &middot; ' + est.days + ' night' + (est.days !== 1 ? 's' : '') + '</span></div>' +
          '<div class="pe2-breakdown">' + rows + '</div>' +
          '<div class="pe2-total"><span>Estimated Total</span><span class="pe2-total-amt">' + fmt(est.total) + '</span></div>' +
          savingLine +
        '</div>';
      bkResult.hidden = false;
    }

    if (bkCheckin) bkCheckin.addEventListener('change', function () {
      if (bkCheckin.value && bkCheckout) {
        bkCheckout.min = bkCheckin.value;
        if (bkCheckout.value && bkCheckout.value <= bkCheckin.value) bkCheckout.value = '';
      }
      refreshResult();
      checkAvailability();
    });
    if (bkCheckout) bkCheckout.addEventListener('change', function () {
      refreshResult();
      checkAvailability();
    });
    if (bkRoom) bkRoom.addEventListener('change', function () {
      updateOccupancyUI();
      refreshResult();
      checkAvailability();
    });
    if (bkOcc) bkOcc.addEventListener('change', function () {
      refreshResult();
      checkAvailability();
    });
    if (bkBYO)  bkBYO.addEventListener('change', function () {
      if (bkBYOBadge) {
        var rk = getActiveRoomKey();
        var rate = RATES[rk];
        bkBYOBadge.textContent = rate ? 'Save $' + rate.byoDiscount + '/wk' : 'Save up to $35/wk';
      }
      refreshResult();
    });

    // Step navigation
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

    function buildReview() {
      if (!reviewGrid) return;
      var ci = bkCheckin ? bkCheckin.value : '';
      var co = bkCheckout ? bkCheckout.value : '';
      var rk = getActiveRoomKey();
      var byo = bkBYO ? bkBYO.checked : false;
      var roomLabel = ROOM_LABELS[rk] || rk || '—';
      var items = [
        { lbl: 'Check-in',  val: ci || '—' },
        { lbl: 'Check-out', val: co || '—' },
        { lbl: 'Room',      val: roomLabel },
        { lbl: 'BYO Linen', val: byo ? 'Yes (discount applied)' : 'No' },
        { lbl: 'Name',      val: bkName ? bkName.value : '—' },
        { lbl: 'Email',     val: bkEmail ? bkEmail.value : '—' },
        { lbl: 'Phone',     val: (bkPhone && bkPhone.value) ? bkPhone.value : '—' },
        { lbl: 'Notes',     val: (bkNotes && bkNotes.value) ? bkNotes.value : '—' }
      ];
      reviewGrid.innerHTML = items.map(function (it) {
        return '<div class="review-item"><div class="review-item__lbl">' + it.lbl + '</div><div class="review-item__val">' + it.val + '</div></div>';
      }).join('');
      if (reviewEst) {
        var ci2 = ci ? new Date(ci) : null;
        var co2 = co ? new Date(co) : null;
        if (ci2 && co2 && rk) {
          var est = calcEstimate(rk, ci2, co2, byo);
          if (est) {
            reviewEst.innerHTML =
              '<div class="pe2-total" style="border-radius:var(--radius-md)"><span>Estimated Total</span><span class="pe2-total-amt">' + fmt(est.total) + '</span></div>';
          }
        }
      }
    }

    function buildWAMessage() {
      var ci = bkCheckin ? bkCheckin.value : '';
      var co = bkCheckout ? bkCheckout.value : '';
      var rk = getActiveRoomKey();
      var byo = bkBYO ? bkBYO.checked : false;
      var est = (ci && co && rk) ? calcEstimate(rk, new Date(ci), new Date(co), byo) : null;
      var lines = [
        'Hello, I would like to make a booking enquiry for Quiet Corners of Australia.', '',
        '*Name:* ' + (bkName ? bkName.value : ''),
        '*Email:* ' + (bkEmail ? bkEmail.value : ''),
        '*Phone:* ' + (bkPhone && bkPhone.value ? bkPhone.value : 'Not provided'),
        '*Room:* ' + (ROOM_LABELS[rk] || rk),
        '*Check-in:* ' + ci,
        '*Check-out:* ' + co,
        '*Nights:* ' + (est ? est.days : '?'),
        '*BYO Linen:* ' + (byo ? 'Yes' : 'No'),
        '*Estimated Total:* ' + (est ? fmt(est.total) : 'TBD')
      ];
      if (bkNotes && bkNotes.value.trim()) lines.push('*Notes:* ' + bkNotes.value.trim());
      lines.push('', 'Thank you!');
      return lines.join('\n');
    }

    if (toStep2Btn) toStep2Btn.addEventListener('click', function () {
      if (!bkCheckin.value || !bkCheckout.value || !bkRoom.value) {
        if (!bkCheckin.value) bkCheckin.classList.add('err');
        if (!bkCheckout.value) bkCheckout.classList.add('err');
        if (!bkRoom.value) bkRoom.classList.add('err');
        return;
      }
      if (bkAvailWarn && !bkAvailWarn.hidden) return;
      bkCheckin.classList.remove('err'); bkCheckout.classList.remove('err'); bkRoom.classList.remove('err');
      goToStep(2);
    });

    if (toStep1Back) toStep1Back.addEventListener('click', function () { goToStep(1); });

    if (toStep3Btn) toStep3Btn.addEventListener('click', function () {
      if (!bkName || !bkName.value.trim()) { if (bkName) bkName.classList.add('err'); return; }
      if (!bkEmail || !bkEmail.value.trim() || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(bkEmail.value)) {
        if (bkEmail) bkEmail.classList.add('err'); return;
      }
      if (bkName) bkName.classList.remove('err');
      if (bkEmail) bkEmail.classList.remove('err');
      buildReview();
      goToStep(3);
    });

    if (toStep2Back) toStep2Back.addEventListener('click', function () { goToStep(2); });

    if (confirmWA) confirmWA.addEventListener('click', function (e) {
      e.preventDefault();
      var msg = buildWAMessage();
      window.open('https://wa.me/' + WHATSAPP + '?text=' + encodeURIComponent(msg), '_blank', 'noopener,noreferrer');
      if (engineBody) engineBody.style.display = 'none';
      if (engSuccess) engSuccess.classList.add('is-visible');
    });

    if (engReset) engReset.addEventListener('click', function () {
      if (engineBody) engineBody.style.display = '';
      if (engSuccess) engSuccess.classList.remove('is-visible');
      goToStep(1);
      if (bkCheckin)  bkCheckin.value  = '';
      if (bkCheckout) bkCheckout.value = '';
      if (bkRoom)     bkRoom.value     = '';
      if (bkBYO)      bkBYO.checked    = false;
      if (bkName)     bkName.value     = '';
      if (bkEmail)    bkEmail.value    = '';
      if (bkPhone)    bkPhone.value    = '';
      if (bkNotes)    bkNotes.value    = '';
      if (bkResult)   { bkResult.hidden = true; bkResult.innerHTML = ''; }
      if (bkAvailWarn) bkAvailWarn.hidden = true;
      updateOccupancyUI();
    });

    updateOccupancyUI();
  }

  /* ─────────────────────────────────────────
     AVAILABILITY CALENDAR
  ───────────────────────────────────────── */
  function initCalendar() {
    var calDays      = document.getElementById('calDays');
    var calPrev      = document.getElementById('calPrev');
    var calNext      = document.getElementById('calNext');
    var calMonthNav  = document.getElementById('calMonthNav');
    var calMonthLbl  = document.getElementById('calMonthLabel');
    var calRoomSel   = document.getElementById('calRoomSel');

    if (!calDays) return;

    var today     = new Date();
    var curYear   = today.getFullYear();
    var curMonth  = today.getMonth();
    var MONTHS    = ['January','February','March','April','May','June','July','August','September','October','November','December'];
    var calendarDays = [];

    function loadCalendarData() {
      var room = calRoomSel ? calRoomSel.value : 'all';
      return apiFetch('/calendar?room=' + encodeURIComponent(room) + '&year=' + curYear + '&month=' + curMonth)
        .then(function (data) {
          calendarDays = data.days || [];
          renderCalendar();
        })
        .catch(function () {
          calendarDays = [];
          renderCalendar();
        });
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

      var firstDay = new Date(curYear, curMonth, 1).getDay();
      var daysInMonth = new Date(curYear, curMonth + 1, 0).getDate();
      var html = '';

      for (var e = 0; e < firstDay; e++) {
        html += '<div class="cal-day is-empty" aria-hidden="true"></div>';
      }

      for (var d = 1; d <= daysInMonth; d++) {
        var dateObj  = new Date(curYear, curMonth, d);
        var isPast   = dateObj < new Date(today.getFullYear(), today.getMonth(), today.getDate());
        var isToday  = (d === today.getDate() && curMonth === today.getMonth() && curYear === today.getFullYear());
        var status   = dayStatus(d);
        var classes  = 'cal-day';
        var tip      = '';

        if (isPast)   classes += ' is-past';
        if (isToday)  classes += ' is-today';
        if (!status.available) {
          classes += ' is-booked airbnb';
          tip = '<span class="cal-tip">Booked</span>';
        } else if (status.source === 'partial') {
          tip = '<span class="cal-tip">Limited availability</span>';
        }

        html += '<div class="' + classes + '" role="gridcell" aria-label="' + MONTHS[curMonth] + ' ' + d + '">' + d + tip + '</div>';
      }

      calDays.innerHTML = html;
    }

    loadCalendarData();

    if (calPrev) calPrev.addEventListener('click', function () {
      curMonth--;
      if (curMonth < 0) { curMonth = 11; curYear--; }
      loadCalendarData();
    });
    if (calNext) calNext.addEventListener('click', function () {
      curMonth++;
      if (curMonth > 11) { curMonth = 0; curYear++; }
      loadCalendarData();
    });
    if (calRoomSel) calRoomSel.addEventListener('change', loadCalendarData);
  }

  /* ─────────────────────────────────────────
     FOOTER YEAR
  ───────────────────────────────────────── */
  function initFooterYear() {
    var el = document.getElementById('footerYear');
    if (el) el.textContent = new Date().getFullYear();
  }

  /* ─────────────────────────────────────────
     BOOT
  ───────────────────────────────────────── */
  function boot() {
    loadRatesFromApi(function () {
      initPricingEngine();
      initPricingCardTabs();
      initSelectRoomBtns();
      initBookingEngine();
      initCalendar();
      initFooterYear();
    });
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', boot);
  } else {
    boot();
  }

})();
