import type { Priority } from '../schemas/question.schema';
import type { ProjectCategory } from '../schemas/project.schema';
import aiMl from './ai-ml.json';
import businessSoftware from './business-software.json';
import customProject from './custom-project.json';
import dashboard from './dashboard.json';
import ecommerce from './ecommerce.json';
import educationManagement from './education-management.json';
import foodDelivery from './food-delivery.json';
import landingPage from './landing-page.json';
import mobileApp from './mobile-app.json';
import portfolio from './portfolio.json';
import website from './website.json';

export interface KnowledgeQuestion {
  text: string;
  priority: Priority;
  reason: string;
}

export interface FollowUpRule {
  afterQuestionKeywords: string[];
  answerKeywords: string[];
  question: string;
  priority: Priority;
  reason: string;
}

export interface KnowledgeDoc {
  id: string;
  category: ProjectCategory;
  label: string;
  description: string;
  keywords: string[];
  typicalFeatures: Array<{ name: string; keywords: string[] }>;
  questionCategories: Array<{ name: string; questions: KnowledgeQuestion[] }>;
  followUpRules: FollowUpRule[];
  commonMissingRequirements: string[];
  dependencies: string[];
}

const fallback = customProject as unknown as KnowledgeDoc;
const docs = [
  website,
  ecommerce,
  mobileApp,
  aiMl,
  dashboard,
  businessSoftware,
  portfolio,
  landingPage,
  foodDelivery,
  educationManagement,
  customProject
].map((doc) => doc as unknown as KnowledgeDoc);

const byId = new Map(docs.map((doc) => [doc.id, doc]));
const byCategory = new Map(docs.map((doc) => [doc.category, doc]));

export const allKnowledge = docs;

export function getKnowledge(id: string): KnowledgeDoc {
  return byId.get(id) ?? fallback;
}

export function knowledgeForCategory(category: ProjectCategory): KnowledgeDoc {
  return byCategory.get(category) ?? fallback;
}

/** Lightweight keyword scoring used by mock classification. */
export function scoreKnowledge(request: string): Array<{ doc: KnowledgeDoc; score: number; signals: string[] }> {
  const text = request.toLowerCase();
  return docs
    .filter((doc) => doc.id !== 'custom-project')
    .map((doc) => {
      const signals = doc.keywords.filter((keyword) => text.includes(keyword.toLowerCase()));
      // "website" appears in many requests; specialised matches should win ties.
      const score = signals.length * (doc.id === 'website' ? 0.5 : 1);
      return { doc, score, signals };
    })
    .sort((a, b) => b.score - a.score);
}

export function listCategories(): string {
  return docs.map((doc) => `${doc.category} (${doc.label})`).join(', ');
}
