// apps/client/src/hooks/use-toast.ts
import * as React from 'react';

import type { ToastActionElement, ToastProps } from '@/components/ui/toast';

/**
 * A tiny store outside React, so `toast()` can be called from anywhere — a service, a
 * catch block, an event handler — without a hook or context in scope. Components
 * subscribe with useToast(); the Toaster is the only one that has to.
 */

const TOAST_LIMIT = 3;
/** How long the exit animation runs before the toast is dropped from state. */
const REMOVE_DELAY = 300;

type ToasterToast = ToastProps & {
  id: string;
  title?: React.ReactNode;
  description?: React.ReactNode;
  action?: ToastActionElement;
  /** Milliseconds on screen. Radix's own default is 5s. */
  duration?: number;
};

/** What toast() takes: everything a Toast takes, plus title/description/action. */
type ToastOptions = Omit<ToasterToast, 'id'>;

let count = 0;
const nextId = () => {
  count = (count + 1) % Number.MAX_SAFE_INTEGER;
  return count.toString();
};

interface State {
  toasts: ToasterToast[];
}

const listeners: ((state: State) => void)[] = [];
let memoryState: State = { toasts: [] };

const setState = (next: State) => {
  memoryState = next;
  listeners.forEach((l) => l(memoryState));
};

const removeTimeouts = new Map<string, ReturnType<typeof setTimeout>>();

const scheduleRemoval = (id: string) => {
  if (removeTimeouts.has(id)) return;
  removeTimeouts.set(
    id,
    setTimeout(() => {
      removeTimeouts.delete(id);
      setState({ toasts: memoryState.toasts.filter((t) => t.id !== id) });
    }, REMOVE_DELAY),
  );
};

/** Shows a toast through the mounted <Toaster />. Returns handles to dismiss or update it. */
export function toast({ ...props }: ToastOptions) {
  const id = nextId();

  const dismiss = () => {
    setState({
      toasts: memoryState.toasts.map((t) => (t.id === id ? { ...t, open: false } : t)),
    });
    scheduleRemoval(id);
  };

  const update = (next: Partial<ToastOptions>) =>
    setState({
      toasts: memoryState.toasts.map((t) => (t.id === id ? { ...t, ...next } : t)),
    });

  setState({
    // Newest first, and capped — a stack of six toasts is noise, not feedback.
    toasts: [
      {
        ...props,
        id,
        open: true,
        onOpenChange: (open: boolean) => {
          if (!open) dismiss();
        },
      },
      ...memoryState.toasts,
    ].slice(0, TOAST_LIMIT),
  });

  return { id, dismiss, update };
}

/** The current toasts, plus toast() and dismiss(id?) for components. */
export function useToast() {
  const [state, setLocalState] = React.useState<State>(memoryState);

  React.useEffect(() => {
    listeners.push(setLocalState);
    return () => {
      const i = listeners.indexOf(setLocalState);
      if (i > -1) listeners.splice(i, 1);
    };
  }, []);

  return {
    ...state,
    toast,
    dismiss: (id?: string) =>
      setState({
        toasts: memoryState.toasts.map((t) => (id === undefined || t.id === id ? { ...t, open: false } : t)),
      }),
  };
}
