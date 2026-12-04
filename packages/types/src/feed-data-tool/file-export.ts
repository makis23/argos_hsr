// packages/types/src/feed-data-tool/file-export.ts

// ============================================================================
// FILE EXPORT (FTP / SFTP / FTPS)
// ============================================================================

export type FileExportProtocol = 'sftp' | 'ftp' | 'ftps' | 'statbid_sftp';

export const FILE_EXPORT_PROTOCOL_LABELS: Record<FileExportProtocol, string> = {
  sftp: 'SFTP',
  ftp: 'FTP',
  ftps: 'FTPS',
  statbid_sftp: 'StatBid SFTP',
};

export type FileExportFormat = 'csv' | 'tsv' | 'xml';

/** Root element an XML export wraps its records in when none is set. */
export const DEFAULT_XML_ROOT_ELEMENT = 'Products';
export type FileExportCompression = 'none' | 'gzip';

/**
 * How a file export's column list is seeded. The preset only decides the
 * starting columns; once seeded, columns are edited freely. Add a preset by
 * adding a key here and an entry to FILE_MAPPING_PRESETS (plus its seeding
 * rule server-side in destinations/file-presets.ts).
 */
export type FileMappingPreset = 'free_form' | 'gmc_default';

export interface FileMappingPresetOption {
  key: FileMappingPreset;
  label: string;
  description: string;
}

export const FILE_MAPPING_PRESETS: FileMappingPresetOption[] = [
  {
    key: 'free_form',
    label: 'Free-form',
    description: 'Start with no columns and define each header and its source.',
  },
  {
    key: 'gmc_default',
    label: 'Default GMC',
    description: "Start from Google Merchant Center's field names, auto-mapped to this collection's fields.",
  },
];

/** One output column. Exactly one of `internalField` / `staticValue` is set;
 *  `staticValue: ''` is a deliberately blank column. */
export interface FileColumnMappingEntry {
  header: string;
  internalField?: string;
  staticValue?: string;
}

export interface FileDestinationConfig {
  protocol: FileExportProtocol;
  host: string;
  port: number;
  username: string;
  password: string;
  /** StatBid SFTP only: optional client SSH public key, OpenSSH format. */
  sshPublicKey?: string;
  /** Remote path the file is written to, e.g. `/uploads/New_CRO_partner.csv`.
   *  Overwritten every run. With gzip, `.gz` is appended if missing. */
  filePath: string;
  format: FileExportFormat;
  /** XML only: the element wrapping every record, e.g. `Products`. Column
   *  headers name the record and its fields as `Record/field`. */
  xmlRootElement?: string;
  compression: FileExportCompression;
  mappingPreset: FileMappingPreset;
  columns: FileColumnMappingEntry[];
  /** Free text written verbatim above the column header row, e.g. a
   *  partner's `# ref_application_id ...` preamble. Omitted when blank. */
  fileHeader?: string;
  /** Free text written verbatim after the last data row. Omitted when blank. */
  fileFooter?: string;
}

/** Longest File Header / File Footer text an export accepts, in characters. */
export const FILE_WRAP_TEXT_MAX_LENGTH = 10_000;

/** The File Header / File Footer text that wraps a delimited file. */
export type FileWrapText = Pick<FileDestinationConfig, 'fileHeader' | 'fileFooter'>;

export const DEFAULT_FILE_EXPORT_PORTS: Record<FileExportProtocol, number> = {
  sftp: 22,
  ftp: 21,
  ftps: 21,
  statbid_sftp: 22,
};

export type FileConnectionTestRequest = Pick<
  FileDestinationConfig,
  'protocol' | 'host' | 'port' | 'username' | 'password' | 'filePath' | 'compression'
>;

export interface FileConnectionTestResult {
  ok: boolean;
  message: string;
  category?: 'retryable' | 'permanent';
}

/**
 * Accepts `host`, `host:port`, or a pasted `sftp://host:port` and returns the
 * bare host plus port. An explicit port in the host wins over `fallbackPort`.
 */
export function splitHostPort(host: string, fallbackPort: number): { host: string; port: number } {
  let h = (host ?? '').trim().replace(/^[a-z]+:\/\//i, '');
  h = h.replace(/\/.*$/, '');
  const match = h.match(/^(.+):(\d{1,5})$/);
  if (match) {
    const port = Number(match[2]);
    if (port >= 1 && port <= 65535) return { host: match[1]!, port };
    return { host: match[1]!, port: fallbackPort };
  }
  return { host: h, port: fallbackPort };
}

/** GET /file-destination/hosted-config */
export interface HostedSftpConfigResponse {
  enabled: boolean;
  host: string | null;
}

/** Which kind of feature owns a hosted SFTP login: `sb_` exports, `sbi_` imports. */
export type HostedLoginKind = 'export' | 'import';

/** Body of POST /file-destination/hosted-credentials. */
export interface HostedCredentialsRequest {
  kind?: HostedLoginKind;
}

/** POST /file-destination/hosted-credentials — freshly generated login for a hosted export. */
export interface HostedSftpCredentials {
  host: string;
  port: number;
  username: string;
  password: string;
}

/** Body SFTPGo's external auth hook POSTs (fields we read). */
export interface HostedSftpAuthRequest {
  username?: string;
  password?: string;
  public_key?: string;
  protocol?: string;
  ip?: string;
}
