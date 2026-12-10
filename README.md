# BriefReady AI Engine

An AI engine that turns a vague client request into clear, structured project requirements. It behaves like an experienced business analyst: **it asks intelligent questions instead of guessing answers**.

It classifies the project, extracts requirements with evidence, generates category-specific and adaptive follow-up questions, prioritises them, and finally produces a project brief that clearly separates confirmed facts from AI suggestions.

No LLM is trained here. The specialisation comes from system instructions, a project knowledge library, structured JSON output and Zod validation.

A ready-to-use dashboard is included at `http://localhost:3000` — no separate frontend build or extra dependency needed.

## Architecture

```
code encoders/
├── README.md
├── package.json
├── tsconfig.json
├── .env.example
├── .gitignore
├── public/                     Static dashboard (HTML, CSS, vanilla JS)
│   ├── index.html
│   ├── styles.css
│   └── app.js
├── src/
│   ├── server.ts                 Express app + startup
│   ├── config/env.ts             Env loading and validation
│   ├── ai/gemini.ts              Gemini REST client (JSON mode, retries, quota errors)
│   ├── prompts/systemPrompt.ts   Analyst system rules + task prompts
│   ├── knowledge/*.json          11 domain libraries (questions, follow-ups, gaps, dependencies)
│   ├── services/
│   │   ├── projectClassifier.ts
│   │   ├── requirementExtractor.ts
│   │   ├── questionGenerator.ts
│   │   ├── followUpGenerator.ts
│   │   └── briefGenerator.ts
│   ├── schemas/                  Zod schemas: project, question, brief
│   ├── routes/project.routes.ts  Five POST endpoints
│   └── utils/                    Errors, question IDs, in-memory sessions
├── scripts/copy-knowledge.mjs    Copies JSON knowledge into dist/ during build
└── tests/
    ├── sample-projects.json      7 example projects
    └── smoke.test.mjs            Mock-mode unit + endpoint tests
```

Request flow: `analyse` → classify + extract → session created → `questions` → `answer` → `follow-up` → `brief`. Every AI response passes through Zod. Confirmed requirements must carry verbatim evidence from the client request or an explicit answer; otherwise they are downgraded to `unclear`.

## Installation

Requires Node.js 18+ (tested on Node 22).

```bash
cd "code encoders"
npm install
cp .env.example .env
npm run build
```

## Get a Gemini API key (free tier)

1. Open [Google AI Studio](https://aistudio.google.com/app/apikey) and sign in with a Google account.
2. Click **Create API key** (a free-tier key is issued without billing).
3. Copy the key into `.env` as `GEMINI_API_KEY=...`.
4. Set `MOCK_MODE=false`.

The default model is `gemini-2.5-flash`, a free-tier Flash model. Override it with `GEMINI_MODEL` only if you choose another free-tier Flash model. No paid API or model is used. Free-tier limits apply per project/account and reset on a rolling window — check usage at [AI Studio rate limits](https://aistudio.google.com/rate-limits).

### `.env`

```dotenv
GEMINI_API_KEY=your_key_here
GEMINI_MODEL=gemini-2.5-flash
GEMINI_API_BASE_URL=https://generativelanguage.googleapis.com/v1beta
MOCK_MODE=false
PORT=3000
GEMINI_TIMEOUT_MS=30000
GEMINI_MAX_RETRIES=2
```

The key is read only by the Node server and sent as an `x-goog-api-key` header. It is never placed in frontend code, responses or logs. `.env` is git-ignored.

## Start the server

```bash
npm start          # builds, then starts on http://localhost:3000
npm run start:dist # start the already-built dist/server.js
npm run build      # compile TypeScript only
npm test           # build + run smoke tests
```

`GET /health` returns `{ "status": "ok", "mode": "mock" | "live", "model": ... }`.

## Dashboard

Open `http://localhost:3000`. The single-page dashboard walks through the same five steps as the API:

1. Paste a client request (or click one of the seven sample projects) and click **Analyse project**.
2. Review the detected category, confidence, objective and evidence-backed requirements.
3. Answer the grouped, priority-tagged questions inline — each answer is saved through `POST /answer`.
4. Click **Generate follow-ups** to get adaptive questions built from those answers.
5. Click **Generate final brief** for the structured brief (facts vs. suggestions separated).

It is plain HTML/CSS/JS served by the same Express app, so API calls are same-origin relative URLs (`/api/project/...`). No frontend environment variable or API key is required — the Gemini key stays in the server's `.env`. Header pills show mock/live mode and the active session ID; loading, empty and error states are built in. `npm run build` copies `public/` into `dist/public` so the compiled server can serve it.

### Smart Copy & Clear

`public/ui.js` provides one reusable clipboard, toast, clear and confirmation system; `public/app.js` only supplies the content to copy.

- **Individual copy** — small icons on each question, requirement, brief list item and the overview.
- **Section copy** — compact "Copy section" actions in question-category headers and every brief section. Requirement cards have `Copy confirmed / unclear / missing` actions.
- **Full copy** — "Copy full message" in the client workspace, "Copy full brief" in the brief header, "Copy summary" in the analysis header. Client-facing output contains only greeting, headings, numbered questions and closing — never priorities, reasons, confidence, IDs or AI notes.
- **Clear controls** — client message, personal notes, greeting, closing, question filter and each answer input. Clearing affects only that field; a toast offers **Undo**. Non-empty client message and notes clears ask for confirmation first.
- **Reset project** — separate top-bar action with a stronger dialog: you must type `reset` to enable it. It clears the on-screen project, notes and editors; it does not delete the server session.
- Clipboard uses the async Clipboard API with a `document.execCommand` fallback, shows a "Copied!" toast, disables the button during the operation, and works with keyboard focus. Personal notes stay in the browser — they are never sent to any API.

## API endpoints

All endpoints accept and return JSON. Set the base URL:

```bash
BASE=http://localhost:3000
```

### 1. `POST /api/project/analyse` — classify and extract requirements

```bash
curl -s "$BASE/api/project/analyse" -H 'Content-Type: application/json' -d '{
  "request": "Build an ecommerce website for a small fashion brand with product catalogue, cart, online payments and user accounts. Budget $8000, launch in 8 weeks."
}'
```

Response contains `sessionId`, `classification` (category, confidence, signals) and `requirements` (objective, audience, features, deliverables, design, technical, budget, timeline, constraints — each marked `confirmed`, `unclear` or `missing` with evidence).

Optional `sessionId` re-analyses an existing session and clears its previous questions and answers.

### 2. `POST /api/project/questions` — category-wise questions

```bash
curl -s "$BASE/api/project/questions" -H 'Content-Type: application/json' -d '{
  "sessionId": "PASTE_SESSION_ID",
  "limit": 10
}'
```

Returns `{ sessionId, questions: [{ id, category, text, priority, reason }] }`. Questions are drawn from the matching knowledge library, prioritised Critical → Important → Optional, and already-asked questions are excluded.

### 3. `POST /api/project/answer` — record an answer

```bash
curl -s "$BASE/api/project/answer" -H 'Content-Type: application/json' -d '{
  "sessionId": "PASTE_SESSION_ID",
  "questionId": "PASTE_QUESTION_ID",
  "answer": "Yes, we need authentication via Google and email."
}'
```

The answer is stored in the session and requirements are re-extracted, so explicit answers become confirmed facts with the answer as evidence.

### 4. `POST /api/project/follow-up` — adaptive questions

```bash
# Plain: generate follow-ups from the conversation so far
curl -s "$BASE/api/project/follow-up" -H 'Content-Type: application/json' -d '{
  "sessionId": "PASTE_SESSION_ID"
}'

# Or record an answer and generate follow-ups in one call
curl -s "$BASE/api/project/follow-up" -H 'Content-Type: application/json' -d '{
  "sessionId": "PASTE_SESSION_ID",
  "questionId": "PASTE_QUESTION_ID",
  "answer": "Yes."
}'
```

Example chain: "Do you need authentication?" → "Yes" → "Should users log in through Google, email or phone?" → "Google and email" → "Do you need different roles for administrators and customers?" Answered questions are never repeated.

### 5. `POST /api/project/brief` — final project brief

```bash
curl -s "$BASE/api/project/brief" -H 'Content-Type: application/json' -d '{
  "sessionId": "PASTE_SESSION_ID"
}'
```

Returns `overview`, `confirmedRequirements`, `unclearRequirements`, `missingRequirements`, `deliverables`, `acceptanceCriteria`, `remainingQuestions`, `risks` and `suggestions`. Facts include evidence quotes; AI recommendations are prefixed `Proposed —`, `Possible risk —` or `Consider defining:`.

Tip: pipe responses through `jq` for readability, e.g. `... | jq '.classification'`.

## Mock mode

Mock mode is deterministic, needs no API key and makes no network calls. It runs automatically when `GEMINI_API_KEY` is empty and `MOCK_MODE` is unset, or when `MOCK_MODE=true`. Keyword scoring drives classification, project knowledge drives questions, and stored follow-up rules drive adaptive questions.

```bash
cp .env.example .env     # GEMINI_API_KEY empty, MOCK_MODE=true by default
npm start
curl -s http://localhost:3000/health
```

`npm test` runs the full flow in mock mode, covering all seven sample projects, evidence checks, question uniqueness, adaptive follow-ups, brief structure and every endpoint (including 400/404 error cases).

## Error handling

- `400` invalid request body (Zod validation) or question not asked in this session
- `404` unknown/expired session
- `429` Gemini free-tier quota/rate limit reached — the message tells you to wait and check usage
- `502` Gemini request failure or malformed model output (transient 5xx/invalid JSON retried up to `GEMINI_MAX_RETRIES`)
- `500` unexpected server error

## Limitations

- **Sessions are in-memory only.** They are lost on server restart, expire after 2 hours of inactivity, are capped at 200, and work only within a single Node process. There is no database or permanent storage. Use a shared store (Redis/Postgres) before running multiple instances.
- **Mock mode is heuristic.** It matches keywords and fixed rules; it is for development and testing, not production-quality analysis.
- **Free tier is limited.** Requests per minute/day are capped by Google and shared across apps on the same key/project. Errors are surfaced as `429`; the engine does not switch to a paid fallback.
- **AI output is validated, not guaranteed correct.** Structured output and Zod reduce malformed responses, but a live model can still be wrong. Always review the brief before sending it to a client.
- **No authentication on this API.** Add auth/rate limiting before exposing it publicly.
