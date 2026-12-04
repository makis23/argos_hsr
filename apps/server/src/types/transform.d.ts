// apps/server/src/types/transform.d.ts
import { Transform as StreamTransform, TransformOptions, TransformCallback } from 'stream';

declare class Transform extends StreamTransform {
  constructor(options?: TransformOptions);
  
  _transform(
    chunk: any, 
    encoding: BufferEncoding, 
    callback: TransformCallback
  ): void;
  
  _flush(callback: TransformCallback): void;
}

export = Transform;