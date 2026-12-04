// apps/server/src/types/storage.d.ts

import { throwDeprecation } from "process";


declare module '@google-cloud/storage' {
  export class Storage {
    bucket(name: string): Bucket;
    constructor(options?: any);
  }

  export interface Bucket {
    file(name: string): File;
    upload(filePath: string, options?: any): Promise<any>;
  }

  export interface File {
    getMetadata(): [any] | PromiseLike<[any]>;
    copy(destination: File): Promise<any>;
    createReadStream(options?: any): NodeJS.ReadableStream;
    download(options?: any): Promise<any>;
    delete(): Promise<any>;
    exists(): Promise<[boolean]>;
    getSignedUrl(options: GetSignedUrlConfig): Promise<[string]>;
  }

  export interface GetSignedUrlConfig {
    version?: string;
    action?: 'read' | 'write' | 'delete' | 'resumable';
    expires?: number;
    contentType?: string;
    extensionHeaders?: Record<string, string>;
    promptSaveAs?: string;
    responseDisposition?: string;
    responseType?: string;
  }
}

declare module 'uuid' {
  export function v4(): string;
}


