// apps/client/src/hooks/usePermissions.ts
import { useState, useEffect } from 'react';
import env from '@/config/env';
import { useModuleRegistry } from '@/contexts/ModuleRegistryContext';
import type { ModulePermissions } from '@argos/types';


export function usePermissions() {
  const [permissions, setPermissions] = useState<ModulePermissions>({});
  const [loading, setLoading] = useState(true);
  const { getModuleBySlug } = useModuleRegistry();

  useEffect(() => {
    fetch(`${env.API_URL}/api/permissions/my-permissions`, {
      credentials: 'include',
    })
      .then((res) => res.json())
      .then((data) => {
        if (data.success) {
          setPermissions(data.data);
        }
      })
      .finally(() => setLoading(false));
  }, []);

  // Check if user has access to a module by ID
  const hasAccess = (moduleIdOrSlug: number | string): boolean => {
    // If it's a string, try to resolve it to a module ID
    let moduleId: number;
    
    if (typeof moduleIdOrSlug === 'string') {
      const module = getModuleBySlug(moduleIdOrSlug);
      if (!module) return false;
      moduleId = module.id;
    } else {
      moduleId = moduleIdOrSlug;
    }
    
    return permissions[moduleId]?.access ?? false;
  };

  // Check if user has admin permission for a module by ID
  const hasAdmin = (moduleIdOrSlug: number | string): boolean => {
    // If it's a string, try to resolve it to a module ID
    let moduleId: number;
    
    if (typeof moduleIdOrSlug === 'string') {
      const module = getModuleBySlug(moduleIdOrSlug);
      if (!module) return false;
      moduleId = module.id;
    } else {
      moduleId = moduleIdOrSlug;
    }
    
    return permissions[moduleId]?.admin ?? false;
  };

  return {
    permissions,
    loading,
    hasAccess,
    hasAdmin,
  };
}