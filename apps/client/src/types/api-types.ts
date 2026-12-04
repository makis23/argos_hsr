
export interface IHeaderOptions {
  methodType: MethodType;
  contentType: string;
  credentials?: RequestCredentials;
}

export enum RequestCredentials {
  Omit = 'omit',
  SameOrigin = 'same-origin',
  Include = 'include',
}

export enum MethodType {
  GET = 'GET',
  POST = 'POST',
  PUT = 'PUT',
  DELETE = 'DELETE',
  OPTIONS = 'OPTIONS',
  HEAD = 'HEAD',
  PATCH = 'PATCH',
}

