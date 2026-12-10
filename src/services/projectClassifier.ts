import { generateJSON } from '../ai/gemini';
import { env } from '../config/env';
import { scoreKnowledge } from '../knowledge';
import { systemPrompt } from '../prompts/systemPrompt';
import { classificationSchema, type ProjectClassification } from '../schemas/project.schema';

export async function classifyProject(request: string): Promise<ProjectClassification> {
  if (env.mockMode) return mockClassify(request);

  const ranked = scoreKnowledge(request).slice(0, 4);
  const hints = ranked
    .filter((entry) => entry.score > 0)
    .map((entry) => `${entry.doc.category}: ${entry.signals.join(', ')}`)
    .join('\n');

  const raw = await generateJSON<unknown>(
    systemPrompt('classify'),
    `Client request:\n"""${request}"""\n\nKeyword hints (may be wrong, judge for yourself):\n${hints || 'none'}`
  );
  return classificationSchema.parse(raw);
}

/** Deterministic keyword classifier for mock mode. */
function mockClassify(request: string): ProjectClassification {
  const [best] = scoreKnowledge(request);
  if (!best || best.score === 0) {
    return classificationSchema.parse({
      category: 'custom',
      confidence: 0.5,
      rationale: 'No keyword matched a known project type; treated as a custom project.',
      signals: [],
      knowledgeId: 'custom-project'
    });
  }

  return classificationSchema.parse({
    category: best.doc.category,
    confidence: Math.min(0.95, 0.6 + best.score * 0.08),
    rationale: `Matched ${best.signals.length} keyword(s) typical of ${best.doc.label}.`,
    signals: best.signals.slice(0, 6),
    knowledgeId: best.doc.id
  });
}
