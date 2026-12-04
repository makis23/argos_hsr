// apps/client/src/contexts/ModuleRegistryContext.tsx
import React, { createContext, useContext, useState, useEffect } from 'react';
import { ModuleData, ModuleRegistryContext as ModuleRegistryContextType } from '@argos/types';
import env from '@/config/env';

const ModuleRegistryContext = createContext<ModuleRegistryContextType | undefined>(undefined);

export const ModuleRegistryProvider: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const [modules, setModules] = useState<ModuleData[]>([]);
  const [isLoading, setIsLoading] = useState(true);

  const fetchModules = async () => {
    try {
      setIsLoading(true);
      const response = await fetch(`${env.API_URL}/api/modules`, {
        credentials: 'include',
      });

      if (!response.ok) {
        throw new Error('Failed to fetch modules');
      }

      const data = await response.json();
      if (data.success && Array.isArray(data.data)) {
        setModules(data.data);
      } else {
        console.error('Invalid module data format:', data);
      }
    } catch (error) {
      console.error('Error fetching modules:', error);
    } finally {
      setIsLoading(false);
    }
  };

  useEffect(() => {
    fetchModules();
  }, []);

  const getModuleById = (id: number): ModuleData | undefined => {
    return modules.find(m => m.id === id);
  };

  const getModuleBySlug = (slug: string): ModuleData | undefined => {
    return modules.find(m => m.slug === slug);
  };

  const refreshModules = async (): Promise<void> => {
    await fetchModules();
  };

  const value: ModuleRegistryContextType = {
    modules,
    getModuleById,
    getModuleBySlug,
    refreshModules,
    isLoading
  };

  return (
    <ModuleRegistryContext.Provider value={value}>
      {children}
    </ModuleRegistryContext.Provider>
  );
};

export const useModuleRegistry = () => {
  const context = useContext(ModuleRegistryContext);
  if (!context) {
    throw new Error('useModuleRegistry must be used within a ModuleRegistryProvider');
  }
  return context;
};