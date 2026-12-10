import { generateJSON } from '../ai/gemini';
import { env } from '../config/env';
import { knowledgeForCategory } from '../knowledge';
import { analysisForPrompt, conversationForPrompt, systemPrompt } from '../prompts/systemPrompt';
import type { QATurn, ProjectClassification, RequirementExtraction } from '../schemas/project.schema';
import { aiQuestionListSchema, type Priority, type Question } from '../schemas/question.schema';
import { makeQuestionId } from '../utils/questionIds';

export interface QuestionInput {
  request: string;
  classification: ProjectClassification;
  requirements: RequirementExtraction;
  answers: QATurn[];
  askedIds: string[];
  limit?: number;
}

const PRIORITY_ORDER: Record<Priority, number> = { Critical: 0, Important: 1, Optional: 2 };

function uniqueSorted(questions: Question[], limit: number, askedIds: Set<string>): Question[] {
  const seen = new Set(askedIds);
  const result: Question[] = [];
  for (const question of [...questions].sort((a, b) => PRIORITY_ORDER[a.priority] - PRIORITY_ORDER[b.priority])) {
    if (!question.text.trim() || seen.has(question.id)) continue;
    seen.add(question.id);
    result.push(question);
    if (result.length >= limit) break;
  }
  return result;
}

export async function generateQuestions(input: QuestionInput): Promise<Question[]> {
  const knowledge = knowledgeForCategory(input.classification.category);
  const asked = new Set(input.askedIds);
  const limit = input.limit ?? 12;

  if (!env.mockMode) {
    try {
      const raw = await generateJSON<unknown>(
        systemPrompt('questions', knowledge),
        `Client request:\n"""${input.request}"""\n\nAnalysis:\n${analysisForPrompt(input.classification, input.requirements)}\n\nAlready answered:\n${conversationForPrompt([], input.answers)}\n\nAsk up to ${limit} relevant questions.`
      );
      const parsed = aiQuestionListSchema.parse(raw);
      const questions = parsed.questions.map((q) => ({
        ...q,
        id: makeQuestionId(q.category, q.text)
      }));
      if (questions.length > 0) return uniqueSorted(questions, limit, asked);
    } catch (error) {
      // A malformed model response should not destroy the discovery flow.
      console.error('[briefready] question generation failed, using knowledge fallback:', error);
    }
  }

  const questions: Question[] = knowledge.questionCategories.flatMap((group) =>
    group.questions.map((q) => ({
      id: makeQuestionId(group.name, q.text),
      category: group.name,
      text: q.text,
      priority: q.priority,
      reason: q.reason
    }))
  );
  return uniqueSorted(questions, limit, asked);
}
