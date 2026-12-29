import { beforeEach, describe, expect, it, vi } from 'vitest';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter } from 'react-router-dom';
import PendingPage from './PendingPage';
import { setApp, testApp } from '../test/appContext';
import type { PendingRequest } from '../lib/api';

vi.mock('../hooks/useApp', () => ({ useApp: () => testApp.current }));

const api = vi.hoisted(() => ({ fetchPending: vi.fn(), cancelPending: vi.fn() }));
vi.mock('../lib/api', async (importActual) => ({ ...(await importActual<typeof import('../lib/api')>()), ...api }));

const item = (over: Partial<PendingRequest> = {}): PendingRequest => ({
  id: 'p1',
  status: 'pending',
  requested: 5,
  fulfilled: 2,
  missing: 3,
  attempts: 1,
  lastError: 'Groq API returned 429: out of tokens',
  nextAttemptAt: new Date(Date.now() + 10 * 60_000).toISOString(),
  createdAt: new Date().toISOString(),
  subject: 'Science',
  chapter: 'Light',
  type: 'MCQ',
  grade: 8,
  marks: 1,
  difficulty: 'medium',
  message: '',
  ...over,
});

const renderPage = () =>
  render(
    <MemoryRouter>
      <PendingPage />
    </MemoryRouter>,
  );

describe('Pending tab', () => {
  beforeEach(() => {
    api.fetchPending.mockReset();
    api.cancelPending.mockReset();
  });

  it('shows an empty state when nothing is queued', async () => {
    setApp('Teacher');
    api.fetchPending.mockResolvedValue([]);
    renderPage();
    expect(await screen.findByText('Nothing is waiting')).toBeInTheDocument();
  });

  it('lists waiting requests with progress and the next try, and finished ones under History', async () => {
    setApp('Student');
    api.fetchPending.mockResolvedValue([
      item(),
      item({ id: 'p2', status: 'done', fulfilled: 5, missing: 0, chapter: 'Sound', nextAttemptAt: null, lastError: null }),
    ]);
    renderPage();
    expect(await screen.findByText('Light')).toBeInTheDocument();
    expect(screen.getByText('2 of 5 created')).toBeInTheDocument();
    expect(screen.getByText(/Next try: in about 10 min/)).toBeInTheDocument();
    expect(screen.getByText(/out of tokens/)).toBeInTheDocument();
    expect(screen.getByText('Waiting for the AI')).toBeInTheDocument();
    expect(screen.getByText('Sound')).toBeInTheDocument();
    expect(screen.getByText('Created')).toBeInTheDocument();
    expect(screen.getByRole('link', { name: /Generate this chapter/ })).toHaveAttribute('href', '/generate');
  });

  it('cancels a waiting request after confirming', async () => {
    const app = setApp('Teacher');
    api.fetchPending.mockResolvedValue([item()]);
    api.cancelPending.mockResolvedValue(item({ status: 'cancelled', nextAttemptAt: null }));
    renderPage();
    await userEvent.click(await screen.findByRole('button', { name: 'Cancel' }));
    await userEvent.click(await screen.findByRole('button', { name: 'Cancel request' }));
    await waitFor(() => expect(api.cancelPending).toHaveBeenCalledWith('p1'));
    expect(await screen.findByText('Cancelled')).toBeInTheDocument();
    expect(app.showToast).toHaveBeenCalledWith('Request cancelled.', 'info');
  });

  it('shows an error toast when the list cannot be loaded', async () => {
    const app = setApp('Teacher');
    api.fetchPending.mockRejectedValue(new Error('boom'));
    renderPage();
    await waitFor(() => expect(app.showToast).toHaveBeenCalledWith('boom', 'error'));
  });
});
