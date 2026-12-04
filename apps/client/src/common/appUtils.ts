import { IHeaderOptions } from "@/types/api-types"

export const getHeaderOptions = (options: IHeaderOptions) => {
  return {
    method: options.methodType,
    headers: {
      'Content-Type': options.contentType,
    },
    credentials: options.credentials,
  }
}


