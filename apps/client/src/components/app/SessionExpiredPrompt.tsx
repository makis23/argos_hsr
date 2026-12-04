// apps/client/src/components/app/SessionExpiredPrompt.tsx
import { useEffect, useState } from 'react';
import { ConfirmDialog } from '@/components/ui';
import env from '@/config/env';

const API_PREFIX = `${env.API_URL}/api/`;
// The startup "who am I" check. Its 401 means "not signed in yet", which
// ProtectedRoute handles by sending the person to the login page.
const AUTH_CHECK_URL = `${API_PREFIX}user`;

const urlOf = (input: RequestInfo | URL): string =>
  typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;

/**
 * Asks the person to sign in again when their session runs out.
 *
 * Modules call `fetch` directly, so this watches every API response in one
 * place: a 401 from the API means the session is gone, whichever screen made
 * the request. It only speaks up once this tab has been signed in, so someone
 * opening Argos with an old cookie just lands on the login page.
 */
export const SessionExpiredPrompt = () => {
  const [open, setOpen] = useState(false);

  useEffect(() => {
    const originalFetch = window.fetch;
    let signedIn = false;
    window.fetch = async (input, init) => {
      const response = await originalFetch(input, init);
      const url = urlOf(input);
      if (url.startsWith(AUTH_CHECK_URL)) {
        if (response.ok) signedIn = true;
      } else if (signedIn && response.status === 401 && url.startsWith(API_PREFIX)) {
        setOpen(true);
      }
      return response;
    };
    return () => {
      window.fetch = originalFetch;
    };
  }, []);

  return (
    <ConfirmDialog
      open={open}
      onCancel={() => setOpen(false)}
      onConfirm={() => { window.location.href = `${env.API_URL}/auth/google`; }}
      title="Session expired"
      message="Please sign in again. Anything you haven't saved on this page will be lost, so copy it first if you need it."
      confirmLabel="Sign in again"
      cancelLabel="Not now"
      destructive={false}
    />
  );
};
