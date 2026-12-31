import { beforeEach, describe, expect, it, vi } from 'vitest';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter } from 'react-router-dom';
import GeneratePage from './GeneratePage';
import { setApp, testApp } from '../test/appContext';
import { resetGenerationSession } from '../lib/generationSession';
import type { PendingRequest } from '../lib/api';

vi.mock('../hooks/useApp', () => ({ useApp: () => testApp.current }));

const api = vi.hoisted(() => ({
  fetchChapters: vi.fn(),
  fetchCombinations: vi.fn(),
  generateQuestions: vi.fn(),
}));
vi.mock('../lib/api', async (importActual) => ({ ...(await importActual<typeof import('../lib/api')>()), ...api }));

const queued = (missing: number): PendingRequest => ({
  id: 'p1',
  status: 'pending',
  requested: missing,
  fulfilled: 0,
  missing,
  attempts: 0,
  lastError: 'Groq API returned 429',
  nextAttemptAt: null,
  createdAt: new Date().toISOString(),
  subject: 'Science',
  chapter: 'Light',
  type: 'MCQ',
  grade: 8,
  marks: 1,
  difficulty: 'medium',
  message: '',
});

const settings = {
  theme: 'light',
  notifications: true,
  defaultQuestionCount: 1,
  defaultDifficulty: 'medium',
  defaultQuestionType: 'MCQ',
  defaultMarks: 1,
};

const renderPage = () =>
  render(
    <MemoryRouter>
      <GeneratePage />
    </MemoryRouter>,
  );

describe('Generate page when the AI has no credits', () => {
  beforeEach(() => {
    resetGenerationSession();
    Object.values(api).forEach((m) => m.mockReset());
    api.fetchCombinations.mockRejectedValue(new Error('use defaults'));
    api.fetchChapters.mockResolvedValue([{ id: 'c1', name: 'Light', grade: 8, subject: 'Science' }]);
  });

  it('says the questions are queued, and keeps saying so after the toast is gone', async () => {
    const app = setApp('Teacher', { settings });
    api.generateQuestions.mockResolvedValue({ questions: [], cached: 0, generated: 0, pending: queued(1) });
    renderPage();
    await userEvent.click(await screen.findByRole('button', { name: /generate/i }));

    await waitFor(() => expect(api.generateQuestions).toHaveBeenCalled());
    expect(app.showToast).toHaveBeenCalledWith(expect.stringContaining('1 question is queued'), 'info');
    // The notice stays on the page (toasts disappear) and points to the Pending tab.
    expect(await screen.findByText('1 question is waiting for the AI')).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'View pending' })).toHaveAttribute('href', '/pending');
  });

  it('shows no notice when everything was generated', async () => {
    const app = setApp('Teacher', { settings });
    api.generateQuestions.mockResolvedValue({ questions: [], cached: 0, generated: 0, pending: null });
    renderPage();
    await userEvent.click(await screen.findByRole('button', { name: /generate/i }));
    await waitFor(() => expect(api.generateQuestions).toHaveBeenCalled());
    await waitFor(() => expect(app.showToast).toHaveBeenCalled());
    expect(screen.queryByText(/waiting for the AI/)).not.toBeInTheDocument();
  });

  it('shows the real error when generation fails for another reason', async () => {
    const app = setApp('Teacher', { settings });
    const { ApiError } = await import('../lib/api');
    api.generateQuestions.mockRejectedValue(new ApiError(502, 'groq_api_error', 'Groq rejected the API key'));
    renderPage();
    await userEvent.click(await screen.findByRole('button', { name: /generate/i }));
    await waitFor(() =>
      expect(app.showToast).toHaveBeenCalledWith('The AI service failed: Groq rejected the API key', 'error'),
    );
    expect(screen.queryByText(/waiting for the AI/)).not.toBeInTheDocument();
  });
});
