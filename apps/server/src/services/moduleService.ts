// apps/server/src/services/moduleService.ts
import { ModuleData } from '@argos/types';
import argosPool from '../config/database';
import { log } from '../utils/log';

export class ModuleService {
  private static instance: ModuleService;
  private modules: Map<string, ModuleData> = new Map();
  private modulesBySlug: Map<string, ModuleData> = new Map();
  private initialized = false;

  private constructor() {}

  public static getInstance(): ModuleService {
    if (!ModuleService.instance) {
      ModuleService.instance = new ModuleService();
    }
    return ModuleService.instance;
  }

  /**
   * Initializes the module registry by loading all modules from the database
   */
  public async initialize(): Promise<void> {
    if (this.initialized) return;

    try {
      log.info('moduleService', 'Initializing module registry...');
      const [rows] = await argosPool.query('SELECT id, name, slug FROM module WHERE 1');
      
      const modules = rows as any[];
      
      if (modules.length === 0) {
        log.warn('moduleService', 'No modules found in the database. Modules need to be initialized.');
      }
      
      for (const module of modules) {
        const moduleData: ModuleData = {
          id: module.id,
          name: module.name,
          slug: module.slug
        };
        
        this.modules.set(module.id.toString(), moduleData);
        this.modulesBySlug.set(module.slug, moduleData);
      }
      
      this.initialized = true;
      log.info('moduleService', `Module registry initialized with ${this.modules.size} modules`);
    } catch (error) {
      log.error('moduleService', 'Failed to initialize module registry:', error);
      throw error;
    }
  }

  /**
   * Returns all registered modules
   */
  public async getAllModules(): Promise<ModuleData[]> {
    await this.ensureInitialized();
    return Array.from(this.modules.values());
  }

  /**
   * Gets a module by its ID
   */
  public async getModuleById(id: number | string): Promise<ModuleData | undefined> {
    await this.ensureInitialized();
    return this.modules.get(id.toString());
  }

  /**
   * Gets a module by its slug
   */
  public async getModuleBySlug(slug: string): Promise<ModuleData | undefined> {
    await this.ensureInitialized();
    return this.modulesBySlug.get(slug);
  }

  /**
   * Gets a module ID by its slug
   */
  public async getModuleIdBySlug(slug: string): Promise<number | undefined> {
    await this.ensureInitialized();
    const module = this.modulesBySlug.get(slug);
    return module?.id;
  }

  /**
   * Ensures the registry is initialized before use
   */
  private async ensureInitialized(): Promise<void> {
    if (!this.initialized) {
      await this.initialize();
    }
  }

  /**
   * Refreshes the module registry from the database
   */
  public async refresh(): Promise<void> {
    this.initialized = false;
    this.modules.clear();
    this.modulesBySlug.clear();
    await this.initialize();
  }
}

export const moduleService = ModuleService.getInstance();