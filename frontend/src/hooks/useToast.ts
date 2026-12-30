import { useCallback, useRef, useState, type RefObject } from 'react';

export interface Toast {
  id: string;
  message: string;
  type: 'success' | 'error' | 'info' | 'warning';
}

/**
 * The app's single toast.
 *
 *  - A blank message is never shown (closing used to show a blank toast).
 *  - The newest toast owns the timer, so an older one cannot close it early.
 *  - Longer messages, and problems (error / warning), stay up longer.
 *  - `notificationsOn.current === false` silences success / info toasts; errors
 *    and warnings always show.
 */
export function useToast(notificationsOn: RefObject<boolean>) {
  const [toast, setToast] = useState<Toast | null>(null);
  const timer = useRef<number | undefined>(undefined);

  const dismissToast = useCallback(() => {
    window.clearTimeout(timer.current);
    setToast(null);
  }, []);

  const showToast = useCallback(
    (message: string, type: Toast['type'] = 'success') => {
      if (!message.trim()) return;
      if (!notificationsOn.current && (type === 'success' || type === 'info')) return;
      setToast({ id: Math.random().toString(36).slice(2), message, type });
      window.clearTimeout(timer.current);
      const reading = Math.min(Math.max(message.length * 60, 4000), 10000);
      timer.current = window.setTimeout(() => setToast(null), type === 'error' || type === 'warning' ? reading + 3000 : reading);
    },
    [notificationsOn],
  );

  return { toast, showToast, dismissToast };
}
