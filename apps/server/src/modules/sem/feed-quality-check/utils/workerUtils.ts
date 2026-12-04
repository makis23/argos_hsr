// apps/server/src/modules/sem/feed-quality-check/utils/workerUtils.ts

import path from 'path';
import { Worker } from 'worker_threads';

export function createWorker(workerData: any): Worker {
  // Determine if we're in production or development
  const isDev = process.env.NODE_ENV !== 'production';
  
  if (isDev) {
    // In development, use ts-node for TypeScript files
    require('ts-node').register({
      transpileOnly: true,
      compilerOptions: {
        module: 'commonjs'
      }
    });
    
    return new Worker(
      path.resolve(__dirname, '../worker.ts'),
      {
        workerData,
        // This ensures TypeScript files are properly handled
        execArgv: ['-r', 'ts-node/register']
      }
    );
  } else {
    // In production, use compiled JavaScript
    return new Worker(
      path.resolve(__dirname, '../worker.js'),
      {
        workerData
      }
    );
  }
}