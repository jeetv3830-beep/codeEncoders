import { z } from 'zod';

export const prioritySchema = z.enum(['Critical', 'Important', 'Optional']);
export type Priority = z.infer<typeof prioritySchema>;

export const questionSchema = z.object({
  id: z.string(),
  category: z.string(),
  text: z.string(),
  priority: prioritySchema,
  reason: z.string()
});
export type Question = z.infer<typeof questionSchema>;

// The model returns questions without ids; ids are derived locally so that
// answers keep referring to the same question across multiple API calls.
export const aiQuestionSchema = questionSchema.omit({ id: true });
export type AIQuestion = z.infer<typeof aiQuestionSchema>;

export const aiQuestionListSchema = z.object({
  questions: z.array(aiQuestionSchema).default([])
});

export const questionListSchema = z.object({
  questions: z.array(questionSchema).default([])
});
