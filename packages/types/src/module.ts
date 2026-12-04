// packages/types/src/module.ts

import type { Request, Response, NextFunction } from 'express';

export interface ModuleConfig {
  id: string;
  name: string;
  description: string;
  version: string;
  dependencies?: string[];
  permissions?: string[];
}

export interface ModuleContext {
  logger: Logger;
  database: Database;
  config: ModuleConfig;
}

export interface Module {
  config: ModuleConfig;

  initialize(context: ModuleContext): Promise<void>;
  cleanup(): Promise<void>;

  // Router registration
  getRoutes(): Router;

  // Optional hooks
  onUserLogin?(userId: string): Promise<void>;
  onModuleEnabled?(): Promise<void>;
  onModuleDisabled?(): Promise<void>;
}

export interface Database {
  query<T>(sql: string, params?: unknown[]): Promise<T>;
  transaction<T>(callback: (transaction: Transaction) => Promise<T>): Promise<T>;
}

export interface Transaction {
  query<T>(sql: string, params?: unknown[]): Promise<T>;
  rollback(): Promise<void>;
  commit(): Promise<void>;
}

export interface Logger {
  debug(message: string, meta?: Record<string, unknown>): void;
  info(message: string, meta?: Record<string, unknown>): void;
  warn(message: string, meta?: Record<string, unknown>): void;
  error(message: string, meta?: Record<string, unknown>): void;
}

export interface Router {
  path: string;
  routes: Route[];
}

export interface Route {
  method: 'GET' | 'POST' | 'PUT' | 'DELETE' | 'PATCH';
  path: string;
  handler: RequestHandler;
  middleware?: RequestHandler[];
  validation?: RouteValidation;
}

export interface RouteValidation {
  body?: unknown;
  query?: unknown;
  params?: unknown;
}

export interface RequestHandler {
  (req: Request, res: Response, next: NextFunction): Promise<void> | void;
}


export interface ModuleData {
  id: number;
  name: string;
  slug: string;
}

export interface ModuleRegistryContext {
  modules: ModuleData[];
  getModuleById: (id: number) => ModuleData | undefined;
  getModuleBySlug: (slug: string) => ModuleData | undefined;
  refreshModules: () => Promise<void>;
  isLoading: boolean;
}