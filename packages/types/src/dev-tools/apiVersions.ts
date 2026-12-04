// packages/types/src/dev-tools/apiVersions.ts

export interface ApiVersionInfo {
  tabId: string;
  label: string;
  currentVersion: string;
  docsUrl: string;
  note?: string;
}

export type ApiVersionsResponse = Record<string, ApiVersionInfo>;
