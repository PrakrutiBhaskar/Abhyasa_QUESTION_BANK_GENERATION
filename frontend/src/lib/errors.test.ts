import { afterEach, describe, expect, it, vi } from 'vitest';
import { ApiError, errorMessage, fetchPending } from './api';

const respond = (status: number, body: BodyInit | null, statusText = '') =>
  vi.stubGlobal('fetch', vi.fn(async () => new Response(body, { status, statusText })));

async function failure(): Promise<unknown> {
  try {
    await fetchPending();
  } catch (err) {
    return err;
  }
  throw new Error('expected a failure');
}

describe('error messages are never blank', () => {
  afterEach(() => vi.unstubAllGlobals());

  it('uses the server detail when there is one', async () => {
    respond(429, JSON.stringify({ error: 'too_many_pending', detail: 'You already have 10 queued requests.' }));
    expect(errorMessage(await failure())).toBe('You already have 10 queued requests.');
  });

  it('reads FastAPI validation errors (a list) instead of an empty status text (HTTP/2)', async () => {
    respond(422, JSON.stringify({ detail: [{ loc: ['body', 'count'], msg: 'Input should be at least 1' }] }));
    expect(errorMessage(await failure())).toBe('Input should be at least 1');
  });

  it('falls back to a sentence for a non-JSON error with no status text', async () => {
    respond(404, '<html>Not Found</html>');
    const err = await failure();
    expect(err).toBeInstanceOf(ApiError);
    expect(errorMessage(err)).toBe('The request failed (HTTP 404).');
  });

  it('keeps the AI-service wording for a 502', async () => {
    respond(502, JSON.stringify({ error: 'groq_api_error', detail: 'Groq API returned 401' }));
    expect(errorMessage(await failure())).toBe('The AI service failed: Groq API returned 401');
  });
});
