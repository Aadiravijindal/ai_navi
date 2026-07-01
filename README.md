# AI Customer-Care & Navigation Assistant (MVP)

A small embeddable widget (a circular button, bottom-right) that any website can install. It's a **continuous conversational assistant**: the user speaks or types in **any language**, and the AI detects that language automatically and replies — by voice and text — in the same language.

It does three things in one ongoing conversation:

1. **Guides navigation** — when the next step is a click, it highlights the right element and speaks the instruction, one step at a time, across pages.
2. **Answers questions** — company/FAQ questions (hours, services, policies) from a per-site knowledge base.
3. **Hands off to a human** — when it can't help or you ask for a person, it shows **Call** and **Email** buttons for customer care.

You can change your mind mid-conversation ("ok found it, now I want X") and it follows along. Turn on the mic for **continuous listening** — it keeps hearing you turn after turn; say **"stop"** (in any language) to stop listening.

**It never clicks anything itself. The human always clicks.**

---

## How it works

```
User opens the chat → speaks/types anything, in any language
        ↓
Widget captures a SANITIZED snapshot of the page's interactive elements
        ↓
POST /api/guide  { message, pageSnapshot, conversationHistory }
        ↓
Backend picks the site's company knowledge + calls Claude →
   { reply, detectedLanguage, targetElementId, isGoalComplete, escalate, supportContact }
        ↓
Widget shows + speaks the reply (in the detected language). If a click is needed
it highlights the element and waits; if escalating, it shows Call/Email buttons.
        ↓
User clicks / keeps chatting → conversation continues across pages
```

No vision / screenshots. DOM/accessibility-tree extraction only — faster, cheaper, and far easier to guarantee is privacy-safe, because we control exactly what leaves the page.

### Language & voice notes
- **Text** input auto-detects language immediately. **Spoken** language: browsers' Web Speech API needs a language hint up front, so voice starts in your browser's language and switches to the detected language after your first message (best possible without a paid cloud speech service).
- Voice (mic + spoken replies) works best in **Chrome** and needs microphone permission. Typing works everywhere.

---

## Project layout

```
server/
  index.js               Express server + POST /api/guide (+ serves demos & widget)
  prompt.js              Conversational system prompt + message builder
  companies.js           Per-site knowledge base + support contacts
widget/
  extractSafeSnapshot.js THE privacy boundary — the only code that reads the page
  widget.js              Chat UI, continuous voice, TTS, highlight, human handoff
tests/
  extractSafeSnapshot.test.js   Audit tests proving no data leaks
demos/
  meridian-bank/         Top-nav layout
  civichub/              Sidebar layout
  wellportal/            Tabbed layout
  homeguard/             Card layout
  assets/demo.css        Shared demo styling
```

---

## Running it locally

Requirements: Node 18+ and an Anthropic API key.

```bash
npm install
cp .env.example .env        # then set ANTHROPIC_API_KEY
# The SDK reads ANTHROPIC_API_KEY from the environment:
export ANTHROPIC_API_KEY=sk-ant-...
npm start
```

Open <http://localhost:3000> and pick a demo. Click the 🧭 bubble (bottom-right), then either type a message or tap the 🎤 mic and talk.

Things to try:

| Demo | Layout | Navigation | A question it can answer |
|------|--------|-----------|--------------------------|
| Meridian Bank | top nav | "where are my yearly audits" | "what are your support hours?" |
| CivicHub | sidebar | "how do I file my taxes" | "how long do records requests take?" |
| WellPortal | tabs | "show me my test results" | "how do I book an appointment?" |
| HomeGuard | cards | "find my payment history" | "what does my policy cover?" |

Try mid-conversation changes ("ok found it — now show me billing"), other languages ("dónde están mis auditorías anuales", Hindi, etc.), and asking for a human ("I want to talk to someone") to see the Call/Email handoff.

The demos deliberately bury targets 2–4 clicks deep behind ambiguous labels ("Lab Reports" for test results, "Billing & Payments" for payment history) to stress-test semantic matching. Add `?debug=1` to any URL to see the model's reasoning under each reply.

---

## Running the tests

```bash
npm test
```

The tests (`node:test` + `jsdom`) focus on the privacy boundary and assert the extraction code **never** emits typed input values, credential fields, or unmasked sensitive patterns.

---

## Privacy & security model

All of these are enforced in **code** (`widget/extractSafeSnapshot.js`), not merely requested in the prompt:

**Allowlist — the only things extracted:**
- tag name, `role` / `aria-label`
- visible text of clickable/structural elements (buttons, links, headings, nav items, tabs)
- page title and URL **path** (query string stripped — it can carry tokens)
- a generated `selectorHint` so the widget can re-find the element

**Hard denylist — never extracted:**
- `.value` of any `<input>`, `<textarea>`, `<select>` (any type)
- any credential-like field (`type=password/email`, or name/id containing `pass|pin|ssn|card|account|otp|token`) — and the label wrapping it
- `innerHTML` of forms
- text matching sensitive patterns (6+ digit runs, card numbers, emails, SSNs) — **masked to `[redacted]` before sending**
- cookies, localStorage, sessionStorage (the extractor never touches them)
- screenshots (not used in this MVP at all)

**Behavioral:**
- The widget reads the page only when the user has explicitly opened it and made a request.
- Server logs only site name, step number, and success/fail — never extracted content or the goal text.

The extraction function is a single, isolated, well-commented module so it is easy to audit. It is the one file that most warrants a careful review pass.

---

## API contract

`POST /api/guide`

Request:
```json
{
  "message": "where are my yearly audits",
  "pageSnapshot": {
    "url": "/meridian-bank/dashboard.html",
    "title": "Meridian Bank - Dashboard",
    "elements": [
      { "id": "el_1", "tag": "a", "role": "link", "text": "Statements", "selectorHint": "#nav-statements" }
    ]
  },
  "conversationHistory": []
}
```

`message` may be empty on an auto-continue turn (right after the user navigates to a new page). The backend picks the company knowledge base from `pageSnapshot.url`.

Response:
```json
{
  "reply": "Tap 'Statements' at the top, then I'll show you the next step.",
  "detectedLanguage": "en-US",
  "targetElementId": "el_1",
  "isGoalComplete": false,
  "escalate": false,
  "supportContact": null,
  "reasoning": "Yearly audits live under Statements."
}
```

- `reply` is shown in chat **and** spoken aloud, in `detectedLanguage`.
- `targetElementId` is set only when a click is the next step (validated against the snapshot), else `null`.
- When handing off to a human, `escalate` is `true` and `supportContact` carries the company's `{ name, phone, email }` for the Call/Email buttons.

Per-site company knowledge (name, support contacts, FAQ) lives in `server/companies.js`, keyed by URL path prefix.

---

## Configuration

Environment variables (see `.env.example`):

- `ANTHROPIC_API_KEY` — required for `/api/guide`.
- `PORT` — server port (default `3000`).
- `GUIDE_MODEL` — Claude model id (default `claude-opus-4-8`).

Embed the widget on any page with two script tags:

```html
<script src="/widget/extractSafeSnapshot.js"></script>
<script src="/widget/widget.js" data-endpoint="/api/guide"></script>
```

---

## Non-goals for this MVP

- No auto-clicking — the human always performs the click.
- No screenshots / vision model.
- No accounts, memory, or database.
- No real bank/gov integration — demo sites only.
- Local/dev demo only; no production auth or hosting concerns.
