// apps/server/src/modules/dev-tools/feed-data-tool/collection-transfer.service.ts

import type {
  FeedDataCollection,
  CollectionExportBundle,
  CollectionExportImport,
  CollectionExportExport,
  CollectionExportTransformer,
  CollectionExportDataViewConfig,
  ImportCollectionOptions,
  ImportCollectionResult,
  RowScheduleInput,
  SourceConfig,
  FeedExportConfig,
  GMCDestinationConfig,
} from '@argos/types';

import { feedCollectionsService } from './collections.service';
import { feedImportsService, FeedImportRow } from './imports.service';
import { fieldMappingService } from './field-mapping.service';
import { feedDataViewService } from './dataview.service';
import { feedTransformersService } from './transformers.service';
import { feedExportsService, FeedExportRow } from './exports.service';
import { generateHostedCredentials, generateUsername, PENDING_CREDENTIAL } from './destinations/hosted-sftp.service';
import { isHostedSftpConfig } from './sources/hosted-sftp-source';
import { log } from '../../../utils/log';

// SELECT * rows include these columns, but the service-level row interfaces
// don't declare every one — widen locally rather than touching those types.
type ImportScheduleColumns = {
  is_enabled: number;
  is_schedule_enabled: number;
  frequency_hours: number | null;
  anchor_time: string | null;
  timezone: string;
};
type ExportScheduleColumns = ImportScheduleColumns;

const IMPORT_SECRET_KEYS = ['accessToken', 'sftpPassword', 'urlPassword'] as const;
const EXPORT_SECRET_KEYS = ['accessToken', 'password'] as const;

function parseJsonColumn<T>(value: unknown): T | null {
  if (value === null || value === undefined) return null;
  if (typeof value === 'string') {
    try {
      return JSON.parse(value) as T;
    } catch {
      return null;
    }
  }
  return value as T;
}

function stripSecrets<T extends Record<string, any>>(
  config: T | null,
  keys: readonly string[]
): { config: T | null; stripped: string[] } {
  if (!config) return { config: null, stripped: [] };
  const stripped: string[] = [];
  const clone: any = { ...config };
  for (const key of keys) {
    if (clone[key] !== undefined && clone[key] !== null && clone[key] !== '') {
      stripped.push(key);
      delete clone[key];
    }
  }
  return { config: clone, stripped };
}

function scheduleFromRow(row: ImportScheduleColumns): RowScheduleInput {
  return {
    isScheduleEnabled: !!row.is_schedule_enabled,
    frequencyHours: row.frequency_hours as RowScheduleInput['frequencyHours'],
    anchorTime: row.anchor_time,
    timezone: row.timezone,
  };
}

export class CollectionTransferService {
  async exportCollection(collectionId: number): Promise<CollectionExportBundle> {
    const collection = await feedCollectionsService.getDataCollection(collectionId);
    if (!collection) {
      throw new Error('Data collection not found');
    }

    const importRows = (await feedImportsService.getImports(collectionId)) as unknown as (
      FeedImportRow & ImportScheduleColumns
    )[];
    const importRefByDbId = new Map<number, number>();
    const exportedImports: CollectionExportImport[] = [];
    for (let i = 0; i < importRows.length; i++) {
      const row = importRows[i]!;
      importRefByDbId.set(row.id, i);
      const rawConfig = parseJsonColumn<SourceConfig>(row.source_config);
      // A hosted import's login is scoped to its own bucket folder — same
      // reasoning as isHostedFile for exports below. External SFTP usernames
      // still carry over.
      const isHostedImport = row.source === 'sftp' && !!rawConfig && isHostedSftpConfig(rawConfig);
      const keysToStrip = isHostedImport ? [...IMPORT_SECRET_KEYS, 'sftpUser', 'sshPublicKey'] : IMPORT_SECRET_KEYS;
      const { config, stripped } = stripSecrets(rawConfig, keysToStrip);
      const fieldMapping = await fieldMappingService.getFieldMapping(row.id);
      exportedImports.push({
        ref: i,
        name: row.name,
        source: row.source as CollectionExportImport['source'],
        type: row.type as CollectionExportImport['type'],
        rowHandling: row.row_handling as CollectionExportImport['rowHandling'],
        concatDelimiter: row.concat_delimiter,
        sourceConfig: config,
        secretsStripped: stripped,
        fieldMapping,
        isEnabled: !!row.is_enabled,
        schedule: scheduleFromRow(row),
      });
    }

    const rawDataViewConfig = await feedDataViewService.getDataViewConfig(collectionId);
    const dataViewConfig: CollectionExportDataViewConfig | null = rawDataViewConfig
      ? {
          primaryImportRef:
            rawDataViewConfig.primaryImportId != null
              ? importRefByDbId.get(rawDataViewConfig.primaryImportId) ?? null
              : null,
          primaryKeyField: rawDataViewConfig.primaryKeyField ?? null,
          selectedColumns: rawDataViewConfig.selectedColumns
            .filter(sc => importRefByDbId.has(sc.importId))
            .map(sc => ({ importRef: importRefByDbId.get(sc.importId)!, columns: sc.columns })),
          joins: rawDataViewConfig.joins
            .filter(j => importRefByDbId.has(j.sourceImportId) && importRefByDbId.has(j.targetImportId))
            .map(j => ({
              sourceImportRef: importRefByDbId.get(j.sourceImportId)!,
              sourceColumn: j.sourceColumn,
              targetImportRef: importRefByDbId.get(j.targetImportId)!,
              targetColumn: j.targetColumn,
            })),
        }
      : null;

    const fieldExecutionOrder = (await feedTransformersService.getFieldExecutionOrder(collectionId)).map(
      f => ({ fieldName: f.fieldName, executionOrder: f.executionOrder })
    );

    const exportRows = (await feedExportsService.getExports(collectionId)) as unknown as (
      FeedExportRow & ExportScheduleColumns
    )[];
    const exportRefByDbId = new Map<number, number>();
    const exportedExports: CollectionExportExport[] = [];
    for (let i = 0; i < exportRows.length; i++) {
      const row = exportRows[i]!;
      exportRefByDbId.set(row.id, i);
      const rawConfig = parseJsonColumn<FeedExportConfig | GMCDestinationConfig>(row.destination_config);
      // A hosted StatBid SFTP login is a username+password pair scoped to one
      // export's bucket folder — carrying the username over (like an external
      // FTP username, which IS meant to survive a bundle round-trip) would let
      // two exports share one login/folder once IMPORT re-uses it. Scoped to
      // this protocol only: external sftp/ftp usernames still carry over.
      const isHostedFile = row.destination === 'file' && (rawConfig as any)?.protocol === 'statbid_sftp';
      const keysToStrip = isHostedFile ? [...EXPORT_SECRET_KEYS, 'username', 'sshPublicKey'] : EXPORT_SECRET_KEYS;
      const { config, stripped } = stripSecrets(rawConfig as Record<string, any> | null, keysToStrip);
      const attributeMapping = await feedExportsService.getAttributeMappingConfig(row.id);
      const exportFilter = await feedExportsService.getExportFilter(row.id);
      exportedExports.push({
        ref: i,
        name: row.name,
        destination: row.destination as CollectionExportExport['destination'],
        destinationConfig: config as CollectionExportExport['destinationConfig'],
        secretsStripped: stripped,
        attributeMapping,
        exportFilter,
        isEnabled: !!row.is_enabled,
        schedule: scheduleFromRow(row),
      });
    }

    const transformers = await feedTransformersService.getTransformers(collectionId);
    const exportedTransformers: CollectionExportTransformer[] = transformers.map(t => ({
      name: t.name,
      isEnabled: t.isEnabled,
      condition: t.condition,
      actionConfig: t.actionConfig,
      actionConfigs: t.actionConfigs,
      exportScope:
        t.exportScope === 'all'
          ? 'all'
          : t.exportScope.filter(id => exportRefByDbId.has(id)).map(id => exportRefByDbId.get(id)!),
      sortOrder: t.sortOrder,
    }));

    return {
      formatVersion: 1,
      exportedAt: new Date().toISOString(),
      collectionName: collection.name,
      groupName: collection.group_name ?? null,
      imports: exportedImports,
      dataViewConfig,
      fieldExecutionOrder,
      transformers: exportedTransformers,
      exports: exportedExports,
    };
  }

  async importCollection(
    bundle: CollectionExportBundle,
    opts: ImportCollectionOptions,
    userId?: number
  ): Promise<ImportCollectionResult> {
    if (bundle?.formatVersion !== 1) {
      throw new Error('Unsupported or missing collection export format version');
    }
    if (!Array.isArray(bundle.imports) || !Array.isArray(bundle.exports) || !Array.isArray(bundle.transformers)) {
      throw new Error('Malformed collection export file');
    }

    const importRefValid = (ref: number) => Number.isInteger(ref) && ref >= 0 && ref < bundle.imports.length;
    const exportRefValid = (ref: number) => Number.isInteger(ref) && ref >= 0 && ref < bundle.exports.length;
    for (const t of bundle.transformers) {
      if (t.exportScope !== 'all' && (!Array.isArray(t.exportScope) || !t.exportScope.every(exportRefValid))) {
        throw new Error('Malformed collection export file: transformer exportScope references an unknown export');
      }
    }
    if (bundle.dataViewConfig) {
      const dv = bundle.dataViewConfig;
      const refsOk =
        dv.selectedColumns.every(sc => importRefValid(sc.importRef)) &&
        dv.joins.every(j => importRefValid(j.sourceImportRef) && importRefValid(j.targetImportRef)) &&
        (dv.primaryImportRef == null || importRefValid(dv.primaryImportRef));
      if (!refsOk) {
        throw new Error('Malformed collection export file: data view config references an unknown import');
      }
    }

    const warnings: string[] = [];
    const name = opts.name?.trim() || bundle.collectionName;
    const created = await feedCollectionsService.createDataCollection(name, opts.groupId ?? null);

    try {
      const newImportIdByRef = new Map<number, number>();
      for (const imp of bundle.imports) {
        let sourceConfig = imp.sourceConfig;
        // A hosted import's login was stripped on export; mint a fresh one,
        // or — where hosted SFTP isn't configured — import it disabled with
        // its login cleared, as the hosted export path below does.
        const isHostedImport = imp.source === 'sftp' && !!sourceConfig && isHostedSftpConfig(sourceConfig);
        let hostedDisabled = false;
        let hostedCredentialWarning: string | null = null;
        if (isHostedImport) {
          try {
            const creds = await generateHostedCredentials('import');
            if (!creds.host) throw new Error('Hosted SFTP is not configured');
            // A bundle's old sshPublicKey must not survive onto the new login.
            const bundleConfig = { ...sourceConfig } as Record<string, unknown>;
            delete bundleConfig.sshPublicKey;
            sourceConfig = {
              ...bundleConfig,
              sftpHost: creds.host,
              sftpPort: creds.port,
              sftpUser: creds.username,
              sftpPassword: creds.password,
            };
          } catch (error) {
            log.warn(
              'feed-data-tool',
              `hosted import credentials unavailable during collection import: ${error instanceof Error ? error.name : 'unknown error'}`
            );
            hostedDisabled = true;
            const bundleConfig = { ...sourceConfig } as Record<string, unknown>;
            delete bundleConfig.sshPublicKey;
            sourceConfig = { ...bundleConfig, sftpUser: '', sftpPassword: PENDING_CREDENTIAL };
            hostedCredentialWarning = `Import "${imp.name}" could not get StatBid SFTP credentials (hosted SFTP is not configured here) and was imported disabled with its login cleared.`;
          }
        }

        // createImport synchronously rejects an sftp source with no
        // sftpPassword (or, when hosted, no sbi_ login) — satisfy that check
        // with placeholders, then immediately overwrite with the real config
        // via updateImport, which doesn't re-validate them.
        const needsSftpPlaceholder =
          imp.source === 'sftp' && !!sourceConfig && (!sourceConfig.sftpPassword || hostedDisabled);
        const configForCreate = needsSftpPlaceholder
          ? {
              ...sourceConfig,
              sftpPassword: PENDING_CREDENTIAL,
              ...(hostedDisabled ? { sftpUser: generateUsername('import') } : {}),
            }
          : sourceConfig ?? undefined;

        const createdImport = await feedImportsService.createImport(
          created.id,
          imp.name,
          imp.source,
          imp.type,
          'Manual',
          configForCreate,
          userId,
          imp.rowHandling,
          imp.concatDelimiter
        );
        newImportIdByRef.set(imp.ref, createdImport.id);

        if (needsSftpPlaceholder) {
          await feedImportsService.updateImport(createdImport.id, { sourceConfig: sourceConfig! });
        }

        if (imp.fieldMapping.length > 0) {
          await fieldMappingService.saveFieldMapping(createdImport.id, imp.fieldMapping);
        }
        if (!imp.isEnabled || hostedDisabled) {
          await feedImportsService.setImportEnabled(createdImport.id, false, userId);
        }
        if (imp.schedule.isScheduleEnabled) {
          await feedImportsService.upsertImportSchedule(createdImport.id, imp.schedule, userId);
        }
        if (hostedCredentialWarning) {
          warnings.push(hostedCredentialWarning);
        } else if (imp.secretsStripped.length > 0 && !isHostedImport) {
          warnings.push(`Import "${imp.name}" needs ${imp.secretsStripped.join(', ')} re-entered before it can run.`);
        }
      }

      if (bundle.dataViewConfig) {
        const dv = bundle.dataViewConfig;
        await feedDataViewService.saveDataViewConfig(created.id, {
          primaryImportId: dv.primaryImportRef != null ? newImportIdByRef.get(dv.primaryImportRef) ?? null : null,
          primaryKeyField: dv.primaryKeyField ?? null,
          selectedColumns: dv.selectedColumns.map(sc => ({
            importId: newImportIdByRef.get(sc.importRef)!,
            columns: sc.columns,
          })),
          joins: dv.joins.map(j => ({
            sourceImportId: newImportIdByRef.get(j.sourceImportRef)!,
            sourceColumn: j.sourceColumn,
            targetImportId: newImportIdByRef.get(j.targetImportRef)!,
            targetColumn: j.targetColumn,
          })),
        });
      }

      if (bundle.fieldExecutionOrder.length > 0) {
        await feedTransformersService.saveFieldExecutionOrder(created.id, bundle.fieldExecutionOrder);
      }

      const newExportIdByRef = new Map<number, number>();
      for (const exp of bundle.exports) {
        let destinationConfig = (exp.destinationConfig ?? {}) as Record<string, any>;
        const isHostedFile = exp.destination === 'file' && destinationConfig.protocol === 'statbid_sftp';
        // A hosted export's username was stripped on export (see exportCollection)
        // so it can never carry a foreign login into the new collection. Mint a
        // fresh one here rather than leaving the export half-configured; if
        // hosted SFTP isn't available in this environment, import it disabled
        // with its login cleared instead of guessing at credentials.
        let importDisabledOverride = false;
        let hostedCredentialWarning: string | null = null;
        if (isHostedFile) {
          try {
            const creds = await generateHostedCredentials();
            destinationConfig = {
              ...destinationConfig,
              host: creds.host,
              port: creds.port,
              username: creds.username,
              password: creds.password,
            };
          } catch (credError) {
            importDisabledOverride = true;
            destinationConfig = { ...destinationConfig, host: '', username: '', password: '' };
            hostedCredentialWarning = `Export "${exp.name}" could not get StatBid SFTP credentials (hosted SFTP is not configured here) and was imported disabled with its login cleared.`;
          }
        }

        const createdExport = await feedExportsService.createExport(
          created.id,
          exp.name,
          exp.destination,
          destinationConfig as any,
          userId
        );
        newExportIdByRef.set(exp.ref, createdExport.id);

        if (exp.attributeMapping.mappings.length > 0 || exp.attributeMapping.productDetails.length > 0) {
          await feedExportsService.saveAttributeMappingConfig(createdExport.id, exp.attributeMapping);
        }
        if (exp.exportFilter) {
          await feedExportsService.saveExportFilter(createdExport.id, exp.exportFilter);
        }
        if (!exp.isEnabled || importDisabledOverride) {
          await feedExportsService.setExportEnabled(createdExport.id, false, userId);
        }
        if (exp.schedule.isScheduleEnabled) {
          await feedExportsService.upsertExportSchedule(createdExport.id, exp.schedule, userId);
        }
        if (hostedCredentialWarning) {
          warnings.push(hostedCredentialWarning);
        } else if (exp.secretsStripped.length > 0 && !isHostedFile) {
          // A hosted export's stripped username/password were just re-minted
          // above, not left blank for the user to re-enter — skip the generic
          // "needs X re-entered" warning for it.
          warnings.push(`Export "${exp.name}" needs ${exp.secretsStripped.join(', ')} re-entered before it can run.`);
        }
      }

      for (const t of bundle.transformers) {
        await feedTransformersService.createTransformer(
          created.id,
          {
            name: t.name,
            condition: t.condition,
            actionConfig: t.actionConfig,
            actionConfigs: t.actionConfigs,
            exportScope: t.exportScope === 'all' ? 'all' : t.exportScope.map(ref => newExportIdByRef.get(ref)!),
            isEnabled: t.isEnabled,
          },
          userId
        );
      }
    } catch (error) {
      // Best-effort cleanup so a failed import doesn't leave a half-built
      // collection behind — FK cascades on feed_data_collection remove the
      // imports/exports/transformers/config rows created above.
      await feedCollectionsService.deleteDataCollection(created.id).catch(() => {});
      throw error;
    }

    const collection = await feedCollectionsService.getDataCollection(created.id);
    // The row's created_at/updated_at are driver Date objects; every other
    // controller in this module hands these rows to res.json() untyped and
    // lets JSON.stringify serialize them to strings the same as the shared
    // FeedDataCollection type expects, so the mismatch is cosmetic here too.
    return { collection: collection as unknown as FeedDataCollection, warnings };
  }
}

export const collectionTransferService = new CollectionTransferService();
