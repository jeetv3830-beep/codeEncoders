import dotenv from 'dotenv';

dotenv.config();

const apiKey = (process.env.GEMINI_API_KEY ?? '').trim();
const mockFlag = process.env.MOCK_MODE?.trim().toLowerCase();

// With no explicit flag, running without a key means mock mode. An explicit
// MOCK_MODE=false with no key is an error, so production never silently mocks.
const mockMode = mockFlag === undefined ? apiKey.length === 0 : mockFlag === 'true';

export const env = {
  apiKey,
  mockMode,
  model: process.env.GEMINI_MODEL?.trim() || 'gemini-2.5-flash',
  baseUrl: (process.env.GEMINI_API_BASE_URL?.trim() || 'https://generativelanguage.googleapis.com/v1beta').replace(/\/$/, ''),
  port: Number(process.env.PORT ?? 3000),
  timeoutMs: Number(process.env.GEMINI_TIMEOUT_MS ?? 30_000),
  maxRetries: Number(process.env.GEMINI_MAX_RETRIES ?? 2)
};

export function assertLiveConfig(): void {
  if (!env.mockMode && !env.apiKey) {
    throw new Error('MOCK_MODE=false requires GEMINI_API_KEY. Set a key or enable mock mode.');
  }
  if (!Number.isInteger(env.port) || env.port < 1 || env.port > 65535) {
    throw new Error('PORT must be an integer between 1 and 65535.');
  }
}
