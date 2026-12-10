import { generateJSON } from '../ai/gemini';
import { env } from '../config/env';
import { knowledgeForCategory, type FollowUpRule } from '../knowledge';
import { conversationForPrompt, systemPrompt } from '../prompts/systemPrompt';
import type { ProjectSession } from '../schemas/project.schema';
import { aiQuestionListSchema, type Priority, type Question } from '../schemas/question.schema';
import { makeQuestionId } from '../utils/questionIds';

const PRIORITY_ORDER: Record<Priority, number> = { Critical: 0, Important: 1, Optional: 2 };

function containsAny(text: string, keywords: string[]): boolean {
  return keywords.some((keyword) => {
    const escaped = keyword.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    return new RegExp(`\\b${escaped}\\b`, 'i').test(text);
  });
}

function buildQuestion(rule: FollowUpRule): Question {
  return {
    id: makeQuestionId('Follow-up', rule.question),
    category: 'Follow-up',
    text: rule.question,
    priority: rule.priority,
    reason: rule.reason
  };
}

/** Do not ask "which providers?" after the client already named two of them. */
function alreadyCovered(rule: FollowUpRule, answers: ProjectSession['answers']): boolean {
  const answerText = answers.map((turn) => turn.answer.toLowerCase()).join(' ');
  const tokens: string[] = rule.question.toLowerCase().match(/[a-z]+/g) ?? [];
  const providers = ['google', 'email', 'phone', 'apple', 'facebook'].filter(
    (word) => tokens.includes(word) && answerText.includes(word)
  );
  return providers.length >= 2;
}

/** Rules turn a concrete earlier answer into the next logical question. */
function mockFollowUps(session: ProjectSession): Question[] {
  const category = session.classification?.category ?? 'custom';
  const knowledge = knowledgeForCategory(category);
  const asked = new Set(session.askedQuestions.map((question) => question.id));
  const results: Question[] = [];

  for (const rule of knowledge.followUpRules) {
    const triggered = session.answers.some(
      (turn) =>
        (rule.afterQuestionKeywords.length === 0 || containsAny(turn.question, rule.afterQuestionKeywords)) &&
        containsAny(turn.answer, rule.answerKeywords)
    );
    if (triggered && !alreadyCovered(rule, session.answers)) {
      const question = buildQuestion(rule);
      if (!asked.has(question.id) && !results.some((q) => q.id === question.id)) results.push(question);
    }
  }

  // Nothing triggered: surface the most common gaps for this project type.
  if (results.length === 0) {
    for (const gap of knowledge.commonMissingRequirements.slice(0, 3)) {
      const text = `Can you confirm ${gap.toLowerCase()}?`;
      const question: Question = {
        id: makeQuestionId('Basics', text),
        category: 'Basics',
        text,
        priority: 'Important',
        reason: `Common missing requirement for ${knowledge.label}.`
      };
      if (!asked.has(question.id)) results.push(question);
    }
  }

  return results
    .sort((a, b) => PRIORITY_ORDER[a.priority] - PRIORITY_ORDER[b.priority])
    .slice(0, 4);
}

export async function generateFollowUps(session: ProjectSession): Promise<Question[]> {
  const knowledge = knowledgeForCategory(session.classification?.category ?? 'custom');
  const asked = new Set(session.askedQuestions.map((question) => question.id));

  if (!env.mockMode) {
    try {
      const raw = await generateJSON<unknown>(
        systemPrompt('followup', knowledge),
        `Original client request:\n"""${session.originalRequest}"""\n\nConversation so far:\n${conversationForPrompt(session.askedQuestions, session.answers)}\n\nGenerate 1-4 adaptive follow-up questions that dig into the latest answers.`
      );
      const parsed = aiQuestionListSchema.parse(raw);
      const questions = parsed.questions.map((q) => ({
        ...q,
        id: makeQuestionId(q.category, q.text)
      }));
      const fresh = questions.filter((q) => !asked.has(q.id) && q.text.trim());
      if (fresh.length > 0) {
        return fresh.sort((a, b) => PRIORITY_ORDER[a.priority] - PRIORITY_ORDER[b.priority]).slice(0, 4);
      }
    } catch (error) {
      console.error('[briefready] follow-up generation failed, using knowledge fallback:', error);
    }
  }

  return mockFollowUps(session);
}
