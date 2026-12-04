// apps/client/src/config/moduleLoader.ts
// This file is responsible for loading all module configurations

// Import all module configurations - they will self-register.
// Issue Center is first so it registers first, which is the order the sidebar
// shows sections in under the default sort.
import '../modules/issue-center/module';
import '../modules/admin/module';
import '../modules/clients/module';
import '../modules/seo/module';
import '../modules/sem/module';
import '../modules/dev-tools/module';
import '../modules/product-data/module';
import '../modules/testing/module';

import '../modules/reports/module';
import '../modules/time/module';

// Import the registry to re-export
import { moduleRegistry } from '@argos/types';


export default moduleRegistry;