// apps/server/src/services/feed-data-tool-worker/index.ts

import express from 'express';
import { verifyCloudTasksOidc, verifyInvokerOidc } from './lib/cloud-tasks-auth';
import { runImportHandler } from './routes/run-import';
import { runExportHandler } from './routes/run-export';
import { runComparisonHandler } from './routes/run-comparison';
import { runMaterializeHandler } from './routes/run-materialize';
import { fetchUrlHandler } from './routes/fetch-url';
import { fetchSftpHandler } from './routes/fetch-sftp';
import { testFileDestinationHandler } from './routes/test-file-destination';

// feed-data-tool-worker — Cloud Run Service. One request = one work unit.
// Deploy with: concurrency=1, timeout=1800s, min-instances=0, max-instances=30
// (per §10.5, per-instance argosPool size 5 → peak 150 DB connections).

const app = express();
app.use(express.json({ limit: '1mb' }));

// Cloud Run health probe — unauthenticated.
app.get('/healthz', (_req, res) => {
  res.status(200).json({ ok: true, service: 'feed-data-tool-worker' });
});

app.post('/run/import', verifyCloudTasksOidc, runImportHandler);
app.post('/run/export', verifyCloudTasksOidc, runExportHandler);
app.post('/run/compare', verifyCloudTasksOidc, runComparisonHandler);
app.post('/run/materialize', verifyCloudTasksOidc, runMaterializeHandler);

// Fetch-on-behalf-of for App Engine, which has no static egress IP. Short-lived
// (header/sample peek only), so it does not take the per-run locks.
app.post('/fetch/url', verifyInvokerOidc, fetchUrlHandler);
app.post('/fetch/sftp', verifyInvokerOidc, fetchSftpHandler);
app.post('/fetch/file-destination-test', verifyInvokerOidc, testFileDestinationHandler);

const port = Number(process.env.PORT ?? 8080);
app.listen(port, () => {
  console.log(`[feed-data-tool-worker] listening on :${port} (revision ${process.env.K_REVISION ?? 'local'})`);
});

// Cloud Run sends SIGTERM before killing the instance. In-flight requests
// keep the row-lock TTL as their safety net — no forced abort here; the
// janitor + dispatcher recover any run cut off mid-flight.
process.on('SIGTERM', () => {
  console.log('[feed-data-tool-worker] SIGTERM received, draining...');
});