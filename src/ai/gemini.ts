import { env } from '../config/env';
import { GeminiRequestError, QuotaExceededError } from '../utils/errorHandler';

interface GeminiResponse {
  candidates?: Array<{
    content?: { parts?: Array<{ text?: string }> };
    finishReason?: string;
  }>;
  error?: { message?: string };
}

function extractText(data: GeminiResponse): string {
  return (data.candidates?.[0]?.content?.parts ?? [])
    .map((part) => part.text ?? '')
    .join('')
    .trim();
}

function stripCodeFences(text: string): string {
  const fenced = text.match(/^```(?:json)?\s*([\s\S]*?)\s*```$/i);
  return fenced ? fenced[1] : text;
}

/**
 * Ask Gemini for a JSON object. Structured output is requested via
 * responseMimeType; the caller validates the result with Zod.
 */
export async function generateJSON<T>(system: string, user: string): Promise<T> {
  if (env.mockMode) {
    throw new GeminiRequestError('generateJSON called while mock mode is enabled');
  }

  const url = `${env.baseUrl}/models/${encodeURIComponent(env.model)}:generateContent`;
  const payload = {
    systemInstruction: { parts: [{ text: system }] },
    contents: [{ role: 'user', parts: [{ text: user }] }],
    generationConfig: {
      temperature: 0.2,
      responseMimeType: 'application/json'
    }
  };

  let lastProblem = 'unknown error';

  for (let attempt = 0; attempt <= env.maxRetries; attempt++) {
    let response: { ok: boolean; status: number; text(): Promise<string> };

    try {
      response = await fetch(url, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'x-goog-api-key': env.apiKey
        },
        body: JSON.stringify(payload),
        signal: AbortSignal.timeout(env.timeoutMs)
      });
    } catch (error) {
      lastProblem = error instanceof Error ? error.message : 'network error';
      if (attempt < env.maxRetries) continue;
      throw new GeminiRequestError(`Could not reach Gemini: ${lastProblem}`);
    }

    const raw = await response.text();
    let data: GeminiResponse = {};
    try {
      data = JSON.parse(raw) as GeminiResponse;
    } catch {
      lastProblem = `non-JSON response (HTTP ${response.status})`;
      if (attempt < env.maxRetries && response.status >= 500) continue;
      throw new GeminiRequestError(`Gemini returned invalid response: ${raw.slice(0, 200)}`, response.status);
    }

    if (!response.ok) {
      const message = data.error?.message ?? `HTTP ${response.status}`;
      if (response.status === 429 || /quota|rate.limit|resource.exhausted/i.test(message)) {
        throw new QuotaExceededError(`Gemini free-tier limit reached: ${message}`);
      }
      if (response.status >= 500) {
        lastProblem = message;
        if (attempt < env.maxRetries) continue;
        throw new GeminiRequestError(`Gemini server error: ${message}`, response.status);
      }
      throw new GeminiRequestError(`Gemini API error (${response.status}): ${message}`, response.status);
    }

    const text = extractText(data);
    if (!text) {
      lastProblem = 'empty model response';
      if (attempt < env.maxRetries) continue;
      throw new GeminiRequestError('Gemini returned an empty response');
    }

    try {
      return JSON.parse(stripCodeFences(text)) as T;
    } catch {
      lastProblem = 'model did not return valid JSON';
      if (attempt < env.maxRetries) continue;
      throw new GeminiRequestError('Gemini did not return valid JSON after retries');
    }
  }

  throw new GeminiRequestError(`Gemini request failed: ${lastProblem}`);
}
