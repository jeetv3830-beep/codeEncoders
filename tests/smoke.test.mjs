import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

// Force deterministic mock mode even if a real key exists in the environment.
process.env.MOCK_MODE = 'true';
delete process.env.GEMINI_API_KEY;

const samples = JSON.parse(readFileSync(new URL('./sample-projects.json', import.meta.url), 'utf8'));
const { classifyProject } = await import('../dist/services/projectClassifier.js');
const { extractRequirements, allRequirements } = await import('../dist/services/requirementExtractor.js');
const { generateQuestions } = await import('../dist/services/questionGenerator.js');
const { generateFollowUps } = await import('../dist/services/followUpGenerator.js');
const { generateBrief } = await import('../dist/services/briefGenerator.js');
const { createSession, saveSession } = await import('../dist/utils/sessionStore.js');
const { makeQuestionId } = await import('../dist/utils/questionIds.js');
const { createApp } = await import('../dist/server.js');

const byId = Object.fromEntries(samples.map((sample) => [sample.id, sample]));

test('mock classification covers all seven sample projects', async () => {
  for (const sample of samples) {
    const result = await classifyProject(sample.request);
    assert.equal(result.category, sample.expectedCategory, `${sample.name} was misclassified`);
    assert.ok(result.confidence > 0 && result.confidence <= 1);
  }
});

test('every confirmed requirement has verbatim evidence', async () => {
  for (const sample of samples) {
    const classification = await classifyProject(sample.request);
    const extraction = await extractRequirements(sample.request, classification);
    for (const requirement of allRequirements(extraction)) {
      if (requirement.status === 'confirmed') {
        assert.ok(requirement.evidence, `${sample.id}: ${requirement.key} lacks evidence`);
        assert.ok(
          sample.request.includes(requirement.evidence),
          `${sample.id}: evidence for ${requirement.key} is not verbatim`
        );
      }
    }
  }
});

test('questions are prioritised, unique and relevant to the project', async () => {
  const sample = byId.ecommerce;
  const classification = await classifyProject(sample.request);
  const requirements = await extractRequirements(sample.request, classification);
  const questions = await generateQuestions({
    request: sample.request,
    classification,
    requirements,
    answers: [],
    askedIds: [],
    limit: 8
  });
  assert.equal(questions.length, 8);
  assert.equal(new Set(questions.map((q) => q.id)).size, questions.length);
  assert.ok(questions.every((q) => ['Critical', 'Important', 'Optional'].includes(q.priority)));
  assert.ok(questions.every((q) => q.reason.length > 0));
  assert.ok(questions.some((q) => /payments/i.test(q.category)));

  const second = await generateQuestions({
    request: sample.request,
    classification,
    requirements,
    answers: [],
    askedIds: questions.map((q) => q.id),
    limit: 8
  });
  assert.ok(second.every((q) => !questions.some((first) => first.id === q.id)));
});

test('follow-ups adapt to an earlier answer and do not repeat it', async () => {
  const sample = byId.ecommerce;
  const classification = await classifyProject(sample.request);
  const requirements = await extractRequirements(sample.request, classification);
  const session = createSession(sample.request, classification, requirements);
  const questionText = 'Do you need authentication, or should checkout allow guest orders?';
  const questionId = makeQuestionId('Customer accounts', questionText);
  session.askedQuestions.push({
    id: questionId,
    category: 'Customer accounts',
    text: questionText,
    priority: 'Critical',
    reason: 'test'
  });
  session.answers.push({ questionId, question: questionText, answer: 'Yes, we need authentication.' });
  saveSession(session);

  const followUps = await generateFollowUps(session);
  assert.ok(followUps.some((q) => /log in through Google, email or phone/i.test(q.text)));
  assert.ok(followUps.every((q) => q.id !== questionId));
  assert.ok(followUps.every((q) => q.reason.length > 0));

  // Once the client names the providers, move on to roles instead of re-asking.
  const providerQuestion = followUps.find((q) => /log in through Google, email or phone/i.test(q.text));
  session.askedQuestions.push(providerQuestion);
  session.answers.push({
    questionId: providerQuestion.id,
    question: providerQuestion.text,
    answer: 'Google and email.'
  });
  saveSession(session);
  const next = await generateFollowUps(session);
  assert.ok(!next.some((q) => q.id === providerQuestion.id));
  assert.ok(next.some((q) => /different roles for administrators and customers/i.test(q.text)));
});

test('final brief separates confirmed facts from AI suggestions', async () => {
  const sample = byId['food-delivery'];
  const classification = await classifyProject(sample.request);
  const requirements = await extractRequirements(sample.request, classification);
  const session = createSession(sample.request, classification, requirements);
  const brief = await generateBrief(session);
  for (const key of [
    'overview', 'confirmedRequirements', 'unclearRequirements', 'missingRequirements',
    'deliverables', 'acceptanceCriteria', 'remainingQuestions', 'risks', 'suggestions'
  ]) {
    assert.ok(key in brief, `brief is missing ${key}`);
  }
  assert.ok(brief.confirmedRequirements.some((item) => item.includes('evidence:')));
  assert.ok(brief.suggestions.every((item) => item.startsWith('Consider defining:')));
});

test('all backend endpoints work in mock mode', async (t) => {
  const server = createApp().listen(0);
  await new Promise((resolve) => server.once('listening', resolve));
  const base = `http://127.0.0.1:${server.address().port}`;
  t.after(() => new Promise((resolve) => server.close(resolve)));

  const post = async (path, body) => {
    const response = await fetch(`${base}${path}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body)
    });
    return { status: response.status, body: await response.json() };
  };

  const health = await fetch(`${base}/health`).then((r) => r.json());
  assert.equal(health.status, 'ok');
  assert.equal(health.mode, 'mock');

  const html = await fetch(`${base}/`).then((r) => r.text());
  assert.match(html, /Analyse project/);
  const script = await fetch(`${base}/app.js`).then((r) => r.text());
  assert.match(script, /callApi\('analyse'/);
  assert.ok(!script.includes('GEMINI_API_KEY'), 'frontend must not contain the API key');
  const uiScript = await fetch(`${base}/ui.js`).then((r) => r.text());
  assert.match(uiScript, /BriefReadyUI/);
  assert.match(uiScript, /clipboard/);

  const analysed = await post('/api/project/analyse', { request: samples[0].request });
  assert.equal(analysed.status, 200);
  assert.equal(analysed.body.classification.category, 'ecommerce');
  const sessionId = analysed.body.sessionId;
  assert.ok(sessionId);

  const questions = await post('/api/project/questions', { sessionId, limit: 5 });
  assert.equal(questions.status, 200);
  assert.equal(questions.body.questions.length, 5);
  const target = questions.body.questions.find((q) => /authentication|accounts/i.test(q.text)) ?? questions.body.questions[0];

  const answered = await post('/api/project/answer', { sessionId, questionId: target.id, answer: 'Yes, please.' });
  assert.equal(answered.status, 200);
  assert.equal(answered.body.answer.answer, 'Yes, please.');
  assert.deepEqual(answered.body.answeredQuestionIds, [target.id]);

  const followedUp = await post('/api/project/follow-up', { sessionId });
  assert.equal(followedUp.status, 200);
  assert.ok(followedUp.body.questions.length > 0);

  const brief = await post('/api/project/brief', { sessionId });
  assert.equal(brief.status, 200);
  assert.ok(brief.body.brief.overview.length > 0);

  const invalid = await post('/api/project/analyse', { request: 'too short' });
  assert.equal(invalid.status, 400);
  const missing = await post('/api/project/brief', { sessionId: 'does-not-exist' });
  assert.equal(missing.status, 404);
});
