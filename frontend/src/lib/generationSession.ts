import { useEffect } from 'react';
import type { Question } from '../types';
import { createStore } from './store';

/**
 * Everything the Generate page shows about a run, kept outside the page so that
 * switching to another page neither stops the run nor throws its results away.
 */
export interface GenerationSession {
  loading: boolean;
  /** Questions created so far in the current run. */
  progress: { done: number; total: number };
  /** The working list of questions (edited on the page, saved as a bank). */
  generated: Question[];
  saved: boolean;
  /** Questions queued because the AI had no credits. */
  queuedCount: number;
  /** What is being generated, for the "running in the background" pill. */
  label: string;
}

const INITIAL: GenerationSession = {
  loading: false,
  progress: { done: 0, total: 0 },
  generated: [],
  saved: false,
  queuedCount: 0,
  label: '',
};

export const generationStore = createStore<GenerationSession>(INITIAL);
export const useGenerationSession = generationStore.use;
export const resetGenerationSession = generationStore.reset;

type Next<T> = T | ((prev: T) => T);
const resolve = <T,>(next: Next<T>, prev: T): T => (typeof next === 'function' ? (next as (p: T) => T)(prev) : next);

/** Same shape as the `useState` setters the page used before. */
export const generationActions = {
  setLoading: (v: boolean) => generationStore.set({ loading: v }),
  setProgress: (v: Next<GenerationSession['progress']>) =>
    generationStore.set((s) => ({ progress: resolve(v, s.progress) })),
  setGenerated: (v: Next<Question[]>) => generationStore.set((s) => ({ generated: resolve(v, s.generated) })),
  setSaved: (v: boolean) => generationStore.set({ saved: v }),
  setQueuedCount: (v: number) => generationStore.set({ queuedCount: v }),
  setLabel: (v: string) => generationStore.set({ label: v }),
};

// Is the Generate page on screen? A run that finishes while it is not needs to
// say so in a notification, because nobody is watching the progress bar.
let openPages = 0;
export const isGeneratePageOpen = () => openPages > 0;
export function useGeneratePageOpen() {
  useEffect(() => {
    openPages += 1;
    return () => {
      openPages -= 1;
    };
  }, []);
}
