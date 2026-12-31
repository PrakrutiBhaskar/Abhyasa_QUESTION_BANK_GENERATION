import { beforeEach, describe, expect, it, vi } from 'vitest';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter, Route, Routes, useNavigate } from 'react-router-dom';
import GeneratePage from './GeneratePage';
import BackgroundJobs from '../components/BackgroundJobs';
import { setApp, testApp } from '../test/appContext';
import { generationStore, resetGenerationSession } from '../lib/generationSession';
import type { Question } from '../types';

vi.mock('../hooks/useApp', () => ({ useApp: () => testApp.current }));

const api = vi.hoisted(() => ({ fetchChapters: vi.fn(), fetchCombinations: vi.fn(), generateQuestions: vi.fn() }));
vi.mock('../lib/api', async (importActual) => ({ ...(await importActual<typeof import('../lib/api')>()), ...api }));

const question: Question = {
  id: 'q1',
  questionNumber: 1,
  subject: 'Science',
  chapter: 'Light',
  grade: 8,
  text: 'Which mirror is used by dentists?',
  type: 'MCQ',
  difficulty: 'medium',
  marks: 1,
  topic: '',
  options: ['Concave', 'Convex', 'Plane', 'None'],
  answer: 'Concave',
  explanation: '',
  tags: [],
};

const settings = {
  theme: 'light',
  notifications: true,
  defaultQuestionCount: 1,
  defaultDifficulty: 'medium',
  defaultQuestionType: 'MCQ',
  defaultMarks: 1,
};

function Elsewhere() {
  const navigate = useNavigate();
  return (
    <div>
      <BackgroundJobs />
      <button onClick={() => navigate('/generate')}>Back to Generate</button>
    </div>
  );
}
function Nav() {
  const navigate = useNavigate();
  return <button onClick={() => navigate('/dashboard')}>Leave</button>;
}

const renderApp = () =>
  render(
    <MemoryRouter initialEntries={['/generate']}>
      <Nav />
      <Routes>
        <Route path="/generate" element={<GeneratePage />} />
        <Route path="/dashboard" element={<Elsewhere />} />
      </Routes>
    </MemoryRouter>,
  );

describe('Generating keeps going when you leave the page', () => {
  beforeEach(() => {
    resetGenerationSession();
    Object.values(api).forEach((m) => m.mockReset());
    api.fetchCombinations.mockRejectedValue(new Error('use defaults'));
    api.fetchChapters.mockResolvedValue([{ id: 'c1', name: 'Light', grade: 8, subject: 'Science' }]);
  });

  it('finishes in the background, tells you, and the questions are there when you come back', async () => {
    const app = setApp('Teacher', { settings });
    let finish!: (v: unknown) => void;
    api.generateQuestions.mockReturnValue(new Promise((resolve) => (finish = resolve)));
    renderApp();

    await userEvent.click(await screen.findByRole('button', { name: /generate/i }));
    await waitFor(() => expect(generationStore.get().loading).toBe(true));

    // Leave mid-run: the run is not cancelled and a pill says it is still going.
    await userEvent.click(screen.getByRole('button', { name: 'Leave' }));
    expect(await screen.findByText(/Creating questions/)).toBeInTheDocument();
    expect(screen.getByRole('link', { name: /Creating questions/ })).toHaveAttribute('href', '/generate');

    finish({ questions: [question], cached: 0, generated: 1, pending: null });
    await waitFor(() =>
      expect(app.showToast).toHaveBeenCalledWith(
        'Generated 1 questions. Open Generate to review and save them.',
        'success',
      ),
    );
    await waitFor(() => expect(screen.queryByText(/Creating questions/)).not.toBeInTheDocument());

    // Back on the page: the questions are waiting to be reviewed and saved.
    await userEvent.click(screen.getByRole('button', { name: 'Back to Generate' }));
    expect(await screen.findByText('Which mirror is used by dentists?')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /Save Question Bank/ })).toBeInTheDocument();
  });

  it('shows the progress when you return while it is still running', async () => {
    setApp('Teacher', { settings });
    api.generateQuestions.mockReturnValue(new Promise(() => undefined));
    renderApp();
    await userEvent.click(await screen.findByRole('button', { name: /generate/i }));
    await userEvent.click(screen.getByRole('button', { name: 'Leave' }));
    await userEvent.click(await screen.findByRole('button', { name: 'Back to Generate' }));
    expect(await screen.findByRole('button', { name: /Generating/ })).toBeDisabled();
  });

  it('says so when it fails while you are away', async () => {
    const app = setApp('Teacher', { settings });
    let fail!: (e: unknown) => void;
    api.generateQuestions.mockReturnValue(new Promise((_, reject) => (fail = reject)));
    renderApp();
    await userEvent.click(await screen.findByRole('button', { name: /generate/i }));
    await userEvent.click(screen.getByRole('button', { name: 'Leave' }));
    const { ApiError } = await import('../lib/api');
    fail(new ApiError(502, 'groq_api_error', 'Groq rejected the API key'));
    await waitFor(() =>
      expect(app.showToast).toHaveBeenCalledWith(
        'Generating questions failed: The AI service failed: Groq rejected the API key',
        'error',
      ),
    );
  });
});
