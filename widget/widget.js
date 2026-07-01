/*
 * widget.js — AI Navigation Co-Pilot (embeddable).
 *
 * Install on any page with:
 *   <script src="/widget/extractSafeSnapshot.js"></script>
 *   <script src="/widget/widget.js" data-endpoint="/api/guide"></script>
 *
 * What it does:
 *   - Renders a floating bubble (bottom-right) that opens a small panel with a
 *     mic button and a text field.
 *   - The user speaks or types a goal in any language.
 *   - The widget captures a SANITIZED snapshot (via extractSafeSnapshot) and
 *     sends {goal, language, pageSnapshot, conversationHistory} to the backend.
 *   - The backend returns the one element to click + a spoken instruction.
 *   - The widget highlights that element (pulsing outline + arrow) and speaks
 *     the instruction. It NEVER clicks — the human always clicks.
 *   - On click, and across page navigations, the loop repeats with the same
 *     original goal until the AI reports the goal is complete.
 *
 * It never reads page cookies/localStorage/sessionStorage as data. It uses one
 * namespaced sessionStorage key to persist ITS OWN navigation session across
 * full-page reloads (the user's goal + step history), so guidance continues
 * seamlessly from page to page.
 */

(function () {
  'use strict';

  if (window.__aiNaviLoaded) return; // guard against double-injection
  window.__aiNaviLoaded = true;

  // --- Config ---------------------------------------------------------------
  var currentScript = document.currentScript;
  var ENDPOINT =
    (currentScript && currentScript.getAttribute('data-endpoint')) || '/api/guide';
  var STORAGE_KEY = '__ai_navi_session';

  var LANGUAGES = [
    { code: 'en', label: 'English', bcp47: 'en-US' },
    { code: 'es', label: 'Español', bcp47: 'es-ES' },
    { code: 'hi', label: 'हिन्दी', bcp47: 'hi-IN' },
    { code: 'fr', label: 'Français', bcp47: 'fr-FR' },
    { code: 'zh', label: '中文', bcp47: 'zh-CN' },
    { code: 'ja', label: '日本語', bcp47: 'ja-JP' },
    { code: 'de', label: 'Deutsch', bcp47: 'de-DE' },
    { code: 'pt', label: 'Português', bcp47: 'pt-BR' },
    { code: 'ar', label: 'العربية', bcp47: 'ar-SA' }
  ];

  function bcp47(code) {
    for (var i = 0; i < LANGUAGES.length; i++) {
      if (LANGUAGES[i].code === code) return LANGUAGES[i].bcp47;
    }
    return 'en-US';
  }

  // --- Session state (persisted across page loads) --------------------------
  function loadSession() {
    try {
      var raw = window.sessionStorage.getItem(STORAGE_KEY);
      if (!raw) return null;
      return JSON.parse(raw);
    } catch (e) {
      return null;
    }
  }
  function saveSession(state) {
    try {
      window.sessionStorage.setItem(STORAGE_KEY, JSON.stringify(state));
    } catch (e) {
      /* ignore quota / privacy-mode errors */
    }
  }
  function clearSession() {
    try {
      window.sessionStorage.removeItem(STORAGE_KEY);
    } catch (e) {
      /* ignore */
    }
  }

  var session = loadSession() || {
    active: false,
    goal: '',
    language: 'en',
    conversationHistory: [],
    resumeOnLoad: false
  };

  var debugMode = /[?&]debug=1\b/.test(window.location.search);

  // --- Styles (injected so a host site needs no extra CSS include) ----------
  function injectStyles() {
    if (document.getElementById('ai-navi-styles')) return;
    var css = [
      '#ai-navi-bubble{position:fixed;right:20px;bottom:20px;width:60px;height:60px;border-radius:50%;',
      'background:#2563eb;color:#fff;border:none;box-shadow:0 6px 20px rgba(0,0,0,.25);cursor:pointer;',
      'z-index:2147483000;display:flex;align-items:center;justify-content:center;font-size:26px;transition:transform .15s;}',
      '#ai-navi-bubble:hover{transform:scale(1.06);}',
      '#ai-navi-panel{position:fixed;right:20px;bottom:92px;width:320px;max-width:calc(100vw - 40px);',
      'background:#fff;border-radius:16px;box-shadow:0 12px 40px rgba(0,0,0,.3);z-index:2147483000;',
      'font-family:-apple-system,Segoe UI,Roboto,Helvetica,Arial,sans-serif;color:#111;overflow:hidden;display:none;}',
      '#ai-navi-panel.open{display:block;}',
      '.ai-navi-header{background:#2563eb;color:#fff;padding:12px 16px;font-weight:600;display:flex;',
      'align-items:center;justify-content:space-between;}',
      '.ai-navi-header .ai-navi-close{background:none;border:none;color:#fff;font-size:20px;cursor:pointer;line-height:1;}',
      '.ai-navi-body{padding:14px 16px;}',
      '.ai-navi-row{display:flex;gap:8px;align-items:center;margin-top:10px;}',
      '.ai-navi-input{flex:1;padding:10px 12px;border:1px solid #d1d5db;border-radius:10px;font-size:14px;outline:none;}',
      '.ai-navi-input:focus{border-color:#2563eb;}',
      '.ai-navi-select{padding:8px 10px;border:1px solid #d1d5db;border-radius:10px;font-size:13px;background:#fff;}',
      '.ai-navi-btn{background:#2563eb;color:#fff;border:none;border-radius:10px;padding:10px 14px;font-size:14px;',
      'cursor:pointer;font-weight:600;}',
      '.ai-navi-btn:disabled{opacity:.6;cursor:default;}',
      '.ai-navi-mic{width:44px;height:44px;border-radius:50%;border:1px solid #d1d5db;background:#f9fafb;cursor:pointer;',
      'font-size:20px;display:flex;align-items:center;justify-content:center;}',
      '.ai-navi-mic.listening{background:#ef4444;color:#fff;border-color:#ef4444;animation:ai-navi-pulse 1s infinite;}',
      '.ai-navi-status{margin-top:12px;font-size:14px;line-height:1.4;color:#111;min-height:20px;}',
      '.ai-navi-hint{margin-top:6px;font-size:12px;color:#6b7280;}',
      '.ai-navi-debug{margin-top:12px;border-top:1px solid #e5e7eb;padding-top:10px;font-size:12px;color:#374151;',
      'max-height:160px;overflow:auto;display:none;}',
      '.ai-navi-debug.show{display:block;}',
      '.ai-navi-debug .step{margin-bottom:8px;}',
      '.ai-navi-debug .step b{color:#2563eb;}',
      '.ai-navi-footer{display:flex;justify-content:space-between;align-items:center;margin-top:10px;}',
      '.ai-navi-link{background:none;border:none;color:#6b7280;font-size:12px;cursor:pointer;text-decoration:underline;padding:0;}',
      /* Highlight overlay + arrow */
      '#ai-navi-highlight{position:absolute;border:3px solid #2563eb;border-radius:10px;box-shadow:0 0 0 4px rgba(37,99,235,.25);',
      'pointer-events:none;z-index:2147482000;transition:all .12s ease;animation:ai-navi-glow 1.2s infinite;}',
      '#ai-navi-arrow{position:absolute;pointer-events:none;z-index:2147482001;font-size:34px;color:#2563eb;',
      'text-shadow:0 2px 6px rgba(0,0,0,.3);animation:ai-navi-bounce 1s infinite;}',
      '@keyframes ai-navi-pulse{0%{box-shadow:0 0 0 0 rgba(239,68,68,.6);}70%{box-shadow:0 0 0 10px rgba(239,68,68,0);}100%{box-shadow:0 0 0 0 rgba(239,68,68,0);}}',
      '@keyframes ai-navi-glow{0%,100%{box-shadow:0 0 0 4px rgba(37,99,235,.25);}50%{box-shadow:0 0 0 8px rgba(37,99,235,.12);}}',
      '@keyframes ai-navi-bounce{0%,100%{transform:translateY(0);}50%{transform:translateY(-6px);}}'
    ].join('');
    var style = document.createElement('style');
    style.id = 'ai-navi-styles';
    style.textContent = css;
    document.head.appendChild(style);
  }

  // --- DOM: bubble + panel --------------------------------------------------
  var els = {};

  function buildUI() {
    var bubble = document.createElement('button');
    bubble.id = 'ai-navi-bubble';
    bubble.setAttribute('aria-label', 'Open navigation assistant');
    bubble.textContent = '🧭';
    bubble.addEventListener('click', togglePanel);
    document.body.appendChild(bubble);

    var panel = document.createElement('div');
    panel.id = 'ai-navi-panel';
    panel.innerHTML =
      '<div class="ai-navi-header"><span>Navigation Assistant</span>' +
      '<button class="ai-navi-close" aria-label="Close">×</button></div>' +
      '<div class="ai-navi-body">' +
      '<div class="ai-navi-hint">Tell me your goal in any language — I\'ll show you where to click.</div>' +
      '<div class="ai-navi-row">' +
      '<button class="ai-navi-mic" aria-label="Speak">🎤</button>' +
      '<input class="ai-navi-input" type="text" placeholder="e.g. where are my yearly audits" />' +
      '</div>' +
      '<div class="ai-navi-row">' +
      '<select class="ai-navi-select"></select>' +
      '<button class="ai-navi-btn ai-navi-go">Guide me</button>' +
      '</div>' +
      '<div class="ai-navi-status" aria-live="polite"></div>' +
      '<div class="ai-navi-footer">' +
      '<button class="ai-navi-link ai-navi-stop">Stop guidance</button>' +
      '<button class="ai-navi-link ai-navi-debugtoggle">Debug</button>' +
      '</div>' +
      '<div class="ai-navi-debug"></div>' +
      '</div>';
    document.body.appendChild(panel);

    els.bubble = bubble;
    els.panel = panel;
    els.close = panel.querySelector('.ai-navi-close');
    els.mic = panel.querySelector('.ai-navi-mic');
    els.input = panel.querySelector('.ai-navi-input');
    els.select = panel.querySelector('.ai-navi-select');
    els.go = panel.querySelector('.ai-navi-go');
    els.status = panel.querySelector('.ai-navi-status');
    els.stop = panel.querySelector('.ai-navi-stop');
    els.debugToggle = panel.querySelector('.ai-navi-debugtoggle');
    els.debug = panel.querySelector('.ai-navi-debug');

    // Populate languages
    for (var i = 0; i < LANGUAGES.length; i++) {
      var opt = document.createElement('option');
      opt.value = LANGUAGES[i].code;
      opt.textContent = LANGUAGES[i].label;
      els.select.appendChild(opt);
    }
    els.select.value = session.language || 'en';

    els.close.addEventListener('click', function () {
      els.panel.classList.remove('open');
    });
    els.go.addEventListener('click', onGoClicked);
    els.input.addEventListener('keydown', function (e) {
      if (e.key === 'Enter') onGoClicked();
    });
    els.mic.addEventListener('click', toggleMic);
    els.stop.addEventListener('click', stopGuidance);
    els.debugToggle.addEventListener('click', function () {
      els.debug.classList.toggle('show');
    });

    if (debugMode) els.debug.classList.add('show');
  }

  function togglePanel() {
    els.panel.classList.toggle('open');
    if (els.panel.classList.contains('open')) els.input.focus();
  }

  function setStatus(text) {
    if (els.status) els.status.textContent = text || '';
  }

  function addDebug(step, decision, snapshot) {
    if (!els.debug) return;
    var div = document.createElement('div');
    div.className = 'step';
    var target = decision.targetElementId
      ? findElementInSnapshot(snapshot, decision.targetElementId)
      : null;
    div.innerHTML =
      '<b>Step ' + step + '</b> — ' +
      (decision.isGoalComplete ? '✅ goal complete' : 'click: ' + (target ? '“' + escapeHtml(target.text) + '”' : '(none)')) +
      '<br/>reasoning: ' + escapeHtml(decision.reasoning || '') +
      '<br/><i>page: ' + escapeHtml(snapshot.url) + '</i>';
    els.debug.appendChild(div);
    els.debug.scrollTop = els.debug.scrollHeight;
  }

  function escapeHtml(s) {
    return String(s || '').replace(/[&<>"]/g, function (c) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c];
    });
  }

  // --- Speech (TTS + STT) ---------------------------------------------------
  function speak(text, langCode) {
    if (!('speechSynthesis' in window) || !text) return;
    try {
      window.speechSynthesis.cancel();
      var u = new SpeechSynthesisUtterance(text);
      u.lang = bcp47(langCode);
      u.rate = 0.98;
      window.speechSynthesis.speak(u);
    } catch (e) {
      /* TTS is best-effort */
    }
  }

  var recognition = null;
  var listening = false;

  function getRecognizer() {
    var SR = window.SpeechRecognition || window.webkitSpeechRecognition;
    if (!SR) return null;
    if (!recognition) {
      recognition = new SR();
      recognition.continuous = false;
      recognition.interimResults = false;
      recognition.maxAlternatives = 1;
      recognition.addEventListener('result', function (e) {
        var transcript = e.results[0][0].transcript;
        els.input.value = transcript;
      });
      recognition.addEventListener('end', function () {
        listening = false;
        els.mic.classList.remove('listening');
      });
      recognition.addEventListener('error', function () {
        listening = false;
        els.mic.classList.remove('listening');
      });
    }
    return recognition;
  }

  function toggleMic() {
    var rec = getRecognizer();
    if (!rec) {
      setStatus('Speech input is not supported in this browser — please type instead.');
      return;
    }
    if (listening) {
      rec.stop();
      return;
    }
    rec.lang = bcp47(els.select.value);
    try {
      rec.start();
      listening = true;
      els.mic.classList.add('listening');
    } catch (e) {
      listening = false;
    }
  }

  // --- Highlight overlay ----------------------------------------------------
  var highlightEl = null;
  var arrowEl = null;
  var trackedTarget = null;

  function ensureOverlay() {
    if (!highlightEl) {
      highlightEl = document.createElement('div');
      highlightEl.id = 'ai-navi-highlight';
      document.body.appendChild(highlightEl);
    }
    if (!arrowEl) {
      arrowEl = document.createElement('div');
      arrowEl.id = 'ai-navi-arrow';
      arrowEl.textContent = '👉';
      document.body.appendChild(arrowEl);
    }
  }

  function positionOverlay() {
    if (!trackedTarget || !highlightEl) return;
    var rect = trackedTarget.getBoundingClientRect();
    if (rect.width === 0 && rect.height === 0) {
      hideHighlight();
      return;
    }
    var top = rect.top + window.scrollY;
    var left = rect.left + window.scrollX;
    highlightEl.style.top = top - 4 + 'px';
    highlightEl.style.left = left - 4 + 'px';
    highlightEl.style.width = rect.width + 2 + 'px';
    highlightEl.style.height = rect.height + 2 + 'px';
    highlightEl.style.display = 'block';

    arrowEl.style.top = top + rect.height / 2 - 20 + 'px';
    arrowEl.style.left = left - 42 + 'px';
    arrowEl.style.display = 'block';
  }

  function highlight(target) {
    ensureOverlay();
    trackedTarget = target;
    try {
      target.scrollIntoView({ behavior: 'smooth', block: 'center' });
    } catch (e) {
      /* older browsers */
    }
    positionOverlay();
  }

  function hideHighlight() {
    trackedTarget = null;
    if (highlightEl) highlightEl.style.display = 'none';
    if (arrowEl) arrowEl.style.display = 'none';
  }

  window.addEventListener('scroll', positionOverlay, true);
  window.addEventListener('resize', positionOverlay);

  // --- Snapshot / element resolution ----------------------------------------
  function findElementInSnapshot(snapshot, id) {
    for (var i = 0; i < snapshot.elements.length; i++) {
      if (snapshot.elements[i].id === id) return snapshot.elements[i];
    }
    return null;
  }

  function resolveDomElement(selectorHint) {
    if (!selectorHint) return null;
    try {
      return document.querySelector(selectorHint);
    } catch (e) {
      return null;
    }
  }

  // --- The guidance loop ----------------------------------------------------
  var awaitingClick = false;

  function onGoClicked() {
    var goal = (els.input.value || '').trim();
    if (!goal) {
      setStatus('Please tell me what you are looking for.');
      return;
    }
    session = {
      active: true,
      goal: goal,
      language: els.select.value || 'en',
      conversationHistory: [],
      resumeOnLoad: false
    };
    saveSession(session);
    if (els.debug) els.debug.innerHTML = '';
    runStep();
  }

  function stopGuidance() {
    session.active = false;
    session.resumeOnLoad = false;
    clearSession();
    hideHighlight();
    awaitingClick = false;
    setStatus('Guidance stopped.');
  }

  function runStep() {
    if (!session.active) return;
    hideHighlight();
    awaitingClick = false;
    setStatus('Looking at this page…');
    els.go.disabled = true;

    var snapshot;
    try {
      snapshot = window.extractSafeSnapshot({ document: document, window: window });
    } catch (e) {
      setStatus('Could not read the page.');
      els.go.disabled = false;
      return;
    }

    fetch(ENDPOINT, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        goal: session.goal,
        language: session.language,
        pageSnapshot: snapshot,
        conversationHistory: session.conversationHistory
      })
    })
      .then(function (res) {
        if (!res.ok) return res.json().then(function (j) { throw new Error(j.error || 'Request failed'); });
        return res.json();
      })
      .then(function (decision) {
        els.go.disabled = false;
        handleDecision(decision, snapshot);
      })
      .catch(function (err) {
        els.go.disabled = false;
        setStatus('Sorry, something went wrong: ' + (err.message || 'error'));
      });
  }

  function handleDecision(decision, snapshot) {
    var step = session.conversationHistory.length / 2 + 1;
    addDebug(step, decision, snapshot);

    // Record this turn so the next request has context (kept lightweight).
    session.conversationHistory.push({
      role: 'user',
      content:
        'Page "' + snapshot.title + '" (' + snapshot.url + '). Goal: ' + session.goal + '.'
    });
    session.conversationHistory.push({
      role: 'assistant',
      content: JSON.stringify(decision)
    });

    if (decision.isGoalComplete) {
      setStatus(decision.spokenInstruction);
      speak(decision.spokenInstruction, session.language);
      session.active = false;
      session.resumeOnLoad = false;
      saveSession(session);
      hideHighlight();
      return;
    }

    var targetInfo = decision.targetElementId
      ? findElementInSnapshot(snapshot, decision.targetElementId)
      : null;
    var domEl = targetInfo ? resolveDomElement(targetInfo.selectorHint) : null;

    setStatus(decision.spokenInstruction);
    speak(decision.spokenInstruction, session.language);

    if (!domEl) {
      // Model couldn't point at a findable element; keep session alive so the
      // user can act and we can re-evaluate, but don't wait on a phantom click.
      saveSession(session);
      return;
    }

    highlight(domEl);
    waitForClick(domEl);
    saveSession(session);
  }

  function waitForClick(domEl) {
    awaitingClick = true;

    function onClick() {
      cleanup();
      hideHighlight();
      // The click may navigate to a new page (full reload). Persist a flag so
      // the next page auto-resumes; also set a fallback timer for in-page
      // (SPA / reveal) changes where no navigation occurs.
      session.resumeOnLoad = true;
      saveSession(session);

      var navigated = false;
      var onUnload = function () { navigated = true; };
      window.addEventListener('beforeunload', onUnload);

      setTimeout(function () {
        window.removeEventListener('beforeunload', onUnload);
        if (!navigated && session.active) {
          // No navigation happened — same page changed (or nothing did).
          session.resumeOnLoad = false;
          saveSession(session);
          runStep();
        }
      }, 1000);
    }

    function cleanup() {
      awaitingClick = false;
      domEl.removeEventListener('click', onClick);
    }

    domEl.addEventListener('click', onClick, { once: true });
  }

  // --- Resume across page loads ---------------------------------------------
  function maybeResume() {
    if (session.active && session.resumeOnLoad) {
      session.resumeOnLoad = false;
      saveSession(session);
      // Give the new page a moment to render before reading it.
      setTimeout(function () {
        els.panel.classList.add('open');
        runStep();
      }, 500);
    }
  }

  // --- Boot -----------------------------------------------------------------
  function boot() {
    injectStyles();
    buildUI();
    maybeResume();
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', boot);
  } else {
    boot();
  }
})();
