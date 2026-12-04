// apps/server/src/services/checks-worker/index.ts
//
// checks-worker — Cloud Run Service. One request = one check run (POST /run/check {runId}).
// Deploy with: concurrency=1, timeout=1800s, min-instances=0.

import express from 'express';
import { verifyChecksTaskOidc } from './auth';
import { executeCheckRun } from '../../modules/checks/core/runner';

const app = express();
app.use(express.json({ limit: '100kb' }));

app.get('/healthz', (_req, res) => {
  res.status(200).json({ ok: true, service: 'checks-worker' });
});

app.post('/run/check', verifyChecksTaskOidc, async (req, res) => {
  const runId = Number(req.body?.runId);
  if (!Number.isInteger(runId) || runId <= 0) {
    // 4xx: Cloud Tasks will not retry a malformed task.
    res.status(400).json({ error: 'runId required' });
    return;
  }

  const outcome = await executeCheckRun(runId);
  // A failed run is recorded on its row; answering 200 stops Cloud Tasks from re-running a check
  // that failed on its own logic. Redeliveries of a finished run come back as 'skipped'.
  res.status(200).json(outcome);
});

const port = Number(process.env.PORT ?? 8080);
app.listen(port, () => {
  console.log(`[checks-worker] listening on :${port} (revision ${process.env.K_REVISION ?? 'local'})`);
});
