// apps/server/src/modules/dev-tools/feed-data-tool/service.ts

export { feedGroupsService, FeedGroupsService } from './groups.service';
export { feedCollectionsService, FeedCollectionsService } from './collections.service';
export { feedImportsService, FeedImportsService } from './imports.service';
export { feedDataViewService, FeedDataViewService } from './dataview.service';
export { feedStreamService, FeedStreamService } from './stream.service';
export { feedActivityService, FeedActivityService } from './activity.service';
export { feedExportsService, FeedExportsService } from './exports.service';




import { feedGroupsService } from './groups.service';
import { feedCollectionsService } from './collections.service';
import { feedImportsService } from './imports.service';
import { feedDataViewService } from './dataview.service';
import { feedStreamService } from './stream.service';
import { feedActivityService } from './activity.service';
import { feedExportsService } from './exports.service';
import { Response } from 'express';
import { feedTransformersService, getTransformerTargetFields } from './transformers.service';

import { exportExecutorService } from './export-executor.service';
import { loadTransformerReferenceIssues } from './transformers/reference-audit-loader';





// Facade that keeps the same interface the controller expects
class FeedDataToolService {
  // ─── Groups ───────────────────────────────────────────────────────────────────
  getGroups = feedGroupsService.getGroups.bind(feedGroupsService);
  createGroup = feedGroupsService.createGroup.bind(feedGroupsService);
  updateGroup = feedGroupsService.updateGroup.bind(feedGroupsService);
  deleteGroup = feedGroupsService.deleteGroup.bind(feedGroupsService);

  // ─── Collections ─────────────────────────────────────────────────────────────
  getDataCollections = feedCollectionsService.getDataCollections.bind(feedCollectionsService);
  getDataCollection = feedCollectionsService.getDataCollection.bind(feedCollectionsService);
  createDataCollection = feedCollectionsService.createDataCollection.bind(feedCollectionsService);
  updateDataCollection = feedCollectionsService.updateDataCollection.bind(feedCollectionsService);
  deleteDataCollection = feedCollectionsService.deleteDataCollection.bind(feedCollectionsService);

  // ─── Imports ─────────────────────────────────────────────────────────────────
  getImports = feedImportsService.getImports.bind(feedImportsService);
  getImportsWithRunHealth = feedImportsService.getImportsWithRunHealth.bind(feedImportsService);
  getImport = feedImportsService.getImport.bind(feedImportsService);
  createImport = feedImportsService.createImport.bind(feedImportsService);
  updateImport = feedImportsService.updateImport.bind(feedImportsService);
  deleteImport = feedImportsService.deleteImport.bind(feedImportsService);
  updateImportStats = feedImportsService.updateImportStats.bind(feedImportsService);
  getFeedItems = feedImportsService.getFeedItems.bind(feedImportsService);
  getFeedItemsPreview = feedImportsService.getFeedItemsPreview.bind(feedImportsService);
  streamStagedRows = feedImportsService.streamStagedRows.bind(feedImportsService);
  getSourceFileRef = feedImportsService.getSourceFileRef.bind(feedImportsService);
  upsertFeedItems = feedImportsService.upsertFeedItems.bind(feedImportsService);
  getImportColumns = feedImportsService.getImportColumns.bind(feedImportsService);
  getCachedSourceColumns = feedImportsService.getCachedSourceColumns.bind(feedImportsService);
  discoverAndCacheColumns = feedImportsService.discoverAndCacheColumns.bind(feedImportsService);


  retryDiscovery = feedImportsService.retryDiscovery.bind(feedImportsService);
 




  // ─── Data View ───────────────────────────────────────────────────────────────
  getDataViewConfig = feedDataViewService.getDataViewConfig.bind(feedDataViewService);
  saveDataViewConfig = feedDataViewService.saveDataViewConfig.bind(feedDataViewService);

  getMergedDataView = feedDataViewService.getMergedDataView.bind(feedDataViewService);
 
  getDataViewForDownload = feedDataViewService.getDataViewForDownload.bind(feedDataViewService);
  hasTransformations = feedDataViewService.hasTransformations.bind(feedDataViewService);
  getRowComparison = feedDataViewService.getRowComparison.bind(feedDataViewService);
 


  // ─── Streams ─────────────────────────────────────────────────────────────────
  streamAndPersistShopify = feedStreamService.streamAndPersistShopify.bind(feedStreamService);
  streamAndPersistGMC = feedStreamService.streamAndPersistGMC.bind(feedStreamService);
  streamAndPersistCSV = feedStreamService.streamAndPersistCSV.bind(feedStreamService);

  // ─── Activity Log ────────────────────────────────────────────────────────────
  logActivity = feedActivityService.logActivity.bind(feedActivityService);
  getActivities = feedActivityService.getActivities.bind(feedActivityService);
  getCollectionStats = feedActivityService.getCollectionStats.bind(feedActivityService);
  hasMainFeed = feedActivityService.hasMainFeed.bind(feedActivityService);


  

  // ─── Transformers ────────────────────────────────────────────────────────────
  getTransformers = feedTransformersService.getTransformers.bind(feedTransformersService);
  getTransformer = feedTransformersService.getTransformer.bind(feedTransformersService);

  createTransformer(
    dataCollectionId: number,
    input: Parameters<typeof feedTransformersService.createTransformer>[1],
    userId?: number
  ) {
    return feedTransformersService.createTransformer(dataCollectionId, input, userId);
  }

  updateTransformer(
    transformerId: number,
    input: Parameters<typeof feedTransformersService.updateTransformer>[1],
    userId?: number
  ) {
    return feedTransformersService.updateTransformer(transformerId, input, userId);
  }

 
  deleteTransformer(transformerId: number, userId?: number) {
    return feedTransformersService.deleteTransformer(transformerId, userId);
  }
 
  reorderTransformers = feedTransformersService.reorderTransformers.bind(feedTransformersService);
 
  toggleTransformer(transformerId: number, isEnabled: boolean, userId?: number) {
    return feedTransformersService.toggleTransformer(transformerId, isEnabled, userId);
  }

  getFieldExecutionOrder = feedTransformersService.getFieldExecutionOrder.bind(feedTransformersService);
  saveFieldExecutionOrder = feedTransformersService.saveFieldExecutionOrder.bind(feedTransformersService);

  /**
   * Every field a collection can currently produce: raw/custom columns from
   * every import (including supplemental/joined ones) plus transformer-
   * created target fields. This is the authoritative list for the Field
   * Execution Order menu — narrower sources (e.g. a single import's columns)
   * were missing custom-field-only and transformer-only fields.
   */
  async getAvailableFieldsForCollection(dataCollectionId: number): Promise<string[]> {
    const imports = await feedImportsService.getImports(dataCollectionId);
    const fields = new Set<string>();

    for (const imp of imports) {
      const columns = await feedImportsService.getImportColumnsDetailed(imp.id);
      columns.forEach(c => fields.add(c.internalField));
    }

    const transformers = await feedTransformersService.getTransformers(dataCollectionId);
    for (const transformer of transformers) {
      getTransformerTargetFields(transformer).forEach(f => fields.add(f));
    }

    return Array.from(fields).sort();
  }

  /**
   * Field references in a collection's rules that cannot resolve to a value —
   * a name that exists nowhere, or one only written further down the chain.
   *
   * Reported, never enforced: every existing feed keeps running exactly as it
   * does today, and the Transformers tab shows what is suspect.
   */
  getTransformerReferenceIssues = loadTransformerReferenceIssues;


  // ─── Exports ──────────────────────────────────────────────────────────────────
  getExports = feedExportsService.getExports.bind(feedExportsService);
  getExport = feedExportsService.getExport.bind(feedExportsService);
  createExport = feedExportsService.createExport.bind(feedExportsService);
  updateExport = feedExportsService.updateExport.bind(feedExportsService);
  deleteExport = feedExportsService.deleteExport.bind(feedExportsService);

  // ─── Export Execution ─────────────────────────────────────────────────────────
  executeGMCExport = exportExecutorService.executeGMCExport.bind(exportExecutorService);
}

export const feedDataToolService = new FeedDataToolService();