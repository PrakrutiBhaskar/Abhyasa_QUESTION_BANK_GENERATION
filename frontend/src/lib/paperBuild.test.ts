import { beforeEach, describe, expect, it, vi } from 'vitest';
import { renderHook } from '@testing-library/react';
import type { BlueprintInput, QuestionBank } from '../types';
import { paperBuildStore, resetPaperBuild, startPaperBuild, usePapersPageOpen } from './paperBuild';

const api = vi.hoisted(() => ({ buildBlueprintPaper: vi.fn() }));
vi.mock('./api', async (importActual) => ({ ...(await importActual<typeof import('./api')>()), ...api }));

const bank = { id: 'b1', questionCount: 17, totalMarks: 30 } as QuestionBank;
const options = () => ({
  blueprint: {} as BlueprintInput,
  label: 'Term 1',
  total: 17,
  upsertBank: vi.fn(),
  showToast: vi.fn(),
});

describe('building a paper in the background', () => {
  beforeEach(() => {
    resetPaperBuild();
    api.buildBlueprintPaper.mockReset();
  });

  it('keeps following the build with no page open, saves the paper and says where it is', async () => {
    let finish!: (b: QuestionBank) => void;
    api.buildBlueprintPaper.mockImplementation((_b, onProgress) => {
      onProgress({ done: 5, total: 17 });
      return new Promise((resolve) => (finish = resolve));
    });
    const o = options();
    const run = startPaperBuild(o);
    expect(paperBuildStore.get()).toMatchObject({ status: 'running', label: 'Term 1', progress: { done: 5, total: 17 } });
    // No abort signal is passed: leaving the page cannot stop it.
    expect(api.buildBlueprintPaper.mock.calls[0][2]).toBeUndefined();

    finish(bank);
    await run;
    expect(o.upsertBank).toHaveBeenCalledWith(bank);
    expect(o.showToast).toHaveBeenCalledWith(expect.stringContaining('Find it in Question Banks'), 'success');
    expect(paperBuildStore.get()).toMatchObject({ status: 'idle', navigateTo: null });
  });

  it('asks the open page to show the paper when it finishes while the page is open', async () => {
    renderHook(() => usePapersPageOpen());
    api.buildBlueprintPaper.mockResolvedValue(bank);
    const o = options();
    await startPaperBuild(o);
    expect(o.showToast).toHaveBeenCalledWith('Question paper created: 17 questions, 30 marks.', 'success');
    expect(paperBuildStore.get().navigateTo).toBe('b1');
  });

  it('reports a failure, wherever you are', async () => {
    api.buildBlueprintPaper.mockRejectedValue(new Error('boom'));
    const o = options();
    await startPaperBuild(o);
    expect(o.showToast).toHaveBeenCalledWith('Building your question paper failed: boom', 'error');
    expect(o.upsertBank).not.toHaveBeenCalled();
    expect(paperBuildStore.get().status).toBe('idle');
  });

  it('does not start a second build while one is running', async () => {
    api.buildBlueprintPaper.mockReturnValue(new Promise(() => undefined));
    void startPaperBuild(options());
    await startPaperBuild(options());
    expect(api.buildBlueprintPaper).toHaveBeenCalledTimes(1);
  });
});
