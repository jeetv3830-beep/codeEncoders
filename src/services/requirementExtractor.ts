import { generateJSON } from '../ai/gemini';
import { env } from '../config/env';
import { getKnowledge } from '../knowledge';
import { analysisForPrompt, systemPrompt } from '../prompts/systemPrompt';
import {
  requirementExtractionSchema,
  requirementSchema,
  type ProjectClassification,
  type QATurn,
  type Requirement,
  type RequirementExtraction,
  type RequirementStatus
} from '../schemas/project.schema';

function requirement(
  key: string,
  label: string,
  status: RequirementStatus,
  value: string | null = null,
  evidence: string | null = null,
  note = ''
): Requirement {
  if (status === 'confirmed' && (!evidence || !evidence.trim())) {
    throw new Error(`Confirmed requirement "${key}" has no evidence`);
  }
  return requirementSchema.parse({ key, label, status, value, evidence, note });
}

function firstMatchingSentence(text: string, pattern: RegExp): string | null {
  const sentence = text
    .split(/(?<=[.!?])\s+|\n+/)
    .find((part) => pattern.test(part));
  return sentence?.trim() ?? null;
}

function firstMatchingPhrase(text: string, phrases: string[]): string | null {
  const found = phrases
    .map((phrase) => text.match(new RegExp(`\\b${phrase.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\b`, 'i'))?.[0])
    .find(Boolean);
  return found ?? null;
}

/** Confirmed facts must be traceable to the request or an explicit answer. */
function verifyEvidence(extraction: RequirementExtraction, request: string, answers: QATurn[]): RequirementExtraction {
  const haystack = `${request}\n${answers.map((turn) => turn.answer).join('\n')}`;
  const check = (req: Requirement): Requirement => {
    if (req.status !== 'confirmed') return req;
    if (!req.evidence || !haystack.includes(req.evidence)) {
      return {
        ...req,
        status: 'unclear',
        value: null,
        evidence: null,
        note: 'Could not verify evidence in the client request or answers.'
      };
    }
    return req;
  };

  const result: RequirementExtraction = {
    ...extraction,
    objective: check(extraction.objective),
    targetAudience: check(extraction.targetAudience),
    deliverables: check(extraction.deliverables),
    designExpectations: check(extraction.designExpectations),
    technicalPreferences: check(extraction.technicalPreferences),
    budget: check(extraction.budget),
    timeline: check(extraction.timeline),
    constraints: check(extraction.constraints),
    features: extraction.features.map(check)
  };
  return requirementExtractionSchema.parse(result);
}

export async function extractRequirements(
  request: string,
  classification: ProjectClassification,
  answers: QATurn[] = []
): Promise<RequirementExtraction> {
  if (env.mockMode) return verifyEvidence(mockExtract(request, classification, answers), request, answers);

  const raw = await generateJSON<unknown>(
    systemPrompt('extract'),
    `Client request:\n"""${request}"""\n\nClassification:\n${JSON.stringify(classification)}\n\nQuestion-and-answer history:\n${JSON.stringify(answers)}\n\nReturn the extraction JSON.`
  );
  return verifyEvidence(requirementExtractionSchema.parse(raw), request, answers);
}

function mockExtract(
  request: string,
  classification: ProjectClassification,
  answers: QATurn[]
): RequirementExtraction {
  const knowledge = getKnowledge(classification.knowledgeId);
  const objectiveText = request.split(/[.!?\n]/).map((part) => part.trim()).find(Boolean) ?? request.trim();

  const audienceMatch = request.match(/\bfor ([^.,\n]{3,60})/i);
  const audienceValue = audienceMatch?.[1]?.trim() ?? '';
  const audienceIsReal = audienceValue.length > 0 && !/\b(build|create|make|develop|need|want|website|app)\b/i.test(audienceValue);

  const features: Requirement[] = knowledge.typicalFeatures.map((feature) => {
    const evidence = firstMatchingPhrase(request, feature.keywords);
    return evidence
      ? requirement(`feature_${feature.name.toLowerCase().replace(/\W+/g, '_')}`, feature.name, 'confirmed', feature.name, evidence)
      : requirement(
          `feature_${feature.name.toLowerCase().replace(/\W+/g, '_')}`,
          feature.name,
          'unclear',
          null,
          null,
          `Typical for ${knowledge.label}, but not stated by the client.`
        );
  });

  // Explicit client answers are facts with the answer itself as evidence.
  for (const [index, turn] of answers.entries()) {
    features.push(
      requirement(
        `answer_${index}_${turn.questionId}`,
        turn.question,
        'confirmed',
        turn.answer,
        turn.answer,
        `Explicit answer to: ${turn.question}`
      )
    );
  }

  const budgetEvidence = firstMatchingSentence(request, /\bbudget\b|\bcost\b|[₹$£€]\s?\d/i);
  const timelineEvidence = firstMatchingSentence(request, /\bweek(s)?\b|\bmonth(s)?\b|\bday(s)?\b|deadline|asap|urgent|launch by/i);
  const designEvidence = firstMatchingPhrase(request, ['design', 'modern', 'minimal', 'brand', 'colour', 'color', 'responsive', 'accessible', 'ui', 'ux']);
  const techEvidence = firstMatchingPhrase(request, ['react', 'next.js', 'nextjs', 'python', 'node', 'flutter', 'typescript', 'database', 'api', 'hosting', 'aws', 'stack']);
  const deliverableEvidence = firstMatchingPhrase(request, ['deliverable', 'source code', 'deploy', 'launch', 'handover', 'documentation']);
  const constraintEvidence = firstMatchingSentence(request, /\bmust\b|\bcannot\b|\bno\b|limited|existing|compliance|secure|security/i);

  return requirementExtractionSchema.parse({
    objective: requirement('objective', 'Project objective', 'confirmed', objectiveText, objectiveText),
    targetAudience: audienceIsReal
      ? requirement('target_audience', 'Target audience', 'confirmed', audienceValue, audienceMatch![0])
      : requirement('target_audience', 'Target audience', 'unclear', null, null, 'Not stated in the request.'),
    features,
    deliverables: deliverableEvidence
      ? requirement('deliverables', 'Deliverables', 'confirmed', deliverableEvidence, deliverableEvidence)
      : requirement('deliverables', 'Deliverables', 'unclear', null, null, 'Expected handover items were not stated.'),
    designExpectations: designEvidence
      ? requirement('design_expectations', 'Design expectations', 'confirmed', designEvidence, designEvidence)
      : requirement('design_expectations', 'Design expectations', 'unclear', null, null, 'Not stated in the request.'),
    technicalPreferences: techEvidence
      ? requirement('technical_preferences', 'Technical preferences', 'confirmed', techEvidence, techEvidence)
      : requirement('technical_preferences', 'Technical preferences', 'unclear', null, null, 'Not stated in the request.'),
    budget: budgetEvidence
      ? requirement('budget', 'Budget', 'confirmed', budgetEvidence, budgetEvidence)
      : requirement('budget', 'Budget', 'missing', null, null, 'No budget information provided.'),
    timeline: timelineEvidence
      ? requirement('timeline', 'Timeline', 'confirmed', timelineEvidence, timelineEvidence)
      : requirement('timeline', 'Timeline', 'missing', null, null, 'No timeline information provided.'),
    constraints: constraintEvidence
      ? requirement('constraints', 'Constraints', 'confirmed', constraintEvidence, constraintEvidence)
      : requirement('constraints', 'Constraints', 'unclear', null, null, 'No constraints stated yet.')
  });
}

export function allRequirements(extraction: RequirementExtraction): Requirement[] {
  return [
    extraction.objective,
    extraction.targetAudience,
    ...extraction.features,
    extraction.deliverables,
    extraction.designExpectations,
    extraction.technicalPreferences,
    extraction.budget,
    extraction.timeline,
    extraction.constraints
  ];
}
