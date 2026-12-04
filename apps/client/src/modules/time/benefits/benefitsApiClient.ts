// apps/client/src/modules/time/benefits/benefitsApiClient.ts
import env from '@/config/env';

/**
 * The benefits API, which is mounted at `/api/benefits` rather than
 * `/api/time`.
 *
 * A local client rather than a parameter on the time module's `apiClient`:
 * that file is shared by every time feature, and widening it so one sibling
 * can reach a different base path would make it answerable to this feature's
 * needs. The envelope handling below is the same contract every Argos endpoint
 * uses.
 */

interface FieldError {
  field: string;
  message: string;
}

/** Thrown with the per-field errors the server returned, so a form can show them. */
export class BenefitsValidationError extends Error {
  constructor(
    message: string,
    readonly errors: FieldError[],
  ) {
    super(message);
    this.name = 'BenefitsValidationError';
  }
}

async function unwrap<T>(res: Response): Promise<T> {
  let body: { success?: boolean; data?: T; error?: string; errors?: FieldError[] } | null = null;
  try {
    body = await res.json();
  } catch {
    body = null;
  }

  if (!res.ok) {
    // Prefer the server's message: a 403 from the module gate explains itself
    // better than the status code does.
    if (body?.errors && body.errors.length > 0) {
      throw new BenefitsValidationError(body.error ?? 'Invalid values', body.errors);
    }
    throw new Error(body?.error ?? `Request failed (${res.status})`);
  }

  if (body?.success !== true) {
    throw new Error(body?.error ?? `Request failed (${res.status})`);
  }

  return body.data as T;
}

export async function getJson<T>(path: string): Promise<T> {
  return unwrap<T>(await fetch(`${env.API_URL}/api/benefits${path}`, { credentials: 'include' }));
}

export async function sendJson<T>(
  path: string,
  method: 'POST' | 'PATCH' | 'PUT' | 'DELETE',
  body?: unknown,
): Promise<T> {
  return unwrap<T>(
    await fetch(`${env.API_URL}/api/benefits${path}`, {
      method,
      headers: { 'Content-Type': 'application/json' },
      credentials: 'include',
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    }),
  );
}

/**
 * Fetch a CSV and hand it to the browser as a download.
 *
 * Not `getJson`: the response is a file rather than the `{ success, data }`
 * envelope, so there is nothing to unwrap. An error still arrives as the
 * envelope, which is why the failure path reads the body as JSON — a 403 from
 * the capability check explains itself better than the status code does.
 *
 * The name comes from the server's `Content-Disposition` rather than being
 * rebuilt here. `link.download` overrides that header, so a name computed on
 * both sides is two rules for one string that drift the first time either
 * changes — and the server is the side that knows which roster it just read.
 * `fallbackName` covers only a response that carries no such header.
 *
 * The object URL is revoked in a `finally`, since the click has already
 * started the download by the time this returns and holding the blob would
 * pin the whole file in memory for the life of the tab.
 */
function filenameFrom(header: string | null, fallback: string): string {
  const match = header?.match(/filename="([^"]+)"/);
  return match?.[1] ?? fallback;
}

export async function downloadCsv(path: string, fallbackName: string): Promise<void> {
  const res = await fetch(`${env.API_URL}/api/benefits${path}`, { credentials: 'include' });

  if (!res.ok) {
    let message = `Export failed (${res.status})`;
    try {
      const body = (await res.json()) as { error?: string };
      if (body?.error) message = body.error;
    } catch {
      // A non-JSON error body leaves the status-code message in place.
    }
    throw new Error(message);
  }

  const name = filenameFrom(res.headers.get('Content-Disposition'), fallbackName);
  const url = URL.createObjectURL(await res.blob());
  try {
    const link = document.createElement('a');
    link.href = url;
    link.download = name;
    document.body.appendChild(link);
    link.click();
    link.remove();
  } finally {
    URL.revokeObjectURL(url);
  }
}
