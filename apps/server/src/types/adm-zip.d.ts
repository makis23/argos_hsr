// apps/server/src/types/adm-zip.d.ts
declare module 'adm-zip' {
    interface ZipEntry {
      name: string;
      isDirectory: boolean;
      entryName: string;
      header: {
        size: number;
        compressedSize: number;
        time: Date;
      };
      getDataAsync(callback: (data: Buffer) => void): void;
      getData(): Buffer;
    }
  
    class AdmZip {
      constructor(zipPath?: string);
      
      getEntries(): ZipEntry[];
      
      extractEntryTo(
        entryNameOrEntry: string | ZipEntry,
        targetPath: string,
        maintainEntryPath?: boolean,
        overwrite?: boolean
      ): boolean;
      
      extractAllTo(
        targetPath: string,
        overwrite?: boolean
      ): void;
      
      getEntry(entryName: string): ZipEntry | null;
      
      readAsText(entryNameOrEntry: string | ZipEntry, encoding?: string): string;
      
      readFile(entryNameOrEntry: string | ZipEntry): Buffer;
      
      addFile(
        entryName: string,
        content: Buffer | string,
        comment?: string,
        attrs?: any
      ): void;
      
      addLocalFile(
        localPath: string,
        entryName?: string,
        comment?: string,
        attrs?: any
      ): void;
      
      writeZip(
        targetFileName?: string,
        callback?: (error: Error | null) => void
      ): void;
      
      toBuffer(): Buffer;
    }
  
    export = AdmZip;
  }