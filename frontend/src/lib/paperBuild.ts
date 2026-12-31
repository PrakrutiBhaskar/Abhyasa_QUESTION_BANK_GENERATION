import { useEffect } from 'react';
import type { BlueprintInput, QuestionBank } from '../types';
import { buildBlueprintPaper, errorMessage, type BlueprintProgress } from './api';
import { createStore } from './store';

/**
 * A question paper being built. The server builds it as a background job; this
 * keeps following that job whichever page you are on, then saves the paper and
 * tells you, so leaving the Question Papers page does not abandon it.
 */
export interface PaperBuild {
  status: 'idle' | 'running';
  progress: BlueprintProgress;
  /** For the "running in the background" pill. */
  label: string;
  /** Set when the build finished while the Question Papers page was open. */
  navigateTo: string | null;
}

const INITIAL: PaperBuild = { status: 'idle', progress: { done: 0, total: 0 }, label: '', navigateTo: null };

export const paperBuildStore = createStore<PaperBuild>(INITIAL);
export const usePaperBuild = paperBuildStore.use;
export const resetPaperBuild = paperBuildStore.reset;

let openPages = 0;
export const isPapersPageOpen = () => openPages > 0;
export function usePapersPageOpen() {
  useEffect(() => {
    openPages += 1;
    return () => {
      openPages -= 1;
    };
  }, []);
}

interface StartOptions {
  blueprint: BlueprintInput;
  label: string;
  /** Questions the plan needs, so the progress bar has a total from the start. */
  total: number;
  upsertBank: (bank: QuestionBank) => void;
  showToast: (message: string, type?: 'success' | 'error' | 'info' | 'warning') => void;
}

/** Build a paper in the background. Resolves when it is saved or has failed. */
export async function startPaperBuild({ blueprint, label, total, upsertBank, showToast }: StartOptions): Promise<void> {
  if (paperBuildStore.get().status === 'running') return;
  paperBuildStore.set({ status: 'running', progress: { done: 0, total }, label, navigateTo: null });
  try {
    // No abort signal: leaving the page must not stop following the build.
    const bank = await buildBlueprintPaper(blueprint, (progress) => paperBuildStore.set({ progress }));
    upsertBank(bank);
    if (isPapersPageOpen()) {
      showToast(`Question paper created: ${bank.questionCount} questions, ${bank.totalMarks} marks.`, 'success');
      paperBuildStore.set({ status: 'idle', navigateTo: bank.id });
    } else {
      showToast(
        `Your question paper is ready: ${bank.questionCount} questions, ${bank.totalMarks} marks. ` +
          'Find it in Question Banks.',
        'success',
      );
      paperBuildStore.set({ status: 'idle' });
    }
  } catch (err) {
    showToast(
      isPapersPageOpen() ? errorMessage(err) : `Building your question paper failed: ${errorMessage(err)}`,
      'error',
    );
    paperBuildStore.set({ status: 'idle' });
  }
}
