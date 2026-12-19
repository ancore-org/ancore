import * as React from 'react';
import * as ReactDOM from 'react-dom';
import { Toast as ToastComponent, type ToastPauseReason } from './Toast';

export type ToastVariant = 'success' | 'error' | 'warning' | 'info';

export interface Toast {
  id: string;
  message: string;
  variant: ToastVariant;
}

export type ToastItem = Toast;

interface NotificationContextValue {
  toast: (message: string, variant?: ToastVariant, duration?: number) => void;
}

export const NotificationContext = React.createContext<NotificationContextValue | null>(null);

type Action = { type: 'ADD'; toast: Toast } | { type: 'REMOVE'; id: string };
const MAX_TOASTS = 5;

type ToastTimer = {
  timeoutId: ReturnType<typeof setTimeout> | null;
  remaining: number;
  startedAt: number;
  pauseReasons: Set<ToastPauseReason>;
};

function reducer(state: Toast[], action: Action): Toast[] {
  switch (action.type) {
    case 'ADD':
      return [...state, action.toast].slice(-MAX_TOASTS);
    case 'REMOVE':
      return state.filter((t) => t.id !== action.id);
  }
}

export function NotificationProvider({ children }: { children: React.ReactNode }) {
  const [toasts, dispatch] = React.useReducer(reducer, []);
  const timersRef = React.useRef(new Map<string, ToastTimer>());

  const scheduleTimer = React.useCallback((id: string, timer: ToastTimer, delay: number) => {
    timer.remaining = delay;
    timer.startedAt = Date.now();
    timer.timeoutId = setTimeout(() => {
      timersRef.current.delete(id);
      dispatch({ type: 'REMOVE', id });
    }, delay);
  }, []);

  const clearTimer = React.useCallback((id: string) => {
    const entry = timersRef.current.get(id);
    if (!entry) return;
    if (entry.timeoutId !== null) {
      clearTimeout(entry.timeoutId);
      entry.timeoutId = null;
    }
    timersRef.current.delete(id);
  }, []);

  const pauseTimer = React.useCallback((id: string, reason: ToastPauseReason) => {
    const timer = timersRef.current.get(id);
    if (!timer || timer.pauseReasons.has(reason)) return;
    if (timer.pauseReasons.size === 0 && timer.timeoutId !== null) {
      clearTimeout(timer.timeoutId);
      timer.timeoutId = null;
      timer.remaining = Math.max(0, timer.remaining - (Date.now() - timer.startedAt));
    }
    timer.pauseReasons.add(reason);
  }, []);

  const resumeTimer = React.useCallback(
    (id: string, reason: ToastPauseReason) => {
      const timer = timersRef.current.get(id);
      if (!timer || !timer.pauseReasons.has(reason)) return;
      timer.pauseReasons.delete(reason);
      if (timer.pauseReasons.size === 0) {
        scheduleTimer(id, timer, timer.remaining);
      }
    },
    [scheduleTimer]
  );

  const dismiss = React.useCallback(
    (id: string) => {
      clearTimer(id);
      dispatch({ type: 'REMOVE', id });
    },
    [clearTimer]
  );

  const toast = React.useCallback(
    (message: string, variant: ToastVariant = 'info', duration = 4000) => {
      const id = `${Date.now()}-${Math.random()}`;
      dispatch({ type: 'ADD', toast: { id, message, variant } });
      const timer: ToastTimer = {
        timeoutId: null,
        remaining: duration,
        startedAt: Date.now(),
        pauseReasons: new Set(),
      };
      timersRef.current.set(id, timer);
      scheduleTimer(id, timer, duration);
    },
    [scheduleTimer]
  );

  React.useEffect(
    () => () => {
      for (const timer of timersRef.current.values()) {
        if (timer.timeoutId !== null) clearTimeout(timer.timeoutId);
      }
      timersRef.current.clear();
    },
    []
  );

  return (
    <NotificationContext.Provider value={{ toast }}>
      {children}
      {ReactDOM.createPortal(
        <div
          aria-live="polite"
          className="fixed bottom-4 right-4 flex flex-col gap-2 z-50 pointer-events-none"
        >
          {toasts.map((t) => (
            <ToastComponent
              key={t.id}
              id={t.id}
              message={t.message}
              variant={t.variant}
              onDismiss={dismiss}
              onPause={pauseTimer}
              onResume={resumeTimer}
            />
          ))}
        </div>,
        document.body
      )}
    </NotificationContext.Provider>
  );
}
