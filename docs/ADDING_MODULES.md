# Modular Self-Registration Guide

## Overview

The Argos application now uses a modular self-registration pattern for managing routes and sidebar navigation. 

## How It Works

Each module folder contains a `module.tsx` file that:

1. Defines the module's configuration (title, icon, routes, features)
2. Self-registers with a central registry
3. Exports its configuration for direct access when needed

The router and sidebar components then use this registry to dynamically:
- Generate routes for React Router
- Build the navigation menu structure
- Apply permission checks to both routes and menu items

## Adding a New Feature

To add a new feature to an existing module:

1. Create your feature component in the appropriate module folder
2. Open the module's `module.tsx` file
3. Add a new entry to the `features` array:

```typescript
{
  name: 'My New Feature',
  path: '/my-feature',
  component: MyFeatureComponent
}
```

No changes to the router or sidebar are needed!

## Adding a New Module

To add a completely new module:

1. Create a new folder for your module under `apps/client/src/modules/`
2. Create a `module.tsx` file with your module configuration:

```typescript
// apps/client/src/modules/my-module/module.tsx
import { ModuleConfig, moduleRegistry } from '@argos/types';
import { Icon } from 'lucide-react';

// Import feature components
import MyFeature from './my-feature/MyFeature';

// Module configuration
const myModule: ModuleConfig = {
  title: 'My Module',
  slug: 'my-module',     // Must match module slug in the database
  icon: Icon,            // Icon from Lucide React
  basePath: '/my-module',
  features: [
    {
      name: 'My Feature',
      path: '/my-feature',
      component: MyFeature
    }
  ]
};

// Self-register
moduleRegistry.register(myModule);

// Export
export default myModule;
```

3. Import your module in the module loader:

```typescript
// apps/client/src/config/moduleLoader.ts
import '../modules/my-module/module';
```

## Advanced Usage

### Admin-Only Features

To make a feature admin-only:

```typescript
{
  name: 'Admin Feature',
  path: '/admin-feature',
  component: AdminFeatureComponent,
  requiresAdmin: true
}
```

### Disabling Features

To temporarily disable a feature:

```typescript
{
  name: 'My Feature',
  path: '/my-feature',
  component: MyFeatureComponent,
  disabled: true
}
```
