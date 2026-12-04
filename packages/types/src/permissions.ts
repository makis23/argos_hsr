// packages/types/src/permissions.ts
export interface ModulePermission {
  moduleId: number;
  userId: number;
  access: boolean;
  admin: boolean;
}

export interface UserPermissionData {
  id: number;
  email: string;
  name: string;
  profilePicture?: string; 
  modulePermissions: {
    [key: string]: {
      access: boolean;
      admin: boolean;
    };
  };
}

export interface ModuleData {
  id: number;
  name: string;
  slug: string;
  colorDarkPrimary: string;
  colorDarkSecondary: string;
  colorLightPrimary: string;
  colorLightSecondary: string;
}

// Moved from apps/server/src/config/domainPermissions.ts, apps/client/src/hooks/usePermissions.ts

export interface DomainPermissionRule {
    domain: string | string[];
    permissions: {
      moduleSlug: string;
      access: boolean;
      admin: boolean;
    }[];
  }

export interface ModulePermissions {
  [moduleId: number]: {
    access: boolean;
    admin: boolean;
  };
}
