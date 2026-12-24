import * as React from 'react';
import * as ReactDOM from 'react-dom';
import { Toast as ToastComponent } from './Toast';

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

  const toast = React.useCallback(
    (message: string, variant: ToastVariant = 'info', duration = 4000) => {
      const id = `${Date.now()}-${Math.random()}`;
      dispatch({ type: 'ADD', toast: { id, message, variant } });
      const timer: ToastTimer = {
        remaining: duration,
        startedAt: Date.now(),
        pauseReasons: new Set(),
      };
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
              onDismiss={removeToast}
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
