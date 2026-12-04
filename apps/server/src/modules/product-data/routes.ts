// apps/server/src/modules/product-data/routes.ts
import { Router } from 'express';

// Feature files remain under modules/sem/ — Feed Quality Check moved to the
// Product Data module in the UI, so its API is mounted and gated here instead
// of under /api/sem. The file-upload routes move with it: Feed Quality is
// their only caller.
import { feedQualityRoutes } from '../sem/feed-quality-check/routes';
import { fileUploadRoutes } from '../sem/shared/file-upload/routes';

const router = Router();

router.use('/file-upload', fileUploadRoutes);
router.use('/feed-quality-check', feedQualityRoutes);

export const productDataRoutes = router;
