// apps/client/src/modules/dev-tools/feed-data-tool/components/download-feed-file.ts
import env from '@/config/env';

/**
 * Fetch a full test run's feed file. Production answers with a signed storage
 * URL, so the browser downloads straight from storage; dev streams the file.
 */
export async function downloadFeedFile(runId: string): Promise<void> {
  const res = await fetch(
    `${env.API_URL}/api/dev-tools/feed-data-tool/export-runs/${runId}/feed-file`,
    { credentials: 'include' }
  );
  if (!res.ok) {
    const json = await res.json().catch(() => null);
    throw new Error(json?.error || 'Feed file not available');
  }
  const a = document.createElement('a');
  let objectUrl: string | null = null;
  if ((res.headers.get('content-type') || '').includes('application/json')) {
    const data = await res.json();
    a.href = data.url;
    a.download = data.filename;
  } else {
    objectUrl = URL.createObjectURL(await res.blob());
    a.href = objectUrl;
    const match = /filename="?([^";]+)"?/.exec(res.headers.get('content-disposition') || '');
    a.download = match?.[1] ?? `feed-${runId}`;
  }
  document.body.appendChild(a);
  a.click();
  a.remove();
  if (objectUrl) URL.revokeObjectURL(objectUrl);
}
