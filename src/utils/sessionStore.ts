import { randomUUID } from 'node:crypto';
import {
  sessionSchema,
  type ProjectClassification,
  type ProjectSession,
  type RequirementExtraction
} from '../schemas/project.schema';
import { NotFoundError } from './errorHandler';

// Deliberately in-memory: sessions disappear on restart. See README.
const sessions = new Map<string, ProjectSession>();
const TTL_MS = 2 * 60 * 60 * 1000;
const MAX_SESSIONS = 200;

function prune(): void {
  const cutoff = Date.now() - TTL_MS;
  for (const [id, session] of sessions) {
    if (Date.parse(session.updatedAt) < cutoff) sessions.delete(id);
  }
  while (sessions.size > MAX_SESSIONS) {
    const oldest = [...sessions.entries()].sort(
      (a, b) => Date.parse(a[1].updatedAt) - Date.parse(b[1].updatedAt)
    )[0];
    if (!oldest) break;
    sessions.delete(oldest[0]);
  }
}

export function createSession(
  request: string,
  classification: ProjectClassification,
  requirements: RequirementExtraction
): ProjectSession {
  prune();
  const now = new Date().toISOString();
  const session = sessionSchema.parse({
    id: randomUUID(),
    createdAt: now,
    updatedAt: now,
    originalRequest: request,
    classification,
    requirements
  });
  sessions.set(session.id, session);
  return session;
}

export function getSession(id: string): ProjectSession {
  prune();
  const session = sessions.get(id);
  if (!session) throw new NotFoundError(`Unknown or expired session: ${id}`);
  return session;
}

export function saveSession(session: ProjectSession): ProjectSession {
  prune();
  const updated = sessionSchema.parse({ ...session, updatedAt: new Date().toISOString() });
  sessions.set(updated.id, updated);
  return updated;
}
