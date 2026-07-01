'use strict';

/*
 * AI Navigation Co-Pilot — backend.
 *
 * Exposes one endpoint, POST /api/guide, which calls the Claude API to decide
 * the next element to click. It also serves the demo sites and the widget so
 * the whole thing runs from a single `npm start`.
 *
 * Statelessness: the client passes conversationHistory back and forth, so the
 * server keeps no per-user state and no database is needed.
 *
 * Logging: we log ONLY demo site name, step number, and success/fail — never
 * the extracted page content, per the privacy rules.
 */

const path = require('path');
const express = require('express');
const Anthropic = require('@anthropic-ai/sdk');

const { SYSTEM_PROMPT, RESPONSE_SCHEMA, buildUserMessage } = require('./prompt');

const PORT = process.env.PORT || 3000;
const MODEL = process.env.GUIDE_MODEL || 'claude-opus-4-8';

const app = express();
app.use(express.json({ limit: '1mb' }));

// The SDK reads ANTHROPIC_API_KEY from the environment. We construct lazily so
// the static demos still serve even if the key is missing.
let client = null;
function getClient() {
  if (!client) client = new Anthropic();
  return client;
}

// --- Minimal, privacy-safe request log ------------------------------------
function logStep(fields) {
  // Only structural metadata — never page content or the goal text.
  const line = {
    ts: new Date().toISOString(),
    site: fields.site || 'unknown',
    step: fields.step,
    outcome: fields.outcome
  };
  console.log('[guide]', JSON.stringify(line));
}

// --- The one endpoint ------------------------------------------------------
app.post('/api/guide', async (req, res) => {
  const body = req.body || {};
  const { goal, language, pageSnapshot } = body;
  const conversationHistory = Array.isArray(body.conversationHistory)
    ? body.conversationHistory
    : [];
  const step = conversationHistory.length + 1;
  const site = (pageSnapshot && pageSnapshot.title) ? 'demo' : 'unknown';

  if (!goal || typeof goal !== 'string') {
    return res.status(400).json({ error: 'Missing "goal" (string).' });
  }
  if (!pageSnapshot || !Array.isArray(pageSnapshot.elements)) {
    return res
      .status(400)
      .json({ error: 'Missing "pageSnapshot" with an elements array.' });
  }
  if (!process.env.ANTHROPIC_API_KEY) {
    logStep({ site, step, outcome: 'no_api_key' });
    return res
      .status(500)
      .json({ error: 'Server is missing ANTHROPIC_API_KEY. See .env.example.' });
  }

  // Reconstruct the message list: prior turns + this turn's page snapshot.
  const messages = [];
  for (const turn of conversationHistory) {
    if (!turn || !turn.role || typeof turn.content !== 'string') continue;
    if (turn.role !== 'user' && turn.role !== 'assistant') continue;
    messages.push({ role: turn.role, content: turn.content });
  }
  messages.push({
    role: 'user',
    content: buildUserMessage({ goal, language, pageSnapshot })
  });

  try {
    const response = await getClient().messages.create({
      model: MODEL,
      max_tokens: 1024,
      system: SYSTEM_PROMPT,
      output_config: {
        format: { type: 'json_schema', schema: RESPONSE_SCHEMA }
      },
      messages
    });

    // With output_config.format the first text block is guaranteed valid JSON.
    const textBlock = response.content.find((b) => b.type === 'text');
    if (!textBlock) throw new Error('No text block in model response');
    const decision = JSON.parse(textBlock.text);

    // Defensive normalization so the client always gets the documented shape.
    const result = {
      targetElementId:
        decision.targetElementId == null ? null : String(decision.targetElementId),
      spokenInstruction: String(decision.spokenInstruction || ''),
      isGoalComplete: Boolean(decision.isGoalComplete),
      reasoning: String(decision.reasoning || '')
    };

    // Guard: if the model named an id that isn't in the snapshot, don't point
    // at a nonexistent element — treat it as "no target".
    if (result.targetElementId) {
      const exists = pageSnapshot.elements.some(
        (el) => el.id === result.targetElementId
      );
      if (!exists) result.targetElementId = null;
    }

    logStep({ site, step, outcome: result.isGoalComplete ? 'complete' : 'step' });
    return res.json(result);
  } catch (err) {
    logStep({ site, step, outcome: 'error' });
    const status = err && err.status ? err.status : 500;
    // Do not echo request content back in errors.
    return res.status(status >= 400 && status < 600 ? status : 500).json({
      error: 'Failed to generate guidance.',
      detail: err && err.message ? err.message : 'unknown error'
    });
  }
});

app.get('/api/health', (_req, res) => {
  res.json({ ok: true, model: MODEL, hasKey: Boolean(process.env.ANTHROPIC_API_KEY) });
});

// --- Static assets: the widget + the four demo sites ----------------------
app.use('/widget', express.static(path.join(__dirname, '..', 'widget')));
app.use('/', express.static(path.join(__dirname, '..', 'demos')));

// Landing page lists the demos.
app.get('/', (_req, res) => {
  res.sendFile(path.join(__dirname, '..', 'demos', 'index.html'));
});

app.listen(PORT, () => {
  console.log(`AI Navigation Co-Pilot running at http://localhost:${PORT}`);
  console.log(`Model: ${MODEL}  |  API key present: ${Boolean(process.env.ANTHROPIC_API_KEY)}`);
});
