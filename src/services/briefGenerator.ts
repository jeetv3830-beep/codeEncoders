import { generateJSON } from '../ai/gemini';
import { env } from '../config/env';
import { knowledgeForCategory } from '../knowledge';
import { conversationForPrompt, systemPrompt } from '../prompts/systemPrompt';
import { briefSchema, type ProjectBrief } from '../schemas/brief.schema';
import type { ProjectSession, Requirement } from '../schemas/project.schema';
import { allRequirements } from './requirementExtractor';
import { makeQuestionId } from '../utils/questionIds';

function describe(requirement: Requirement): string {
  const value = requirement.value ?? requirement.note ?? 'not yet specified';
  const evidence = requirement.evidence ? ` (evidence: "${requirement.evidence}")` : '';
  return `${requirement.label}: ${value}${evidence}`;
}

/** Facts come only from stored requirements, never from the model's imagination. */
function buildFactBrief(session: ProjectSession): ProjectBrief {
  const requirements = session.requirements;
  const all = requirements ? allRequirements(requirements) : [];
  const confirmed = all.filter((r) => r.status === 'confirmed');
  const unclear = all.filter((r) => r.status === 'unclear');
  const missing = all.filter((r) => r.status === 'missing');

  const knowledge = knowledgeForCategory(session.classification?.category ?? 'custom');
  const asked = new Set(session.askedQuestions.map((q) => q.id));
  const remainingQuestions = knowledge.questionCategories
    .flatMap((group) =>
      group.questions.map((q) => ({
        id: makeQuestionId(group.name, q.text),
        text: q.text
      }))
    )
    .filter((q) => !asked.has(q.id))
    .slice(0, 8)
    .map((q) => q.text);

  const label = knowledge.label;
  const overviewParts = [
    `Project type: ${label}.`,
    requirements?.objective?.value ? `Client's stated objective: ${requirements.objective.value}.` : 'Objective not yet confirmed.',
    confirmed.length > 1 ? `Confirmed so far: ${confirmed.slice(1, 5).map((r) => r.label.toLowerCase()).join(', ')}.` : ''
  ].filter(Boolean);

  const risks = [
    ...(requirements?.budget?.status !== 'confirmed' ? ['Budget is unconfirmed; scope may exceed expectations.'] : []),
    ...(requirements?.timeline?.status !== 'confirmed' ? ['Timeline is unconfirmed; delivery date may be unrealistic.'] : []),
    ...knowledge.dependencies.slice(0, 3)
  ];

  return briefSchema.parse({
    overview: overviewParts.join(' '),
    confirmedRequirements: confirmed.map(describe),
    unclearRequirements: unclear.map(describe),
    missingRequirements: missing.map(describe),
    deliverables:
      requirements?.deliverables?.status === 'confirmed'
        ? [describe(requirements.deliverables)]
        : ['Deliverables not yet confirmed with the client.'],
    acceptanceCriteria: confirmed
      .slice(0, 5)
      .map((r) => `Proposed — verify with client: ${r.label} matches "${r.value ?? ''}".`),
    remainingQuestions,
    risks,
    suggestions: knowledge.commonMissingRequirements.map((gap) => `Consider defining: ${gap}.`)
  });
}

export async function generateBrief(session: ProjectSession): Promise<ProjectBrief> {
  const facts = buildFactBrief(session);
  if (env.mockMode) return facts;

  try {
    const raw = await generateJSON<unknown>(
      systemPrompt('brief'),
      `Client request:\n"""${session.originalRequest}"""\n\nAnalysis:\n${JSON.stringify({
        classification: session.classification,
        requirements: session.requirements
      })}\n\nConversation:\n${conversationForPrompt(session.askedQuestions, session.answers)}\n\nGenerate the brief JSON. Client facts must already appear in the analysis or conversation.`
    );
    const ai = briefSchema.parse(raw);

    // Keep fact sections deterministic; use the model only for open-ended
    // analysis, clearly marked as proposals.
    return briefSchema.parse({
      ...facts,
      acceptanceCriteria: ai.acceptanceCriteria.length
        ? ai.acceptanceCriteria.map((item) => `Proposed — ${item}`)
        : facts.acceptanceCriteria,
      risks: [...facts.risks, ...ai.risks.map((item) => `Possible risk — ${item}`)].slice(0, 10),
      suggestions: [...facts.suggestions, ...ai.suggestions].slice(0, 12),
      remainingQuestions: ai.remainingQuestions.length ? ai.remainingQuestions : facts.remainingQuestions
    });
  } catch (error) {
    console.error('[briefready] brief generation failed, returning fact-only brief:', error);
    return facts;
  }
}
