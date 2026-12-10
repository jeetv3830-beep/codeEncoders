import { listCategories, type KnowledgeDoc } from '../knowledge';
import type { ProjectClassification } from '../schemas/project.schema';
import type { QATurn } from '../schemas/project.schema';
import type { RequirementExtraction } from '../schemas/project.schema';
import type { Question } from '../schemas/question.schema';

export type PromptTask = 'classify' | 'extract' | 'questions' | 'followup' | 'brief';

const BASE = `You are BriefReady's senior business analyst and software project manager.
Your job is to turn a vague client request into clear, structured requirements by ASKING intelligent questions — not by answering them or guessing.

Hard rules:
1. Never invent a requirement, fact, number, feature or decision the client did not state. A fact is "confirmed" ONLY if you can quote the client's original message or an explicit answer they gave.
2. Anything implied but not stated is "unclear". Anything not mentioned at all is "missing".
3. Keep facts and AI suggestions strictly separate. Never present a suggestion as a client decision.
4. Questions must be short, plain-language, specific to this project, and answerable in one or two sentences. Do not force questions from unrelated domains.
5. Every question needs a priority (Critical = blocks scope/architecture, Important = affects quality or cost, Optional = nice to know) and a one-sentence reason.
6. Never repeat a question that has already been asked and answered. Follow-ups must dig deeper into an earlier answer.
7. Output ONLY a single valid JSON object. No markdown fences, no commentary, no trailing text.`;

const SHAPES: Record<PromptTask, string> = {
  classify: `Return: {"category":one of [${listCategories()}],"confidence":number 0-1,"rationale":"one sentence","signals":["quoted phrases from the request"],"knowledgeId":"matching knowledge id"}`,
  extract: `Return: {"objective":REQ,"targetAudience":REQ,"features":[REQ],"deliverables":REQ,"designExpectations":REQ,"technicalPreferences":REQ,"budget":REQ,"timeline":REQ,"constraints":REQ}
REQ = {"key":"short_snake_case","label":"short label","status":"confirmed|unclear|missing","value":string or null,"evidence":string or null,"note":"optional clarification"}
For every status "confirmed", evidence MUST be a verbatim quote from the client request or an explicit answer. Otherwise use "unclear" or "missing" with value and evidence null.`,
  questions: `Return: {"questions":[{"category":"category name","text":"the question","priority":"Critical|Important|Optional","reason":"one sentence"}]}
Ask at most 12 questions. Do not ask anything already answered. Do not ask generic questions unrelated to the request.`,
  followup: `Return: {"questions":[{"category":"category name","text":"the question","priority":"Critical|Important|Optional","reason":"one sentence"}]}
Ask 1 to 4 follow-ups. Each must directly build on a specific answer already given (for example: "yes, authentication" -> "which login providers?"). Never re-ask an answered question.`,
  brief: `Return: {"overview":"facts only, 2-4 sentences","confirmedRequirements":["fact + evidence quote"],"unclearRequirements":["what is implied but not stated"],"missingRequirements":["what was never discussed"],"deliverables":["expected outputs"],"acceptanceCriteria":["testable conditions"],"remainingQuestions":["open questions"],"risks":["risks grounded in the conversation"],"suggestions":["clearly labelled AI recommendations, not client decisions"]}
Only confirmedRequirements may contain client facts. Put every recommendation in suggestions.`,
};

export function systemPrompt(task: PromptTask, knowledge?: KnowledgeDoc): string {
  const knowledgeBlock = knowledge
    ? `\n\nProject knowledge library (use only as question ideas, never as facts about this client):\n${JSON.stringify({
        label: knowledge.label,
        questionCategories: knowledge.questionCategories,
        followUpRules: knowledge.followUpRules,
        commonMissingRequirements: knowledge.commonMissingRequirements,
        dependencies: knowledge.dependencies
      })}`
    : '';

  return `${BASE}\n\nOutput shape:\n${SHAPES[task]}${knowledgeBlock}`;
}

export function analysisForPrompt(
  classification: ProjectClassification,
  requirements: RequirementExtraction
): string {
  return JSON.stringify({ classification, requirements });
}

export function conversationForPrompt(questions: Question[], answers: QATurn[]): string {
  return JSON.stringify({ askedQuestions: questions, answers });
}
