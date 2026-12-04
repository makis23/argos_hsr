// apps/server/src/modules/dev-tools/feed-data-tool/routes.ts

import { Router } from 'express';
import { checkModulePermission } from '../../admin/modulePermissions/middleware';
import { feedDataToolController } from './controller';
import { feedDataToolFileUploadRoutes } from './file-upload-routes';
import { hostedSftpAuth, getHostedSftpConfig, createHostedCredentials } from './hosted-sftp.controller';

const router = Router();
// Feed Data Tool is surfaced under the Product Data module, so it is gated on
// that slug rather than dev-tools. The API prefix stays /api/dev-tools/... —
// same split as Client Management, which kept /api/argos-v3 while being gated
// on the clients module.
const access = checkModulePermission('product-data', 'access');

// ─── File Upload Routes (GCS/Local) ─────────────────────────────────────────────
router.use('/file-upload', feedDataToolFileUploadRoutes);

// ─── Shopify Defaults ───────────────────────────────────────────────────────────
router.get('/shopify-defaults', access, feedDataToolController.getShopifyDefaults.bind(feedDataToolController));

// ─── Groups ─────────────────────────────────────────────────────────────────────
router.get('/groups', access, feedDataToolController.getGroups.bind(feedDataToolController));
router.post('/groups', access, feedDataToolController.createGroup.bind(feedDataToolController));
router.put('/groups/:groupId', access, feedDataToolController.updateGroup.bind(feedDataToolController));
router.delete('/groups/:groupId', access, feedDataToolController.deleteGroup.bind(feedDataToolController));

// ─── Data Collections ───────────────────────────────────────────────────────────
router.get('/collections', access, feedDataToolController.getDataCollections.bind(feedDataToolController));
router.post('/collections', access, feedDataToolController.createDataCollection.bind(feedDataToolController));
// Registered before /collections/:collectionId so "import" isn't parsed as a collectionId.
router.post('/collections/import', access, feedDataToolController.importCollection.bind(feedDataToolController));
router.get('/collections/:collectionId', access, feedDataToolController.getDataCollection.bind(feedDataToolController));
router.put('/collections/:collectionId', access, feedDataToolController.updateDataCollection.bind(feedDataToolController));
router.delete('/collections/:collectionId', access, feedDataToolController.deleteDataCollection.bind(feedDataToolController));
router.get('/collections/:collectionId/export', access, feedDataToolController.exportCollection.bind(feedDataToolController));

// ─── Activity Log & Stats ───────────────────────────────────────────────────────
router.get('/collections/:collectionId/activities', access, feedDataToolController.getActivities.bind(feedDataToolController));
router.get('/collections/:collectionId/stats', access, feedDataToolController.getCollectionStats.bind(feedDataToolController));
router.get('/collections/:collectionId/has-main-feed', access, feedDataToolController.hasMainFeed.bind(feedDataToolController));

// ─── Imports (within a collection) ──────────────────────────────────────────────
router.get('/collections/:collectionId/imports', access, feedDataToolController.getImports.bind(feedDataToolController));
// createImport now handles JSON body with file reference (no multer)
router.post('/collections/:collectionId/imports', access, feedDataToolController.createImport);

// ─── Import operations ──────────────────────────────────────────────────────────
router.put('/imports/:importId', access, feedDataToolController.updateImport.bind(feedDataToolController));
router.delete('/imports/:importId', access, feedDataToolController.deleteImport.bind(feedDataToolController));
router.get('/imports/:importId/items', access, feedDataToolController.getFeedItems.bind(feedDataToolController));
router.get('/imports/:importId/preview', access, feedDataToolController.getFeedItemsPreview.bind(feedDataToolController));
router.get('/imports/:importId/columns', access, feedDataToolController.getImportColumns.bind(feedDataToolController));
router.get('/imports/:importId/rows.json', access, feedDataToolController.downloadImportRows.bind(feedDataToolController));
router.get('/imports/:importId/source-file', access, feedDataToolController.downloadImportSourceFile.bind(feedDataToolController));
router.get('/imports/:importId/hosted-file', access, feedDataToolController.getHostedImportFile.bind(feedDataToolController));

router.get('/imports/:importId', access, feedDataToolController.getImport.bind(feedDataToolController));
router.post(
    '/imports/:importId/retry-discovery',
    access,
    feedDataToolController.retryDiscovery.bind(feedDataToolController)
);
  
// ─── Per-row schedules ─────────────────────────────────────────────────────────
router.put('/imports/:importId/schedule', access, feedDataToolController.upsertImportSchedule.bind(feedDataToolController));
router.put('/imports/:importId/enabled', access, feedDataToolController.setImportEnabled.bind(feedDataToolController));
router.put('/exports/:exportId/schedule', access, feedDataToolController.upsertExportSchedule.bind(feedDataToolController));
router.put('/exports/:exportId/enabled', access, feedDataToolController.setExportEnabled.bind(feedDataToolController));
router.get('/exports/:exportId/freshness', access, feedDataToolController.getExportFreshness.bind(feedDataToolController));

// ─── Manual triggers (enqueue Cloud Tasks) ─────────────────────────────────────
// body { forceFull?: boolean }
router.post('/imports/:importId/run', access, feedDataToolController.triggerImportRun.bind(feedDataToolController));
// body { mode?: 'run' | 'test' | 'force_full' }
router.post('/exports/:exportId/run', access, feedDataToolController.triggerExportRun.bind(feedDataToolController));
router.post('/collections/:collectionId/imports/run-all', access, feedDataToolController.triggerAllImports.bind(feedDataToolController));
router.post('/collections/:collectionId/exports/run-all', access, feedDataToolController.triggerAllExports.bind(feedDataToolController));

// ─── Runs tab ──────────────────────────────────────────────────────────────────
router.get('/collections/:collectionId/import-runs', access, feedDataToolController.getImportRuns.bind(feedDataToolController));
router.get('/collections/:collectionId/export-runs', access, feedDataToolController.getExportRuns.bind(feedDataToolController));
router.get('/import-runs/:runId', access, feedDataToolController.getImportRunDetail.bind(feedDataToolController));
router.get('/export-runs/:runId', access, feedDataToolController.getExportRunDetail.bind(feedDataToolController));
router.get('/collections/:collectionId/materialize-runs', access, feedDataToolController.getMaterializeRuns.bind(feedDataToolController));
router.get('/materialize-runs/:runId', access, feedDataToolController.getMaterializeRunDetail.bind(feedDataToolController));
router.get('/export-runs/:runId/preview', access, feedDataToolController.downloadTestRunPreview.bind(feedDataToolController));
// The full feed file a full test run wrote — what "Download feed" downloads.
router.get('/export-runs/:runId/feed-file', access, feedDataToolController.downloadTestRunFeedFile.bind(feedDataToolController));

// ─── GMC comparison ────────────────────────────────────────────────────────────
// Read-only against Merchant Center (products.list); never pushes.
router.post('/exports/:exportId/gmc-comparison/run', access, feedDataToolController.startExportComparison.bind(feedDataToolController));
router.get('/exports/:exportId/gmc-comparison', access, feedDataToolController.getExportComparisonStatus.bind(feedDataToolController));
router.get('/exports/:exportId/gmc-comparison/rows', access, feedDataToolController.getExportComparisonRows.bind(feedDataToolController));
router.get('/exports/:exportId/gmc-comparison/items/:itemId', access, feedDataToolController.getExportComparisonItem.bind(feedDataToolController));
router.get('/exports/:exportId/gmc-comparison/download', access, feedDataToolController.downloadExportComparison.bind(feedDataToolController));

// ─── Collection health badge ───────────────────────────────────────────────────
router.get('/collections/:collectionId/health', access, feedDataToolController.getCollectionHealth.bind(feedDataToolController));

// ─── Data View Config ───────────────────────────────────────────────────────────
router.get('/collections/:collectionId/data-view-config', access, feedDataToolController.getDataViewConfig.bind(feedDataToolController));
router.put('/collections/:collectionId/data-view-config', access, feedDataToolController.saveDataViewConfig.bind(feedDataToolController));
router.get('/collections/:collectionId/data-view', access, feedDataToolController.getMergedDataView.bind(feedDataToolController));

// Original data and download

router.get('/collections/:collectionId/data-view/download', access, feedDataToolController.downloadDataView.bind(feedDataToolController));
router.get('/collections/:collectionId/data-view/has-transformations', access, feedDataToolController.checkTransformations.bind(feedDataToolController));

// ─── Data View Streaming & Pagination ───────────────────────────────────────────

router.get('/collections/:collectionId/data-view/paginated', access, feedDataToolController.getPaginatedDataView.bind(feedDataToolController));
router.get('/collections/:collectionId/data-view/row-compare', access, feedDataToolController.getRowComparison.bind(feedDataToolController));
router.get('/collections/:collectionId/data-view/column-stats', access, feedDataToolController.getDataViewColumnStats.bind(feedDataToolController));
router.get('/collections/:collectionId/data-view/column-values', access, feedDataToolController.getDataViewColumnValues.bind(feedDataToolController));
 
// ─── Transformers ───────────────────────────────────────────────────────────────
router.get('/collections/:collectionId/transformers', access, feedDataToolController.getTransformers.bind(feedDataToolController));
router.post('/collections/:collectionId/transformers', access, feedDataToolController.createTransformer.bind(feedDataToolController));
router.get('/collections/:collectionId/available-fields', access, feedDataToolController.getAvailableFields.bind(feedDataToolController));
router.get('/collections/:collectionId/transformers/field-order', access, feedDataToolController.getFieldExecutionOrder.bind(feedDataToolController));
router.put('/collections/:collectionId/transformers/field-order', access, feedDataToolController.saveFieldExecutionOrder.bind(feedDataToolController));
router.get('/collections/:collectionId/transformers/reference-issues', access, feedDataToolController.getTransformerReferenceIssues.bind(feedDataToolController));
router.put('/collections/:collectionId/transformers/reorder', access, feedDataToolController.reorderTransformers.bind(feedDataToolController));
// Bulk: spreadsheet import (create-or-update by id) and multi-select enable/disable/delete.
router.post('/collections/:collectionId/transformers/bulk', access, feedDataToolController.bulkUpsertTransformers.bind(feedDataToolController));
router.put('/collections/:collectionId/transformers/bulk-toggle', access, feedDataToolController.bulkToggleTransformers.bind(feedDataToolController));
router.post('/collections/:collectionId/transformers/bulk-delete', access, feedDataToolController.bulkDeleteTransformers.bind(feedDataToolController));

router.get('/transformers/:transformerId', access, feedDataToolController.getTransformer.bind(feedDataToolController));
router.put('/transformers/:transformerId', access, feedDataToolController.updateTransformer.bind(feedDataToolController));
router.delete('/transformers/:transformerId', access, feedDataToolController.deleteTransformer.bind(feedDataToolController));
router.put('/transformers/:transformerId/toggle', access, feedDataToolController.toggleTransformer.bind(feedDataToolController));


// ─── Transformer export scope ──────────────────────────────────────────────────
// body { scope: 'all' | number[] }
router.put('/transformers/:transformerId/export-scope', access, feedDataToolController.updateTransformerExportScope.bind(feedDataToolController));

// ─── Field Mapping ──────────────────────────────────────────────────────────────
router.get('/imports/:importId/field-mapping', access, feedDataToolController.getFieldMapping.bind(feedDataToolController));
router.put('/imports/:importId/field-mapping', access, feedDataToolController.saveFieldMapping.bind(feedDataToolController));

// ─── Exports ────────────────────────────────────────────────────────────────
router.get('/collections/:collectionId/exports', access, feedDataToolController.getExports.bind(feedDataToolController));
router.post('/collections/:collectionId/exports', access, feedDataToolController.createExport.bind(feedDataToolController));
router.post('/exports/:exportId/copy', access, feedDataToolController.copyExport.bind(feedDataToolController));
router.put('/exports/:exportId', access, feedDataToolController.updateExport.bind(feedDataToolController));
router.delete('/exports/:exportId', access, feedDataToolController.deleteExport.bind(feedDataToolController));

router.post('/exports/:exportId/run', access, feedDataToolController.triggerExportRun.bind(feedDataToolController));
router.get('/exports/:exportId/exclusions', access, feedDataToolController.getExportFilter.bind(feedDataToolController));
router.put('/exports/:exportId/exclusions', access, feedDataToolController.saveExportFilter.bind(feedDataToolController));

router.post('/collections/:collectionId/data-view/materialize', access, feedDataToolController.materializeDataView.bind(feedDataToolController));

router.get('/exports/:exportId/attribute-mapping', access, feedDataToolController.getAttributeMapping.bind(feedDataToolController));
router.put('/exports/:exportId/attribute-mapping', access, feedDataToolController.saveAttributeMapping.bind(feedDataToolController));
 
router.get('/shopify-store/:storeId/credentials', access, feedDataToolController.getShopifyStoreCredentials.bind(feedDataToolController));

router.post('/shopify-summary', access, feedDataToolController.getShopifySummary.bind(feedDataToolController));
// ─── Google Sheets wizard support ──────────────────────────────────────────────
// body { sheetUrl: string }
router.post('/google-sheets/inspect', access, feedDataToolController.inspectGoogleSheet.bind(feedDataToolController));

// ─── URL / Link wizard support ──────────────────────────────────────────────
// body { url: string, username?: string, password?: string }
router.post('/url/inspect', access, feedDataToolController.inspectUrl.bind(feedDataToolController));

// ─── SFTP wizard support ─────────────────────────────────────────────────────
// body { host: string, port?: number, username: string, path: string, password: string }
router.post('/sftp/inspect', access, feedDataToolController.inspectSftp.bind(feedDataToolController));
router.post('/file-destination/test-connection', access, feedDataToolController.testFileDestination.bind(feedDataToolController));
router.get('/collections/:collectionId/file-column-preset', access, feedDataToolController.getFileColumnPreset.bind(feedDataToolController));

// ─── StatBid-hosted SFTP ─────────────────────────────────────────────────────
// SFTPGo external-auth hook. No `access` middleware: SFTPGo has no Argos
// session. Protected by the X-Argos-Hook-Secret shared secret instead.
router.post('/hosted-sftp/auth', hostedSftpAuth);
router.get('/file-destination/hosted-config', access, getHostedSftpConfig);
router.post('/file-destination/hosted-credentials', access, createHostedCredentials);

export const feedDataToolRoutes = router;