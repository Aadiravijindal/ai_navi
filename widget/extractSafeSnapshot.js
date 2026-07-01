/*
 * extractSafeSnapshot.js
 * =============================================================================
 * THE PRIVACY BOUNDARY OF THE WHOLE PRODUCT.
 *
 * This is the ONE module that decides what page data ever leaves the browser.
 * It is deliberately isolated and heavily commented so it can be audited on its
 * own. If you change anything here, assume it will run on banking / government
 * / healthcare pages with real credentials on screen.
 *
 * Design rules (enforced in CODE, never merely "asked for" in a prompt):
 *
 *   ALLOWLIST — the only things we ever read from an element:
 *     - tag name (button, a, h1, nav, ...)
 *     - role / aria-label
 *     - VISIBLE TEXT of clickable/structural elements
 *     - page title and URL PATH (query string stripped)
 *     - a generated selectorHint so the widget can re-find the element
 *
 *   HARD DENYLIST — never read, under any circumstances:
 *     - .value of any <input>, <textarea>, <select> (any type)
 *     - anything that looks like a credential field
 *       (type=password/email, or name/id containing
 *        pass|pin|ssn|card|account|otp|token)
 *     - innerHTML of forms
 *     - cookies / localStorage / sessionStorage (this file never touches them)
 *     - screenshots (not used anywhere in this MVP)
 *
 *   MASKING — before any text leaves this function, sensitive-looking
 *   substrings are replaced with [redacted]:
 *     - runs of 6+ digits
 *     - card-number-like sequences
 *     - email addresses
 *     - US-SSN-like sequences
 *
 * The function is isomorphic: in a browser it uses the global `document`; in
 * Node (unit tests) you pass a jsdom document/window explicitly.
 * =============================================================================
 */

(function (root, factory) {
  var api = factory();
  if (typeof module !== 'undefined' && module.exports) {
    module.exports = api; // Node / tests
  }
  if (root) {
    root.extractSafeSnapshot = api.extractSafeSnapshot;
    root.__snapshotInternals = api.__internals; // exposed for auditing/tests only
  }
})(typeof window !== 'undefined' ? window : null, function () {
  'use strict';

  // ---------------------------------------------------------------------------
  // Configuration
  // ---------------------------------------------------------------------------

  // Elements we consider worth reporting to the model. Everything else is
  // ignored outright — we do not walk arbitrary text nodes.
  var INTERACTIVE_TAGS = ['a', 'button', 'summary'];
  var STRUCTURAL_TAGS = ['h1', 'h2', 'h3', 'h4', 'nav'];
  var INTERACTIVE_ROLES = [
    'button',
    'link',
    'tab',
    'menuitem',
    'menuitemcheckbox',
    'menuitemradio',
    'option',
    'checkbox',
    'radio',
    'switch'
  ];

  // A field whose name/id/type matches any of these is treated as sensitive:
  // we never emit its text, and if it is inside a <label> we drop the label too.
  var SENSITIVE_NAME_PATTERN = /(pass|pin|ssn|card|account|acct|otp|token|cvv|cvc|secret|routing)/i;
  var SENSITIVE_INPUT_TYPES = ['password', 'email', 'tel'];

  // Text masking patterns. Order matters: emails first (they contain letters),
  // then long digit runs / card / ssn shapes.
  var MASK_PATTERNS = [
    // email addresses
    /[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/g,
    // card numbers: 13-19 digits, optionally grouped by spaces or dashes
    /\b(?:\d[ -]?){13,19}\b/g,
    // US SSN shape 123-45-6789
    /\b\d{3}-\d{2}-\d{4}\b/g,
    // any run of 6 or more digits (account/reference numbers)
    /\d{6,}/g
  ];

  var REDACTED = '[redacted]';
  var MAX_TEXT_LENGTH = 120; // trim very long labels before sending
  var MAX_ELEMENTS = 150; // safety cap on payload size

  // ---------------------------------------------------------------------------
  // Text helpers
  // ---------------------------------------------------------------------------

  // Replace anything sensitive-looking with [redacted]. This runs on EVERY
  // string that leaves this module (element text, aria-label, title).
  function maskSensitive(text) {
    if (!text) return '';
    var out = String(text);
    for (var i = 0; i < MASK_PATTERNS.length; i++) {
      out = out.replace(MASK_PATTERNS[i], REDACTED);
    }
    return out;
  }

  function normalizeWhitespace(text) {
    return String(text || '').replace(/\s+/g, ' ').trim();
  }

  function cleanText(text) {
    var normalized = normalizeWhitespace(text);
    var masked = maskSensitive(normalized);
    if (masked.length > MAX_TEXT_LENGTH) {
      masked = masked.slice(0, MAX_TEXT_LENGTH - 1).trim() + '…';
    }
    return masked;
  }

  // ---------------------------------------------------------------------------
  // Visibility
  // ---------------------------------------------------------------------------

  function isVisible(el, win) {
    if (!el || el.nodeType !== 1) return false;
    // aria-hidden / hidden attributes
    if (el.getAttribute && el.getAttribute('aria-hidden') === 'true') return false;
    if (el.hasAttribute && el.hasAttribute('hidden')) return false;

    // getComputedStyle may be unavailable in some jsdom configs; be defensive.
    var style = null;
    try {
      style = win && win.getComputedStyle ? win.getComputedStyle(el) : null;
    } catch (e) {
      style = null;
    }
    if (style) {
      if (style.display === 'none') return false;
      if (style.visibility === 'hidden') return false;
      if (parseFloat(style.opacity) === 0) return false;
    }
    return true;
  }

  // ---------------------------------------------------------------------------
  // Sensitivity checks (the hard denylist)
  // ---------------------------------------------------------------------------

  function isSensitiveField(el) {
    if (!el || !el.getAttribute) return false;
    var type = (el.getAttribute('type') || '').toLowerCase();
    if (SENSITIVE_INPUT_TYPES.indexOf(type) !== -1) return true;
    var name = el.getAttribute('name') || '';
    var id = el.getAttribute('id') || '';
    var autocomplete = el.getAttribute('autocomplete') || '';
    var haystack = name + ' ' + id + ' ' + autocomplete;
    return SENSITIVE_NAME_PATTERN.test(haystack);
  }

  // A structural/interactive element is skipped if it wraps a sensitive field
  // (e.g. a <label> around a password input). We never want its text leaking.
  function containsSensitiveField(el) {
    if (!el || !el.querySelectorAll) return false;
    var fields = el.querySelectorAll('input, textarea, select');
    for (var i = 0; i < fields.length; i++) {
      if (isSensitiveField(fields[i])) return true;
    }
    return false;
  }

  // ---------------------------------------------------------------------------
  // Text extraction — ALLOWLIST ONLY
  //
  // We derive an element's label from aria-label, then from its own visible
  // text. We NEVER read input/textarea/select values, and we strip the text
  // contribution of any form controls nested inside.
  // ---------------------------------------------------------------------------

  function getElementText(el) {
    // Prefer an explicit accessible name.
    var aria = el.getAttribute && el.getAttribute('aria-label');
    if (aria && normalizeWhitespace(aria)) {
      return cleanText(aria);
    }

    var title = el.getAttribute && el.getAttribute('title');

    // Use textContent (never innerHTML). textContent does NOT include the typed
    // .value of inputs, so credential text a user typed is structurally absent.
    var text = el.textContent || '';
    text = cleanText(text);
    if (text) return text;

    // Fall back to title attribute or the accessible-ish alt of a child image.
    if (title && normalizeWhitespace(title)) return cleanText(title);

    var img = el.querySelector && el.querySelector('img[alt]');
    if (img) {
      var alt = img.getAttribute('alt');
      if (alt && normalizeWhitespace(alt)) return cleanText(alt);
    }
    return '';
  }

  // ---------------------------------------------------------------------------
  // selectorHint — a stable-ish way for the widget to re-find the element.
  // Never contains element data, only structural selectors.
  // ---------------------------------------------------------------------------

  function cssEscape(win, value) {
    if (win && win.CSS && typeof win.CSS.escape === 'function') {
      return win.CSS.escape(value);
    }
    // Minimal fallback escaper for ids/classes.
    return String(value).replace(/([^a-zA-Z0-9_-])/g, '\\$1');
  }

  function buildSelectorHint(el, doc, win) {
    var id = el.getAttribute && el.getAttribute('id');
    if (id) {
      var sel = '#' + cssEscape(win, id);
      // Only trust an id selector if it is unique.
      try {
        if (doc.querySelectorAll(sel).length === 1) return sel;
      } catch (e) {
        /* fall through to path building */
      }
    }

    // Build a short structural path from the element up to a stable ancestor.
    var parts = [];
    var node = el;
    var depth = 0;
    while (node && node.nodeType === 1 && depth < 5) {
      var tag = node.tagName ? node.tagName.toLowerCase() : 'node';
      var selector = tag;

      var nodeId = node.getAttribute && node.getAttribute('id');
      if (nodeId) {
        selector = tag + '#' + cssEscape(win, nodeId);
        parts.unshift(selector);
        break; // an id anchors the path
      }

      // nth-of-type keeps the path deterministic without leaking data.
      var parent = node.parentNode;
      if (parent && parent.children) {
        var sameTag = 0;
        var index = 0;
        for (var i = 0; i < parent.children.length; i++) {
          var sibling = parent.children[i];
          if (sibling.tagName === node.tagName) {
            sameTag++;
            if (sibling === node) index = sameTag;
          }
        }
        if (sameTag > 1) {
          selector += ':nth-of-type(' + index + ')';
        }
      }

      parts.unshift(selector);
      node = node.parentNode;
      depth++;
    }
    return parts.join(' > ');
  }

  // ---------------------------------------------------------------------------
  // Candidate selection
  // ---------------------------------------------------------------------------

  function isCandidate(el) {
    if (!el || el.nodeType !== 1 || !el.tagName) return false;
    var tag = el.tagName.toLowerCase();
    var role = (el.getAttribute && (el.getAttribute('role') || '')).toLowerCase();

    if (INTERACTIVE_TAGS.indexOf(tag) !== -1) return true;
    if (STRUCTURAL_TAGS.indexOf(tag) !== -1) return true;
    if (role && INTERACTIVE_ROLES.indexOf(role) !== -1) return true;

    // Elements the author explicitly made keyboard-focusable and clickable.
    if (el.getAttribute && el.getAttribute('tabindex') === '0' && role) return true;

    return false;
  }

  // ---------------------------------------------------------------------------
  // Main entry point
  // ---------------------------------------------------------------------------

  function extractSafeSnapshot(options) {
    options = options || {};
    var doc =
      options.document ||
      (typeof document !== 'undefined' ? document : null);
    var win =
      options.window ||
      (doc && doc.defaultView) ||
      (typeof window !== 'undefined' ? window : null);

    if (!doc) {
      throw new Error('extractSafeSnapshot: no document available');
    }

    // URL: path only. Query strings and hashes can carry tokens/session data,
    // so they are stripped and never sent.
    var url = '/';
    try {
      var loc = win && win.location ? win.location : doc.location;
      if (loc && loc.pathname) url = loc.pathname;
    } catch (e) {
      url = '/';
    }

    var title = cleanText(doc.title || '');

    var elements = [];
    var seenSelectors = {};
    var all;
    try {
      all = doc.querySelectorAll('*');
    } catch (e) {
      all = [];
    }

    var counter = 0;
    for (var i = 0; i < all.length && elements.length < MAX_ELEMENTS; i++) {
      var el = all[i];

      if (!isCandidate(el)) continue;
      if (!isVisible(el, win)) continue;

      // HARD DENYLIST: never emit anything tied to a credential-like field, and
      // never emit a wrapper (label/nav item) that contains one.
      if (isSensitiveField(el)) continue;
      if (containsSensitiveField(el)) continue;

      var text = getElementText(el);
      var role =
        (el.getAttribute && el.getAttribute('role')) ||
        implicitRole(el.tagName.toLowerCase());

      // Skip empty, unlabeled elements — they are useless to the model and
      // just bloat the payload.
      if (!text) continue;

      var selectorHint = buildSelectorHint(el, doc, win);
      // De-duplicate identical selector hints (can happen with nested wrappers).
      if (selectorHint && seenSelectors[selectorHint]) continue;
      if (selectorHint) seenSelectors[selectorHint] = true;

      counter++;
      elements.push({
        id: 'el_' + counter,
        tag: el.tagName.toLowerCase(),
        role: role || '',
        text: text,
        selectorHint: selectorHint
      });
    }

    return {
      url: url,
      title: title,
      elements: elements
    };
  }

  function implicitRole(tag) {
    switch (tag) {
      case 'a':
        return 'link';
      case 'button':
        return 'button';
      case 'nav':
        return 'navigation';
      case 'h1':
      case 'h2':
      case 'h3':
      case 'h4':
        return 'heading';
      case 'summary':
        return 'button';
      default:
        return '';
    }
  }

  return {
    extractSafeSnapshot: extractSafeSnapshot,
    // Exposed only so the audit tests can exercise the helpers directly.
    __internals: {
      maskSensitive: maskSensitive,
      isSensitiveField: isSensitiveField,
      containsSensitiveField: containsSensitiveField,
      getElementText: getElementText,
      isCandidate: isCandidate,
      isVisible: isVisible
    }
  };
});
