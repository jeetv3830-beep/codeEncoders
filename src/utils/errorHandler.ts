import type { NextFunction, Request, Response } from 'express';

export class AppError extends Error {
  constructor(
    public readonly statusCode: number,
    public readonly code: string,
    message: string
  ) {
    super(message);
    this.name = new.target.name;
  }
}

export class ValidationError extends AppError {
  constructor(message: string) {
    super(400, 'VALIDATION_ERROR', message);
  }
}

export class NotFoundError extends AppError {
  constructor(message: string) {
    super(404, 'NOT_FOUND', message);
  }
}

export class GeminiRequestError extends AppError {
  constructor(message: string, public readonly upstreamStatus?: number) {
    super(502, 'GEMINI_ERROR', message);
  }
}

export class QuotaExceededError extends AppError {
  constructor(message = 'Gemini free-tier quota or rate limit reached. Wait and retry, or check your usage at https://aistudio.google.com/app/apikey.') {
    super(429, 'QUOTA_EXCEEDED', message);
  }
}

// Express 4 does not forward rejected promises, so route handlers use this.
export function asyncHandler(
  fn: (req: Request, res: Response, next: NextFunction) => Promise<unknown>
) {
  return (req: Request, res: Response, next: NextFunction) => {
    Promise.resolve(fn(req, res, next)).catch(next);
  };
}

export function errorHandler(err: unknown, _req: Request, res: Response, _next: NextFunction): void {
  if (err instanceof AppError) {
    res.status(err.statusCode).json({
      error: { code: err.code, message: err.message }
    });
    return;
  }

  // Zod errors are handled in routes, but keep a safety net here.
  const message = err instanceof Error ? err.message : 'Unexpected error';
  console.error('[briefready] unexpected error:', err);
  res.status(500).json({ error: { code: 'INTERNAL_ERROR', message } });
}
