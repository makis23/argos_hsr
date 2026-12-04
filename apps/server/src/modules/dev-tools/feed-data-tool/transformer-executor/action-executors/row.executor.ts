// apps/server/src/modules/dev-tools/feed-data-tool/transformer-executor/action-executors/row.executor.ts

import type { ActionExecutorRegistry } from '@argos/types';

const DELETE_ROW_MARKER = '__ARGOS_DELETE_ROW__';

export function registerRowExecutors(actionExecutors: ActionExecutorRegistry): void {
  actionExecutors.register('delete_row', () => {
    return DELETE_ROW_MARKER;
  });
}