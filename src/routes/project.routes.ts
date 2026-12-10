import { Router } from 'express';
import { z } from 'zod';
import { generateBrief } from '../services/briefGenerator';
import { extractRequirements } from '../services/requirementExtractor';
import { generateFollowUps } from '../services/followUpGenerator';
import { generateQuestions } from '../services/questionGenerator';
import { classifyProject } from '../services/projectClassifier';
import type { ProjectSession, QATurn } from '../schemas/project.schema';
import type { Question } from '../schemas/question.schema';
import { asyncHandler, ValidationError } from '../utils/errorHandler';
import { createSession, getSession, saveSession } from '../utils/sessionStore';

export const projectRoutes = Router();

function parseBody<T>(schema: z.ZodType<T>, value: unknown): T {
  const result = schema.safeParse(value);
  if (!result.success) {
    const details = result.error.issues
      .map((issue) => `${issue.path.join('.') || 'body'}: ${issue.message}`)
      .join('; ');
    throw new ValidationError(`Invalid request — ${details}`);
  }
  return result.data;
}

function remember(session: ProjectSession, questions: Question[]): Question[] {
  const known = new Set(session.askedQuestions.map((question) => question.id));
  const fresh = questions.filter((question) => !known.has(question.id));
  session.askedQuestions.push(...fresh);
  return fresh;
}

async function recordAnswer(session: ProjectSession, questionId: string, answer: string): Promise<QATurn> {
  const question = session.askedQuestions.find((item) => item.id === questionId);
  if (!question) {
    throw new ValidationError(`Question "${questionId}" was not asked in this session. Call /questions first.`);
  }
  const turn: QATurn = { questionId, question: question.text, answer };
  session.answers.push(turn);
  if (session.classification) {
    session.requirements = await extractRequirements(session.originalRequest, session.classification, session.answers);
  }
  return turn;
}

const analyseSchema = z.object({
  request: z.string().trim().min(10, 'please describe the project in at least 10 characters').max(20_000),
  sessionId: z.string().trim().min(1).optional()
});

projectRoutes.post(
  '/analyse',
  asyncHandler(async (req, res) => {
    const { request, sessionId } = parseBody(analyseSchema, req.body);
    const classification = await classifyProject(request);
    const requirements = await extractRequirements(request, classification);

    const session = sessionId
      ? saveSession({
          ...getSession(sessionId),
          originalRequest: request,
          classification,
          requirements,
          askedQuestions: [],
          answers: [],
          brief: null
        })
      : createSession(request, classification, requirements);

    res.json({ sessionId: session.id, classification, requirements });
  })
);

const questionsSchema = z.object({
  sessionId: z.string().trim().min(1),
  limit: z.number().int().min(1).max(30).optional()
});

projectRoutes.post(
  '/questions',
  asyncHandler(async (req, res) => {
    const { sessionId, limit } = parseBody(questionsSchema, req.body);
    const session = getSession(sessionId);
    if (!session.classification || !session.requirements) {
      throw new ValidationError('Session has no analysis. Call /analyse first.');
    }
    const questions = await generateQuestions({
      request: session.originalRequest,
      classification: session.classification,
      requirements: session.requirements,
      answers: session.answers,
      askedIds: session.askedQuestions.map((question) => question.id),
      limit
    });
    remember(session, questions);
    saveSession(session);
    res.json({ sessionId, questions });
  })
);

const answerSchema = z.object({
  sessionId: z.string().trim().min(1),
  questionId: z.string().trim().min(1),
  answer: z.string().trim().min(1, 'answer cannot be empty').max(5_000)
});

projectRoutes.post(
  '/answer',
  asyncHandler(async (req, res) => {
    const { sessionId, questionId, answer } = parseBody(answerSchema, req.body);
    const session = getSession(sessionId);
    const turn = await recordAnswer(session, questionId, answer);
    saveSession(session);
    res.json({ sessionId, answer: turn, requirements: session.requirements, answeredQuestionIds: session.answers.map((a) => a.questionId) });
  })
);

const followUpSchema = z
  .object({
    sessionId: z.string().trim().min(1),
    questionId: z.string().trim().min(1).optional(),
    answer: z.string().trim().min(1).max(5_000).optional()
  })
  .refine((data) => (data.questionId && data.answer) || (!data.questionId && !data.answer), {
    message: 'questionId and answer must be provided together'
  });

projectRoutes.post(
  '/follow-up',
  asyncHandler(async (req, res) => {
    const { sessionId, questionId, answer } = parseBody(followUpSchema, req.body);
    const session = getSession(sessionId);
    if (questionId && answer) await recordAnswer(session, questionId, answer);

    const questions = await generateFollowUps(session);
    remember(session, questions);
    saveSession(session);
    res.json({ sessionId, questions, requirements: session.requirements });
  })
);

const briefSchema = z.object({ sessionId: z.string().trim().min(1) });

projectRoutes.post(
  '/brief',
  asyncHandler(async (req, res) => {
    const { sessionId } = parseBody(briefSchema, req.body);
    const session = getSession(sessionId);
    const brief = await generateBrief(session);
    session.brief = brief;
    saveSession(session);
    res.json({ sessionId, brief });
  })
);
