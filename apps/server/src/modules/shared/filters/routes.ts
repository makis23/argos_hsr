// apps/server/src/modules/shared/filters/routes.ts
import express, { Router, Request, Response } from 'express';
import type { FilterScope } from '@argos/types';
import { filtersService } from './service';
import { log } from '../../../utils/log';

const router: Router = express.Router();

const ENTITY_TYPES = ['external', 'internal', 'lab'] as const;

/**
 * Reads a FilterScope from the query string (?status=all&entityTypes=external,internal
 * &requires=ga4&websites=any). Unknown values are ignored, so the defaults apply.
 */
function scopeFrom(query: Request['query']): FilterScope {
  const scope: FilterScope = {};
  if (query.status === 'all' || query.status === 'active') scope.status = query.status;
  if (typeof query.entityTypes === 'string') {
    const types = query.entityTypes.split(',').filter((t): t is (typeof ENTITY_TYPES)[number] =>
      (ENTITY_TYPES as readonly string[]).includes(t),
    );
    if (types.length) scope.entityTypes = types;
  }
  if (query.requires === 'ga4') scope.requires = 'ga4';
  if (query.websites === 'any' || query.websites === 'services') scope.websites = query.websites;
  return scope;
}

// Get all clients
router.get('/clients', async (req: Request, res: Response) => {
  try {
    // Additive: `?withWebsites=true` nests each client's websites, so a picker
    // that chooses both at once needs one call instead of one per client.
    // Without the flag the response is unchanged.
    if (req.query.withWebsites === 'true') {
      const result = await filtersService.getClientsWithWebsites(scopeFrom(req.query));
      if (result.excluded.noWebsites > 0) {
        log.info('filters', 'Clients left out of the nested list', {
          reason: 'no websites',
          count: result.excluded.noWebsites,
        });
      }
      return res.json({ success: true, data: result });
    }

    const clients = await filtersService.getClients(scopeFrom(req.query));

    return res.json({
      success: true,
      data: clients,
    });
  } catch (error) {
    log.error('filters', 'Error fetching clients:', error);
    res.status(500).json({
      success: false,
      error: error instanceof Error ? error.message : 'An error occurred while fetching clients',
    });
  }
  return;
});

// Get websites for a specific client
router.get('/clients/:clientId/websites', async (req: Request, res: Response) => {
  try {
    const { clientId } = req.params;

    if (!clientId) {
      return res.status(400).json({
        success: false,
        error: 'Client ID is required',
      });
    }

    const websites = await filtersService.getClientWebsites(clientId, scopeFrom(req.query));

    return res.json({
      success: true,
      data: websites,
    });
  } catch (error) {
    log.error('filters', 'Error fetching client websites:', error);
    res.status(500).json({
      success: false,
      error: error instanceof Error ? error.message : 'An error occurred while fetching client websites',
    });
  }
  return;
});

export const filtersRoutes = router;
