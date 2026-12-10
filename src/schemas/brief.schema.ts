import { z } from 'zod';

// Confirmed facts and AI suggestions are separate fields on purpose: callers
// must never present a suggestion as something the client actually said.
export const briefSchema = z.object({
  overview: z.string().default(''),
  confirmedRequirements: z.array(z.string()).default([]),
  unclearRequirements: z.array(z.string()).default([]),
  missingRequirements: z.array(z.string()).default([]),
  deliverables: z.array(z.string()).default([]),
  acceptanceCriteria: z.array(z.string()).default([]),
  remainingQuestions: z.array(z.string()).default([]),
  risks: z.array(z.string()).default([]),
  suggestions: z.array(z.string()).default([])
});
export type ProjectBrief = z.infer<typeof briefSchema>;
