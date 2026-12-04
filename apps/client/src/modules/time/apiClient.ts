// apps/client/src/modules/time/apiClient.ts
import env from '@/config/env';

/** Prefer the server's message: a 403 from the module gate explains itself
 *  better than the status code does. */
async function unwrap<T>(res: Response): Promise<T> {
  let body: { success?: boolean; data?: T; error?: string } | null = null;
  try {
    body = await res.json();
  } catch {
    body = null;
  }
  if (!res.ok) {
    throw new Error(body?.error ?? `Request failed (${res.status})`);
  }
  // A 204 has no body by definition — the rate delete is the only one today.
  // Keep this keyed on the status rather than on "the body failed to parse",
  // so a truncated or non-JSON body on a 200 is still an error rather than a
  // silent undefined flowing into a caller's state.
  if (res.status === 204) {
    return undefined as T;
  }
  if (body?.success !== true) {
    throw new Error(body?.error ?? `Request failed (${res.status})`);
  }
  return body.data as T;
}

export async function getJson<T>(path: string): Promise<T> {
  return unwrap<T>(await fetch(`${env.API_URL}/api/time${path}`, { credentials: 'include' }));
}

export async function sendJson<T>(
  path: string,
  method: 'POST' | 'PATCH' | 'PUT' | 'DELETE',
  body?: unknown,
): Promise<T> {
  return unwrap<T>(await fetch(`${env.API_URL}/api/time${path}`, {
    method,
    headers: { 'Content-Type': 'application/json' },
    credentials: 'include',
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  }));
}

/**
 * Fetch a CSV and hand it to the browser as a download.
 *
 * `unwrap` cannot serve this: it assumes the `{ success, data }` JSON envelope
 * every other endpoint returns, and a CSV body has no envelope. An error
 * response DOES still carry one, so a failure is parsed as JSON to recover the
 * server's own message — a 403 from the module gate explains itself far better
 * than the status code.
 *
 * The object URL is revoked in a `finally`, because a leaked one holds the
 * whole file in memory for the life of the page.
 */
export async function downloadCsv(path: string, filename: string): Promise<void> {
  const res = await fetch(`${env.API_URL}/api/time${path}`, { credentials: 'include' });
  if (!res.ok) {
    let message = `Export failed (${res.status})`;
    try {
      const body = await res.json() as { error?: string };
      if (body?.error) message = body.error;
    } catch {
      // A non-JSON error body leaves the status-code message in place.
    }
    throw new Error(message);
  }

  const blob = await res.blob();
  const url = URL.createObjectURL(blob);
  try {
    const link = document.createElement('a');
    link.href = url;
    link.download = filename;
    document.body.appendChild(link);
    link.click();
    link.remove();
  } finally {
    URL.revokeObjectURL(url);
  }
}
