/* ============================================================
   Shared form-page detection. ONE place that decides which MemberClicks
   ngforms page we're on, used by every block below that used to hard-code
   'nbca-membership-application':
     'join'    -> /nbca-membership-application (new-member join form)
     'renewal' -> /renewal-form (logged-in renewal form, ?servId=...)
     ''        -> any other page
   Top-level (classic script), so it is visible inside every IIFE below.
   ============================================================ */
var NBCA_FORM_PATHS = {
  join: /nbca-membership-application/i,
  renewal: /\/renewal-form(\/|$)/i
};
function nbcaFormKind(pathname) {
  var p = pathname == null ? location.pathname : String(pathname);
  if (NBCA_FORM_PATHS.join.test(p)) return 'join';
  if (NBCA_FORM_PATHS.renewal.test(p)) return 'renewal';
  return '';
}

/* ============================================================
   Magic-link funnel analytics (Google Analytics 4)

   Fires one event per funnel stage so we can see how far a
   prospect gets through the join flow:
     magic_link_click             -> opened the emailed link
     magic_link_login_success     -> auto-login succeeded
     magic_link_application_view  -> reached the membership form
     magic_link_application_prefilled -> their info pre-filled
     magic_link_member_type_step  -> got to membership options
     magic_link_payment_step      -> reached the payment step
     magic_link_complete          -> finished joining (see COMPLETE_PATH)

   Placed first so it can read the ?u=&p= params from the emailed
   link BEFORE the login code below strips them from the URL. Each
   step fires at most once per journey (per browser tab).
   ============================================================ */
(function () {
  // If you've configured GA in MemberClicks (Settings -> Google Analytics),
  // events reuse that tag automatically and this ID is never used. It's only
  // a fallback for pages where GA isn't already loaded. Put your GA4 ID here.
  var GA4_ID = 'G-QFGSWJ44H2';

  // The page a member lands on AFTER a successful join. Set this to the
  // member-type "landing page" you configure in MemberClicks so we can log
  // the final conversion. Leave '' to skip completion tracking.
  var COMPLETE_PATH = ''; // e.g. '/welcome-new-member'

  // NOTE: GA4_ID must be a Measurement ID (G-XXXXXXXXXX), NOT the numeric
  // property ID from MemberClicks' Settings -> Google Analytics field.
  var gaConfigured = false;
  function ensureGtag() {
    var haveId = GA4_ID && GA4_ID.indexOf('G-') === 0;
    if (!haveId) return typeof window.gtag === 'function'; // fall back to site GA
    if (typeof window.gtag !== 'function') {
      window.dataLayer = window.dataLayer || [];
      window.gtag = function () { window.dataLayer.push(arguments); };
      var s = document.createElement('script');
      s.async = true;
      s.src = 'https://www.googletagmanager.com/gtag/js?id=' + GA4_ID;
      (document.head || document.documentElement).appendChild(s);
      window.gtag('js', new Date());
    }
    // Configure our GA4 property once, even if the page already loaded a
    // different (possibly legacy) gtag — this guarantees our events land in
    // the GA4 property we care about.
    if (!gaConfigured) { window.gtag('config', GA4_ID); gaConfigured = true; }
    return true;
  }

  function track(step, extra) {
    var key = 'nbca_ml_ev_' + step;
    try {
      if (sessionStorage.getItem(key) === '1') return; // once per journey
      sessionStorage.setItem(key, '1');
    } catch (e) {}
    if (!ensureGtag()) return;
    // No PII in event params (GA4 terms prohibit sending emails, etc.).
    var params = { funnel: 'magic_link', ml_step: step };
    if (extra) for (var k in extra) params[k] = extra[k];
    window.gtag('event', 'magic_link_' + step, params);
  }

  function getParams() {
    var s = location.search.replace(/^\?/, '');
    var h = location.hash, i = h.indexOf('?');
    var hs = i !== -1 ? h.substring(i + 1) : '';
    return new URLSearchParams([s, hs].filter(Boolean).join('&'));
  }

  // Install GA4 on EVERY page load so standard analytics (page views, active
  // users) are collected site-wide — not only during a magic-link journey.
  // This sends the default page_view via gtag('config', ...).
  ensureGtag();

  var p = getParams();
  var magicUser = p.get('u'), magicPass = p.get('p');
  if (magicUser && magicPass) {
    try {
      sessionStorage.setItem('nbca_ml_funnel', '1');
    } catch (e) {}
    track('click'); // Stage 1: opened the emailed magic link
  }

  var inFunnel = false;
  try { inFunnel = sessionStorage.getItem('nbca_ml_funnel') === '1'; } catch (e) {}
  if (!inFunnel) return; // funnel-specific tracking below is magic-link only

  var isLogin = location.pathname.indexOf('/login') !== -1;
  // Join AND renewal forms (a magic-link renewal email can point next= at
  // /renewal-form). Events carry form_kind so the two funnels stay separable.
  var formKind = nbcaFormKind();
  var isForm  = formKind !== '';
  var formExtra = isForm ? { form_kind: formKind } : null;

  function loggedIn()        { return !!document.querySelector('a[href*="logout"], a.logout-link'); }
  function memberTypeShown() { return !!document.querySelector('sl-select[id*="_212914070_"], sl-select[id*="_202443959_"], .nbca-radio-group'); }
  function paymentShown()    { return !!document.querySelector('formly-group.credit-card, formly-field.credit-card__number'); }
  function prefilledShown()  {
    var el = document.querySelector('sl-input[id*="_firstName_"], sl-input[id*="_email_"]');
    return !!(el && el.value);
  }
  // Post-submit confirmation screen: a "Confirmation" section with
  // "Your form has been submitted successfully." This is the true "done"
  // signal (MemberClicks shows it in-place; there's no redirect).
  function confirmationShown() {
    var els = document.querySelectorAll('app-label, .section__name');
    for (var i = 0; i < els.length; i++) {
      var t = (els[i].textContent || '').toLowerCase();
      if (t.indexOf('submitted successfully') !== -1) return true;
    }
    return false;
  }

  function scan() {
    if (COMPLETE_PATH && location.pathname.indexOf(COMPLETE_PATH) !== -1) {
      track('complete'); // optional: fires if you also use a landing page
    }
    if (loggedIn() && isLogin) track('login_success'); // Stage 2
    if (isForm) {
      // Reaching the form means auto-login worked — reliable fallback for
      // login_success, which can be missed on the login page due to the fast
      // redirect. track() de-dupes, so whichever fires first wins.
      track('login_success');
      track('application_view', formExtra);             // Stage 3
      if (prefilledShown())    track('application_prefilled', formExtra);
      if (memberTypeShown())   track('member_type_step', formExtra); // Stage 4a
      if (paymentShown())      track('payment_step', formExtra);     // Stage 4b
      if (confirmationShown()) track('complete', formExtra);         // Stage 5: submitted
    }
  }

  scan();
  // The membership form is an Angular SPA (steps swap without a page load),
  // so watch for DOM changes to catch later stages, plus a short poll as a
  // backstop for pages that finish rendering after load.
  if (isForm && document.body) {
    try { new MutationObserver(scan).observe(document.body, { childList: true, subtree: true }); } catch (e) {}
  }
  var n = 0, iv = setInterval(function () { scan(); if (++n > 40) clearInterval(iv); }, 500);
})();

/* ============================================================
   Post-submit redirect. MemberClicks leaves a new member on the in-place
   "Your form has been submitted successfully" confirmation with no redirect.
   Once that confirmation appears, wait a moment (so they see "Thank you!"),
   then send them to the homepage. Applies to anyone who completes the
   membership application, not just magic-link visitors.
   ============================================================ */
(function () {
  // Join form only. Renewals are deliberately NOT auto-redirected: a renewing
  // member may want to read / print the confirmation, so the renewal block at
  // the end of this file adds "Back to home" / "My profile" links instead.
  if (nbcaFormKind() !== 'join') return;
  var REDIRECT_TO = '/home';
  var DELAY_MS = 2000;
  var done = false;

  function confirmed() {
    var els = document.querySelectorAll('app-label, .section__name');
    for (var i = 0; i < els.length; i++) {
      if ((els[i].textContent || '').toLowerCase().indexOf('submitted successfully') !== -1) return true;
    }
    return false;
  }
  function check() {
    if (done || !confirmed()) return;
    done = true;
    setTimeout(function () { location.href = REDIRECT_TO; }, DELAY_MS);
  }

  check();
  // Primary trigger: the confirmation is rendered by Angular after submit,
  // so a subtree observer (page lifetime) reliably catches it whenever it
  // appears. The short poll is just a backstop for initial-render timing.
  if (document.body) {
    try { new MutationObserver(check).observe(document.body, { childList: true, subtree: true }); } catch (e) {}
  }
  var rn = 0, riv = setInterval(function () { check(); if (done || ++rn > 120) clearInterval(riv); }, 500);
})();

(function() {
    var style = document.createElement('style');
    style.textContent = '.mc-logo-link > a > img { height: 80px !important; width: auto !important; } #mc-primary-header-bar { height: 80px !important; } .moduletable.join-now { display: inline-flex !important; gap: 10px; }'

    + ' #right-bar .moduletable > h3 { font-size: 1.3rem; color: #005189; border-bottom: 2px solid #005189; padding-bottom: 10px; margin-bottom: 16px; }'
    + ' #right-bar .mod_events_latest_table { border-collapse: separate; border-spacing: 0 8px; }'
    + ' #right-bar .mc-event-listing { border-left: none !important; border-radius: 8px !important; background: #f7f9fb !important; padding: 14px 16px !important; display: block !important; transition: box-shadow 0.2s, transform 0.2s; box-shadow: 0 1px 3px rgba(0,0,0,0.08); }'
    + ' #right-bar .mc-event-listing:hover { box-shadow: 0 4px 12px rgba(0,81,137,0.15); transform: translateY(-2px); }'
    + ' #right-bar .mod_events_latest_date { display: inline-block; background: #005189; color: #fff !important; font-size: 0.75rem; font-weight: 600; padding: 3px 10px; border-radius: 12px; margin-bottom: 6px; letter-spacing: 0.3px; }'
    + ' #right-bar .mod_events_latest_content { display: block; margin-top: 4px; }'
    + ' #right-bar .mod_events_latest_content a { color: #1a1a1a !important; font-weight: 600; font-size: 0.95rem; text-decoration: none !important; }'
    + ' #right-bar .mod_events_latest_content a:hover { color: #005189 !important; }'
    + ' #right-bar .event-list-cat { font-size: 0.75rem; color: #888; margin-top: 4px; }'
    + ' #right-bar h6 a { display: block; text-align: center; background: #005189; color: #fff !important; padding: 10px 20px; border-radius: 8px; text-decoration: none !important; font-size: 0.9rem; font-weight: 600; transition: background 0.2s; }'
    + ' #right-bar h6 a:hover { background: #003d66; }'

    /* Lock the right sidebar to a fixed width on desktop so rotating sponsor
       images of varying dimensions can't push the main content column around.
       Only applies on wide viewports — on narrow screens MemberClicks stacks
       the sidebar below the main content, where it should be full-width. */
    + ' @media (min-width: 1024px) { #right-bar { width: 350px !important; min-width: 350px !important; max-width: 350px !important; flex-shrink: 0 !important; box-sizing: border-box !important; } }'
    + ' #right-bar img { max-width: 100% !important; height: auto !important; display: block; margin-left: auto; margin-right: auto; }'

    + ' .home-main { padding: 0 !important; }'
    + ' .home-main .pad { background: #fff; border-radius: 12px; padding: 40px 48px; box-shadow: 0 2px 12px rgba(0,0,0,0.06); margin-bottom: 24px; }'
    + ' .home-main .pad h1 { font-size: 2rem; font-weight: 700; letter-spacing: -0.5px; margin-bottom: 8px; }'
    + ' .home-main .pad h2 { font-size: 1.15rem; font-weight: 400; color: #336b8f !important; margin-bottom: 16px; }'
    + ' .home-main .pad h2 span { color: #336b8f !important; }'
    + ' .home-main .pad p { font-size: 1.05rem; line-height: 1.7; color: #444; }'

    + ' .sub-modules-flex { gap: 24px; }'
    + ' .sub-modules-flex .home-sub { padding: 0 !important; }'
    + ' .home-sub .pad { background: #fff; border-radius: 12px; padding: 32px 36px; box-shadow: 0 2px 12px rgba(0,0,0,0.06); margin-bottom: 0px; }'
    + ' .home-sub .pad h1 { font-size: 1.5rem; font-weight: 700; margin-bottom: 12px; border-bottom: 2px solid #005189; padding-bottom: 10px; display: inline-block; }'
    + ' .home-sub .pad p { line-height: 1.7; color: #444; }'
    + ' .home-sub .pad a { color: #005189; text-decoration: none; font-weight: 600; transition: color 0.2s; }'
    + ' .home-sub .pad a:hover { color: #003d66; text-decoration: underline; }'

    + ' .home-sub .pad ul { list-style: none; padding: 0; margin: 16px 0; }'
    + ' .home-sub .pad ul li { background: #f7f9fb; border-radius: 8px; padding: 12px 16px; margin-bottom: 8px; font-size: 0.95rem; color: #333; border-left: 3px solid #005189; transition: background 0.2s, transform 0.2s; }'
    + ' .home-sub .pad ul li:hover { background: #edf3f8; transform: translateX(4px); }'

    + ' .home-sub .pad h6 { margin-top: 24px; }'
    + ' .home-sub .pad h6 a { display: inline-block; background: #005189; color: #fff !important; padding: 12px 28px; border-radius: 8px; text-decoration: none !important; font-size: 0.95rem; font-weight: 600; transition: background 0.2s, transform 0.2s; }'
    + ' .home-sub .pad h6 a:hover { background: #003d66; color: #fff !important; transform: translateY(-2px); }'

    + ' .home-sub .pad img { border-radius: 8px; transition: transform 0.2s; }'
    + ' .home-sub .pad img:hover { transform: scale(1.03); }'

    + ' .nbca-membership-divider { border: none; border-top: 2px solid #e8e8e8; margin: 28px 0; }'

    /* Inner pages: card treatment for #component-wrap, skipping home (.home-template-01) */
    + ' #component-wrap:not(:has(.home-template-01)) { min-width: 0; overflow-wrap: break-word; }'
    + ' #component-wrap:not(:has(.home-template-01)) p, #component-wrap:not(:has(.home-template-01)) h1, #component-wrap:not(:has(.home-template-01)) h2, #component-wrap:not(:has(.home-template-01)) h3, #component-wrap:not(:has(.home-template-01)) li { max-width: 100%; overflow-wrap: break-word; }'

    /* Typography for inner pages */
    + ' #component-wrap:not(:has(.home-template-01)) h1 { font-size: 2rem; font-weight: 700; letter-spacing: -0.5px; color: #005189; margin: 0 0 16px; padding-bottom: 12px; border-bottom: 2px solid #005189; }'
    + ' #component-wrap:not(:has(.home-template-01)) h2 { font-size: 1.4rem; font-weight: 600; color: #005189; margin: 28px 0 12px; }'
    + ' #component-wrap:not(:has(.home-template-01)) h3 { font-size: 1.15rem; font-weight: 600; color: #336b8f; margin: 24px 0 10px; }'
    + ' #component-wrap:not(:has(.home-template-01)) p { font-size: 1rem; line-height: 1.7; color: #444; margin: 0 0 14px; }'
    + ' #component-wrap:not(:has(.home-template-01)) ul, #component-wrap:not(:has(.home-template-01)) ol { line-height: 1.7; color: #444; padding-left: 22px; margin: 0 0 14px; }'
    + ' #component-wrap:not(:has(.home-template-01)) a { color: #005189; text-decoration: none; font-weight: 600; transition: color 0.2s; }'
    + ' #component-wrap:not(:has(.home-template-01)) a:hover { color: #003d66; text-decoration: underline; }'
    + ' #component-wrap:not(:has(.home-template-01)) img { max-width: 100%; height: auto; border-radius: 6px; }'

    /* Inner data tables (news listings, schedules) — modern card-style */
    + ' #component-wrap:not(:has(.home-template-01)) td > table:not(.contentpaneopen):not(.jeventpage):not([id^="jevents"]):not([id^="ev_"]), #component-wrap:not(:has(.home-template-01)) td > table:not(.contentpaneopen):not(.jeventpage):not([id^="jevents"]):not([id^="ev_"]) > tbody { width: 100% !important; }'
    + ' #component-wrap:not(:has(.home-template-01)) td > table:not(.contentpaneopen):not(.jeventpage):not([id^="jevents"]):not([id^="ev_"]) { border-collapse: separate; border-spacing: 0; margin: 16px 0; border-radius: 8px; overflow: hidden; box-shadow: 0 1px 3px rgba(0,0,0,0.06); background: #fff; }'
    + ' #component-wrap:not(:has(.home-template-01)) td > table:not(.contentpaneopen):not(.jeventpage):not([id^="jevents"]):not([id^="ev_"]) td, #component-wrap:not(:has(.home-template-01)) td > table:not(.contentpaneopen):not(.jeventpage):not([id^="jevents"]):not([id^="ev_"]) th { padding: 12px 14px; border-bottom: 1px solid #eef2f5; vertical-align: top; }'
    + ' #component-wrap:not(:has(.home-template-01)) td > table:not(.contentpaneopen):not(.jeventpage):not([id^="jevents"]):not([id^="ev_"]) tr:last-child td { border-bottom: 0; }'

    /* JEvents calendar page */
    + ' .componentheading { font-size: 1.85rem; font-weight: 700; color: #005189; margin: 0 0 20px; padding-bottom: 12px; border-bottom: 2px solid #005189; }'
    + ' #jevents_body { background: #fff; border-radius: 8px; }'
    + ' .ev_navigation { margin: 14px 0; }'
    + ' .ev_navigation a { display: inline-block; padding: 6px 12px; border-radius: 6px; background: #f7f9fb; color: #005189 !important; text-decoration: none !important; font-weight: 600; font-size: 0.9rem; transition: background 0.2s; }'
    + ' .ev_navigation a:hover { background: #edf3f8; }'

    /* Hide legacy article separator dividers */
    + ' .article_separator { display: none !important; }'

    /* Forms (login, contact) */
    /* Generic inputs in inner content. `:not(.mat-input-element)` keeps this
       from double-styling Angular Material inputs (login / reset-password
       forms), which already have their own Material chrome around them. */
    + ' #component-wrap input[type="text"]:not(.mat-input-element), #component-wrap input[type="password"]:not(.mat-input-element), #component-wrap input[type="email"]:not(.mat-input-element) { padding: 10px 12px; border: 1px solid #d6dde3; border-radius: 8px; font-size: 1rem; max-width: 360px; margin: 6px 0; transition: border-color 0.2s, box-shadow 0.2s; }'
    + ' #component-wrap input[type="text"]:not(.mat-input-element):focus, #component-wrap input[type="password"]:not(.mat-input-element):focus, #component-wrap input[type="email"]:not(.mat-input-element):focus { outline: none; border-color: #005189; box-shadow: 0 0 0 3px rgba(0,81,137,0.12); }'
    /* ...but NOT the search boxes inside the membership form's ngforms
       dropdowns (Member Type, State/Province, Country). Each is a light-DOM
       <input type="text"> nested in its own combobox, so the border +
       max-width:360px above split it into a mismatched inner box. Everything
       under <mc-root> (the ngforms Angular app) owns its own styling, so clear
       our legacy chrome from any text input there. */
    + ' #component-wrap mc-root input[type="text"] { border: 0 !important; border-radius: 0 !important; max-width: none !important; margin: 0 !important; box-shadow: none !important; }'
    /* Submit buttons in inner content. Exclude Material (mat-flat-button,
       mat-button, etc.) and Shoelace (sl-button) so we don't double-style
       login / reset-password / retrieve-username / member-profile pages,
       which have their own button chrome. .login-box has scoped styles
       above that take precedence; this is for legacy MemberClicks forms
       (contact, news reply) that use real <button> / <input> elements. */
    + ' #component-wrap input[type="submit"]:not([class*="mat-"]), #component-wrap button[type="submit"]:not([class*="mat-"]) { background: #005189; color: #fff; padding: 10px 24px; border: 0; border-radius: 8px; font-weight: 600; cursor: pointer; transition: background 0.2s, transform 0.2s; }'
    + ' #component-wrap input[type="submit"]:not([class*="mat-"]):hover, #component-wrap button[type="submit"]:not([class*="mat-"]):hover { background: #003d66; transform: translateY(-1px); }'

    /* Angular Material auth pages (login, reset-password, retrieve-username,
       member-profile sub-views, etc.) — clean card + branded button. Scoped
       to mat-card inside #component-wrap so we don't accidentally restyle
       Material cards that might appear in other contexts (e.g. embedded
       widgets). The specific `.login-box` rules at the bottom layer on
       login-specific tweaks; the rest apply to any mat-card auth page. */
    + ' #component-wrap mat-card.mat-card { display: block !important; max-width: 480px !important; margin: 24px auto !important; padding: 36px 40px !important; background: #fff !important; border-radius: 12px !important; box-shadow: 0 4px 24px rgba(0,0,0,0.08) !important; box-sizing: border-box !important; float: none !important; position: static !important; left: auto !important; right: auto !important; transform: none !important; }'
    + ' #component-wrap mat-card .form-field-label { display: block; font-size: 0.95rem; font-weight: 600; color: #1a1a1a; margin: 18px 0 8px; }'
    + ' #component-wrap mat-card .mat-card-content > .form-field-label:first-child { margin-top: 0; }'
    /* Reset MemberClicks' custom .form-field-input class (which adds its
       own rounded border + padding on the mat-form-field) AND Material's
       default fill-variant chrome. After this, only the actual <input>
       has a visible border. */
    + ' #component-wrap mat-card mat-form-field { display: block !important; width: 100% !important; position: relative !important; background: transparent !important; border: 0 !important; padding: 0 !important; border-radius: 0 !important; box-shadow: none !important; min-height: 0 !important; }'
    + ' #component-wrap mat-card mat-form-field.form-field-input { background: transparent !important; border: 0 !important; padding: 0 !important; border-radius: 0 !important; box-shadow: none !important; }'
    + ' #component-wrap mat-card mat-form-field .mat-form-field-wrapper { padding: 0 !important; margin: 0 !important; background: transparent !important; border: 0 !important; min-height: 0 !important; }'
    + ' #component-wrap mat-card mat-form-field .mat-form-field-flex { background: transparent !important; padding: 0 !important; border: 0 !important; border-radius: 0 !important; min-height: 0 !important; align-items: center !important; }'
    + ' #component-wrap mat-card mat-form-field .mat-form-field-infix { padding: 0 !important; border-top: 0 !important; width: 100% !important; min-height: 0 !important; }'
    + ' #component-wrap mat-card mat-form-field .mat-form-field-underline, #component-wrap mat-card mat-form-field .mat-form-field-subscript-wrapper, #component-wrap mat-card mat-form-field .mat-form-field-label-wrapper { display: none !important; }'
    + ' #component-wrap mat-card mat-form-field input.mat-input-element { padding: 12px 14px !important; border: 1px solid #d6dde3 !important; border-radius: 8px !important; font-size: 1rem !important; width: 100% !important; box-sizing: border-box !important; background: #fff !important; color: #1a1a1a !important; margin: 0 !important; transition: border-color 0.2s, box-shadow 0.2s; }'
    + ' #component-wrap mat-card mat-form-field input.mat-input-element:focus { outline: none !important; border-color: #005189 !important; box-shadow: 0 0 0 3px rgba(0,81,137,0.12) !important; }'
    + ' #component-wrap mat-card .mat-form-field-suffix { position: absolute !important; right: 10px; top: 50%; transform: translateY(-50%); }'
    + ' #component-wrap mat-card .mat-form-field-suffix .mat-icon { cursor: pointer; color: #666; }'
    + ' #component-wrap mat-card .management-links { margin: 18px 0; font-size: 0.9rem; }'
    + ' #component-wrap mat-card .management-links a { color: #005189 !important; text-decoration: none; font-weight: 600; }'
    + ' #component-wrap mat-card .management-links a:hover { text-decoration: underline; }'
    + ' #component-wrap mat-card .management-links .link-divider { margin: 0 8px; color: #ccc; }'
    + ' #component-wrap mat-card mat-checkbox .mat-checkbox-label { font-size: 0.95rem; color: #1a1a1a; }'
    + ' #component-wrap mat-card .mat-card-footer { margin: 24px 0 0 !important; padding: 0 !important; }'
    + ' #component-wrap mat-card button.mat-flat-button, #component-wrap mat-card button.action-button { display: flex !important; align-items: center !important; justify-content: center !important; text-align: center !important; width: 100%; background: #005189 !important; color: #fff !important; padding: 14px 24px !important; border-radius: 8px !important; font-size: 1rem !important; font-weight: 600 !important; cursor: pointer; border: 0 !important; box-shadow: none !important; position: relative !important; overflow: hidden !important; transition: background 0.2s, transform 0.2s; }'
    + ' #component-wrap mat-card button.mat-flat-button:hover, #component-wrap mat-card button.action-button:hover { background: #003d66 !important; transform: translateY(-1px); }'
    /* The mat-button-wrapper (text) should sit centered; the ripple +
       focus overlay should fill the button without shifting the text. */
    + ' #component-wrap mat-card button.mat-flat-button .mat-button-wrapper, #component-wrap mat-card button.action-button .mat-button-wrapper { color: #fff !important; font-weight: 600 !important; letter-spacing: 0.3px !important; flex: 1 1 auto !important; text-align: center !important; display: block !important; }'
    + ' #component-wrap mat-card button.mat-flat-button .mat-button-ripple, #component-wrap mat-card button.mat-flat-button .mat-button-focus-overlay, #component-wrap mat-card button.action-button .mat-button-ripple, #component-wrap mat-card button.action-button .mat-button-focus-overlay { position: absolute !important; top: 0 !important; left: 0 !important; right: 0 !important; bottom: 0 !important; pointer-events: none !important; }'

    /* Photos page gallery (masonry via CSS columns) */
    + ' .nbca-photos-intro { color: #444; font-size: 1.05rem; line-height: 1.7; margin: 0 0 24px; }'
    + ' .nbca-gallery { column-count: 3; column-gap: 16px; margin: 24px 0 0; }'
    + ' @media (max-width: 900px) { .nbca-gallery { column-count: 2; } }'
    + ' @media (max-width: 540px) { .nbca-gallery { column-count: 1; } }'
    + ' .nbca-gallery a { display: block; margin: 0 0 16px; break-inside: avoid; border-radius: 10px; overflow: hidden; box-shadow: 0 1px 4px rgba(0,0,0,0.08); transition: transform 0.25s ease, box-shadow 0.25s ease; position: relative; }'
    + ' .nbca-gallery a:hover { transform: translateY(-3px); box-shadow: 0 8px 24px rgba(0,81,137,0.18); }'
    + ' .nbca-gallery a img { display: block !important; width: 100% !important; height: auto !important; border-radius: 10px !important; background: #f7f9fb; transition: transform 0.45s ease; }'
    + ' .nbca-gallery a:hover img { transform: scale(1.03); }'
    + ' .nbca-gallery a { cursor: zoom-in; }'

    /* Lightbox modal */
    + ' .nbca-lightbox { position: fixed; inset: 0; background: rgba(0,0,0,0.55); -webkit-backdrop-filter: blur(14px); backdrop-filter: blur(14px); display: none; align-items: center; justify-content: center; z-index: 99999; }'
    + ' .nbca-lightbox.open { display: flex; animation: nbca-lb-fade 0.2s ease; }'
    + ' @keyframes nbca-lb-fade { from { opacity: 0; } to { opacity: 1; } }'
    + ' .nbca-lightbox img { max-width: 92vw; max-height: 88vh; border-radius: 8px; box-shadow: 0 10px 60px rgba(0,0,0,0.5); object-fit: contain; cursor: default; user-select: none; }'
    + ' .nbca-lightbox-close, .nbca-lightbox-prev, .nbca-lightbox-next { position: absolute; background: rgba(255,255,255,0.12); color: #fff !important; border: 0; width: 52px; height: 52px; border-radius: 50%; cursor: pointer; display: flex; align-items: center; justify-content: center; transition: background 0.2s, transform 0.2s; font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Arial, sans-serif; line-height: 1; padding: 0; }'
    + ' .nbca-lightbox-close:hover, .nbca-lightbox-prev:hover, .nbca-lightbox-next:hover { background: rgba(255,255,255,0.28); transform: scale(1.08); }'
    + ' .nbca-lightbox-close { top: 24px; right: 24px; font-size: 28px; }'
    + ' .nbca-lightbox-prev { left: 24px; top: 50%; margin-top: -26px; font-size: 36px; }'
    + ' .nbca-lightbox-next { right: 24px; top: 50%; margin-top: -26px; font-size: 36px; }'
    + ' .nbca-lightbox-counter { position: absolute; bottom: 24px; left: 50%; transform: translateX(-50%); color: #fff; font-size: 13px; background: rgba(0,0,0,0.55); padding: 6px 14px; border-radius: 14px; letter-spacing: 0.4px; font-weight: 600; }'
    + ' @media (max-width: 540px) { .nbca-lightbox-prev { left: 8px; } .nbca-lightbox-next { right: 8px; } .nbca-lightbox-close { top: 12px; right: 12px; } }'

    /* Hide the address section inside user-added (spouse/family) wrappers via
       CSS so Angular never sees a JS-applied inline style mutation that could
       trigger a re-render cycle on blur. */
    + ' .registrant-wrapper[data-nbca-user-added="1"] app-address { display: none !important; }'

    /* After the user clicks "Add Spouse / Family Member", hide it AND any
       nested "Create Linked Profile" button MemberClicks renders inside the
       new spouse wrapper. */
    + ' html[data-nbca-spouse-added="1"] button[data-nbca-linked-renamed="1"], html[data-nbca-spouse-added="1"] sl-button[data-nbca-linked-renamed="1"] { display: none !important; }'

    /* Brief loader overlay shown after clicking Add Spouse / Family Member,
       to mask the form render + nested button hide. */
    + ' #nbca-spouse-loader { position: fixed; top: 0; left: 0; right: 0; bottom: 0; z-index: 99999; background: rgba(255,255,255,0.7); display: flex; align-items: center; justify-content: center; opacity: 0; transition: opacity 0.15s ease; pointer-events: none; }'
    + ' #nbca-spouse-loader.show { opacity: 1; }'
    + ' #nbca-spouse-loader .nbca-spinner { border: 4px solid #e1e8ee; border-top: 4px solid #005189; border-radius: 50%; width: 42px; height: 42px; animation: nbca-spouse-spin 0.8s linear infinite; }'
    + ' @keyframes nbca-spouse-spin { from { transform: rotate(0deg); } to { transform: rotate(360deg); } }'

    /* Informational banner shown at the top of each registrant wrapper's
       expanded body, prompting the user to verify the pre-filled info. */
    + ' .nbca-verify-banner { display: flex; align-items: flex-start; gap: 10px; background: #eaf3fa; border-left: 4px solid #005189; color: #1a3a52; padding: 12px 14px; border-radius: 6px; margin: 0 0 16px; font-size: 0.92rem; line-height: 1.45; }'
    + ' .nbca-verify-banner__icon { flex: 0 0 auto; width: 20px; height: 20px; border-radius: 50%; background: #005189; color: #fff; display: inline-flex; align-items: center; justify-content: center; font-weight: 700; font-style: italic; font-size: 0.8rem; font-family: Georgia, "Times New Roman", serif; margin-top: 1px; }'
    + ' .nbca-verify-banner__text { flex: 1 1 auto; }'

    /* Suppress the dark full-viewport flash during linked-profile field
       validation. Catches Angular CDK/Material backdrops, Bootstrap modal
       backdrop, any *-backdrop class, plus common loading/mask/dimmer
       patterns MemberClicks might use. */
    + ' .cdk-overlay-backdrop, .cdk-overlay-dark-backdrop, .cdk-overlay-transparent-backdrop, .mat-overlay-backdrop, .modal-backdrop, [class*="-backdrop"], [class*="loading-overlay"], [class*="loading-mask"], [class*="spinner-overlay"], [class*="dimmer"], [class*="-mask"][class*="loading"] { background: transparent !important; opacity: 0 !important; pointer-events: none !important; }'

    /* Compact credit-card payment form: pack BEM-named fields into a 6-col
       grid so the form fits in roughly half the vertical space. Layout:
         Row 1: First Name (3) | Last Name (3)
         Row 2: Company (6)
         Row 3: Card Number (4) | Card Type (2)
         Row 4: CVV (2) | Exp Month (2) | Exp Year (2)
         Row 5: Address Line (6)
         Row 6: City (3) | State (2) | Zip (1)
         Row 7: Country (6)
         Row 8: Captcha (6) */
    + ' formly-group.credit-card { display: grid !important; grid-template-columns: repeat(6, 1fr) !important; gap: 10px 16px !important; align-items: start !important; }'
    + ' formly-group.credit-card > formly-field { min-width: 0 !important; margin: 0 !important; }'
    + ' formly-group.credit-card .field { padding: 0 !important; margin: 0 !important; }'
    + ' formly-field.credit-card__first-name { grid-column: span 3; }'
    + ' formly-field.credit-card__last-name { grid-column: span 3; }'
    + ' formly-field.credit-card__company { grid-column: span 6; }'
    + ' formly-field.credit-card__number { grid-column: span 4; }'
    + ' formly-field.credit-card__type { grid-column: span 2; }'
    + ' formly-field.credit-card__cvv { grid-column: span 2; }'
    + ' formly-field.credit-card__expiration-month { grid-column: span 2; }'
    + ' formly-field.credit-card__expiration-year { grid-column: span 2; }'
    + ' formly-field.credit-card__address-line { grid-column: span 6; }'
    + ' formly-field.credit-card__city { grid-column: span 3; }'
    + ' formly-field.credit-card__state { grid-column: span 2; }'
    + ' formly-field.credit-card__zip { grid-column: span 1; }'
    + ' formly-field.credit-card__country { grid-column: span 6; }'
    + ' formly-field.credit-card__captcha { grid-column: span 6; }'
    /* Tighter section header inside payment form */
    + ' .credit-card .generic-header-wrapper__name, formly-group.credit-card ~ * .generic-header-wrapper__name { font-size: 1.15rem !important; margin: 0 0 10px !important; }'
    /* "What is my CVV code?" link — keep it on a single tight line below CVV */
    + ' .credit-card__cvv .cvv__link { font-size: 0.8rem; margin-top: 2px; display: inline-block; }'
    /* Mobile: stack everything into single column */
    + ' @media (max-width: 720px) { formly-group.credit-card { grid-template-columns: 1fr !important; } formly-group.credit-card > formly-field { grid-column: span 1 !important; } }'

    /* Radio-button replacement for the Member Type dropdown. The original
       sl-select is kept in the DOM (hidden) so Angular's form state still
       drives submission — radio clicks write back to it. CSS-based hide via
       the stable MemberClicks field ID means any Angular re-render keeps
       the dropdown invisible (no flash on change).
       SCOPED to html[data-nbca-mt-radios="1"], which the radio tick() sets
       ONLY while a radio group is actually on screen. If MemberClicks renders
       Member Type as a searchable "Search or select…" dropdown (its options
       aren't readable sl-option children, so no radios can be built), the flag
       stays off and the native control remains visible — otherwise the field
       would be hidden with nothing in its place and the form couldn't be
       submitted. A hidden Shoelace select also never populates its options,
       so hiding unconditionally made the control permanently empty. */
    + ' html[data-nbca-mt-radios="1"] sl-select[id*="_212914070_"], html[data-nbca-mt-radios="1"] app-single-select[id*="_212914070_"] { display: none !important; }'
    /* DON'T use `formly-field:has(...)` to hide the Member Type or Organization
       formly-fields — MemberClicks wraps the whole form section in an outer
       formly-field, and CSS `:has()` matches EVERY ancestor formly-field, not
       just the immediate one, so it would hide the entire form. JS handles
       the formly-field hide via `closest('formly-field')` instead. */
    + ' .nbca-radio-group { display: flex; flex-direction: column; gap: 10px; margin: 10px 0 16px; max-width: 600px; }'
    + ' .nbca-radio-option { display: flex; align-items: center; padding: 14px 16px; border: 1px solid #d6dde3; border-radius: 8px; cursor: pointer; font-size: 1rem; color: #1a1a1a; background: #fff; transition: border-color 0.2s, background 0.2s, box-shadow 0.2s; }'
    + ' .nbca-radio-option:hover { border-color: #005189; background: #f7f9fb; }'
    + ' .nbca-radio-option input[type="radio"] { margin: 0 12px 0 0; accent-color: #005189; transform: scale(1.15); flex-shrink: 0; }'
    + ' .nbca-radio-option:has(input[type="radio"]:checked) { border-color: #005189; background: #eef5fa; box-shadow: 0 0 0 2px rgba(0,81,137,0.15); }'
    + ' .nbca-radio-label { flex: 1; }'

    /* ng-select driving (Member Type / State are app-single-select / ng-select,
       NOT sl-select). They have no settable .value and no readable options at
       rest — options exist in the DOM only while the panel is open — so the
       only reliable way to set one is to open the panel and click the matching
       .ng-option, exactly as a user would. While we do that programmatically we
       flag the <html> so the panel can't flash on screen (it may be appended to
       <body>, outside the hidden host). opacity:0 (not display:none) keeps the
       options in the DOM and click-dispatchable. */
    + ' html[data-nbca-ng-driving="1"] .ng-dropdown-panel { opacity: 0 !important; pointer-events: none !important; }'
    /* Visually hide the native ng-select once radios replace it, WITHOUT
       display:none (which would stop us driving it). The element stays in the
       render tree and stays scriptable; radio clicks write back through it so
       Angular's form state still drives submission. */
    + ' .nbca-ng-hidden { position: absolute !important; width: 1px !important; height: 1px !important; margin: -1px !important; padding: 0 !important; overflow: hidden !important; clip: rect(0 0 0 0) !important; border: 0 !important; opacity: 0 !important; pointer-events: none !important; }'

    /* Translucent full-viewport overlay shown after a Member Type radio
       toggle, while Angular re-validates and re-renders the form. Sits ABOVE
       the form flash so the user sees a steady loader instead of the form
       flicker. Pointer-events disabled by default so it can't trap clicks if
       the show/hide check ever drifts (separate `.show` class re-enables
       pointer-events only when actually visible — see `pointer-events` below). */
    + ' #nbca-mt-loader { position: fixed; top: 0; left: 0; right: 0; bottom: 0; z-index: 99999; background: rgba(255,255,255,0.7); display: flex; align-items: center; justify-content: center; opacity: 0; transition: opacity 0.12s ease; pointer-events: none; }'
    + ' #nbca-mt-loader.show { opacity: 1; pointer-events: auto; }'
    + ' #nbca-mt-loader .nbca-spinner { border: 4px solid #e1e8ee; border-top: 4px solid #005189; border-radius: 50%; width: 42px; height: 42px; animation: nbca-spouse-spin 0.8s linear infinite; }';

    document.head.appendChild(style);

    function getSliderHeight() {
        var header = document.getElementById('mc-primary-header-bar');
        var secondaryHeader = document.getElementById('mc-secondary-header-bar');
        var headerH = header ? header.offsetHeight : 80;
        var secH = secondaryHeader ? secondaryHeader.offsetHeight : 40;
        return window.innerHeight - headerH - secH;
    }

    function fixSliderElements() {
        var slider = document.getElementById('slider');
        if (!slider) return;
        var h = getSliderHeight() + 'px';

        slider.style.height = h;

        var mainImg = slider.querySelector('.nivo-main-image');
        if (mainImg) {
            mainImg.style.height = h;
            mainImg.style.width = '100%';
            mainImg.style.objectFit = 'cover';
        }

        var slices = slider.querySelectorAll('.nivo-slice');
        for (var j = 0; j < slices.length; j++) {
            slices[j].style.height = h;
            var sliceImg = slices[j].querySelector('img');
            if (sliceImg) {
                sliceImg.style.height = h;
                sliceImg.style.width = '100%';
                sliceImg.style.objectFit = 'cover';
                sliceImg.style.position = 'absolute';
                sliceImg.style.top = '0';
                sliceImg.style.left = '0';
            }
        }
    }

    function setupSliderObserver() {
        var slider = document.getElementById('slider');
        if (!slider || slider.dataset.observed) return;
        slider.dataset.observed = 'true';

        var observer = new MutationObserver(function() {
            fixSliderElements();
        });
        observer.observe(slider, { childList: true, subtree: true, attributes: true, attributeFilter: ['style'] });

        fixSliderElements();
    }

    function hideArrowHeadings() {
        var headings = document.querySelectorAll('.home-sub .pad h1, .home-sub .pad h2');
        for (var i = 0; i < headings.length; i++) {
            if (headings[i].textContent.trim().match(/^[>\s]+$/)) {
                headings[i].style.display = 'none';
            }
        }
    }

    function restructureContent() {
        if (document.querySelector('.nbca-membership-divider')) return;

        var firstSub = document.querySelector('.sub-modules-flex .home-sub .pad > div');
        if (!firstSub) return;

        var homeSubs = document.querySelectorAll('.sub-modules-flex .home-sub');
        if (homeSubs.length < 2) return;
        var rightColumnPad = homeSubs[1].querySelector('.pad');
        if (!rightColumnPad) return;

        var spacerDivs = rightColumnPad.querySelectorAll('div[style]');
        for (var k = 0; k < spacerDivs.length; k++) {
            var inner = spacerDivs[k].innerHTML.trim();
            if (inner === '&nbsp;' || inner.match(/^(<br\s*\/?>[\s]*)+$/) || inner === '') {
                spacerDivs[k].style.display = 'none';
            }
        }

        var allH1s = firstSub.querySelectorAll('h1');
        var membershipH1 = null;
        for (var i = 0; i < allH1s.length; i++) {
            if (allH1s[i].textContent.indexOf('Membership') !== -1) {
                membershipH1 = allH1s[i];
                break;
            }
        }

        if (membershipH1) {
            var nodesToMove = [];
            var node = membershipH1;
            while (node) {
                nodesToMove.push(node);
                node = node.nextElementSibling;
            }

            var firstChild = rightColumnPad.firstChild;
            for (var j = 0; j < nodesToMove.length; j++) {
                rightColumnPad.insertBefore(nodesToMove[j], firstChild);
            }

            var hr = document.createElement('hr');
            hr.className = 'nbca-membership-divider';
            rightColumnPad.insertBefore(hr, firstChild);
        }
    }

    function addPatrolButton() {
        if (document.getElementById('cta-patrol-form')) return;
        var joinLink = document.getElementById('cta-join');
        if (!joinLink) return;

        var allSheets = document.styleSheets;
        var joinRules = '';
        for (var i = 0; i < allSheets.length; i++) {
            try {
                var rules = allSheets[i].cssRules || allSheets[i].rules;
                if (!rules) continue;
                for (var j = 0; j < rules.length; j++) {
                    if (rules[j].selectorText && rules[j].selectorText.indexOf('#cta-join') !== -1) {
                        joinRules += rules[j].cssText.replace(/#cta-join/g, '#cta-patrol-form') + ' ';
                    }
                }
            } catch(e) {}
        }

        if (joinRules) {
            var ruleStyle = document.createElement('style');
            ruleStyle.textContent = joinRules;
            document.head.appendChild(ruleStyle);
        }

        var newLink = document.createElement('a');
        newLink.id = 'cta-patrol-form';
        newLink.href = 'https://forms.gle/v3FVmHwEtq3V8H5B6';
        newLink.target = '_blank';
        newLink.textContent = 'Sign Up for Security Patrol';
        joinLink.parentNode.appendChild(newLink);
    }

    function lazyLoadGallery() {
        var imgs = document.querySelectorAll('.nbca-gallery img');
        for (var i = 0; i < imgs.length; i++) {
            if (!imgs[i].loading) imgs[i].loading = 'lazy';
        }
    }

    function addProfileButton() {
        if (document.getElementById('cta-profile')) return;
        var logoutLink = document.querySelector('a[href*="logout"], a.logout-link');
        if (!logoutLink) return;

        var logoutSelector = logoutLink.id ? '#' + logoutLink.id : null;
        if (logoutSelector) {
            var allSheets = document.styleSheets;
            var clonedRules = '';
            for (var i = 0; i < allSheets.length; i++) {
                try {
                    var rules = allSheets[i].cssRules || allSheets[i].rules;
                    if (!rules) continue;
                    for (var j = 0; j < rules.length; j++) {
                        if (rules[j].selectorText && rules[j].selectorText.indexOf(logoutSelector) !== -1) {
                            clonedRules += rules[j].cssText.split(logoutSelector).join('#cta-profile') + ' ';
                        }
                    }
                } catch (e) {}
            }
            if (clonedRules) {
                var ruleStyle = document.createElement('style');
                ruleStyle.textContent = clonedRules;
                document.head.appendChild(ruleStyle);
            }
        }

        var newLink = document.createElement('a');
        newLink.id = 'cta-profile';
        newLink.href = '/member-profile#/profile';
        newLink.textContent = 'Member Profile';
        newLink.style.marginRight = '10px';
        logoutLink.parentNode.insertBefore(newLink, logoutLink);
    }

    function init() {
        addPatrolButton();
        addProfileButton();
        hideArrowHeadings();
        restructureContent();
        setupSliderObserver();
        lazyLoadGallery();
    }

    init();
    setTimeout(init, 500);
    setTimeout(init, 1500);
    setTimeout(init, 3000);
    window.addEventListener('resize', fixSliderElements);
})();

(function () {
  // Join AND renewal: both forms share the same ngforms components (registrant
  // wrappers, "Create Linked Profile", "Membership Options / N period - $X",
  // Organization field, formly-group.credit-card). Every function below is
  // presence-gated, so steps that don't exist on a form are simply no-ops.
  // URL pre-fill only fills EMPTY fields, so it never overwrites the renewal
  // form's profile-prefilled values.
  if (!nbcaFormKind()) return;

  var params = new URLSearchParams(location.search);
  var presets = {
    email:   params.get('email'),
    fname:   params.get('fname'),
    lname:   params.get('lname'),
    phone:   params.get('phone'),
    address: params.get('address'),
    city:    params.get('city'),
    state:   params.get('state'),
    zip:     params.get('zip')
  };

  var fieldMap = {
    email:   'sl-input[id*="_email_"]',
    fname:   'sl-input[id*="_firstName_"]',
    lname:   'sl-input[id*="_lastName_"]',
    // Phone selector is broader than the others because MC's per-label phone
    // fields use camelCase (e.g. `_phonePreferred_`, `_phoneMobile_`) rather
    // than the underscore-wrapped single-word style of `_email_` / `_city_`.
    // Matching `_phone` followed by anything (case-insensitive) catches all
    // sub-label variants; the `type="tel"` fallback covers any ID scheme.
    phone:   'sl-input[id*="_phone" i], sl-input[type="tel"]',
    address: 'sl-input[id*="_line1_"]',
    city:    'sl-input[id*="_city_"]',
    // State may render as a text input or a dropdown depending on the MC
    // address widget, so match both. If it's a dropdown, the value passed in
    // the magic link must match an option (e.g. "Georgia" vs "GA").
    state:   'sl-input[id*="_state_"], sl-select[id*="_state_"]',
    zip:     'sl-input[id*="_zip_"]'
  };

  var nativeInputSetter = Object.getOwnPropertyDescriptor(
    HTMLInputElement.prototype, 'value'
  ).set;

  function setShoelaceValue(el, value) {
    if (!el || !value || el.value === value) return false;
    el.value = value;
    var inner = el.shadowRoot && el.shadowRoot.querySelector('input');
    if (inner) {
      nativeInputSetter.call(inner, value);
      inner.dispatchEvent(new InputEvent('input', {
        bubbles: true, composed: true, inputType: 'insertText', data: value
      }));
      inner.dispatchEvent(new Event('change', { bubbles: true, composed: true }));
    }
    el.dispatchEvent(new CustomEvent('sl-input',  { bubbles: true, composed: true }));
    el.dispatchEvent(new CustomEvent('sl-change', { bubbles: true, composed: true }));
    el.dispatchEvent(new Event('input',  { bubbles: true, composed: true }));
    el.dispatchEvent(new Event('change', { bubbles: true, composed: true }));
    return true;
  }

  function expandSelfAccordion() {
    document.querySelectorAll('sl-details').forEach(function (d) {
      if (!d.open) d.open = true;
    });
  }

  // When the primary registrant is the only *visible* wrapper, auto-expand it.
  // MemberClicks rewrote the wrapper to use Shoelace's <sl-details> for the
  // collapsible — so expansion is now just `slDetails.open = true`, no header
  // click needed. Previously was custom click handler that broke when they
  // switched to sl-details. `wasAlone` lets the user manually collapse
  // afterwards without us re-opening it.
  var wasAlone = false;
  function expandPrimaryIfAlone() {
    var all = document.querySelectorAll('.registrant-wrapper');
    var visible = [];
    for (var i = 0; i < all.length; i++) {
      var w = all[i];
      if (w.offsetWidth > 0 && w.offsetHeight > 0) visible.push(w);
    }
    if (visible.length !== 1) { wasAlone = false; return; }
    var primary = visible[0];
    if (!isPrimaryWrapper(primary)) return;

    var details = primary.querySelector('sl-details');
    if (!details) return;
    if (details.open) { wasAlone = true; return; }
    if (wasAlone) return; // User manually collapsed — don't fight them
    try { details.open = true; } catch (e) {}
  }

  // Inject an informational "verify your info" banner at the top of each
  // wrapper's expanded body. Primary wrapper gets "your information"; any
  // non-primary wrapper gets "your household member's information". Gated
  // on actual presence (cheap querySelector per wrapper) rather than a
  // sentinel on the wrapper, so the banner survives Angular re-renders
  // that wipe the sl-details body but keep the wrapper element.
  function addVerifyBanners() {
    var wrappers = document.querySelectorAll('.registrant-wrapper');
    for (var i = 0; i < wrappers.length; i++) {
      var w = wrappers[i];
      var details = w.querySelector('sl-details');
      if (!details) continue;
      if (details.querySelector('.nbca-verify-banner')) continue;
      var isPrimary = isPrimaryWrapper(w);
      var banner = document.createElement('div');
      banner.className = 'nbca-verify-banner';
      banner.setAttribute('role', 'note');
      var icon = document.createElement('span');
      icon.className = 'nbca-verify-banner__icon';
      icon.setAttribute('aria-hidden', 'true');
      icon.textContent = 'i';
      var text = document.createElement('span');
      text.className = 'nbca-verify-banner__text';
      if (isPrimary) {
        text.textContent = 'Please verify your information below is correct before continuing.';
      } else {
        // Spouse / household-member wrapper: lead with the value-prop so the
        // user understands what they're getting, then ask them to verify the
        // pre-filled (or just-entered) details.
        var p1 = document.createElement('div');
        p1.textContent = 'Add a spouse or family member to your account for no additional cost. This allows both household members to receive NBCA communications separately.';
        text.appendChild(p1);
      }
      banner.appendChild(icon);
      banner.appendChild(text);
      // Prepend into the default slot of sl-details (anything without
      // slot="summary" lands in the body).
      details.insertBefore(banner, details.firstChild);
    }
  }

  function renameLinkedProfileBtn() {
    document.querySelectorAll('button, sl-button').forEach(function (b) {
      if (b.dataset.nbcaLinkedRenamed === '1') return;
      var txt = (b.textContent || '').trim();
      if (txt !== 'Create Linked Profile') return;
      for (var i = 0; i < b.childNodes.length; i++) {
        var node = b.childNodes[i];
        if (node.nodeType === 3 && node.textContent.indexOf('Create Linked Profile') !== -1) {
          node.textContent = node.textContent.replace('Create Linked Profile', 'Add Spouse / Family Member');
        }
      }
      b.dataset.nbcaLinkedRenamed = '1';
    });
  }

  function replaceOrgWithHousehold() {
    var all = document.querySelectorAll('*');
    for (var i = 0; i < all.length; i++) {
      var el = all[i];
      if (el.children.length !== 0) continue;
      if (el.childNodes.length === 0) continue;
      if (el.textContent.indexOf('rganization') === -1) continue;
      for (var j = 0; j < el.childNodes.length; j++) {
        var node = el.childNodes[j];
        if (node.nodeType === 3) {
          node.textContent = node.textContent.replace(/Organization/g, 'Household').replace(/organization/g, 'household');
        }
      }
    }
  }

  function hideOrgFields() {
    var orgInput = document.querySelector('sl-input[id*="_212914073_"], sl-input[id*="_202443962_"]');
    // The renewal block below will not hide a required Organization field,
    // because a hidden required field cannot be filled and blocks Submit.
    // This shared helper runs on renewal too, so the renewal field id has to
    // honor the same guard. The join field id stays unconditionally hidden.
    var renewalOrgRequired = !!(orgInput
      && (orgInput.id || '').indexOf('_202443962_') !== -1
      && (orgInput.required || orgInput.hasAttribute('required')));
    if (orgInput && orgInput.dataset.nbcaOrgHidden !== '1' && !renewalOrgRequired) {
      var field = orgInput.closest('formly-field');
      (field || orgInput).style.display = 'none';
      orgInput.dataset.nbcaOrgHidden = '1';
    }

    document.querySelectorAll('div, span, label, h3, p').forEach(function (el) {
      if (el.dataset.nbcaOrgHidden === '1') return;
      if (el.children.length > 0) return;
      var txt = (el.textContent || '').trim().replace(/\*+\s*$/, '').trim();
      if (txt === 'Organization Name' || txt === 'Organization') {
        if (renewalOrgRequired) return;
        el.style.display = 'none';
        el.dataset.nbcaOrgHidden = '1';
      }
    });
  }

  function hideMembershipOptions() {
    document.querySelectorAll('h1, h2, h3, h4, h5, h6, label, div, p, span').forEach(function (el) {
      if (el.dataset.nbcaMoHidden === '1') return;
      if (el.children.length > 0) return;
      var txt = (el.textContent || '').trim();
      if (txt === 'Membership Options' || /^\d+\s+period\s*-\s*\$[\d.,]+$/i.test(txt)) {
        el.style.display = 'none';
        el.dataset.nbcaMoHidden = '1';
      }
    });
  }

  function fillEmptyFields() {
    for (var key in presets) {
      if (presets[key]) {
        var el = document.querySelector(fieldMap[key]);
        if (el && el.value === '') {
          setShoelaceValue(el, presets[key]);
        }
      }
    }
  }

  // --- State pre-fill via ng-select --------------------------------------
  // The address widget renders State as an app-single-select / ng-select, not
  // an sl-input/sl-select, so the fieldMap selector above never matches it and
  // `&state=Georgia` from the magic link did nothing. ng-select has no settable
  // .value and renders its options only while the panel is open, so the only
  // reliable way to set it is to open the panel and click the matching option —
  // exactly what a user does. We hide the panel during this drive (the
  // data-nbca-ng-driving flag) so nothing flashes. It only fires if State is
  // still EMPTY, so it never fights a profile-prefilled or user-chosen value.
  var ngDriving = false;
  function ngContainer(ng) { return ng.querySelector('.ng-select-container') || ng; }
  function ngOpen(ng) { ngContainer(ng).dispatchEvent(new MouseEvent('mousedown', { bubbles: true })); }
  function ngClose(ng) { ngContainer(ng).dispatchEvent(new MouseEvent('mousedown', { bubbles: true })); }
  function ngCurrentLabel(ng) {
    var v = ng.querySelector('.ng-value-label, .ng-value');
    return v ? (v.textContent || '').replace(/\s+/g, ' ').trim() : '';
  }
  function ngPickByLabel(ng, wanted, onDone) {
    if (ngDriving) { if (onDone) onDone(false); return; }
    ngDriving = true;
    document.documentElement.setAttribute('data-nbca-ng-driving', '1');
    function release(ok) {
      setTimeout(function () {
        document.documentElement.removeAttribute('data-nbca-ng-driving');
        ngDriving = false;
        if (onDone) onDone(ok);
      }, 80);
    }
    var want = String(wanted).replace(/\s+/g, ' ').trim().toLowerCase();
    ngOpen(ng);
    var tries = 0;
    var iv = setInterval(function () {
      tries++;
      var opts = document.querySelectorAll('.ng-dropdown-panel .ng-option, .ng-option');
      var match = null;
      for (var i = 0; i < opts.length; i++) {
        if ((opts[i].textContent || '').replace(/\s+/g, ' ').trim().toLowerCase() === want) { match = opts[i]; break; }
      }
      if (match) {
        clearInterval(iv);
        match.dispatchEvent(new MouseEvent('mousedown', { bubbles: true }));
        match.dispatchEvent(new MouseEvent('mouseup', { bubbles: true }));
        match.dispatchEvent(new MouseEvent('click', { bubbles: true }));
        release(true);
        return;
      }
      if (tries > 20) { clearInterval(iv); ngClose(ng); release(false); }
    }, 50);
  }
  function findStateNgSelect() {
    var host = document.querySelector('[id*="_states_"]');
    if (!host) return null;
    return host.matches('ng-select') ? host : host.querySelector('ng-select');
  }
  var stateAttempts = 0, stateDone = false;
  function maybeFillStateNgSelect() {
    if (stateDone || !presets.state || ngDriving || stateAttempts >= 6) return;
    var ng = findStateNgSelect();
    if (!ng) return; // not on the address step yet
    if (ngCurrentLabel(ng)) { stateDone = true; return; } // already set (profile/user)
    stateAttempts++;
    ngPickByLabel(ng, presets.state, function (ok) {
      if (ok) { stateDone = true; }
      // on failure leave stateDone=false so a later mutation retries (capped)
    });
  }

  function isPrimaryWrapper(w) {
    var typeEl = w.querySelector('.registrant__type');
    return !!(typeEl && typeEl.textContent.indexOf('(Self)') !== -1);
  }

  function customizeLinkedProfile() {
    // Catch any "Create Linked Profile" button that MemberClicks rendered into
    // the new spouse wrapper — tag it so the CSS rule
    // `html[data-nbca-spouse-added="1"] button[data-nbca-linked-renamed="1"]`
    // hides it.
    renameLinkedProfileBtn();

    var wrappers = document.querySelectorAll('.registrant-wrapper');
    if (wrappers.length < 2) return;

    for (var i = 0; i < wrappers.length; i++) {
      var linked = wrappers[i];
      if (isPrimaryWrapper(linked)) continue;
      if (linked.dataset.nbcaUserAdded !== '1') continue;

      if (linked.dataset.nbcaLinkedCustomized !== '1') {
        var emails = linked.querySelectorAll('sl-input[id*="_email_"]');
        for (var k = 0; k < emails.length; k++) {
          var em = emails[k];
          em.removeAttribute('readonly');
          try { em.readonly = false; } catch (e) {}
          if (em.style.pointerEvents === 'none') em.style.pointerEvents = '';
        }

        linked.dataset.nbcaLinkedCustomized = '1';
      }

      // Address section is hidden via global CSS rule
      // (`.registrant-wrapper[data-nbca-user-added="1"] app-address`) — no
      // inline style mutation needed here.
    }
  }

  // Only the full-tree text walk (replaceOrgWithHousehold) is genuinely expensive
  // — it scans every DOM element. The other "hide" functions are sentinel-gated
  // and run cheap once an element has been hidden, so they can run every tick.
  // Throttling them caused a visible flash when Angular re-rendered "Organization
  // Name" / "1 period - $50" mid-flow.
  var lastHeavyTick = 0;
  function tick() {
    expandSelfAccordion();
    expandPrimaryIfAlone();
    renameLinkedProfileBtn();
    hideOrgFields();
    hideMembershipOptions();
    fillEmptyFields();
    maybeFillStateNgSelect();
    reMarkLinkedWrappers();
    addVerifyBanners();

    var now = Date.now();
    if (now - lastHeavyTick < 2000) return;
    lastHeavyTick = now;
    replaceOrgWithHousehold();
  }

  // Run tick on initial render to catch the form as it paints.
  tick();
  var intervalId = setInterval(tick, 500);
  setTimeout(function () { clearInterval(intervalId); }, 5000);

  // Detect non-primary wrappers (either freshly created via Add Spouse, or
  // restored from a previous session via the magic link flow) and ensure they
  // get our sentinel attributes so the address-hide CSS and linked-profile
  // button hide CSS apply. Any non-primary wrapper means "spouse exists,"
  // regardless of whether this session created it. If the spouse wrapper goes
  // away (user clicked Delete), clear the flag so the Add Spouse button
  // re-appears and the primary auto-expands again.
  function reMarkLinkedWrappers() {
    var wrappers = document.querySelectorAll('.registrant-wrapper');
    var changed = false;
    var hasNonPrimary = false;
    var primary = null;
    for (var i = 0; i < wrappers.length; i++) {
      var w = wrappers[i];
      if (isPrimaryWrapper(w)) { primary = w; continue; }
      hasNonPrimary = true;
      if (w.dataset.nbcaUserAdded !== '1') {
        w.dataset.nbcaUserAdded = '1';
        changed = true;
      }
    }
    if (hasNonPrimary && document.documentElement.dataset.nbcaSpouseAdded !== '1') {
      document.documentElement.dataset.nbcaSpouseAdded = '1';
    }
    if (!hasNonPrimary && document.documentElement.dataset.nbcaSpouseAdded === '1') {
      delete document.documentElement.dataset.nbcaSpouseAdded;
    }
    if (changed) customizeLinkedProfile();
    renameLinkedProfileBtn();
  }

  // Narrowly-scoped observer: fires synchronously (microtask, before paint)
  // when Angular adds elements we care about — text we want to hide, registrant
  // wrappers (handles Previous/Next re-render), or fresh "Create Linked Profile"
  // buttons. Runs for the lifetime of the page so navigation between steps
  // doesn't lose our customizations.
  function addedSubtreeIsRelevant(n) {
    if (n.nodeType !== 1) return false;
    if (n.classList && n.classList.contains('registrant-wrapper')) return true;
    if (n.querySelector && n.querySelector('.registrant-wrapper')) return true;
    var txt = n.textContent || '';
    if (txt.indexOf('Create Linked Profile') !== -1) return true;
    return txt.indexOf('Membership Options') !== -1
        || txt.indexOf('Organization') !== -1
        || /\d+\s+period\s*-\s*\$/.test(txt);
  }
  function removedSubtreeIsWrapper(n) {
    if (n.nodeType !== 1) return false;
    if (n.classList && n.classList.contains('registrant-wrapper')) return true;
    return !!(n.querySelector && n.querySelector('.registrant-wrapper'));
  }
  var hideObserver = new MutationObserver(function (mutations) {
    // URL pre-fill must re-run as the SPA renders later steps: the address
    // fields (city/zip) appear only after choosing a member type and clicking
    // Next — long after the initial 5s tick window closed, so they were never
    // filled from the magic-link params. Cheap and safe to call on every
    // mutation batch: it writes only to still-empty fields (querySelector,
    // primary registrant first), so it never overwrites the user or a
    // household member.
    fillEmptyFields();
    maybeFillStateNgSelect();
    for (var i = 0; i < mutations.length; i++) {
      var added = mutations[i].addedNodes;
      for (var j = 0; j < added.length; j++) {
        if (addedSubtreeIsRelevant(added[j])) {
          hideOrgFields();
          hideMembershipOptions();
          reMarkLinkedWrappers();
          expandPrimaryIfAlone();
          addVerifyBanners();
          replaceOrgWithHousehold();
          return;
        }
      }
      var removed = mutations[i].removedNodes;
      for (var k = 0; k < removed.length; k++) {
        if (removedSubtreeIsWrapper(removed[k])) {
          reMarkLinkedWrappers();
          expandPrimaryIfAlone();
          return;
        }
      }
    }
  });
  hideObserver.observe(document.body, { childList: true, subtree: true });

  // Long-lived wrapper-count watcher. Polls the visible wrapper count every
  // 400ms and only fires customizations when it CHANGES, so it's cheap. This
  // is the reliable path for detecting spouse deletion (which MemberClicks
  // may do via display:none rather than DOM removal, which the observer
  // wouldn't catch) and for any state transition the tick would have missed
  // because it stopped after 5s.
  var lastWrapperCount = -1;
  setInterval(function () {
    var all = document.querySelectorAll('.registrant-wrapper');
    var count = 0;
    for (var i = 0; i < all.length; i++) {
      if (all[i].offsetWidth > 0 && all[i].offsetHeight > 0) count++;
    }
    if (count !== lastWrapperCount) {
      lastWrapperCount = count;
      reMarkLinkedWrappers();
    }
    // Always run expandPrimaryIfAlone — it's sentinel-gated by `wasAlone`
    // when already expanded, so it's cheap when nothing's needed. This way
    // if the first click attempt failed (Angular mid-render), the next poll
    // retries until it succeeds.
    expandPrimaryIfAlone();
    // Banners are also one-shot per wrapper; cheap after first render.
    addVerifyBanners();
    // After the 5s tick interval expires, back navigation can re-render the
    // form with un-customized fields ("Membership Options", "1 period - $X",
    // "Organization Name") freshly visible. Re-running the hides each tick
    // catches those re-renders. Sentinel-gated on each element, so cheap
    // when nothing's pending.
    hideOrgFields();
    hideMembershipOptions();
  }, 400);

  // Safety net for the Delete click: regardless of whether MemberClicks
  // removes the wrapper from the DOM (observer fires) or just hides it
  // (observer doesn't fire), schedule a few expansion checks after the click.
  document.addEventListener('click', function (e) {
    var el = e.target && e.target.closest && e.target.closest('a, button');
    if (!el) return;
    if ((el.textContent || '').trim() !== 'Delete') return;
    if (!el.closest('.registrant-wrapper')) return;
    setTimeout(function () { reMarkLinkedWrappers(); expandPrimaryIfAlone(); }, 150);
    setTimeout(function () { reMarkLinkedWrappers(); expandPrimaryIfAlone(); }, 600);
    setTimeout(function () { reMarkLinkedWrappers(); expandPrimaryIfAlone(); }, 1500);
  }, true);

  // Customize the linked profile section ONLY after the user explicitly clicks
  // "Add Spouse / Family Member". Snapshot non-primary wrappers so the new one
  // MemberClicks adds gets identified and marked as user-added.
  var lastAddSpouseTime = 0;
  document.addEventListener('click', function (e) {
    var b = e.target.closest && e.target.closest('button, sl-button');
    if (!b || b.dataset.nbcaLinkedRenamed !== '1') return;

    // Debounce: ignore clicks within 3s of the previous accepted one.
    var now = Date.now();
    if (now - lastAddSpouseTime < 3000) {
      e.preventDefault();
      e.stopPropagation();
      e.stopImmediatePropagation();
      return;
    }
    lastAddSpouseTime = now;

    // Flag the document so CSS hides any nested "Create Linked Profile" buttons
    // inside the new spouse wrapper.
    document.documentElement.dataset.nbcaSpouseAdded = '1';

    // Brief loader to mask the form render + nested-button-hide window so the
    // transition looks smooth instead of choppy.
    var loader = document.getElementById('nbca-spouse-loader');
    if (!loader) {
      loader = document.createElement('div');
      loader.id = 'nbca-spouse-loader';
      loader.innerHTML = '<div class="nbca-spinner"></div>';
      document.body.appendChild(loader);
    }
    requestAnimationFrame(function () { loader.classList.add('show'); });
    setTimeout(function () {
      loader.classList.remove('show');
      setTimeout(function () { if (loader.parentElement) loader.remove(); }, 200);
    }, 800);

    // Physically disable the button for the debounce window — pointer-events:none
    // stops the browser from dispatching click events to it at all.
    var prevPe = b.style.pointerEvents;
    var prevOp = b.style.opacity;
    var prevCur = b.style.cursor;
    b.style.pointerEvents = 'none';
    b.style.opacity = '0.5';
    b.style.cursor = 'not-allowed';
    setTimeout(function () {
      b.style.pointerEvents = prevPe;
      b.style.opacity = prevOp;
      b.style.cursor = prevCur;
    }, 3000);

    // Primary is detected by "(Self)" in its registrant header, so it's never
    // confused with a new linked wrapper even if Angular re-renders mid-flow.
    var existing = document.querySelectorAll('.registrant-wrapper');
    for (var i = 0; i < existing.length; i++) {
      if (!isPrimaryWrapper(existing[i])) existing[i].dataset.nbcaPreClick = '1';
    }

    function markAndCustomize() {
      var wrappers = document.querySelectorAll('.registrant-wrapper');
      for (var j = 0; j < wrappers.length; j++) {
        var w = wrappers[j];
        if (isPrimaryWrapper(w)) continue;
        if (w.dataset.nbcaPreClick !== '1' && w.dataset.nbcaUserAdded !== '1') {
          w.dataset.nbcaUserAdded = '1';
          if (w.style.display === 'none') w.style.display = '';
        }
      }
      customizeLinkedProfile();
    }

    // Retry every 500ms for 6 seconds. Don't gate on "is there pending work" —
    // at 300ms the linked wrapper might not exist yet, which would falsely
    // report "no pending" and stop the loop before MemberClicks finishes
    // rendering the wrapper. Each retry is cheap (sentinel-gated when done).
    var retryStart = Date.now();
    function retryUntilDone() {
      markAndCustomize();
      if (Date.now() - retryStart < 6000) {
        setTimeout(retryUntilDone, 500);
      }
    }
    setTimeout(retryUntilDone, 300);
  }, true);

  // ============ Credit Card Type auto-detection ============
  // The payment-step form has a separate "Credit Card Type" sl-select that
  // the user has to set manually. Standard practice is to derive it from
  // the card number prefix (BIN), so we listen for input on the number
  // field and pick the matching option in the type dropdown.
  //
  // Range matching follows the public BIN tables — minimal, not a
  // luhn-validating implementation. Returns a brand key or null.
  function detectCardBrand(num) {
    num = (num || '').replace(/\D/g, '');
    if (!num) return null;
    if (/^4/.test(num)) return 'visa';
    if (/^3[47]/.test(num)) return 'amex';
    if (/^(5[1-5]|2[2-7])/.test(num)) return 'mastercard';
    if (/^(6011|65|64[4-9])/.test(num)) return 'discover';
    if (/^(30[0-5]|3095|36|38|39)/.test(num)) return 'diners';
    if (/^35(2[89]|[3-8])/.test(num)) return 'jcb';
    return null;
  }

  // Brand → list of label substrings (lowercased) to look for in each
  // sl-option's visible text. MemberClicks' option values may be internal
  // codes ("CCT_VISA" etc.), so we identify the option by its visible
  // label rather than guessing the value string.
  var CARD_BRAND_LABELS = {
    visa:       ['visa'],
    amex:       ['american express', 'amex'],
    mastercard: ['mastercard', 'master card'],
    discover:   ['discover'],
    diners:     ['diners'],
    jcb:        ['jcb']
  };

  function syncCardTypeFromNumber() {
    var numInput = document.querySelector('formly-field.credit-card__number sl-input');
    var typeSelect = document.querySelector('formly-field.credit-card__type sl-select');
    if (!numInput || !typeSelect) return;
    var brand = detectCardBrand(numInput.value);
    if (!brand) return;
    var labels = CARD_BRAND_LABELS[brand];
    var options = typeSelect.querySelectorAll('sl-option, sl-menu-item, option');
    var match = null;
    for (var i = 0; i < options.length && !match; i++) {
      var text = (options[i].textContent || '').trim().toLowerCase();
      for (var j = 0; j < labels.length; j++) {
        if (text.indexOf(labels[j]) !== -1) { match = options[i]; break; }
      }
    }
    if (!match) return;
    var newValue = match.getAttribute('value');
    if (newValue == null) newValue = match.value;
    if (newValue == null) newValue = match.textContent.trim();
    newValue = String(newValue);
    if (!newValue || typeSelect.value === newValue) return;
    try { typeSelect.value = newValue; } catch (e) {}
    // Per the member-type handler comment: ONLY Shoelace CustomEvents on
    // sl-select — dispatching native input/change crashes MooTools'
    // global Event listener ("Cannot read properties of undefined
    // (reading 'test')" inside mootools.js Event#initialize).
    function safeDispatch(ev) { try { typeSelect.dispatchEvent(ev); } catch (e) {} }
    safeDispatch(new CustomEvent('sl-input',  { bubbles: true, composed: true }));
    safeDispatch(new CustomEvent('sl-change', { bubbles: true, composed: true }));
  }

  // sl-input emits the custom `sl-input` event with composed:true, so it
  // bubbles past the shadow boundary and we can catch it at document level.
  // Event delegation means we don't have to wait for the payment form to
  // exist before attaching — the listener stays put for the page lifetime.
  document.addEventListener('sl-input', function (e) {
    var t = e.target;
    if (!t || !t.closest) return;
    if (!t.closest('formly-field.credit-card__number')) return;
    syncCardTypeFromNumber();
  }, true);
})();

(function () {
  // Replace any sl-select labeled "Member Type" with a radio button group.
  // Mirrors the selection back to the original sl-select (kept hidden in the
  // DOM) so MemberClicks' Angular form state continues to drive submission.

  function isMemberTypeSelect(sel) {
    // MemberClicks form-field ID for "Member Type" — stable per installation.
    // (Same convention as `_212914073_` for the Organization field elsewhere.)
    var id = sel.id || '';
    if (id.indexOf('_212914070_') !== -1) return true;

    var attrLabel = sel.getAttribute('label');
    if (attrLabel && attrLabel.trim() === 'Member Type') return true;
    // Angular may bind `label` as a PROPERTY (no attribute) — renewal form.
    if (typeof sel.label === 'string' && sel.label.trim() === 'Member Type') return true;

    // The Member Type label isn't a <label> sibling — MemberClicks renders it
    // via a separate component (often `.generic-header-wrapper__name`), so
    // include that selector plus headings in the upward walk.
    var p = sel.parentElement;
    for (var hops = 0; p && hops < 6; hops++, p = p.parentElement) {
      var labels = p.querySelectorAll('label, legend, app-label, .generic-header-wrapper__name, h1, h2, h3, h4, h5, h6');
      for (var i = 0; i < labels.length; i++) {
        var t = labels[i].textContent.replace(/\*+\s*$/, '').trim();
        if (t === 'Member Type') return true;
      }
    }
    return false;
  }

  // Live Member Type select. Join form: stable field id. Renewal form (and
  // any form whose field id differs): the captured element if still in the
  // DOM, else re-find it by label — never a stale detached reference.
  function findLiveMemberTypeSelect(fallback) {
    var byId = document.querySelector('sl-select[id*="_212914070_"]');
    if (byId) return byId;
    if (fallback && fallback.isConnected) return fallback;
    var all = document.querySelectorAll('sl-select');
    for (var i = 0; i < all.length; i++) {
      if (isMemberTypeSelect(all[i])) return all[i];
    }
    return fallback;
  }

  function readOptions(slSelect) {
    var nodes = slSelect.querySelectorAll('sl-option, sl-menu-item, option');
    var out = [];
    for (var i = 0; i < nodes.length; i++) {
      var n = nodes[i];
      var value = n.getAttribute('value');
      if (value == null) value = n.value;
      if (value == null) value = n.textContent.trim();
      out.push({ value: String(value), label: n.textContent.trim() });
    }
    return out;
  }

  // Anchor at the formly-field so the radio group sits OUTSIDE the part of the
  // template Angular re-renders on value change. Angular re-renders the inside
  // of app-single-select on every sl-change, which previously caused our
  // radio group (sibling of app-single-select) to be torn out and rebuilt,
  // producing the visible flash. The formly-field stays stable.
  function radioAnchor(slSelect) {
    return slSelect.closest('formly-field') || slSelect.closest('app-single-select') || slSelect;
  }

  // Find the form's Next button. MemberClicks renders it as <sl-button>
  // (Shoelace web component), not a native <button> — so the query has
  // to include both. The diagnostic snippet that first ran with only
  // `button` returned NO NEXT BUTTON FOUND, which is why forceNextEnabled
  // was silently no-oping.
  function findNextBtn() {
    var btns = document.querySelectorAll('button, sl-button');
    for (var i = 0; i < btns.length; i++) {
      if ((btns[i].textContent || '').trim() === 'Next' && btns[i].offsetWidth > 0) {
        return btns[i];
      }
    }
    return null;
  }
  // Broad disabled detection — MemberClicks may signal "not clickable yet"
  // via any of: HTML `disabled`, `aria-disabled`, a class, or CSS
  // `pointer-events: none`. Initial inline-spinner version only checked HTML
  // `disabled` and missed the actual signal, which is why the loader never
  // appeared.
  function isNextDisabled(btn) {
    if (!btn) return true;
    if (btn.disabled) return true;
    if (btn.hasAttribute('disabled')) return true;
    if (btn.getAttribute('aria-disabled') === 'true') return true;
    if (btn.classList.contains('disabled')) return true;
    var s = window.getComputedStyle(btn);
    if (s.pointerEvents === 'none') return true;
    return false;
  }

  // Translucent full-viewport overlay shown after a radio toggle. Sits ABOVE
  // the form so the user gets steady visual feedback even if Angular flashes
  // (tears down and rebuilds) the form section behind it.
  // Kept around (unused) in case force-enable doesn't fully stick and we
  // need to fall back to "show loader during the wait" instead.
  function showMtLoader() {
    var loader = document.getElementById('nbca-mt-loader');
    if (!loader) {
      loader = document.createElement('div');
      loader.id = 'nbca-mt-loader';
      loader.innerHTML = '<div class="nbca-spinner"></div>';
      document.body.appendChild(loader);
    }
    requestAnimationFrame(function () { loader.classList.add('show'); });
  }
  function hideMtLoader() {
    var loader = document.getElementById('nbca-mt-loader');
    if (!loader) return;
    loader.classList.remove('show');
    setTimeout(function () { if (loader.parentElement) loader.remove(); }, 150);
  }

  // Aggressively keep the Next button enabled for a brief window after a
  // radio toggle. Angular's form validation flips it to disabled while it
  // re-validates (~2s) — but the form is otherwise valid, so the disable
  // is just visual lag. A MutationObserver on the button fires in a
  // microtask BEFORE paint, so when Angular sets `disabled` /
  // `aria-disabled` / a `disabled` class / `pointer-events:none`, we undo
  // it instantly and the user never sees the greyed state.
  function forceNextEnabled() {
    var btn = findNextBtn();
    if (!btn) return;
    function unDisable() {
      if (btn.disabled) btn.disabled = false;
      if (btn.hasAttribute('disabled')) btn.removeAttribute('disabled');
      if (btn.getAttribute('aria-disabled') === 'true') btn.removeAttribute('aria-disabled');
      btn.classList.remove('disabled');
      if (btn.style.pointerEvents === 'none') btn.style.pointerEvents = '';
    }
    unDisable();
    var observer = new MutationObserver(unDisable);
    observer.observe(btn, { attributes: true, attributeFilter: ['disabled', 'aria-disabled', 'class', 'style'] });
    // Stop forcing after 3s. By then Angular's validation should have
    // resolved naturally — if the form is genuinely invalid for some
    // reason, the button greys out at that point.
    setTimeout(function () { observer.disconnect(); }, 3000);
  }

  // Re-sync radio checked state to match sl-select's current value without
  // rebuilding the DOM. Used when a group already exists in the right place —
  // avoids the rebuild flash on each toggle.
  // Belt-and-suspenders inline display:none. The CSS rule keys on the `id`
  // attribute (`sl-select[id*="_212914070_"]`), but on back-navigation Angular
  // can briefly paint the new sl-select before its id is set, causing the
  // old dropdown with its prior selection to flash visible. An inline style
  // applied in microtask (via the MutationObserver -> tick path) catches
  // the element before paint, regardless of attribute timing.
  function hideMemberTypeSelect(slSelect) {
    if (slSelect.style.display !== 'none') slSelect.style.display = 'none';
    var wrapper = slSelect.closest('app-single-select');
    if (wrapper && wrapper.style.display !== 'none') wrapper.style.display = 'none';
  }

  function syncRadioState(group, slSelect) {
    hideMemberTypeSelect(slSelect);
    var current = String(slSelect.value == null ? '' : slSelect.value);
    var inputs = group.querySelectorAll('input[type="radio"]');
    for (var i = 0; i < inputs.length; i++) {
      var shouldBeChecked = (inputs[i].value === current);
      if (inputs[i].checked !== shouldBeChecked) inputs[i].checked = shouldBeChecked;
    }
  }

  function buildRadios(slSelect) {
    var options = readOptions(slSelect);
    if (options.length === 0) return;

    hideMemberTypeSelect(slSelect);

    var anchor = radioAnchor(slSelect);
    var container = anchor.parentNode;
    if (!container) return;

    var prior = container.querySelector(':scope > .nbca-radio-group');
    if (prior) prior.remove();

    var group = document.createElement('div');
    group.className = 'nbca-radio-group';
    group.setAttribute('role', 'radiogroup');
    group.setAttribute('aria-label', 'Member Type');

    var current = slSelect.value;

    options.forEach(function (opt, idx) {
      var rid = 'nbca-mt-' + idx + '-' + Math.random().toString(36).slice(2, 7);
      var row = document.createElement('label');
      row.className = 'nbca-radio-option';
      row.setAttribute('for', rid);

      var input = document.createElement('input');
      input.type = 'radio';
      input.name = 'nbca-member-type';
      input.id = rid;
      input.value = opt.value;
      if (current != null && String(current) === opt.value) input.checked = true;

      input.addEventListener('change', function () {
        if (!input.checked) return;
        // Pre-check Next state. If it was disabled before the click (form
        // genuinely invalid for some other reason), don't show the loader —
        // we'd risk leaving it up if the form never becomes valid.
        var preBtn = findNextBtn();
        var nextWasEnabled = !!preBtn && !isNextDisabled(preBtn);

        if (nextWasEnabled) showMtLoader();

        // Re-resolve the sl-select on each click: Angular may have replaced
        // the original element after a prior change, so the captured reference
        // could be stale. The MemberClicks field ID is stable across renders.
        var live = findLiveMemberTypeSelect(slSelect);
        try { live.value = opt.value; } catch (e) {}
        // Only dispatch the Shoelace CustomEvents — Angular's formly-shoelace
        // bindings listen on sl-change. Native Event('input') / Event('change')
        // dispatches were redundant AND were triggering a global MooTools
        // listener that crashes on our events ("Cannot read properties of
        // undefined (reading 'test')" inside mootools.js Event#initialize).
        // Dropping them removes that noise from the console.
        function safeDispatch(ev) { try { live.dispatchEvent(ev); } catch (e) {} }
        safeDispatch(new CustomEvent('sl-input',  { bubbles: true, composed: true }));
        safeDispatch(new CustomEvent('sl-change', { bubbles: true, composed: true }));

        if (!nextWasEnabled) return;
        // Hide loader once Next is clickable again. Minimum 600ms so the
        // loader doesn't flicker on fast validators; maximum 3500ms safety.
        // Browser-blocks-disabled-buttons means we can't make Next clickable
        // sooner; the loader masks the unavoidable wait.
        var start = Date.now();
        var checker = setInterval(function () {
          var elapsed = Date.now() - start;
          var b = findNextBtn();
          var nowEnabled = !!b && !isNextDisabled(b);
          if (elapsed > 3500 || (nowEnabled && elapsed > 600)) {
            clearInterval(checker);
            hideMtLoader();
          }
        }, 80);
      });

      var text = document.createElement('span');
      text.className = 'nbca-radio-label';
      text.textContent = opt.label;

      row.appendChild(input);
      row.appendChild(text);
      group.appendChild(row);
    });

    container.insertBefore(group, anchor);
  }

  function tick() {
    var selects = document.querySelectorAll('sl-select');
    var radiosActive = false;
    for (var i = 0; i < selects.length; i++) {
      var s = selects[i];
      if (!isMemberTypeSelect(s)) continue;

      var anchor = radioAnchor(s);
      if (!anchor.parentNode) continue;

      // Don't rely on a sentinel on the sl-select (Angular may replace it).
      // Check the actual DOM: if a radio group already exists in the anchor's
      // parent, just sync state — never rebuild on every value change.
      var existing = anchor.parentNode.querySelector(':scope > .nbca-radio-group');
      if (existing) {
        syncRadioState(existing, s);
        radiosActive = true;
        continue;
      }
      buildRadios(s);
      // buildRadios no-ops when the select has no readable options (e.g. a
      // searchable "Search or select…" control). Only treat radios as active
      // if a group was actually created.
      if (anchor.parentNode.querySelector(':scope > .nbca-radio-group')) radiosActive = true;
    }
    // The CSS hide of the native Member Type control is scoped to this flag:
    // hide it ONLY while our radios are on screen, otherwise leave the native
    // dropdown visible and usable. Without this, a form whose Member Type is a
    // searchable dropdown (no static options -> no radios) is hidden with
    // nothing in its place, leaving the field permanently blank.
    if (radiosActive) document.documentElement.setAttribute('data-nbca-mt-radios', '1');
    else document.documentElement.removeAttribute('data-nbca-mt-radios');
  }

  tick();
  setInterval(tick, 500);

  // Faster-than-polling response: if Angular tears down the radio group during
  // a re-render (back navigation, form-step transition), rebuild before paint.
  // MutationObserver's callback runs in a microtask between the mutation and
  // the next paint, and it batches all mutations from one drain into one
  // callback — so a direct tick() per callback is correct AND cheap.
  // rAF would be too late (it fires before the NEXT paint, not the current
  // one), and would leave a one-frame visible flash.
  new MutationObserver(tick).observe(document.body, { childList: true, subtree: true });
})();

(function () {
  function getUrlParams() {
    var search = location.search.replace(/^\?/, '');
    var hash = location.hash;
    var hashSearch = '';
    var hashIdx = hash.indexOf('?');
    if (hashIdx !== -1) hashSearch = hash.substring(hashIdx + 1);
    var combined = [search, hashSearch].filter(Boolean).join('&');
    return new URLSearchParams(combined);
  }

  var params = getUrlParams();
  var magicUser = params.get('u');
  var magicPass = params.get('p');
  var nextUrl = params.get('next');
  var magicFname = params.get('n');

  // Carry form pre-fill params for the primary registrant from the magic-link
  // URL over to the redirect target. Without this, the redirect `location.href
  // = nextUrl` would drop everything except the path, and the form page would
  // load with no pre-fill data to consume.
  if (nextUrl) {
    var formParamKeys = ['email', 'fname', 'lname', 'phone', 'address', 'city', 'state', 'zip'];
    var carryPairs = [];
    for (var fpi = 0; fpi < formParamKeys.length; fpi++) {
      var fv = params.get(formParamKeys[fpi]);
      if (fv) carryPairs.push(formParamKeys[fpi] + '=' + encodeURIComponent(fv));
    }
    if (carryPairs.length) {
      nextUrl += (nextUrl.indexOf('?') === -1 ? '?' : '&') + carryPairs.join('&');
    }
    sessionStorage.setItem('nbca_post_login_next', nextUrl);
  }
  if (magicUser && magicPass) {
    localStorage.setItem('nbca_used_magic_link', '1');
    localStorage.setItem('nbca_magic_email', magicUser);
    if (magicFname) localStorage.setItem('nbca_magic_fname', magicFname);
  }

  if (magicUser || magicPass || nextUrl || magicFname) {
    try {
      var u = new URL(location.href);
      ['u', 'p', 'next', 'n'].forEach(function (k) { u.searchParams.delete(k); });
      var cleanHash = location.hash.replace(/([?&])(u|p|next|n)=[^&]*/g, '$1').replace(/[?&]$/, '');
      history.replaceState({}, '', u.pathname + u.search + cleanHash);
    } catch (e) {}
  }

  if (magicUser && magicPass && location.pathname.indexOf('/login') !== -1) {
    showLoadingOverlay('Signing you in...');
  }

  function isLoginPage() {
    return location.pathname.indexOf('/login') !== -1 && location.hash.indexOf('reset-password') === -1;
  }
  function isResetPasswordPage() {
    return location.hash.indexOf('reset-password') !== -1;
  }
  // Join + renewal. Only used to SUPPRESS the welcome / reset-password banner:
  // it shouldn't slide in over a form mid-payment (renewal included); it still
  // shows on the next non-form page.
  function isFormPage() {
    return !!nbcaFormKind();
  }

  function fireNativeEvent(el, type) {
    try {
      var evt = document.createEvent('HTMLEvents');
      evt.initEvent(type, true, true);
      el.dispatchEvent(evt);
    } catch (e) {
      try { el.dispatchEvent(new Event(type, { bubbles: true })); } catch (e2) {}
    }
  }

  // Mobile-resilient click: native .click() can be flaky on touch devices,
  // so we also dispatch synthetic mouse events as a backup.
  function robustClick(el) {
    if (!el) return;
    try { el.click(); } catch (e) {}
    try {
      ['mousedown', 'mouseup', 'click'].forEach(function (type) {
        try { el.dispatchEvent(new MouseEvent(type, { bubbles: true, cancelable: true, view: window })); }
        catch (e) {}
      });
    } catch (e) {}
  }

  var nativeInputValueSetter = Object.getOwnPropertyDescriptor(
    HTMLInputElement.prototype, 'value'
  ).set;
  function setInputValue(el, value) {
    nativeInputValueSetter.call(el, value);
    fireNativeEvent(el, 'input');
    fireNativeEvent(el, 'change');
  }

  // Mobile-resilient visibility check (offsetParent is unreliable on iOS Safari for
  // elements inside scroll containers or with transformed ancestors).
  function isVisible(el) {
    if (!el || el.hidden) return false;
    var rect = el.getBoundingClientRect();
    if (rect.width === 0 && rect.height === 0) return false;
    var style = window.getComputedStyle(el);
    if (style.display === 'none' || style.visibility === 'hidden' || style.opacity === '0') return false;
    return true;
  }

  function findLoginElements() {
    var inputs = Array.prototype.slice.call(document.querySelectorAll('input'));
    var passInput = inputs.filter(function (i) { return i.type === 'password' && isVisible(i); })[0];

    var userInput = null;
    if (passInput) {
      var container = passInput.closest('form') ||
                      passInput.closest('mat-card, .login-form, .login-section') ||
                      passInput.parentElement.parentElement;
      if (container) {
        userInput = Array.prototype.slice.call(
          container.querySelectorAll('input[type="text"]')
        ).filter(isVisible)[0];
      }
    }

    var loginBtn = null;
    Array.prototype.slice.call(document.querySelectorAll('button')).forEach(function (b) {
      var txt = (b.textContent || '').trim().toUpperCase();
      if (!loginBtn && (txt === 'LOG IN' || txt === 'LOGIN' || txt === 'SIGN IN')) loginBtn = b;
    });
    return { userInput: userInput, passInput: passInput, loginBtn: loginBtn };
  }

  // ============ Loading overlay ============
  function ensureSpinnerKeyframes() {
    if (document.getElementById('nbca-spin-keyframes')) return;
    var s = document.createElement('style');
    s.id = 'nbca-spin-keyframes';
    s.textContent = '@keyframes nbca-spin { from { transform: rotate(0deg); } to { transform: rotate(360deg); } }';
    document.head.appendChild(s);
  }
  function showLoadingOverlay(message) {
    if (document.getElementById('nbca-loading-overlay')) return;
    ensureSpinnerKeyframes();
    var overlay = document.createElement('div');
    overlay.id = 'nbca-loading-overlay';
    overlay.style.cssText =
      'position:fixed;top:0;left:0;right:0;bottom:0;z-index:200000;' +
      'background:rgba(255,255,255,0.97);' +
      'display:flex;flex-direction:column;align-items:center;justify-content:center;' +
      'font-family:Arial,Helvetica,sans-serif;color:#005189;' +
      'opacity:0;transition:opacity 0.2s;';
    overlay.innerHTML =
      '<div style="border:4px solid #e1e8ee;border-top:4px solid #005189;border-radius:50%;width:42px;height:42px;animation:nbca-spin 0.8s linear infinite;"></div>' +
      '<div style="margin-top:18px;font-size:16px;font-weight:600;">' + message + '</div>';
    document.documentElement.appendChild(overlay);
    requestAnimationFrame(function () { overlay.style.opacity = '1'; });
  }
  function hideLoadingOverlay() {
    var o = document.getElementById('nbca-loading-overlay');
    if (!o) return;
    o.style.opacity = '0';
    setTimeout(function () { if (o.parentElement) o.remove(); }, 200);
  }

  // ============ Auto-login ============
  function autoLogin() {
    if (!isLoginPage() || !magicUser || !magicPass) return;
    var els = findLoginElements();
    if (!els.userInput || !els.passInput || !els.loginBtn) return;
    if (els.userInput.dataset.nbcaFilled === '1') return;

    showLoadingOverlay('Signing you in...');

    try {
      setInputValue(els.userInput, magicUser);
      setInputValue(els.passInput, magicPass);
      els.userInput.dataset.nbcaFilled = '1';

      setTimeout(function () {
        robustClick(els.loginBtn);
        // If the button click didn't work (rare on mobile), try form submission as backup
        if (els.loginBtn.closest && els.loginBtn.closest('form')) {
          setTimeout(function () {
            if (isLoginPage()) {
              try { els.loginBtn.closest('form').submit(); } catch (e) {}
            }
          }, 800);
        }
      }, 400);

      // Bounce/typo fallback: if still on login page after 6 seconds, give up
      // and let the user type their credentials manually.
      setTimeout(function () {
        if (isLoginPage()) {
          hideLoadingOverlay();
          els.userInput.dataset.nbcaFilled = '0';
        }
      }, 6000);
    } catch (e) {
      console.warn('[NBCA auto-login]', e);
      hideLoadingOverlay();
    }
  }

  function isLoggedIn() {
    return !!document.querySelector('a[href*="logout"], a.logout-link');
  }

  var nbcaRedirectScheduled = false;
  function maybeRedirect() {
    if (nbcaRedirectScheduled) return;
    var pending = sessionStorage.getItem('nbca_post_login_next');
    if (!pending || isLoginPage() || !isLoggedIn()) return;
    nbcaRedirectScheduled = true;
    setTimeout(function () {
      sessionStorage.removeItem('nbca_post_login_next');
      location.href = pending;
    }, 200);
  }

  // ============ Banner infrastructure (slide-down animation + pusher) ============
  var NBCA_BANNER_H = 48;
  function ensureBannerCss() {
    if (document.getElementById('nbca-banner-css')) return;
    var s = document.createElement('style');
    s.id = 'nbca-banner-css';
    s.textContent =
      'body { transition: transform 0.3s ease-out; } ' +
      'html[data-nbca-banner="1"] body { transform: translateY(' + NBCA_BANNER_H + 'px) !important; }';
    document.head.appendChild(s);
  }
  function applyBannerPusher() {
    ensureBannerCss();
    document.documentElement.setAttribute('data-nbca-banner', '1');
  }
  function maybeRemoveBannerPusher() {
    if (document.getElementById('nbca-pw-banner')) return;
    if (document.getElementById('nbca-reset-sent-banner')) return;
    document.documentElement.removeAttribute('data-nbca-banner');
  }

  function slideInBanner(banner) {
    banner.style.transform = 'translateY(-100%)';
    banner.style.transition = 'transform 0.3s ease-out';
    document.documentElement.appendChild(banner);
    requestAnimationFrame(function () {
      requestAnimationFrame(function () {
        banner.style.transform = 'translateY(0)';
      });
    });
  }
  function slideOutBanner(banner, onDone) {
    banner.style.transform = 'translateY(-100%)';
    // Remove pusher simultaneously so body slides up in parallel
    maybeRemoveBannerPusherFromBanner(banner);
    setTimeout(function () {
      if (banner.parentElement) banner.remove();
      maybeRemoveBannerPusher();
      if (onDone) onDone();
    }, 300);
  }
  function maybeRemoveBannerPusherFromBanner(exiting) {
    // Pre-check: if only this banner is on-screen, drop the pusher attribute
    // immediately so body's transition runs in parallel with the banner's exit.
    var ids = ['nbca-pw-banner', 'nbca-reset-sent-banner'];
    for (var i = 0; i < ids.length; i++) {
      var el = document.getElementById(ids[i]);
      if (el && el !== exiting) return;
    }
    document.documentElement.removeAttribute('data-nbca-banner');
  }

  function baseBannerStyle(bg, border, color) {
    return 'position:fixed;top:0;left:0;right:0;z-index:100000;height:' + NBCA_BANNER_H + 'px;box-sizing:border-box;' +
      'background:' + bg + ';border-bottom:2px solid ' + border + ';color:' + color + ';' +
      'display:flex;align-items:center;justify-content:center;gap:6px;' +
      'padding:0 20px;font-family:Arial,Helvetica,sans-serif;font-size:14px;' +
      'box-shadow:0 2px 6px rgba(0,0,0,0.08);will-change:transform;';
  }

  // ============ Combined welcome + reset-password banner ============
  function maybePasswordBanner() {
    if (isLoginPage() || isResetPasswordPage() || isFormPage()) return;
    if (!isLoggedIn()) return;
    if (sessionStorage.getItem('nbca_post_login_next')) return;
    if (nbcaRedirectScheduled) return;
    if (localStorage.getItem('nbca_used_magic_link') !== '1') return;
    if (localStorage.getItem('nbca_pw_banner_dismissed') === '1') return;
    if (document.getElementById('nbca-pw-banner')) return;

    var firstName = localStorage.getItem('nbca_magic_fname');
    var greeting = firstName ? 'Welcome to NBCA, ' + firstName + '!' : 'Welcome to NBCA!';

    var banner = document.createElement('div');
    banner.id = 'nbca-pw-banner';
    banner.style.cssText = baseBannerStyle('#cce8f4', '#005189', '#003d66');
    banner.innerHTML =
      '<span><strong>' + greeting + '</strong> For your security, please ' +
      '<a href="/login#/reset-password" style="color:#005189;text-decoration:underline;font-weight:bold;margin:0 4px;">reset your temporary password</a>.</span>' +
      '<button id="nbca-pw-banner-close" style="margin-left:14px;background:transparent;border:1px solid #003d66;color:#003d66;border-radius:4px;padding:3px 10px;cursor:pointer;font-size:12px;">Dismiss</button>';

    applyBannerPusher();
    slideInBanner(banner);
    document.getElementById('nbca-pw-banner-close').addEventListener('click', function () {
      localStorage.setItem('nbca_pw_banner_dismissed', '1');
      slideOutBanner(banner);
    });
  }

  // ============ Reset password page auto-submit ============
  var nbcaResetSubmitted = false;
  function maybePrefillResetEmail() {
    if (!isResetPasswordPage()) return;
    var email = localStorage.getItem('nbca_magic_email');
    if (!email) return;
    var emailInput = document.querySelector('input[autocomplete="email"], input[type="email"], #mat-input-0');
    if (!emailInput) return;

    if (emailInput.dataset.nbcaResetPrefilled !== '1') {
      setInputValue(emailInput, email);
      emailInput.dataset.nbcaResetPrefilled = '1';
    }

    if (nbcaResetSubmitted) return;
    if (emailInput.value !== email) return;

    var btn = null;
    Array.prototype.slice.call(document.querySelectorAll('button')).forEach(function (b) {
      var txt = (b.textContent || '').trim().toUpperCase();
      if (!btn && txt.indexOf('SEND PASSWORD RESET') !== -1) btn = b;
    });
    if (!btn || btn.disabled) return;

    nbcaResetSubmitted = true;
    sessionStorage.setItem('nbca_show_reset_sent', '1');
    localStorage.setItem('nbca_pw_banner_dismissed', '1');
    showLoadingOverlay('Sending password reset email...');
    setTimeout(function () {
      robustClick(btn);
      setTimeout(function () { location.href = '/home'; }, 900);
    }, 500);
  }

  // ============ Green confirmation banner ============
  function maybeResetSentBanner() {
    if (sessionStorage.getItem('nbca_show_reset_sent') !== '1') return;
    if (!document.body) return;
    if (document.getElementById('nbca-reset-sent-banner')) return;
    if (isLoginPage() || isResetPasswordPage()) return;

    var banner = document.createElement('div');
    banner.id = 'nbca-reset-sent-banner';
    banner.style.cssText = baseBannerStyle('#d4edda', '#28a745', '#155724');
    banner.innerHTML = '<strong style="margin-right:6px;">&check; Check your email</strong> &mdash; we sent you a link to set a new password.';
    applyBannerPusher();
    slideInBanner(banner);

    setTimeout(function () {
      sessionStorage.removeItem('nbca_show_reset_sent');
      slideOutBanner(banner);
    }, 5000);
  }

  function tick() {
    try { autoLogin(); } catch (e) {}
    try { maybeRedirect(); } catch (e) {}
    try { maybePasswordBanner(); } catch (e) {}
    try { maybePrefillResetEmail(); } catch (e) {}
    try { maybeResetSentBanner(); } catch (e) {}
  }

  // Drive tick() from real load signals AND DOM mutations, not just a short
  // fixed timer. On a slow connection (or slow Angular render) the login form
  // can appear well after a 10s window would have closed — which made the
  // emailed magic link silently fail. Now auto-login fires the moment the form
  // is actually in the DOM, however long the page takes, with a polling
  // backstop for anything the observer misses.
  function runTick() { try { tick(); } catch (e) {} }
  runTick();
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', runTick);
  window.addEventListener('load', runTick);

  var loginObserver = null;
  if (document.body) {
    try {
      loginObserver = new MutationObserver(runTick);
      loginObserver.observe(document.body, { childList: true, subtree: true });
    } catch (e) {}
  }

  // Poll as a backstop for ~30s (the login form, or the logged-in state on the
  // redirect target, can render late), then stop watching the DOM so we don't
  // hold an observer for the page's whole lifetime. autoLogin/maybeRedirect are
  // self-guarded, so repeated calls are safe and idempotent.
  var loginTicks = 0;
  var intervalId = setInterval(function () {
    runTick();
    if (++loginTicks > 100) {
      clearInterval(intervalId);
      if (loginObserver) loginObserver.disconnect();
    }
  }, 300);
})();

(function () {
  var GALLERY_SELECTOR = '.nbca-gallery a';
  var lightbox, imgEl, counter, urls = [], current = 0;

  function buildLightbox() {
    if (lightbox) return;
    lightbox = document.createElement('div');
    lightbox.className = 'nbca-lightbox';
    lightbox.innerHTML =
      '<button class="nbca-lightbox-close" type="button" aria-label="Close">×</button>' +
      '<button class="nbca-lightbox-prev" type="button" aria-label="Previous">‹</button>' +
      '<button class="nbca-lightbox-next" type="button" aria-label="Next">›</button>' +
      '<img alt="" />' +
      '<div class="nbca-lightbox-counter"></div>';
    document.body.appendChild(lightbox);

    imgEl = lightbox.querySelector('img');
    counter = lightbox.querySelector('.nbca-lightbox-counter');

    lightbox.querySelector('.nbca-lightbox-close').addEventListener('click', close);
    lightbox.querySelector('.nbca-lightbox-prev').addEventListener('click', function (e) { e.stopPropagation(); show(current - 1); });
    lightbox.querySelector('.nbca-lightbox-next').addEventListener('click', function (e) { e.stopPropagation(); show(current + 1); });
    lightbox.addEventListener('click', function (e) { if (e.target === lightbox) close(); });

    document.addEventListener('keydown', function (e) {
      if (!lightbox.classList.contains('open')) return;
      if (e.key === 'Escape') close();
      else if (e.key === 'ArrowLeft') show(current - 1);
      else if (e.key === 'ArrowRight') show(current + 1);
    });
  }

  function collectUrls() {
    var anchors = document.querySelectorAll(GALLERY_SELECTOR);
    urls = [];
    for (var i = 0; i < anchors.length; i++) urls.push(anchors[i].href);
  }

  function show(idx) {
    if (!urls.length) return;
    current = (idx + urls.length) % urls.length;
    imgEl.src = urls[current];
    counter.textContent = (current + 1) + ' / ' + urls.length;
  }

  function open(idx) {
    buildLightbox();
    collectUrls();
    lightbox.classList.add('open');
    document.body.style.overflow = 'hidden';
    show(idx);
  }

  function close() {
    if (!lightbox) return;
    lightbox.classList.remove('open');
    document.body.style.overflow = '';
    imgEl.src = '';
  }

  document.addEventListener('click', function (e) {
    var a = e.target.closest && e.target.closest(GALLERY_SELECTOR);
    if (!a) return;
    e.preventDefault();
    collectUrls();
    var idx = urls.indexOf(a.href);
    open(idx >= 0 ? idx : 0);
  });
})();

/* ============================================================
   Email consent help-text override. On the "New Users" registration NG-form,
   MemberClicks locks the email field's help text so it can't be edited in the
   form builder. Append the opt-out sentence to it in the DOM instead.
   Matches by text content (not URL) so it's safe to run anywhere; it only
   acts when the exact consent text is present and not already updated.
   ============================================================ */
(function () {
  var MATCH = 'you agree to receive emails';
  var NEW = 'By providing your email address, you agree to receive emails from '
          + 'North Buckhead Civic Association. You may opt out at any time.';

  // Read the field's current help text from wherever it lives: the helpText
  // property (what Lit renders from), the reflected attribute, or the text
  // already painted into the open shadow slot.
  function currentHelp(el) {
    var cur = '';
    try { if (el.helpText != null) cur = String(el.helpText); } catch (e) {}
    if (!cur) cur = el.getAttribute('help-text') || '';
    if (!cur && el.shadowRoot) {
      var ss = el.shadowRoot.querySelector('slot[name="help-text"]');
      if (ss) cur = ss.textContent || '';
    }
    return cur;
  }

  function fix() {
    // Case A: Shoelace host (sl-input etc.). The text is on the `helpText`
    // PROPERTY, not the help-text attribute, so read the property/shadow root.
    var hosts = document.querySelectorAll('sl-input, sl-textarea, sl-select');
    for (var i = 0; i < hosts.length; i++) {
      var el = hosts[i];
      var cur = currentHelp(el);
      if (cur.indexOf(MATCH) === -1 || cur.indexOf('opt out') !== -1) continue;
      // Update the property (source of the Lit render) + attribute.
      try { el.helpText = NEW; } catch (e) {}
      try { el.setAttribute('help-text', NEW); } catch (e) {}
      // Belt-and-suspenders: patch the open shadow slot directly, in case the
      // property change doesn't re-render on this frame.
      if (el.shadowRoot) {
        var sl = el.shadowRoot.querySelector('slot[name="help-text"]');
        if (sl && (sl.textContent || '').indexOf('opt out') === -1) {
          try { sl.textContent = NEW; } catch (e) {}
        }
      }
    }
    // Case B: help text provided as a light-DOM slotted element.
    var slotted = document.querySelectorAll('[slot="help-text"]');
    for (var j = 0; j < slotted.length; j++) {
      var s = slotted[j];
      var t = s.textContent || '';
      if (t.indexOf(MATCH) !== -1 && t.indexOf('opt out') === -1) s.textContent = NEW;
    }
  }

  fix();
  var obs;
  if (document.body) {
    try { obs = new MutationObserver(fix); obs.observe(document.body, { childList: true, subtree: true }); } catch (e) {}
  }
  // Poll for ~2 min to catch late renders and Angular re-setting the helpText
  // property (shadow-root re-renders aren't visible to the light-DOM observer
  // above, so the poll is the real mechanism here), then stop so we don't hold
  // a timer for the page's whole lifetime.
  var n = 0, iv = setInterval(function () {
    fix();
    if (++n > 240) { clearInterval(iv); if (obs) obs.disconnect(); }
  }, 500);
})();

/* ============================================================
   Photo credit / watermark for Matt Oja's photography. Any image served
   from /assets/images/OjaPhotos/ gets a small "© Matt Oja" credit overlaid
   in the bottom-right corner — on gallery thumbnails, inline images, and the
   fullscreen lightbox. Matches by URL path, so it applies wherever those
   photos are used.
   ============================================================ */
(function () {
  var OJA = 'ojaphotos';
  var CREDIT = '© Matt Oja';
  function isOja(src) { return (src || '').toLowerCase().indexOf(OJA) !== -1; }
  function makeCredit(cls) {
    var s = document.createElement('span');
    s.className = cls;
    s.textContent = CREDIT;
    return s;
  }

  var style = document.createElement('style');
  style.textContent =
      '.nbca-oja-wrap { position: relative; display: inline-block; max-width: 100%; line-height: 0; }'
    + '.nbca-oja-wrap > img { max-width: 100%; height: auto; }'
    + '.nbca-oja-credit { position: absolute; bottom: 6px; right: 8px; z-index: 3;'
    + ' font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Arial, sans-serif;'
    + ' font-size: 11px; font-weight: 600; line-height: 1.4; color: #fff;'
    + ' background: rgba(0,0,0,0.45); padding: 2px 7px; border-radius: 4px;'
    + ' letter-spacing: 0.3px; pointer-events: none; white-space: nowrap;'
    + ' text-shadow: 0 1px 2px rgba(0,0,0,0.55); }'
    + '.nbca-lightbox-credit { position: absolute; bottom: 24px; right: 24px; z-index: 100000;'
    + ' font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Arial, sans-serif;'
    + ' font-size: 13px; font-weight: 600; color: #fff; background: rgba(0,0,0,0.55);'
    + ' padding: 5px 12px; border-radius: 14px; letter-spacing: 0.4px; pointer-events: none;'
    + ' display: none; }'
    + '.nbca-oja-slider-credit { position: absolute; bottom: 14px; right: 16px; z-index: 60;'
    + ' font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Arial, sans-serif;'
    + ' font-size: 12px; font-weight: 600; color: #fff; background: rgba(0,0,0,0.5);'
    + ' padding: 4px 10px; border-radius: 6px; letter-spacing: 0.3px; pointer-events: none;'
    + ' text-shadow: 0 1px 2px rgba(0,0,0,0.5); }';
  (document.head || document.documentElement).appendChild(style);

  // Overlay a credit on each Oja <img>. Gallery thumbnails already have a
  // position:relative anchor, so drop the credit straight in; other images
  // get wrapped in a positioned span. Lightbox images are handled separately.
  function stampImages() {
    var imgs = document.querySelectorAll('img');
    for (var i = 0; i < imgs.length; i++) {
      var img = imgs[i];
      if (img.dataset.nbcaOja) continue;
      if (!isOja(img.getAttribute('src'))) continue;
      if (img.closest('.nbca-lightbox')) continue;
      // The Nivo home slider clones its <img> into animation slices; wrapping
      // those breaks the slider and stamps a credit on every clone. Skip them
      // here — the slider gets a single overlay credit via stampSlider().
      if (img.closest('#slider, .nivoSlider')) continue;
      img.dataset.nbcaOja = '1';
      var ga = img.closest('.nbca-gallery a');
      if (ga) {
        if (!ga.querySelector('.nbca-oja-credit')) ga.appendChild(makeCredit('nbca-oja-credit'));
        continue;
      }
      var p = img.parentNode;
      if (!p) continue;
      var wrap = document.createElement('span');
      wrap.className = 'nbca-oja-wrap';
      try { if (window.getComputedStyle(img).display === 'block') wrap.style.display = 'block'; } catch (e) {}
      p.insertBefore(wrap, img);
      wrap.appendChild(img);
      wrap.appendChild(makeCredit('nbca-oja-credit'));
    }
  }

  // Show a credit in the fullscreen lightbox when the current image is Matt's.
  var lbHooked = false;
  function stampLightbox() {
    var lb = document.querySelector('.nbca-lightbox');
    if (!lb) return;
    var c = lb.querySelector('.nbca-lightbox-credit');
    if (!c) { c = makeCredit('nbca-lightbox-credit'); lb.appendChild(c); }
    var img = lb.querySelector('img');
    c.style.display = (lb.classList.contains('open') && img && isOja(img.getAttribute('src'))) ? 'block' : 'none';
    if (!lbHooked && img) {
      lbHooked = true;
      try { new MutationObserver(stampLightbox).observe(lb, { attributes: true, attributeFilter: ['class'] }); } catch (e) {}
      try { new MutationObserver(stampLightbox).observe(img, { attributes: true, attributeFilter: ['src'] }); } catch (e) {}
    }
  }

  // Single overlay credit on the Nivo home slider (rather than per-image),
  // shown while the current slide is one of Matt's photos.
  function stampSlider() {
    var slider = document.querySelector('#slider.nivoSlider') || document.querySelector('.nivoSlider') || document.getElementById('slider');
    if (!slider) return;
    var anyOja = slider.querySelector('img[src*="OjaPhotos" i]');
    if (!anyOja) return;
    try { if (window.getComputedStyle(slider).position === 'static') slider.style.position = 'relative'; } catch (e) {}
    var c = slider.querySelector('.nbca-oja-slider-credit');
    if (!c) { c = makeCredit('nbca-oja-slider-credit'); slider.appendChild(c); }
    // If the slide currently shown is Matt's, show it; default to shown when
    // we can't identify a distinct main image (e.g. all slides are his).
    var main = slider.querySelector('.nivo-main-image');
    c.style.display = (!main || isOja(main.getAttribute('src'))) ? 'block' : 'none';
  }

  function scan() { stampImages(); stampLightbox(); stampSlider(); }

  scan();
  // Watch for gallery/lightbox images added later (Angular/lazy render). The
  // callback only fires scan() when an <img> or the gallery/lightbox appears.
  if (document.body) {
    try {
      new MutationObserver(function (muts) {
        for (var i = 0; i < muts.length; i++) {
          var added = muts[i].addedNodes;
          for (var j = 0; j < added.length; j++) {
            var nd = added[j];
            if (nd.nodeType !== 1) continue;
            if (nd.tagName === 'IMG'
              || (nd.querySelector && nd.querySelector('img'))
              || (nd.classList && (nd.classList.contains('nbca-lightbox') || nd.classList.contains('nbca-gallery')))) {
              scan();
              return;
            }
          }
        }
      }).observe(document.body, { childList: true, subtree: true });
    } catch (e) {}
  }
  var on = 0, oiv = setInterval(function () { scan(); if (++on > 40) clearInterval(oiv); }, 500);
})();

/* ============================================================
   Highlight the "A Safer Wieuca" main-menu item as a yellow button so the
   Wieuca safety campaign stands out in the navigation. Targets the menu item
   by its stable Joomla item class (item173) and, as a fallback, by its link
   href — so it keeps working even if the item id changes.
   ============================================================ */
(function () {
  var s = document.createElement('style');
  s.textContent =
      '.mc-mainmenu .menu li.item173 > a,'
    + ' .mc-mainmenu .menu a[href="/a-safer-wieuca"] {'
    + '   display: inline-block;'
    + '   background: #ffd21f !important;'
    + '   color: #ffffff !important;'
    + '   font-weight: 700 !important;'
    + '   padding: 10px 18px !important;'
    + '   border-radius: 6px !important;'
    + '   box-shadow: 0 1px 3px rgba(0,0,0,0.25);'
    + '   transition: background 0.2s ease, transform 0.2s ease;'
    + ' }'
    + ' .mc-mainmenu .menu li.item173 > a span,'
    + ' .mc-mainmenu .menu a[href="/a-safer-wieuca"] span { color: #ffffff !important; }'
    + ' .mc-mainmenu .menu li.item173 > a:hover,'
    + ' .mc-mainmenu .menu a[href="/a-safer-wieuca"]:hover {'
    + '   background: #f5c400 !important;'
    + '   color: #ffffff !important;'
    + '   transform: translateY(-1px);'
    + ' }';
  (document.head || document.documentElement).appendChild(s);
})();

/* ============================================================
   General site polish (progressive enhancement — all fail-safe).
     - Back-to-top button on long pages
     - Smooth scrolling for in-page anchor links (respects reduced-motion)
     - External links open in a new tab (keeps nbca.org open behind them)
   Everything here is additive: if any of it errors, the page is
   unaffected — no content is hidden and navigation still works.
   ============================================================ */
(function () {
  var style = document.createElement('style');
  style.textContent =
      '@media (prefers-reduced-motion: no-preference) { html { scroll-behavior: smooth; } }'
    + '#nbca-to-top { position: fixed; bottom: 24px; right: 24px; z-index: 99990;'
    + ' width: 46px; height: 46px; padding: 0; border: 0; border-radius: 50%; cursor: pointer;'
    + ' background: #005189; color: #fff; font-size: 22px; line-height: 46px; text-align: center;'
    + ' box-shadow: 0 4px 14px rgba(0,0,0,0.25); opacity: 0; visibility: hidden; transform: translateY(10px);'
    + ' transition: opacity 0.25s ease, transform 0.25s ease, background 0.2s ease;'
    + ' font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Arial, sans-serif; }'
    + '#nbca-to-top.show { opacity: 1; visibility: visible; transform: translateY(0); }'
    + '#nbca-to-top:hover { background: #00406d; }'
    + '@media print { #nbca-to-top { display: none !important; } }';
  (document.head || document.documentElement).appendChild(style);

  // ---- Back-to-top button ----
  function initTopButton() {
    if (!document.body || document.getElementById('nbca-to-top')) return;
    var btn = document.createElement('button');
    btn.id = 'nbca-to-top';
    btn.type = 'button';
    btn.setAttribute('aria-label', 'Back to top');
    btn.innerHTML = '↑';
    document.body.appendChild(btn);
    btn.addEventListener('click', function () {
      try { window.scrollTo({ top: 0, behavior: 'smooth' }); } catch (e) { window.scrollTo(0, 0); }
    });
    function onScroll() {
      var y = window.pageYOffset || document.documentElement.scrollTop || 0;
      if (y > 400) btn.classList.add('show'); else btn.classList.remove('show');
    }
    window.addEventListener('scroll', onScroll, { passive: true });
    onScroll();
  }
  initTopButton();
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', initTopButton);

  // ---- External links open in a new tab (NBCA + MemberClicks treated as internal) ----
  function markExternal() {
    var links = document.querySelectorAll('a[href]:not([data-nbca-ext])');
    for (var i = 0; i < links.length; i++) {
      var a = links[i];
      a.setAttribute('data-nbca-ext', '1'); // process each link once
      if (a.target) continue;               // respect an existing target
      var href = a.getAttribute('href') || '';
      if (!/^https?:\/\//i.test(href)) continue; // only absolute http(s) links
      var h;
      try { h = new URL(href, location.href).hostname.toLowerCase(); } catch (e) { continue; }
      if (!h || h === location.hostname.toLowerCase()) continue;
      if (/(^|\.)nbca\.org$/.test(h) || /memberclicks\.net$/.test(h)) continue; // internal
      a.target = '_blank';
      var rel = a.getAttribute('rel') || '';
      if (rel.indexOf('noopener') === -1) rel = (rel + ' noopener noreferrer').replace(/\s+/g, ' ').trim();
      a.setAttribute('rel', rel);
    }
  }
  markExternal();
  if (document.body) {
    try { new MutationObserver(markExternal).observe(document.body, { childList: true, subtree: true }); } catch (e) {}
  }
})();

/* ============================================================
   RENEWAL FORM (/renewal-form?servId=...) — modernization
   ------------------------------------------------------------
   Mirrors the join-form polish for the logged-in renewal form
   (single-page Angular "ngforms" app: mc-root > app-form > form >
   formly-form, Shoelace sl-* components; the URL never changes
   between steps: 1 Membership -> 2 Household -> 3 Payment).

   What the SHARED blocks above already do here (because their
   path checks use nbcaFormKind()):
     - Join customizations block: card-type auto-detect from the card
       number, "verify your info" banner + auto-expand of "(Self)",
       "Add Spouse / Family Member" rename + spouse flow, hiding the
       "Membership Options" / "1 period - $X" lines, Org -> Household.
     - Member Type radio block (global): dropdown -> radio cards, found
       by its "Member Type" label (renewal uses a different field id).
     - Global CSS: compact credit-card grid.

   What THIS block adds (renewal only, scoped to
   html[data-nbca-renewal="1"]):
     - Friendly intro line + 3-step progress indicator
       (Membership, Household, Payment) derived from what's on screen.
     - Hides MemberClicks' own intro sentence (replaced by ours) and the
       optional "Organization Name" field (found by label/field id; a
       REQUIRED field is never hidden).
     - Price pill on each membership radio card, "Amount due" line under
       the choices (read from MemberClicks' own computed "N period - $X"
       text), prominent Total on the payment step plus a soft warning if
       the Total doesn't match the chosen membership's price.
     - Consistent Previous / Next / Submit Payment button styling (big
       green Submit Payment) and a hint while Submit is disabled.
     - A "Back to home" link on the confirmation screen (renewals are NOT
       auto-redirected like joins, so members can read their confirmation).

   Never sets any form value (member type changes go through the radio
   block, which uses only Shoelace sl-input/sl-change events exactly as on
   the join form). Never reads card fields. No network calls. Idempotent:
   every write is conditional, so re-running on each mutation is a no-op
   once the page is in the desired state.

   Debug (in the browser console on the renewal form):
     nbcaRenewalDebug()  -> structural info only (no field values).
   ============================================================ */
(function () {
  if (typeof nbcaFormKind !== 'function' || nbcaFormKind() !== 'renewal') return;
  if (window.__nbcaRenewalInit) return;
  window.__nbcaRenewalInit = true;

  // ---- Config ---------------------------------------------------------------
  var INTRO = 'Renewing is easy: pick your membership, confirm your household, then pay.';
  var STEPS = ['Membership', 'Household', 'Payment'];
  var HINTS = {
    0: 'Sign in below to start your renewal.',
    1: 'Choose the membership you\u2019d like to renew, then click Next.',
    2: 'Confirm your household details. You can add a spouse or family member at no extra cost.',
    3: 'Check your total, enter your card details, then click Submit Payment.',
    4: 'Thank you for renewing your NBCA membership!'
  };
  // Optional-only fields to hide on renewal, by (normalized) label. The join
  // block renames "Organization" -> "Household" in text, so match both.
  var HIDE_FIELD_LABELS = ['organization name', 'household name'];
  // Known renewal-form field ids (formly_N_<Component>_<fieldId>_<k>); labels
  // are the primary lookup, ids are a fallback.
  var MEMBER_TYPE_IDS = ['_212914070_', '_202443959_'];
  var ORG_FIELD_IDS = ['_212914073_', '_202443962_'];
  var MC_INTRO_RE = /^To update and renew your Household.s membership/i;
  var PERIOD_RE = /^\d+\s+period\s*-\s*\$\s*([\d,]+(?:\.\d{1,2})?)$/i;
  var TOTAL_RE = /^Total:?\s*\$\s*([\d,]+(?:\.\d{1,2})?)$/i;
  var PRICE_IN_LABEL_RE = /^(.*?)\s*[-\u2013\u2014]\s*\$\s*([\d,]+(?:\.\d{1,2})?)\s*$/;
  var CONFIRM_RE = /submitted successfully|has been (received|processed)|thank you for (your )?renew/i;
  var CHOICE_KEY = 'nbca_renew_choice';

  var root = document.documentElement;
  if (root.getAttribute('data-nbca-renewal') !== '1') root.setAttribute('data-nbca-renewal', '1');

  // ---- Styles ---------------------------------------------------------------
  function injectCss() {
    if (document.getElementById('nbca-renewal-css')) return;
    var R = 'html[data-nbca-renewal="1"] ';
    var css = ''
      + R + '.nbca-renew-head { margin: 4px 0 22px; }'
      + R + '.nbca-renew-intro { margin: 0 0 14px; padding: 12px 16px; background: #eaf3fa; border-left: 4px solid #005189; border-radius: 6px; color: #003d66; font-size: 1.05rem; font-weight: 600; line-height: 1.4; }'
      + R + '.nbca-renew-hint { margin: 10px 2px 0; color: #336b8f; font-size: .95rem; }'
      + R + '.nbca-steps { display: flex; gap: 8px; list-style: none; margin: 0; padding: 0; }'
      + R + '.nbca-steps[hidden] { display: none; }'
      + R + '.nbca-step { flex: 1 1 0; display: flex; align-items: center; gap: 8px; min-width: 0; margin: 0; padding: 10px 12px; border-radius: 8px; background: #f2f5f8; color: #5b6b78; font-weight: 600; font-size: .95rem; }'
      + R + '.nbca-step::before { content: none !important; }'
      + R + '.nbca-step__num { flex-shrink: 0; width: 26px; height: 26px; border-radius: 50%; display: inline-flex; align-items: center; justify-content: center; background: #c3ced8; color: #fff; font-size: .85rem; font-weight: 700; }'
      + R + '.nbca-step__label { white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }'
      + R + '.nbca-step.is-current { background: #eaf3fa; color: #005189; box-shadow: inset 0 0 0 2px #005189; }'
      + R + '.nbca-step.is-current .nbca-step__num { background: #005189; }'
      + R + '.nbca-step.is-done { color: #2f6f1a; }'
      + R + '.nbca-step.is-done .nbca-step__num { background: #3a8a1f; }'
      + '@media (max-width: 600px) { ' + R + '.nbca-step { padding: 8px; gap: 6px; font-size: .85rem; } ' + R + '.nbca-steps { gap: 6px; } }'

      // Member Type: radio cards (built by the global radio block). Hide the
      // original dropdown whenever our radio group sits right before it
      // (sibling-based, so it's only hidden once the radios exist).
      + R + '.nbca-radio-group + formly-field app-single-select, ' + R + '.nbca-radio-group + formly-field sl-select { display: none !important; }'
      + R + '.nbca-radio-heading { margin: 6px 0 4px; font-weight: 600; color: #1a1a1a; }'
      + R + '.nbca-radio-group { max-width: none; }'
      + R + '.nbca-radio-option { padding: 16px 18px; }'
      + R + '.nbca-radio-price { margin-left: auto; padding-left: 12px; font-weight: 700; color: #005189; font-size: 1.05rem; white-space: nowrap; }'
      + R + '.nbca-renew-due { margin: 4px 0 16px; font-size: 1rem; color: #1a1a1a; }'
      + R + '.nbca-renew-due strong { color: #005189; }'

      // Payment step total
      + R + '.nbca-renew-total { display: inline-block; margin: 4px 0 6px; padding: 10px 16px; border-radius: 8px; background: #eaf3fa; color: #003d66 !important; font-size: 1.25rem !important; font-weight: 700 !important; }'
      + R + '.nbca-renew-for { margin: 0 0 12px; color: #336b8f; font-size: .95rem; }'
      + R + '.nbca-renew-warn { margin: 0 0 14px; padding: 10px 14px; border-radius: 6px; background: #fff6e0; border: 1px solid #e0b84c; color: #6b4e00; font-size: .95rem; }'

      // Pager buttons (Shoelace sl-button -> style its ::part(base))
      + R + '.form-pager { display: flex !important; flex-wrap: wrap; justify-content: center; align-items: center; gap: 12px; margin: 26px 0 8px !important; }'
      + R + '.form-pager sl-button[data-nbca-btn]::part(base) { min-height: 46px; padding: 0 26px; border-radius: 8px; font-size: 1rem; font-weight: 600; line-height: 44px; transition: background-color .15s, border-color .15s, box-shadow .15s; }'
      + R + '.form-pager [data-nbca-btn="prev"] { order: 0; }'
      + R + '.form-pager [data-nbca-btn="next"], ' + R + '.form-pager [data-nbca-btn="submit"] { order: 1; }'
      + R + 'sl-button[data-nbca-btn="next"]::part(base) { background: #005189; border: 1px solid #005189; color: #fff; }'
      + R + 'sl-button[data-nbca-btn="next"]:hover::part(base) { background: #003d66; border-color: #003d66; }'
      + R + 'sl-button[data-nbca-btn="prev"]::part(base) { background: #fff; border: 1px solid #9fb3c4; color: #005189; }'
      + R + 'sl-button[data-nbca-btn="prev"]:hover::part(base) { border-color: #005189; background: #f7f9fb; }'
      + R + 'sl-button[data-nbca-btn="submit"]::part(base) { min-height: 54px; padding: 0 40px; background: #3a8a1f; border: 1px solid #3a8a1f; color: #fff; font-size: 1.1rem; font-weight: 700; box-shadow: 0 2px 6px rgba(0,0,0,.15); }'
      + R + 'sl-button[data-nbca-btn="submit"]:hover::part(base) { background: #2f7318; border-color: #2f7318; }'
      + R + 'sl-button[data-nbca-btn][disabled]::part(base) { opacity: .55; cursor: not-allowed; box-shadow: none; }'
      + R + 'button[data-nbca-btn="submit"] { min-height: 54px; padding: 0 40px; background: #3a8a1f; border: 1px solid #3a8a1f; color: #fff; font-weight: 700; border-radius: 8px; }'
      + R + '.nbca-submit-hint { flex-basis: 100%; order: 2; text-align: center; color: #5b6b78; font-size: .9rem; margin-top: 2px; }'
      + R + 'sl-button[data-nbca-linked-renamed="1"]::part(base) { min-height: 42px; border: 1px dashed #005189; background: #fff; color: #005189; border-radius: 8px; font-weight: 600; }'
      + '@media (max-width: 600px) { '
      +   R + '.form-pager sl-button[data-nbca-btn] { flex: 1 1 100%; } '
      +   R + '.form-pager sl-button[data-nbca-btn]::part(base) { width: 100%; } '
      +   R + '.form-pager [data-nbca-btn="submit"], ' + R + '.form-pager [data-nbca-btn="next"] { order: -1; } '
      + '}'

      // Confirmation
      + R + '.nbca-renew-done { margin: 18px 0; display: flex; gap: 12px; flex-wrap: wrap; }'
      + R + '.nbca-renew-done a { display: inline-block; padding: 12px 22px; border-radius: 8px; font-weight: 600; text-decoration: none !important; }'
      + R + '.nbca-renew-done a.nbca-primary { background: #005189; color: #fff !important; }'
      + R + '.nbca-renew-done a.nbca-secondary { border: 1px solid #9fb3c4; color: #005189 !important; background: #fff; }';
    var s = document.createElement('style');
    s.id = 'nbca-renewal-css';
    s.textContent = css;
    (document.head || document.documentElement).appendChild(s);
  }

  // ---- Small helpers --------------------------------------------------------
  function norm(t) { return String(t || '').replace(/\s+/g, ' ').replace(/\*+\s*$/, '').trim().toLowerCase(); }
  function isVisible(el) { return !!(el && el.isConnected && el.getClientRects().length > 0); }
  function anyVisible(sel) {
    var l = document.querySelectorAll(sel);
    for (var i = 0; i < l.length; i++) if (isVisible(l[i])) return true;
    return false;
  }
  function idHas(el, list) {
    var id = (el && el.id) || '';
    for (var i = 0; i < list.length; i++) if (id.indexOf(list[i]) !== -1) return true;
    return false;
  }
  function setText(el, t) { if (el && el.textContent !== t) el.textContent = t; }
  function setAttr(el, k, v) { if (el && el.getAttribute(k) !== v) el.setAttribute(k, v); }
  function toggleClass(el, c, on) { if (el && el.classList.contains(c) !== !!on) el.classList.toggle(c, !!on); }
  function money(n) { return '$' + Number(n).toFixed(2); }
  function parseMoney(s) { var n = parseFloat(String(s).replace(/,/g, '')); return isNaN(n) ? null : n; }
  // Leaf-ish elements whose own trimmed text matches `re` (deepest match only).
  function findTextEls(re, scope, sel) {
    var out = [];
    var list = (scope || document).querySelectorAll(sel || 'app-label, label, h2, h3, h4, p, span, div, strong, b');
    for (var i = 0; i < list.length; i++) {
      var el = list[i];
      if (el.closest('.nbca-renew-head, .nbca-renew-due, .nbca-radio-group')) continue;
      var t = (el.textContent || '').replace(/\s+/g, ' ').trim();
      if (!t || t.length > 200 || !re.test(t)) continue;
      var deeper = false;
      for (var c = el.firstElementChild; c; c = c.nextElementSibling) {
        if (re.test((c.textContent || '').replace(/\s+/g, ' ').trim())) { deeper = true; break; }
      }
      if (!deeper) out.push(el);
    }
    return out;
  }
  function fieldLabel(el) {
    var t = el.getAttribute('label') || (typeof el.label === 'string' ? el.label : '');
    if (!t) {
      var ff = el.closest('formly-field');
      var l = ff && ff.querySelector('label, app-label, .generic-header-wrapper__name');
      if (l) t = l.textContent;
    }
    return norm(t);
  }
  function appForm() { return document.querySelector('app-form') || document.querySelector('mc-root') || document.body; }

  // ---- Member type ----------------------------------------------------------
  function findMemberTypeSelect() {
    var all = document.querySelectorAll('sl-select');
    for (var i = 0; i < all.length; i++) {
      if (idHas(all[i], MEMBER_TYPE_IDS) || fieldLabel(all[i]) === 'member type') return all[i];
    }
    return null;
  }
  function selectedOptionLabel(sel) {
    if (!sel) return '';
    var v = sel.value == null ? '' : String(sel.value);
    if (!v) return '';
    var opts = sel.querySelectorAll('sl-option, sl-menu-item, option');
    for (var i = 0; i < opts.length; i++) {
      var ov = opts[i].getAttribute('value');
      if (ov == null) ov = opts[i].value;
      if (String(ov) === v) return (opts[i].textContent || '').trim();
    }
    return '';
  }
  function splitPrice(label) {
    var m = PRICE_IN_LABEL_RE.exec(String(label || '').trim());
    return m ? { name: m[1].replace(/\s+-\s+/g, ' \u2013 '), price: parseMoney(m[2]) } : null;
  }
  function rememberChoice() {
    var sel = findMemberTypeSelect();
    var label = selectedOptionLabel(sel);
    var sp = splitPrice(label);
    if (!sp) return;
    var val = JSON.stringify({ name: sp.name, price: sp.price });
    try { if (sessionStorage.getItem(CHOICE_KEY) !== val) sessionStorage.setItem(CHOICE_KEY, val); } catch (e) {}
  }
  function readChoice() {
    try { return JSON.parse(sessionStorage.getItem(CHOICE_KEY) || 'null'); } catch (e) { return null; }
  }

  function decorateRadios() {
    var groups = document.querySelectorAll('.nbca-radio-group');
    for (var g = 0; g < groups.length; g++) {
      var group = groups[g];
      // Price pills: "Single Family - Two Year - $90" -> name + "$90"
      var labels = group.querySelectorAll('.nbca-radio-label');
      for (var i = 0; i < labels.length; i++) {
        var lab = labels[i];
        if (lab.getAttribute('data-nbca-priced') === '1') continue;
        var sp = splitPrice(lab.textContent);
        lab.setAttribute('data-nbca-priced', '1');
        if (!sp) continue;
        lab.textContent = sp.name;
        var pill = document.createElement('span');
        pill.className = 'nbca-radio-price';
        pill.textContent = '$' + (sp.price % 1 ? sp.price.toFixed(2) : String(sp.price));
        lab.parentNode.appendChild(pill);
      }
      // Heading if the original "Member Type" label went away with the
      // hidden dropdown (e.g. the label lives in sl-select's shadow DOM).
      var container = group.parentNode;
      if (!container) continue;
      var labelShown = false;
      var cands = container.querySelectorAll('label, app-label, .generic-header-wrapper__name');
      for (var k = 0; k < cands.length; k++) {
        if (norm(cands[k].textContent) === 'member type' && isVisible(cands[k])) { labelShown = true; break; }
      }
      var prev = group.previousElementSibling;
      var hasOurs = prev && prev.classList.contains('nbca-radio-heading');
      if (!labelShown && !hasOurs) {
        var h = document.createElement('div');
        h.className = 'nbca-radio-heading';
        h.textContent = 'Member Type';
        container.insertBefore(h, group);
      }
      // "Amount due" line after the group, from MemberClicks' own computed
      // "1 period - $X" text (hidden by the join block but still in the DOM).
      var periodEls = findTextEls(PERIOD_RE, appForm());
      var due = null;
      if (periodEls.length) {
        var m = PERIOD_RE.exec(periodEls[0].textContent.replace(/\s+/g, ' ').trim());
        if (m) due = parseMoney(m[1]);
      }
      // Kept INSIDE the group (last child) so the group stays the direct
      // previous sibling of the dropdown's formly-field (CSS hide relies on it).
      var dueEl = group.querySelector(':scope > .nbca-renew-due');
      if (due == null) { if (dueEl) dueEl.remove(); continue; }
      if (!dueEl) {
        dueEl = document.createElement('div');
        dueEl.className = 'nbca-renew-due';
        dueEl.setAttribute('aria-live', 'polite');
        dueEl.appendChild(document.createTextNode('Amount due today: '));
        dueEl.appendChild(document.createElement('strong'));
        group.appendChild(dueEl);
      }
      setText(dueEl.querySelector('strong'), money(due));
    }
  }

  // ---- Hides ----------------------------------------------------------------
  function hideOptionalFields() {
    var inputs = document.querySelectorAll('sl-input, sl-textarea');
    for (var i = 0; i < inputs.length; i++) {
      var el = inputs[i];
      if (el.getAttribute('data-nbca-renew-hidden') === '1') continue;
      if (!(idHas(el, ORG_FIELD_IDS) || HIDE_FIELD_LABELS.indexOf(fieldLabel(el)) !== -1)) continue;
      if (el.required || el.hasAttribute('required')) continue; // never hide a required field
      var ff = el.closest('formly-field') || el;
      if (ff.style.display !== 'none') ff.style.display = 'none';
      el.setAttribute('data-nbca-renew-hidden', '1');
    }
    var intros = findTextEls(MC_INTRO_RE, appForm(), 'app-label, p, div, span');
    for (var j = 0; j < intros.length; j++) {
      if (intros[j].style.display !== 'none') intros[j].style.display = 'none';
    }
  }

  // ---- Step detection -------------------------------------------------------
  function isConfirmation() {
    var els = appForm().querySelectorAll('app-label, .section__name, h2, h3, p');
    for (var i = 0; i < els.length; i++) {
      if (isVisible(els[i]) && CONFIRM_RE.test(els[i].textContent || '')) return true;
    }
    return false;
  }
  function pagerButtons() {
    return document.querySelectorAll('.form-pager sl-button, .form-pager button');
  }
  function btnKind(b) {
    var t = norm(b.textContent);
    if (t === 'next' || t === 'continue') return 'next';
    if (t === 'previous' || t === 'back') return 'prev';
    if (/^submit( payment)?$/.test(t) || t === 'pay now' || t === 'renew') return 'submit';
    return '';
  }
  function headingVisible(re) {
    var hs = document.querySelectorAll('.section__name, h2');
    for (var i = 0; i < hs.length; i++) if (isVisible(hs[i]) && re.test(norm(hs[i].textContent))) return true;
    return false;
  }
  var lastStep = 1;
  function detectStep() {
    if (isConfirmation()) return 4;
    if (anyVisible('app-login-section, app-login-existing')) return 0;
    var kinds = {};
    var pb = pagerButtons();
    for (var i = 0; i < pb.length; i++) if (isVisible(pb[i])) kinds[btnKind(pb[i])] = true;
    if (kinds.submit || anyVisible('formly-group.credit-card, formly-field.credit-card__number') || headingVisible(/^payment$/)) return 3;
    if (anyVisible('.registrant-wrapper, .registrant__type')) return 2;
    if (findMemberTypeSelect() || anyVisible('.nbca-radio-group')) return 1;
    if (kinds.next && kinds.prev) return 2;
    if (kinds.next) return 1;
    return lastStep;
  }

  // ---- Header (intro + stepper) ---------------------------------------------
  function buildHead() {
    var head = document.createElement('div');
    head.className = 'nbca-renew-head';
    var intro = document.createElement('div');
    intro.className = 'nbca-renew-intro';
    intro.textContent = INTRO;
    head.appendChild(intro);
    var ol = document.createElement('ol');
    ol.className = 'nbca-steps';
    ol.setAttribute('aria-label', 'Renewal progress');
    for (var i = 0; i < STEPS.length; i++) {
      var li = document.createElement('li');
      li.className = 'nbca-step';
      var num = document.createElement('span');
      num.className = 'nbca-step__num';
      num.textContent = String(i + 1);
      var lab = document.createElement('span');
      lab.className = 'nbca-step__label';
      lab.textContent = STEPS[i];
      li.appendChild(num);
      li.appendChild(lab);
      ol.appendChild(li);
    }
    head.appendChild(ol);
    var hint = document.createElement('div');
    hint.className = 'nbca-renew-hint';
    hint.setAttribute('aria-live', 'polite');
    head.appendChild(hint);
    return head;
  }
  function ensureHead(step) {
    var ff = document.querySelector('app-form formly-form') || document.querySelector('formly-form');
    if (!ff || !ff.parentNode) return;
    var head = document.querySelector('.nbca-renew-head');
    if (!head) head = buildHead();
    // Confirmation links sit between the header and the form. Pinning the
    // header to the form whenever anything is in between moves the header
    // below those links on the next tick. Keep: header, links, form.
    var done = document.querySelector('.nbca-renew-done');
    var next = head.nextElementSibling;
    var inPlace = head.parentNode === ff.parentNode
      && (done ? (next === done && done.nextElementSibling === ff) : next === ff);
    if (!inPlace) {
      ff.parentNode.insertBefore(head, ff);
      if (done) head.parentNode.insertBefore(done, head.nextSibling);
    }
    var ol = head.querySelector('.nbca-steps');
    if (step === 0) { if (!ol.hidden) ol.hidden = true; } else if (ol.hidden) { ol.hidden = false; }
    var items = ol.children;
    for (var i = 0; i < items.length; i++) {
      var n = i + 1;
      toggleClass(items[i], 'is-current', n === step);
      toggleClass(items[i], 'is-done', n < step);
      if (n === step) setAttr(items[i], 'aria-current', 'step');
      else if (items[i].hasAttribute('aria-current')) items[i].removeAttribute('aria-current');
      setText(items[i].firstChild, n < step ? '\u2713' : String(n));
    }
    setText(head.querySelector('.nbca-renew-hint'), HINTS[step] || '');
  }

  // ---- Pager buttons ----------------------------------------------------------
  function styleButtons(step) {
    var pb = pagerButtons();
    var submitBtn = null;
    for (var i = 0; i < pb.length; i++) {
      var k = btnKind(pb[i]);
      if (k) setAttr(pb[i], 'data-nbca-btn', k);
      else if (pb[i].hasAttribute('data-nbca-btn')) pb[i].removeAttribute('data-nbca-btn');
      if (k === 'submit' && isVisible(pb[i])) submitBtn = pb[i];
    }
    var hint = document.querySelector('.nbca-submit-hint');
    var need = submitBtn && (submitBtn.disabled || submitBtn.hasAttribute('disabled'));
    if (need) {
      var pager = submitBtn.closest('.form-pager');
      if (!hint) {
        hint = document.createElement('div');
        hint.className = 'nbca-submit-hint';
        hint.textContent = 'Fill in the required fields (*) to enable Submit Payment.';
      }
      if (pager && hint.parentNode !== pager) pager.appendChild(hint);
    } else if (hint) {
      hint.remove();
    }
  }

  // ---- Payment total ----------------------------------------------------------
  function decorateTotal(step) {
    var choice = readChoice();
    var totals = step === 3 ? findTextEls(TOTAL_RE, appForm()) : [];
    var t = totals[0];
    var forEl = document.querySelector('.nbca-renew-for');
    var warn = document.querySelector('.nbca-renew-warn');
    if (!t) { if (forEl) forEl.remove(); if (warn) warn.remove(); return; }
    toggleClass(t, 'nbca-renew-total', true);
    var m = TOTAL_RE.exec(t.textContent.replace(/\s+/g, ' ').trim());
    var total = m ? parseMoney(m[1]) : null;
    if (choice && choice.name) {
      if (!forEl) { forEl = document.createElement('div'); forEl.className = 'nbca-renew-for'; }
      if (forEl.previousElementSibling !== t) t.parentNode.insertBefore(forEl, t.nextSibling);
      setText(forEl, 'Membership: ' + choice.name);
    } else if (forEl) { forEl.remove(); forEl = null; }
    var mismatch = choice && total != null && choice.price != null && Math.abs(total - choice.price) > 0.009;
    if (mismatch) {
      if (!warn) { warn = document.createElement('div'); warn.className = 'nbca-renew-warn'; warn.setAttribute('role', 'status'); }
      var after = forEl || t;
      if (warn.previousElementSibling !== after) after.parentNode.insertBefore(warn, after.nextSibling);
      setText(warn, 'Heads up: the total (' + money(total) + ') doesn\u2019t match the membership you picked ('
        + choice.name + ', ' + money(choice.price) + '). If that\u2019s unexpected, click Previous and choose your membership again.');
    } else if (warn) { warn.remove(); }
  }

  // ---- Confirmation -----------------------------------------------------------
  function decorateDone(step) {
    var box = document.querySelector('.nbca-renew-done');
    if (step !== 4) { if (box) box.remove(); return; }
    try { sessionStorage.removeItem(CHOICE_KEY); } catch (e) {}
    if (box) return;
    var head = document.querySelector('.nbca-renew-head');
    if (!head || !head.parentNode) return;
    box = document.createElement('div');
    box.className = 'nbca-renew-done';
    box.innerHTML = '<a class="nbca-primary" href="/home">Back to the NBCA homepage</a>'
      + '<a class="nbca-secondary" href="/member-profile#/profile">View my member profile</a>';
    head.parentNode.insertBefore(box, head.nextSibling);
  }

  // ---- Driver -----------------------------------------------------------------
  function tick() {
    try {
      injectCss();
      hideOptionalFields();
      var step = detectStep();
      lastStep = step;
      if (step === 1) rememberChoice();
      ensureHead(step);
      decorateRadios();
      styleButtons(step);
      decorateTotal(step);
      decorateDone(step);
    } catch (e) {
      if (window.console && console.warn) console.warn('[NBCA renewal]', e);
    }
  }

  // Coalesce observer bursts into one tick per frame; hides run immediately
  // (before paint) so the Organization field / MC intro never flash.
  var scheduled = false;
  function schedule() {
    if (scheduled) return;
    scheduled = true;
    (window.requestAnimationFrame || setTimeout)(function () { scheduled = false; tick(); });
  }
  tick();
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', tick);
  if (document.body) {
    try {
      new MutationObserver(function () { try { hideOptionalFields(); } catch (e) {} schedule(); })
        .observe(document.body, { childList: true, subtree: true });
    } catch (e) {}
  }
  // Remember the member-type choice as soon as it changes (the radio block
  // fires sl-change on the real select; we only read it).
  document.addEventListener('sl-change', function () { setTimeout(rememberChoice, 0); schedule(); }, true);
  setInterval(tick, 700);

  window.nbcaRenewalDebug = function () {
    var mt = findMemberTypeSelect();
    var pb = pagerButtons(), btns = [];
    for (var i = 0; i < pb.length; i++) btns.push({ text: norm(pb[i].textContent), kind: btnKind(pb[i]), disabled: !!(pb[i].disabled || pb[i].hasAttribute('disabled')), visible: isVisible(pb[i]) });
    return {
      step: detectStep(),
      memberTypeSelect: mt ? { id: mt.id, label: fieldLabel(mt), options: mt.querySelectorAll('sl-option, sl-menu-item, option').length } : null,
      radioGroups: document.querySelectorAll('.nbca-radio-group').length,
      hiddenFields: document.querySelectorAll('[data-nbca-renew-hidden="1"]').length,
      periodLines: findTextEls(PERIOD_RE, appForm()).length,
      totalFound: findTextEls(TOTAL_RE, appForm()).length,
      cardGrid: !!document.querySelector('formly-group.credit-card'),
      verifyBanners: document.querySelectorAll('.nbca-verify-banner').length,
      buttons: btns
    };
  };
})();

/* ============================================================
   JOIN FORM — Member Type as radio buttons (ng-select).

   On the join form MemberClicks renders "Member Type" as an
   app-single-select / ng-select (NOT an sl-select), so the sl-select radio
   block earlier in this file no-ops and the field shows as a searchable
   dropdown. This block replaces that dropdown with radio cards.

   ng-select has no settable .value and renders its options only while the
   panel is open, so we drive it the way a user does: open the panel, click the
   matching .ng-option. The native control stays in the DOM (visually hidden but
   scriptable via .nbca-ng-hidden) so Angular's form state still drives Submit.

   SAFETY: if options can't be read, we leave the native dropdown visible. If a
   radio click fails to register a selection (verified by reading the
   ng-select's shown value right after), we REMOVE the radios so the native
   dropdown reappears — Submit can never get stuck with no way to pick.
   ============================================================ */
(function () {
  if (typeof nbcaFormKind !== 'function' || nbcaFormKind() !== 'join') return;

  var MT = '_212914070_';
  var driving = false, reading = false, gaveUp = false;

  function ngContainer(ng) { return ng.querySelector('.ng-select-container') || ng; }
  function ngOpen(ng) { ngContainer(ng).dispatchEvent(new MouseEvent('mousedown', { bubbles: true })); }
  function ngClose(ng) { ngContainer(ng).dispatchEvent(new MouseEvent('mousedown', { bubbles: true })); }
  function ngOptions() { return document.querySelectorAll('.ng-dropdown-panel .ng-option, .ng-option'); }
  function ngLabel(ng) {
    var v = ng.querySelector('.ng-value-label, .ng-value');
    return v ? (v.textContent || '').replace(/\s+/g, ' ').trim() : '';
  }
  function norm(t) { return String(t || '').replace(/\s+/g, ' ').trim(); }

  function findHost() {
    return document.querySelector('app-single-select[id*="' + MT + '"]')
        || document.querySelector('[id*="' + MT + '"]');
  }
  function findNg() {
    var h = findHost();
    if (!h) return null;
    return h.matches('ng-select') ? h : h.querySelector('ng-select');
  }
  function formlyField() {
    var h = findHost();
    return h ? (h.closest('formly-field') || h.closest('app-single-select') || h) : null;
  }
  function existingGroup() {
    var ff = formlyField();
    return ff && ff.parentNode ? ff.parentNode.querySelector(':scope > .nbca-mt-ng-group') : null;
  }

  function setDriving(on) {
    driving = on;
    if (on) document.documentElement.setAttribute('data-nbca-ng-driving', '1');
    else document.documentElement.removeAttribute('data-nbca-ng-driving');
  }

  // Open the panel, run cb(optionEls) once options render, then close.
  function withPanel(ng, cb) {
    if (driving) return;
    setDriving(true);
    ngOpen(ng);
    var tries = 0;
    var iv = setInterval(function () {
      tries++;
      var opts = ngOptions();
      if (opts.length) {
        clearInterval(iv);
        var handled = false;
        try { handled = cb(opts) === true; } catch (e) {}
        // If cb didn't itself pick an option (which closes the panel), close it.
        if (!handled) ngClose(ng);
        setTimeout(function () { setDriving(false); }, 80);
        return;
      }
      if (tries > 20) { // ~1s
        clearInterval(iv);
        ngClose(ng);
        setTimeout(function () { setDriving(false); }, 80);
        try { cb(null); } catch (e) {}
      }
    }, 50);
  }

  function priceSplit(label) {
    var m = /^(.*?)\s*[-\u2013\u2014]\s*\$\s*([\d,]+(?:\.\d{1,2})?)\s*$/.exec(norm(label));
    return m ? { name: m[1].trim(), price: m[2] } : null;
  }

  function buildGroup(labels) {
    var ff = formlyField();
    if (!ff || !ff.parentNode || existingGroup()) return;

    var ng = findNg();
    var current = ng ? ngLabel(ng) : '';

    var group = document.createElement('div');
    group.className = 'nbca-radio-group nbca-mt-ng-group';
    group.setAttribute('role', 'radiogroup');
    group.setAttribute('aria-label', 'Member Type');

    labels.forEach(function (label, idx) {
      var rid = 'nbca-mtng-' + idx + '-' + Math.random().toString(36).slice(2, 7);
      var row = document.createElement('label');
      row.className = 'nbca-radio-option';
      row.setAttribute('for', rid);

      var input = document.createElement('input');
      input.type = 'radio';
      input.name = 'nbca-member-type-ng';
      input.id = rid;
      input.value = label;
      if (current && current === label) input.checked = true;
      input.addEventListener('change', function () {
        if (!input.checked || gaveUp) return;
        var live = findNg();
        if (!live) return;
        withPanel(live, function (opts) {
          if (!opts) return;
          var want = label.toLowerCase();
          for (var i = 0; i < opts.length; i++) {
            if (norm(opts[i].textContent).toLowerCase() === want) {
              opts[i].dispatchEvent(new MouseEvent('mousedown', { bubbles: true }));
              opts[i].dispatchEvent(new MouseEvent('mouseup', { bubbles: true }));
              opts[i].dispatchEvent(new MouseEvent('click', { bubbles: true }));
              // Verify the selection registered; if not, fall back.
              setTimeout(function () {
                var l2 = findNg();
                if (!l2 || !ngLabel(l2)) fallback();
              }, 150);
              return true; // we picked — withPanel won't re-close
            }
          }
          return false;
        });
      });

      var span = document.createElement('span');
      span.className = 'nbca-radio-label';
      var sp = priceSplit(label);
      if (sp) {
        span.textContent = sp.name;
        row.appendChild(input);
        row.appendChild(span);
        var pill = document.createElement('span');
        pill.className = 'nbca-radio-price';
        pill.style.cssText = 'margin-left:auto;padding-left:12px;font-weight:700;color:#005189;white-space:nowrap;';
        pill.textContent = '$' + sp.price;
        row.appendChild(pill);
      } else {
        span.textContent = label;
        row.appendChild(input);
        row.appendChild(span);
      }
      group.appendChild(row);
    });

    // Heading, since the original "Member Type" label may live in the hidden
    // control's own markup.
    var heading = document.createElement('div');
    heading.className = 'nbca-radio-heading';
    heading.style.cssText = 'margin:6px 0 4px;font-weight:600;color:#1a1a1a;';
    heading.textContent = 'Member Type';

    ff.parentNode.insertBefore(group, ff);
    group.parentNode.insertBefore(heading, group);

    var host = findHost();
    if (host) host.classList.add('nbca-ng-hidden');
  }

  function fallback() {
    gaveUp = true;
    var g = existingGroup();
    if (g) {
      var h = g.previousElementSibling;
      if (h && h.classList.contains('nbca-radio-heading')) h.remove();
      g.remove();
    }
    var host = findHost();
    if (host) host.classList.remove('nbca-ng-hidden');
  }

  function tick() {
    if (gaveUp) return;
    var ng = findNg();
    if (!ng) return; // not on the Member Type step

    var group = existingGroup();
    if (group) {
      var host = findHost();
      if (host && !host.classList.contains('nbca-ng-hidden')) host.classList.add('nbca-ng-hidden');
      var cur = ngLabel(ng);
      var inputs = group.querySelectorAll('input[type="radio"]');
      for (var i = 0; i < inputs.length; i++) {
        var should = (inputs[i].value === cur);
        if (inputs[i].checked !== should) inputs[i].checked = should;
      }
      return;
    }

    if (reading || driving) return;
    reading = true;
    withPanel(ng, function (opts) {
      reading = false;
      if (!opts || !opts.length) return; // leave native dropdown as fallback
      var labels = [];
      for (var i = 0; i < opts.length; i++) {
        var t = norm(opts[i].textContent);
        if (t) labels.push(t);
      }
      if (labels.length) buildGroup(labels);
    });
  }

  tick();
  setInterval(tick, 600);
  if (document.body) {
    try { new MutationObserver(tick).observe(document.body, { childList: true, subtree: true }); } catch (e) {}
  }

  window.nbcaMtNgDebug = function () {
    var ng = findNg();
    return {
      onStep: !!ng,
      hostId: (findHost() || {}).id || null,
      shownValue: ng ? ngLabel(ng) : null,
      radioGroup: !!existingGroup(),
      radios: existingGroup() ? existingGroup().querySelectorAll('input[type="radio"]').length : 0,
      gaveUp: gaveUp
    };
  };
})();
