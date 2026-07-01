# AI Navigation Co-Pilot (MVP)

A small embeddable widget (a circular button, bottom-right) that any website can install. A user speaks or types a goal in any language — *"where are my yearly audits"* — and the AI reads the page's structure, highlights the correct element, and speaks the instruction in the same language, one step at a time, across multiple pages, until the goal is reached.

**It never clicks anything itself. The human always clicks.**

---

## How it works

```
User opens widget → speaks/types a goal
        ↓
Widget captures a SANITIZED snapshot of the page's interactive elements
        ↓
POST /api/guide  { goal, language, pageSnapshot, conversationHistory }
        ↓
Backend calls Claude → { targetElementId, spokenInstruction, isGoalComplete }
        ↓
Widget highlights that element + speaks the instruction (TTS)
        ↓
User clicks it → loop repeats on the next page → until goal complete
```

No vision / screenshots. DOM/accessibility-tree extraction only — faster, cheaper, and far easier to guarantee is privacy-safe, because we control exactly what leaves the page.

---

## Project layout

```
server/
  index.js               Express server + POST /api/guide (+ serves demos & widget)
  prompt.js              System prompt + structured-output schema
widget/
  extractSafeSnapshot.js THE privacy boundary — the only code that reads the page
  widget.js              Floating bubble, mic/text, TTS, highlight, click-wait loop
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

Open <http://localhost:3000> and pick a demo. Click the 🧭 bubble (bottom-right), type or speak a goal, and press **Guide me**.

Suggested goals:

| Demo | Layout | Try |
|------|--------|-----|
| Meridian Bank | top nav | "where are my yearly audits" |
| CivicHub | sidebar | "how do I file my taxes" |
| WellPortal | tabs | "show me my test results" |
| HomeGuard | cards | "find my payment history" |

The demos deliberately bury the target 2–4 clicks deep and use ambiguous labels (e.g. "Lab Reports" for test results, "Billing & Payments" for payment history) to stress-test the semantic matching.

Add `?debug=1` to any URL (or click **Debug** in the panel) to see each step's reasoning.

Try it in two languages to confirm translation + TTS both ways — e.g. English then Spanish (`"dónde están mis auditorías anuales"`) or Hindi.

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
  "goal": "where are my yearly audits",
  "language": "en",
  "pageSnapshot": {
    "url": "/dashboard",
    "title": "Meridian Bank - Dashboard",
    "elements": [
      { "id": "el_1", "tag": "a", "role": "link", "text": "Statements", "selectorHint": "#nav-statements" }
    ]
  },
  "conversationHistory": []
}
```

Response:
```json
{
  "targetElementId": "el_1",
  "spokenInstruction": "Click 'Statements' at the top of the page.",
  "isGoalComplete": false,
  "reasoning": "Yearly audits are typically filed under Statements."
}
```

When the goal is reached, `targetElementId` is `null` and `isGoalComplete` is `true`.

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
