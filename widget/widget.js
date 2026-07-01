/*
 * widget.js — AI Customer-Care & Navigation Assistant (embeddable).
 *
 * Install on any page with:
 *   <script src="/widget/extractSafeSnapshot.js"></script>
 *   <script src="/widget/widget.js" data-endpoint="/api/guide"></script>
 *
 * What it does:
 *   - Floating bubble (bottom-right) opens a CHAT panel.
 *   - The user talks or types, in ANY language — the assistant auto-detects the
 *     language and replies (voice + text) in that same language.
 *   - Continuous voice: turn on the mic and it keeps listening turn after turn.
 *     Saying "stop" (in many languages) turns listening off.
 *   - It answers questions about the company AND guides navigation: when a click
 *     is the next step it highlights the element and waits — it NEVER clicks.
 *   - The user can change their mind mid-conversation ("ok found it, now I want…")
 *     and it follows along, keeping context across pages.
 *   - If it can't help (or the user asks for a person) it offers Call / Email
 *     buttons to reach customer care.
 *
 * Privacy: page reading goes only through extractSafeSnapshot (allowlist + hard
 * denylist + masking). This file uses one namespaced sessionStorage key for its
 * OWN conversation state so the chat survives full-page navigations.
 */

(function () {
  'use strict';

  if (window.__aiNaviLoaded) return;
  window.__aiNaviLoaded = true;

  var currentScript = document.currentScript;
  var ENDPOINT =
    (currentScript && currentScript.getAttribute('data-endpoint')) || '/api/guide';
  var STORAGE_KEY = '__ai_navi_chat';

  var debugMode = /[?&]debug=1\b/.test(window.location.search);

  // Words that end continuous listening, across several languages.
  var STOP_WORDS = [
    'stop', 'stop it', 'stop listening', 'quiet', 'be quiet', 'pause', 'cancel', 'that\'s all',
    'para', 'parar', 'detente', 'alto', 'silencio', 'ya', 'basta',
    'रुको', 'बंद करो', 'रुक जाओ', 'बस',
    'arrête', 'arrete', 'tais-toi', 'silence',
    '停', '停止', '安静', '别说了',
    'やめて', '止まって', '静かに',
    'stopp', 'halt', 'ruhe',
    'pare', 'parar', 'chega',
    'توقف', 'قف', 'اسكت'
  ];

  // --- Persisted conversation state -----------------------------------------
  function loadState() {
    try {
      var raw = window.sessionStorage.getItem(STORAGE_KEY);
      return raw ? JSON.parse(raw) : null;
    } catch (e) {
      return null;
    }
  }
  function saveState() {
    try {
      window.sessionStorage.setItem(
        STORAGE_KEY,
        JSON.stringify({
          conversationHistory: state.conversationHistory,
          transcript: state.transcript,
          voiceMode: state.voiceMode,
          resumeOnLoad: state.resumeOnLoad,
          currentLang: state.currentLang,
          started: state.started
        })
      );
    } catch (e) {
      /* ignore */
    }
  }
  function clearState() {
    try {
      window.sessionStorage.removeItem(STORAGE_KEY);
    } catch (e) {
      /* ignore */
    }
  }

  var saved = loadState();
  var state = {
    conversationHistory: (saved && saved.conversationHistory) || [],
    transcript: (saved && saved.transcript) || [], // [{role, text}] for redrawing the chat
    voiceMode: (saved && saved.voiceMode) || false,
    resumeOnLoad: (saved && saved.resumeOnLoad) || false,
    currentLang: (saved && saved.currentLang) || navigator.language || 'en-US',
    started: (saved && saved.started) || false
  };

  var els = {};
  var busy = false; // a request is in flight

  // --- Styles ---------------------------------------------------------------
  function injectStyles() {
    if (document.getElementById('ai-navi-styles')) return;
    var css = [
      '#ai-navi-bubble{position:fixed;right:20px;bottom:20px;width:60px;height:60px;border-radius:50%;',
      'background:#2563eb;color:#fff;border:none;box-shadow:0 6px 20px rgba(0,0,0,.25);cursor:pointer;',
      'z-index:2147483000;display:flex;align-items:center;justify-content:center;font-size:26px;transition:transform .15s;}',
      '#ai-navi-bubble:hover{transform:scale(1.06);}',
      '#ai-navi-panel{position:fixed;right:20px;bottom:92px;width:340px;max-width:calc(100vw - 40px);height:520px;',
      'max-height:calc(100vh - 120px);background:#fff;border-radius:16px;box-shadow:0 12px 40px rgba(0,0,0,.3);',
      'z-index:2147483000;font-family:-apple-system,Segoe UI,Roboto,Helvetica,Arial,sans-serif;color:#111;',
      'overflow:hidden;display:none;flex-direction:column;}',
      '#ai-navi-panel.open{display:flex;}',
      '.ai-navi-header{background:#2563eb;color:#fff;padding:12px 16px;font-weight:600;display:flex;',
      'align-items:center;justify-content:space-between;flex:0 0 auto;}',
      '.ai-navi-header .ai-navi-close{background:none;border:none;color:#fff;font-size:22px;cursor:pointer;line-height:1;}',
      '.ai-navi-msgs{flex:1 1 auto;overflow-y:auto;padding:14px;background:#f8fafc;display:flex;flex-direction:column;gap:8px;}',
      '.ai-navi-msg{max-width:82%;padding:9px 12px;border-radius:14px;font-size:14px;line-height:1.4;word-wrap:break-word;}',
      '.ai-navi-msg.assistant{background:#fff;border:1px solid #e5e7eb;align-self:flex-start;border-bottom-left-radius:4px;}',
      '.ai-navi-msg.user{background:#2563eb;color:#fff;align-self:flex-end;border-bottom-right-radius:4px;}',
      '.ai-navi-msg.system{background:#eef2ff;color:#3730a3;align-self:center;font-size:12px;text-align:center;max-width:95%;}',
      '.ai-navi-reason{align-self:flex-start;font-size:11px;color:#9ca3af;margin:-4px 0 2px 2px;max-width:90%;}',
      '.ai-navi-actions{align-self:flex-start;display:flex;gap:8px;flex-wrap:wrap;margin-top:2px;}',
      '.ai-navi-actions a{background:#059669;color:#fff;text-decoration:none;padding:8px 12px;border-radius:10px;',
      'font-size:13px;font-weight:600;}',
      '.ai-navi-actions a.email{background:#0ea5e9;}',
      '.ai-navi-typing{align-self:flex-start;color:#9ca3af;font-size:13px;padding:4px 6px;}',
      '.ai-navi-inputbar{flex:0 0 auto;border-top:1px solid #e5e7eb;padding:10px;display:flex;gap:8px;align-items:center;background:#fff;}',
      '.ai-navi-mic{width:42px;height:42px;flex:0 0 auto;border-radius:50%;border:1px solid #d1d5db;background:#f9fafb;',
      'cursor:pointer;font-size:19px;display:flex;align-items:center;justify-content:center;}',
      '.ai-navi-mic.listening{background:#ef4444;color:#fff;border-color:#ef4444;animation:ai-navi-pulse 1s infinite;}',
      '.ai-navi-input{flex:1;padding:10px 12px;border:1px solid #d1d5db;border-radius:20px;font-size:14px;outline:none;}',
      '.ai-navi-input:focus{border-color:#2563eb;}',
      '.ai-navi-send{width:42px;height:42px;flex:0 0 auto;border-radius:50%;border:none;background:#2563eb;color:#fff;',
      'font-size:18px;cursor:pointer;}',
      '.ai-navi-send:disabled{opacity:.5;cursor:default;}',
      '.ai-navi-hintbar{flex:0 0 auto;font-size:11px;color:#9ca3af;text-align:center;padding:0 10px 8px;background:#fff;}',
      '.ai-navi-hintbar button{background:none;border:none;color:#9ca3af;text-decoration:underline;cursor:pointer;font-size:11px;}',
      '#ai-navi-highlight{position:absolute;border:3px solid #2563eb;border-radius:10px;box-shadow:0 0 0 4px rgba(37,99,235,.25);',
      'pointer-events:none;z-index:2147482000;transition:all .12s ease;animation:ai-navi-glow 1.2s infinite;display:none;}',
      '#ai-navi-arrow{position:absolute;pointer-events:none;z-index:2147482001;font-size:34px;color:#2563eb;',
      'text-shadow:0 2px 6px rgba(0,0,0,.3);animation:ai-navi-bounce 1s infinite;display:none;}',
      '@keyframes ai-navi-pulse{0%{box-shadow:0 0 0 0 rgba(239,68,68,.6);}70%{box-shadow:0 0 0 10px rgba(239,68,68,0);}100%{box-shadow:0 0 0 0 rgba(239,68,68,0);}}',
      '@keyframes ai-navi-glow{0%,100%{box-shadow:0 0 0 4px rgba(37,99,235,.25);}50%{box-shadow:0 0 0 8px rgba(37,99,235,.12);}}',
      '@keyframes ai-navi-bounce{0%,100%{transform:translateY(0);}50%{transform:translateY(-6px);}}'
    ].join('');
    var style = document.createElement('style');
    style.id = 'ai-navi-styles';
    style.textContent = css;
    document.head.appendChild(style);
  }

  // --- UI -------------------------------------------------------------------
  function buildUI() {
    var bubble = document.createElement('button');
    bubble.id = 'ai-navi-bubble';
    bubble.setAttribute('aria-label', 'Open assistant');
    bubble.textContent = '🧭';
    bubble.addEventListener('click', togglePanel);
    document.body.appendChild(bubble);

    var panel = document.createElement('div');
    panel.id = 'ai-navi-panel';
    panel.innerHTML =
      '<div class="ai-navi-header"><span>Assistant</span>' +
      '<button class="ai-navi-close" aria-label="Close">×</button></div>' +
      '<div class="ai-navi-msgs"></div>' +
      '<div class="ai-navi-inputbar">' +
      '<button class="ai-navi-mic" aria-label="Talk">🎤</button>' +
      '<input class="ai-navi-input" type="text" placeholder="Type or tap the mic…" />' +
      '<button class="ai-navi-send" aria-label="Send">➤</button>' +
      '</div>' +
      '<div class="ai-navi-hintbar">Speak or type in any language. <button class="ai-navi-end">End chat</button></div>';
    document.body.appendChild(panel);

    els.bubble = bubble;
    els.panel = panel;
    els.close = panel.querySelector('.ai-navi-close');
    els.msgs = panel.querySelector('.ai-navi-msgs');
    els.mic = panel.querySelector('.ai-navi-mic');
    els.input = panel.querySelector('.ai-navi-input');
    els.send = panel.querySelector('.ai-navi-send');
    els.end = panel.querySelector('.ai-navi-end');

    els.close.addEventListener('click', function () {
      els.panel.classList.remove('open');
      disableVoice();
    });
    els.send.addEventListener('click', onSendClicked);
    els.input.addEventListener('keydown', function (e) {
      if (e.key === 'Enter') onSendClicked();
    });
    els.mic.addEventListener('click', toggleVoice);
    els.end.addEventListener('click', endChat);

    // Redraw any prior conversation (survives navigation).
    for (var i = 0; i < state.transcript.length; i++) {
      var t = state.transcript[i];
      renderMessage(t.role, t.text, { persist: false });
    }
    if (!state.transcript.length) {
      renderMessage(
        'assistant',
        'Hi! I can help you find things on this site or answer questions. What are you looking for?',
        { persist: false }
      );
    }
    if (state.voiceMode) els.mic.classList.add('listening');
  }

  function togglePanel() {
    els.panel.classList.toggle('open');
    if (els.panel.classList.contains('open')) {
      scrollMsgs();
      els.input.focus();
    } else {
      disableVoice();
    }
  }

  function openPanel() {
    els.panel.classList.add('open');
    scrollMsgs();
  }

  function scrollMsgs() {
    if (els.msgs) els.msgs.scrollTop = els.msgs.scrollHeight;
  }

  function renderMessage(role, text, opts) {
    opts = opts || {};
    if (!text) return;
    var div = document.createElement('div');
    div.className = 'ai-navi-msg ' + role;
    div.textContent = text;
    els.msgs.appendChild(div);
    scrollMsgs();
    if (opts.persist !== false) {
      state.transcript.push({ role: role, text: text });
      saveState();
    }
  }

  function renderReason(text) {
    if (!debugMode || !text) return;
    var div = document.createElement('div');
    div.className = 'ai-navi-reason';
    div.textContent = '💭 ' + text;
    els.msgs.appendChild(div);
    scrollMsgs();
  }

  function renderHandoff(contact) {
    if (!contact) return;
    var wrap = document.createElement('div');
    wrap.className = 'ai-navi-actions';
    if (contact.phone) {
      var call = document.createElement('a');
      call.href = 'tel:' + contact.phone.replace(/[^+\d]/g, '');
      call.textContent = '📞 Call ' + (contact.phone || 'us');
      wrap.appendChild(call);
    }
    if (contact.email) {
      var mail = document.createElement('a');
      mail.className = 'email';
      mail.href = 'mailto:' + contact.email;
      mail.textContent = '✉️ Email';
      wrap.appendChild(mail);
    }
    els.msgs.appendChild(wrap);
    scrollMsgs();
  }

  var typingEl = null;
  function showTyping() {
    if (typingEl) return;
    typingEl = document.createElement('div');
    typingEl.className = 'ai-navi-typing';
    typingEl.textContent = '…';
    els.msgs.appendChild(typingEl);
    scrollMsgs();
  }
  function hideTyping() {
    if (typingEl && typingEl.parentNode) typingEl.parentNode.removeChild(typingEl);
    typingEl = null;
  }

  // --- Text-to-speech -------------------------------------------------------
  var speaking = false;

  function pickVoice(lang) {
    if (!window.speechSynthesis) return null;
    var voices = window.speechSynthesis.getVoices() || [];
    var base = (lang || '').toLowerCase().split('-')[0];
    var exact = null;
    var partial = null;
    for (var i = 0; i < voices.length; i++) {
      var vl = (voices[i].lang || '').toLowerCase();
      if (vl === (lang || '').toLowerCase()) exact = voices[i];
      else if (vl.split('-')[0] === base && !partial) partial = voices[i];
    }
    return exact || partial || null;
  }

  function speak(text, lang) {
    if (!('speechSynthesis' in window) || !text) return;
    try {
      window.speechSynthesis.cancel();
      // Pause listening while we talk so the mic doesn't hear the assistant.
      speaking = true;
      if (recognizing) safeStopRecognition();

      var u = new SpeechSynthesisUtterance(text);
      u.lang = lang || state.currentLang || 'en-US';
      var v = pickVoice(u.lang);
      if (v) u.voice = v;
      u.rate = 0.98;
      u.onend = u.onerror = function () {
        speaking = false;
        // Resume continuous listening after speaking.
        if (state.voiceMode && els.panel.classList.contains('open')) {
          startRecognition();
        }
      };
      window.speechSynthesis.speak(u);
    } catch (e) {
      speaking = false;
    }
  }

  // --- Speech-to-text (continuous) -----------------------------------------
  var recognition = null;
  var recognizing = false;
  var interim = '';

  function getRecognizer() {
    var SR = window.SpeechRecognition || window.webkitSpeechRecognition;
    if (!SR) return null;
    if (recognition) return recognition;
    recognition = new SR();
    recognition.continuous = true;
    recognition.interimResults = true;
    recognition.maxAlternatives = 1;

    recognition.addEventListener('start', function () {
      recognizing = true;
    });
    recognition.addEventListener('result', function (e) {
      var finalText = '';
      interim = '';
      for (var i = e.resultIndex; i < e.results.length; i++) {
        var r = e.results[i];
        if (r.isFinal) finalText += r[0].transcript;
        else interim += r[0].transcript;
      }
      if (interim) els.input.value = interim;
      if (finalText.trim()) {
        els.input.value = '';
        handleVoiceFinal(finalText.trim());
      }
    });
    recognition.addEventListener('end', function () {
      recognizing = false;
      // Auto-restart while in voice mode and not currently speaking.
      if (state.voiceMode && !speaking && els.panel.classList.contains('open')) {
        setTimeout(startRecognition, 250);
      }
    });
    recognition.addEventListener('error', function (ev) {
      // 'no-speech' / 'aborted' are normal; 'not-allowed' means no mic permission.
      if (ev.error === 'not-allowed' || ev.error === 'service-not-allowed') {
        state.voiceMode = false;
        els.mic.classList.remove('listening');
        renderMessage('system', 'Microphone permission is off — you can still type.');
      }
    });
    return recognition;
  }

  function startRecognition() {
    var rec = getRecognizer();
    if (!rec || recognizing || speaking) return;
    try {
      rec.lang = state.currentLang || navigator.language || 'en-US';
      rec.start();
    } catch (e) {
      /* start() throws if already started — ignore */
    }
  }
  function safeStopRecognition() {
    if (recognition && recognizing) {
      try {
        recognition.stop();
      } catch (e) {
        /* ignore */
      }
    }
  }

  function enableVoice() {
    var rec = getRecognizer();
    if (!rec) {
      renderMessage('system', 'Voice isn\'t supported in this browser — please type. (Chrome works best.)');
      return;
    }
    state.voiceMode = true;
    saveState();
    els.mic.classList.add('listening');
    startRecognition();
  }
  function disableVoice() {
    state.voiceMode = false;
    saveState();
    els.mic.classList.remove('listening');
    safeStopRecognition();
  }
  function toggleVoice() {
    if (state.voiceMode) disableVoice();
    else enableVoice();
  }

  function isStopWord(text) {
    var t = text.trim().toLowerCase().replace(/[.!?]+$/, '');
    if (t.length > 16) return false; // stop commands are short
    for (var i = 0; i < STOP_WORDS.length; i++) {
      if (t === STOP_WORDS[i]) return true;
    }
    return false;
  }

  function handleVoiceFinal(text) {
    if (isStopWord(text)) {
      disableVoice();
      renderMessage('system', 'Okay, I\'ve stopped listening. Tap the mic to talk again.');
      return;
    }
    sendMessage(text);
  }

  // --- Highlight overlay ----------------------------------------------------
  var highlightEl = null, arrowEl = null, trackedTarget = null;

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
    } catch (e) {}
    positionOverlay();
  }
  function hideHighlight() {
    trackedTarget = null;
    if (highlightEl) highlightEl.style.display = 'none';
    if (arrowEl) arrowEl.style.display = 'none';
  }
  window.addEventListener('scroll', positionOverlay, true);
  window.addEventListener('resize', positionOverlay);

  // --- Snapshot helpers -----------------------------------------------------
  function findInSnapshot(snapshot, id) {
    for (var i = 0; i < snapshot.elements.length; i++) {
      if (snapshot.elements[i].id === id) return snapshot.elements[i];
    }
    return null;
  }
  function resolveDom(selectorHint) {
    if (!selectorHint) return null;
    try {
      return document.querySelector(selectorHint);
    } catch (e) {
      return null;
    }
  }

  // --- Conversation turn ----------------------------------------------------
  function onSendClicked() {
    var text = (els.input.value || '').trim();
    if (!text || busy) return;
    els.input.value = '';
    sendMessage(text);
  }

  function sendMessage(text) {
    // A visible, user-initiated message.
    renderMessage('user', text);
    sendTurn(text);
  }

  function sendTurn(message) {
    if (busy) return;
    busy = true;
    els.send.disabled = true;
    hideHighlight();
    showTyping();

    var snapshot;
    try {
      snapshot = window.extractSafeSnapshot({ document: document, window: window });
    } catch (e) {
      hideTyping();
      busy = false;
      els.send.disabled = false;
      renderMessage('system', 'I couldn\'t read this page.');
      return;
    }

    fetch(ENDPOINT, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        message: message,
        pageSnapshot: snapshot,
        conversationHistory: state.conversationHistory,
        uiLanguageHint: navigator.language || 'en-US'
      })
    })
      .then(function (res) {
        if (!res.ok) return res.json().then(function (j) { throw new Error(j.error || 'Request failed'); });
        return res.json();
      })
      .then(function (decision) {
        hideTyping();
        busy = false;
        els.send.disabled = false;
        handleReply(decision, snapshot, message);
      })
      .catch(function (err) {
        hideTyping();
        busy = false;
        els.send.disabled = false;
        renderMessage('system', 'Sorry, something went wrong: ' + (err.message || 'error'));
      });
  }

  function handleReply(decision, snapshot, userMessage) {
    // Track detected language for TTS + future recognition.
    if (decision.detectedLanguage) state.currentLang = decision.detectedLanguage;

    // Update model-visible history (natural user/assistant turns).
    state.conversationHistory.push({
      role: 'user',
      content: userMessage && userMessage.trim() ? userMessage.trim() : '(navigated to a new page)'
    });
    state.conversationHistory.push({ role: 'assistant', content: decision.reply || '' });
    state.started = true;

    renderMessage('assistant', decision.reply);
    renderReason(decision.reasoning);
    speak(decision.reply, state.currentLang);

    if (decision.escalate && decision.supportContact) {
      renderHandoff(decision.supportContact);
    }

    if (decision.targetElementId) {
      var info = findInSnapshot(snapshot, decision.targetElementId);
      var dom = info ? resolveDom(info.selectorHint) : null;
      if (dom) {
        highlight(dom);
        waitForClick(dom);
      }
    }
    saveState();
  }

  function waitForClick(domEl) {
    function onClick() {
      domEl.removeEventListener('click', onClick);
      hideHighlight();
      state.resumeOnLoad = true;
      saveState();

      var navigated = false;
      var onUnload = function () { navigated = true; };
      window.addEventListener('beforeunload', onUnload);
      setTimeout(function () {
        window.removeEventListener('beforeunload', onUnload);
        if (!navigated) {
          // Same-page change (SPA / reveal) — continue the guidance here.
          state.resumeOnLoad = false;
          saveState();
          sendTurn('');
        }
      }, 1000);
    }
    domEl.addEventListener('click', onClick, { once: true });
  }

  // --- End chat -------------------------------------------------------------
  function endChat() {
    disableVoice();
    hideHighlight();
    state.conversationHistory = [];
    state.transcript = [];
    state.resumeOnLoad = false;
    state.started = false;
    clearState();
    els.msgs.innerHTML = '';
    renderMessage(
      'assistant',
      'Chat ended. What else can I help you with?',
      { persist: false }
    );
  }

  // --- Resume across page loads ---------------------------------------------
  function maybeResume() {
    if (state.resumeOnLoad) {
      state.resumeOnLoad = false;
      saveState();
      openPanel();
      // Let the new page render, then ask the assistant for the next step.
      setTimeout(function () {
        if (state.voiceMode) startRecognition();
        sendTurn('');
      }, 600);
    } else if (state.voiceMode && els.panel.classList.contains('open')) {
      startRecognition();
    }
  }

  // Some browsers load voices asynchronously.
  if ('speechSynthesis' in window) {
    window.speechSynthesis.onvoiceschanged = function () {};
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
