'use strict';

// Frontend talks only to the same-origin Express API. The Gemini key is never
// present here — it is used by the backend when live mode is enabled.
const state = {
  sessionId: null,
  classification: null,
  requirements: null,
  questions: [],
  followUps: [],
  answers: {},
  brief: null,
  busy: new Set()
};

const SAMPLES = [
  {
    label: 'E-commerce website',
    request: 'Build an ecommerce website for a small fashion brand with a product catalogue, size variants, a shopping cart, online payments through Stripe and customer accounts. Budget $8000, launch in 8 weeks.'
  },
  {
    label: 'Food delivery app',
    request: 'We want a food delivery app for our city with restaurant menus, a cart, UPI payments and live rider tracking. Restaurants manage their own menus through an admin panel. Launch in 3 months.'
  },
  {
    label: 'School management',
    request: 'Create a school management system for a private school with 800 students. Teachers need to mark daily attendance, manage exams and results, and parents should receive SMS reminders for fees and notices. Role-based access for admin, teachers and parents.'
  },
  {
    label: 'AI chatbot',
    request: 'Build an AI chatbot that answers questions from our PDF documents using retrieval-augmented generation. It should cite sources, refuse to answer when information is missing, and include an admin evaluation dashboard.'
  },
  {
    label: 'Portfolio website',
    request: 'I need a personal portfolio website to showcase my design work and case studies, with a project gallery, about me section, testimonials and a contact form. I can provide all content myself.'
  },
  {
    label: 'Analytics dashboard',
    request: 'We need an analytics dashboard showing sales KPIs with charts and date-range filters. Data comes from our PostgreSQL database and should refresh hourly. Only managers should see revenue metrics.'
  },
  {
    label: 'Custom project',
    request: 'We run a small astronomy club and need a tool that converts telescope observation logs into printable star charts, with an upload form, brightness rules and PDF exports. It must run offline on a laptop.'
  }
];

const $ = (id) => document.getElementById(id);
const UI = window.BriefReadyUI;

function escapeHtml(value) {
  return String(value ?? '').replace(/[&<>"']/g, (char) => ({
    '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'
  })[char]);
}

function prettyCategory(category) {
  return String(category ?? '').replace(/-/g, ' ').replace(/\b\w/g, (char) => char.toUpperCase());
}

const DEFAULT_GREETING = 'Hi! Thanks for sharing your project idea.';
const DEFAULT_CLOSING = 'Thank you! Looking forward to your response.';

function numbered(items) {
  if (!Array.isArray(items) || items.length === 0) return 'None.';
  return items.map((item, index) => `${index + 1}. ${item}`).join('\n');
}

function sectionText(heading, items) {
  return `${heading.toUpperCase()}\n${numbered(items)}`;
}

function requirementText(label, requirement) {
  const value = requirement?.value || 'Not stated yet';
  return `${label}: ${value}`;
}

function renderCopyButton(slotId, text, label, className) {
  const slot = $(slotId);
  if (!slot) return;
  slot.innerHTML = UI.copyButton(UI.register(text, label), label, className);
}

/** Client-facing only: no priorities, reasons, IDs, scores or AI notes. */
function buildClientMessage() {
  const greeting = $('greeting-input').value.trim() || DEFAULT_GREETING;
  const closing = $('closing-input').value.trim() || DEFAULT_CLOSING;
  const groups = new Map();
  for (const question of [...state.questions, ...state.followUps]) {
    const category = question.category || 'General';
    if (!groups.has(category)) groups.set(category, []);
    groups.get(category).push(question.text);
  }
  const sections = [...groups.entries()].map(([category, texts]) => sectionText(category, texts));
  return [greeting, '', 'I\'d like to clarify a few details:', '', ...sections, '', closing].join('\n');
}

function buildFullBrief() {
  const brief = state.brief;
  if (!brief) return '';
  const lines = ['PROJECT BRIEF', '', 'OVERVIEW', brief.overview || 'Not available.'];
  const sections = [
    ['Confirmed requirements', brief.confirmedRequirements],
    ['Unclear requirements', brief.unclearRequirements],
    ['Missing requirements', brief.missingRequirements],
    ['Deliverables', brief.deliverables],
    ['Acceptance criteria (proposed)', brief.acceptanceCriteria],
    ['Remaining questions', brief.remainingQuestions],
    ['Potential risks', brief.risks],
    ['AI suggestions — not client facts', brief.suggestions]
  ];
  for (const [heading, items] of sections) {
    lines.push('', sectionText(heading, items));
  }
  return lines.join('\n');
}

function buildProjectSummary() {
  if (!state.requirements) return '';
  const requirements = state.requirements;
  const lines = [
    'PROJECT SUMMARY',
    `Project type: ${prettyCategory(state.classification?.category)}`,
    `Objective: ${requirements.objective?.value || 'Not stated'}`,
    ''
  ];
  for (const status of ['confirmed', 'unclear', 'missing']) {
    const items = [
      requirements.objective,
      requirements.targetAudience,
      ...(requirements.features || []),
      requirements.deliverables,
      requirements.designExpectations,
      requirements.technicalPreferences,
      requirements.budget,
      requirements.timeline,
      requirements.constraints
    ]
      .filter((requirement) => requirement && requirement.status === status)
      .map((requirement) => requirement.value || requirement.label);
    lines.push(sectionText(`${status} requirements`, items), '');
  }
  lines.push(sectionText('Questions', [...state.questions, ...state.followUps].map((question) => question.text)));
  return lines.join('\n');
}

function renderMessagePreview() {
  const message = buildClientMessage();
  $('message-preview').textContent = message;
  renderCopyButton('copy-message-slot', message, 'full message', 'btn-primary btn-sm');
}

async function callApi(endpoint, body) {
  let response;
  try {
    response = await fetch(`/api/project/${endpoint}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body)
    });
  } catch (error) {
    throw new Error('Cannot reach the backend. Is the server running?');
  }

  let payload = {};
  try {
    payload = await response.json();
  } catch (_) {
    // Non-JSON response: handled by the status check below.
  }
  if (!response.ok) {
    throw new Error(payload?.error?.message || `Request failed (HTTP ${response.status})`);
  }
  return payload;
}

function showError(message) {
  $('error-banner').textContent = message;
  $('error-banner').hidden = false;
}

function clearError() {
  $('error-banner').hidden = true;
  $('error-banner').textContent = '';
}

function syncButtons() {
  $('analyse-btn').disabled = state.busy.has('analyse');
  $('followup-btn').disabled = !state.sessionId || state.busy.has('followup');
  $('brief-btn').disabled = !state.sessionId || state.busy.has('brief');
}

function setBusy(name, button, busy, label) {
  if (busy) state.busy.add(name);
  else state.busy.delete(name);
  if (!button.dataset.label) button.dataset.label = button.textContent.trim();
  if (busy) button.innerHTML = `<span class="spinner"></span> ${escapeHtml(label)}`;
  else button.textContent = button.dataset.label;
  syncButtons();
}

function listHtml(items, emptyText, copyable, label) {
  if (!Array.isArray(items) || items.length === 0) {
    return `<li class="list-empty">${escapeHtml(emptyText)}</li>`;
  }
  return items.map((item) => {
    if (!copyable) return `<li>${escapeHtml(item)}</li>`;
    const key = UI.register(item, label || 'item');
    return `<li class="copyable-item"><span>${escapeHtml(item)}</span>${UI.copyIcon(key, label || 'item')}</li>`;
  }).join('');
}

function renderAnalysis() {
  const hasAnalysis = Boolean(state.classification && state.requirements);
  $('analysis-empty').hidden = hasAnalysis;
  $('analysis-content').hidden = !hasAnalysis;
  if (!hasAnalysis) {
    $('summary-copy-slot').innerHTML = '';
    $('requirements-toolbar').innerHTML = '';
    return;
  }
  renderCopyButton('summary-copy-slot', buildProjectSummary(), 'project summary', 'btn-secondary btn-sm');

  const classification = state.classification;
  const requirements = state.requirements;
  const confidence = Math.round((classification.confidence ?? 0) * 100);
  $('category-name').textContent = prettyCategory(classification.category);
  $('confidence-value').textContent = `${confidence}%`;
  $('confidence-fill').style.width = `${confidence}%`;
  $('category-rationale').textContent = classification.rationale || '';

  const objective = requirements.objective || {};
  $('objective-text').textContent = objective.value || 'Not stated by the client.';
  $('objective-evidence').hidden = !objective.evidence;
  $('objective-evidence').textContent = objective.evidence ? `Evidence: "${objective.evidence}"` : '';

  const rows = [
    ['Target audience', requirements.targetAudience],
    ...(requirements.features || []).map((feature) => [feature.label, feature]),
    ['Deliverables', requirements.deliverables],
    ['Design expectations', requirements.designExpectations],
    ['Technical preferences', requirements.technicalPreferences],
    ['Budget', requirements.budget],
    ['Timeline', requirements.timeline],
    ['Constraints', requirements.constraints]
  ].filter(([, requirement]) => requirement);

  $('requirements-list').innerHTML = rows.map(([label, requirement]) => {
    const status = ['confirmed', 'unclear', 'missing'].includes(requirement.status) ? requirement.status : 'missing';
    const detail = requirement.value || '';
    const evidence = requirement.evidence ? `Evidence: "${requirement.evidence}"` : '';
    const note = !requirement.value && requirement.note ? requirement.note : '';
    const key = UI.register(requirementText(label, requirement), `${label} requirement`);
    return `
      <div class="req-row">
        <div>
          <div class="req-label">${escapeHtml(label)}</div>
          ${detail ? `<div class="req-detail">${escapeHtml(detail)}</div>` : ''}
          ${evidence ? `<div class="req-note">${escapeHtml(evidence)}</div>` : ''}
          ${note ? `<div class="req-note">${escapeHtml(note)}</div>` : ''}
        </div>
        <div class="req-actions">
          ${UI.copyIcon(key, `${label} requirement`)}
          <span class="status-chip status-${status}">${status}</span>
        </div>
      </div>`;
  }).join('');

  $('requirements-toolbar').innerHTML = ['confirmed', 'unclear', 'missing'].map((status) => {
    const items = rows
      .filter(([, requirement]) => requirement.status === status)
      .map(([label, requirement]) => requirementText(label, requirement));
    const key = UI.register(sectionText(`${status} requirements`, items), `${status} requirements`);
    return UI.copyButton(key, `Copy ${status}`, 'btn-ghost btn-xs');
  }).join('');
}

function questionCard(question) {
  const answered = state.answers[question.id];
  const priorityClass = { Critical: 'critical', Important: 'important', Optional: 'optional' }[question.priority] || 'optional';
  return `
    <article class="question-card" data-card-qid="${escapeHtml(question.id)}">
      <div class="q-head">
        <span class="q-cat">${escapeHtml(question.category)}</span>
        <span class="priority priority-${priorityClass}">${escapeHtml(question.priority)}</span>
        ${UI.copyIcon(UI.register(question.text, 'question'), 'question')}
      </div>
      <p class="q-text">${escapeHtml(question.text)}</p>
      <p class="q-reason">Why it matters: ${escapeHtml(question.reason)}</p>
      <div class="answer-row">
        <input class="answer-input" id="answer-${escapeHtml(question.id)}" type="text" maxlength="5000"
               aria-label="Answer for ${escapeHtml(question.text)}"
               placeholder="Type the client's answer…" value="${escapeHtml(answered || '')}" />
        ${UI.clearIcon(`answer-${question.id}`, 'answer', false)}
        <button class="btn btn-secondary btn-sm" type="button" data-answer-qid="${escapeHtml(question.id)}">
          ${answered ? 'Update answer' : 'Save answer'}
        </button>
      </div>
      <span class="saved-badge" data-saved-qid="${escapeHtml(question.id)}" ${answered ? '' : 'hidden'}>✓ Saved to session</span>
    </article>`;
}

function renderQuestionGroups(questions, listId, emptyId) {
  const list = $(listId);
  $(emptyId).hidden = questions.length > 0;
  list.hidden = questions.length === 0;
  if (questions.length === 0) {
    list.innerHTML = '';
    return;
  }

  const groups = new Map();
  for (const question of questions) {
    const key = question.category || 'General';
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key).push(question);
  }

  list.innerHTML = [...groups.entries()].map(([category, items]) => {
    const key = UI.register(sectionText(category, items.map((question) => question.text)), `${category} questions`);
    return `
    <div class="question-group">
      <div class="question-group-head">
        <span>${escapeHtml(category)}</span>
        <span>${items.length} question${items.length === 1 ? '' : 's'} ${UI.copyButton(key, 'Copy section', 'btn-ghost btn-xs')}</span>
      </div>
      <div class="question-list">${items.map(questionCard).join('')}</div>
    </div>`;
  }).join('');
}

function visibleQuestions() {
  const term = ($('question-search')?.value || '').trim().toLowerCase();
  if (!term) return state.questions;
  return state.questions.filter((question) =>
    question.text.toLowerCase().includes(term) || question.category.toLowerCase().includes(term)
  );
}

function renderQuestions() {
  const shown = visibleQuestions();
  $('question-count').textContent = `${shown.length} of ${state.questions.length} question${state.questions.length === 1 ? '' : 's'}`;
  renderQuestionGroups(shown, 'questions-list', 'questions-empty');
}

function renderFollowUps() {
  renderQuestionGroups(state.followUps, 'followups-list', 'followups-empty');
}

function renderBrief() {
  const hasBrief = Boolean(state.brief);
  $('brief-empty').hidden = hasBrief;
  $('brief-content').hidden = !hasBrief;
  if (!hasBrief) {
    $('brief-copy-slot').innerHTML = '';
    return;
  }
  renderCopyButton('brief-copy-slot', buildFullBrief(), 'full brief', 'btn-secondary btn-sm');

  const brief = state.brief;
  const block = (title, items, emptyText, itemLabel, className) => {
    const sectionKey = UI.register(sectionText(title, items), `${title} section`);
    return `
    <div class="${className}">
      <div class="item-head">
        <h4>${escapeHtml(title)}</h4>
        ${UI.copyButton(sectionKey, 'Copy section', 'btn-ghost btn-xs')}
      </div>
      <ul>${listHtml(items, emptyText, true, itemLabel)}</ul>
    </div>`;
  };
  const panel = (title, items, className, emptyText, itemLabel) =>
    block(title, items, emptyText, itemLabel, `brief-panel ${className}`);
  const section = (title, items, emptyText, itemLabel) =>
    block(title, items, emptyText, itemLabel, 'brief-section');

  const overview = brief.overview || 'No overview available.';
  $('brief-content').innerHTML = `
    <div class="brief-overview">
      <div class="item-head">
        <span class="field-label">Project overview</span>
        ${UI.copyIcon(UI.register(overview, 'project overview'), 'project overview')}
      </div>
      <p>${escapeHtml(overview)}</p>
    </div>
    <div class="brief-grid">
      ${panel('Confirmed requirements', brief.confirmedRequirements, 'hl-confirmed', 'No confirmed facts yet.', 'confirmed requirement')}
      ${panel('Unclear requirements', brief.unclearRequirements, 'hl-unclear', 'Nothing unclear.', 'unclear requirement')}
      ${panel('Missing requirements', brief.missingRequirements, 'hl-missing', 'Nothing missing.', 'missing requirement')}
    </div>
    <div class="brief-columns">
      ${section('Deliverables', brief.deliverables, 'Not yet agreed.', 'deliverable')}
      ${section('Acceptance criteria (proposed)', brief.acceptanceCriteria, 'No criteria proposed.', 'acceptance criterion')}
      ${section('Remaining questions', brief.remainingQuestions, 'No open questions.', 'remaining question')}
      ${section('Potential risks', brief.risks, 'No risks identified.', 'risk')}
      ${section('AI suggestions — not client facts', brief.suggestions, 'No suggestions.', 'suggestion')}
    </div>`;
}

async function analyseProject() {
  const request = $('request-input').value.trim();
  if (request.length < 10) {
    showError('Please describe the project in at least 10 characters before analysing.');
    $('request-input').focus();
    return;
  }
  clearError();
  setBusy('analyse', $('analyse-btn'), true, 'Analysing…');
  try {
    const analysis = await callApi('analyse', { request });
    state.sessionId = analysis.sessionId;
    state.classification = analysis.classification;
    state.requirements = analysis.requirements;
    state.questions = [];
    state.followUps = [];
    state.answers = {};
    state.brief = null;
    renderAnalysis();
    renderQuestions();
    renderFollowUps();
    renderBrief();

    $('session-chip').textContent = `Session ${String(analysis.sessionId).slice(0, 8)}`;
    $('session-chip').hidden = false;

    $('analyse-btn').textContent = 'Loading questions…';
    const result = await callApi('questions', { sessionId: state.sessionId, limit: 12 });
    state.questions = result.questions || [];
    renderAnalysis();
    renderQuestions();
    renderMessagePreview();
  } catch (error) {
    showError(error.message);
  } finally {
    setBusy('analyse', $('analyse-btn'), false);
  }
}

async function answerQuestion(questionId, button) {
  const input = document.getElementById(`answer-${questionId}`);
  const answer = input ? input.value.trim() : '';
  if (!answer) {
    showError('Enter an answer before saving it.');
    if (input) input.focus();
    return;
  }
  clearError();
  if (input) input.disabled = true;
  if (button) {
    button.disabled = true;
    button.textContent = 'Saving…';
  }
  try {
    const result = await callApi('answer', {
      sessionId: state.sessionId,
      questionId,
      answer
    });
    state.answers[questionId] = answer;
    if (result.requirements) {
      state.requirements = result.requirements;
      renderAnalysis();
    }
    const badge = document.querySelector(`[data-saved-qid="${questionId}"]`);
    if (badge) badge.hidden = false;
    if (button) button.textContent = 'Update answer';
  } catch (error) {
    showError(error.message);
  } finally {
    if (input) input.disabled = false;
    if (button) button.disabled = false;
  }
}

async function generateFollowUps() {
  clearError();
  setBusy('followup', $('followup-btn'), true, 'Generating…');
  try {
    const result = await callApi('follow-up', { sessionId: state.sessionId });
    const known = new Set([...state.questions, ...state.followUps].map((question) => question.id));
    const fresh = (result.questions || []).filter((question) => !known.has(question.id));
    state.followUps = [...state.followUps, ...fresh];
    renderAnalysis();
    renderFollowUps();
    renderMessagePreview();
    if (state.followUps.length === 0) {
      showError('No new follow-ups were generated for this conversation.');
    }
  } catch (error) {
    showError(error.message);
  } finally {
    setBusy('followup', $('followup-btn'), false);
  }
}

async function generateBrief() {
  clearError();
  setBusy('brief', $('brief-btn'), true, 'Generating…');
  try {
    const result = await callApi('brief', { sessionId: state.sessionId });
    state.brief = result.brief;
    renderBrief();
  } catch (error) {
    showError(error.message);
  } finally {
    setBusy('brief', $('brief-btn'), false);
  }
}

async function resetProject() {
  const approved = await UI.confirmAction({
    title: 'Reset project?',
    message: 'This clears the analysis, questions, answers, notes and brief from this screen. Saved answers still exist on the server until the session expires. Type “reset” to confirm.',
    confirmLabel: 'Reset everything',
    requireText: 'reset',
    danger: true
  });
  if (!approved) return;

  state.sessionId = null;
  state.classification = null;
  state.requirements = null;
  state.questions = [];
  state.followUps = [];
  state.answers = {};
  state.brief = null;
  for (const id of ['request-input', 'notes-input', 'greeting-input', 'closing-input', 'question-search']) {
    $(id).value = '';
  }
  $('char-count').textContent = '0 characters';
  $('session-chip').hidden = true;
  renderAnalysis();
  renderQuestions();
  renderFollowUps();
  renderBrief();
  renderMessagePreview();
  syncButtons();
  clearError();
  UI.toast('Project reset', 'info');
  $('request-input').focus();
}

async function loadMode() {
  try {
    const response = await fetch('/health');
    const health = await response.json();
    const pill = $('mode-pill');
    pill.textContent = health.mode === 'mock' ? 'Mock mode' : `Live · ${health.model}`;
    pill.className = `pill ${health.mode === 'mock' ? 'pill-mock' : 'pill-live'}`;
    $('footer-mode').textContent = health.mode === 'mock'
      ? 'Deterministic mock engine · no API key required'
      : `Gemini ${health.model} · server-side key`;
  } catch (_) {
    $('mode-pill').textContent = 'Backend unavailable';
  }
}

function init() {
  $('samples').innerHTML = SAMPLES.map((sample, index) =>
    `<button class="chip" type="button" data-sample="${index}">${escapeHtml(sample.label)}</button>`
  ).join('');

  $('samples').addEventListener('click', (event) => {
    const button = event.target.closest('[data-sample]');
    if (!button) return;
    const sample = SAMPLES[Number(button.dataset.sample)];
    if (!sample) return;
    $('request-input').value = sample.request;
    $('char-count').textContent = `${sample.request.length} characters`;
    clearError();
    $('request-input').focus();
  });

  $('request-input').addEventListener('input', () => {
    $('char-count').textContent = `${$('request-input').value.length} characters`;
  });
  $('greeting-input').addEventListener('input', renderMessagePreview);
  $('closing-input').addEventListener('input', renderMessagePreview);
  $('question-search').addEventListener('input', renderQuestions);

  document.addEventListener('click', (event) => {
    const button = event.target.closest('[data-answer-qid]');
    if (button) answerQuestion(button.dataset.answerQid, button);
  });

  $('analyse-btn').addEventListener('click', analyseProject);
  $('followup-btn').addEventListener('click', generateFollowUps);
  $('brief-btn').addEventListener('click', generateBrief);
  $('reset-btn').addEventListener('click', resetProject);

  renderAnalysis();
  renderQuestions();
  renderFollowUps();
  renderBrief();
  renderMessagePreview();
  syncButtons();
  loadMode();
}

init();
