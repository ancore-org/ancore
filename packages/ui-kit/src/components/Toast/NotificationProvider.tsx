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
type PauseReason = 'pointer' | 'focus';

interface ToastTimer {
  timeout?: ReturnType<typeof setTimeout>;
  remaining: number;
  startedAt: number;
  pauseReasons: Set<PauseReason>;
}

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
<<<<<<< HEAD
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
=======
  const timers = React.useRef(new Map<string, ToastTimer>());

  const scheduleRemoval = React.useCallback((id: string, timer: ToastTimer) => {
    timer.startedAt = Date.now();
    timer.timeout = setTimeout(() => {
      timers.current.delete(id);
      dispatch({ type: 'REMOVE', id });
    }, timer.remaining);
  }, []);

  const pauseTimer = React.useCallback((id: string, reason: PauseReason) => {
    const timer = timers.current.get(id);
    if (!timer || timer.pauseReasons.has(reason)) return;

    timer.pauseReasons.add(reason);
    if (timer.pauseReasons.size === 1) {
      clearTimeout(timer.timeout);
      timer.remaining = Math.max(0, timer.remaining - (Date.now() - timer.startedAt));
    }
  }, []);

  const resumeTimer = React.useCallback(
    (id: string, reason: PauseReason) => {
      const timer = timers.current.get(id);
      if (!timer || !timer.pauseReasons.delete(reason) || timer.pauseReasons.size > 0) return;
      scheduleRemoval(id, timer);
    },
    [scheduleRemoval]
  );

  const removeToast = React.useCallback((id: string) => {
    const timer = timers.current.get(id);
    if (timer) {
      clearTimeout(timer.timeout);
      timers.current.delete(id);
    }
    dispatch({ type: 'REMOVE', id });
  }, []);
>>>>>>> origin/main

  const toast = React.useCallback(
    (message: string, variant: ToastVariant = 'info', duration = 4000) => {
      const id = `${Date.now()}-${Math.random()}`;
      dispatch({ type: 'ADD', toast: { id, message, variant } });
      const timer: ToastTimer = {
<<<<<<< HEAD
        timeoutId: null,
=======
>>>>>>> origin/main
        remaining: duration,
        startedAt: Date.now(),
        pauseReasons: new Set(),
      };
<<<<<<< HEAD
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
=======
      timers.current.set(id, timer);
      scheduleRemoval(id, timer);
    },
    [scheduleRemoval]
  );

  React.useEffect(() => {
    const activeIds = new Set(toasts.map(({ id }) => id));
    for (const [id, timer] of timers.current) {
      if (!activeIds.has(id)) {
        clearTimeout(timer.timeout);
        timers.current.delete(id);
      }
    }
  }, [toasts]);

  React.useEffect(
    () => () => {
      for (const timer of timers.current.values()) clearTimeout(timer.timeout);
      timers.current.clear();
>>>>>>> origin/main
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
<<<<<<< HEAD
              onDismiss={dismiss}
=======
              onDismiss={removeToast}
>>>>>>> origin/main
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
