import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, renderHook } from '@testing-library/react';
import { useToast } from './useToast';

const setup = (notificationsOn = true) => renderHook(() => useToast({ current: notificationsOn }));

describe('useToast', () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => vi.useRealTimers());

  it('shows a message and closes it by itself', () => {
    const { result } = setup();
    act(() => result.current.showToast('Saved.', 'success'));
    expect(result.current.toast?.message).toBe('Saved.');
    act(() => vi.advanceTimersByTime(4100));
    expect(result.current.toast).toBeNull();
  });

  it('never shows a blank toast', () => {
    const { result } = setup();
    act(() => result.current.showToast('', 'info'));
    act(() => result.current.showToast('   ', 'error'));
    expect(result.current.toast).toBeNull();
  });

  it('closing leaves nothing behind (it used to show a blank toast)', () => {
    const { result } = setup();
    act(() => result.current.showToast('Something', 'info'));
    act(() => result.current.dismissToast());
    expect(result.current.toast).toBeNull();
    act(() => vi.advanceTimersByTime(20_000));
    expect(result.current.toast).toBeNull();
  });

  it('an older toast cannot close a newer one early', () => {
    const { result } = setup();
    act(() => result.current.showToast('First', 'success'));
    act(() => vi.advanceTimersByTime(3000));
    act(() => result.current.showToast('Second', 'success'));
    act(() => vi.advanceTimersByTime(2000)); // 5s after the first, 2s after the second
    expect(result.current.toast?.message).toBe('Second');
    act(() => vi.advanceTimersByTime(2500));
    expect(result.current.toast).toBeNull();
  });

  it('keeps errors and long messages up longer', () => {
    const { result } = setup();
    const long = 'The AI has no credits right now. They will be created automatically; check the Pending tab.';
    act(() => result.current.showToast(long, 'info'));
    act(() => vi.advanceTimersByTime(4100));
    expect(result.current.toast?.message).toBe(long);
    act(() => result.current.showToast('Boom', 'error'));
    act(() => vi.advanceTimersByTime(5000));
    expect(result.current.toast?.message).toBe('Boom');
    act(() => vi.advanceTimersByTime(3000));
    expect(result.current.toast).toBeNull();
  });

  it('silences success and info when notifications are off, but not problems', () => {
    const { result } = setup(false);
    act(() => result.current.showToast('Saved.', 'success'));
    act(() => result.current.showToast('FYI', 'info'));
    expect(result.current.toast).toBeNull();
    act(() => result.current.showToast('Careful', 'warning'));
    expect(result.current.toast?.message).toBe('Careful');
    act(() => result.current.showToast('Failed', 'error'));
    expect(result.current.toast?.message).toBe('Failed');
  });
});
