// apps/server/src/modules/dev-tools/engagement-reporting/webhookRoutes.ts
import express, { Router, Request, Response } from 'express';
import { engagementReportingService } from './service';
import crypto from 'crypto';
import env from '../../../config/env';
import { log } from '../../../utils/log';

const router: Router = express.Router();

/**
 * Verify Resend webhook signature
 */
const verifyWebhookSignature = (req: Request, res: Response, next: Function) => {
  const signature = req.get('svix-signature');
  const timestamp = req.get('svix-timestamp');
  const webhookId = req.get('svix-id');

  if (!signature || !timestamp || !webhookId) {
    log.warn('Webhook', 'Missing required headers');
    return res.status(400).json({ error: 'Missing required headers' });
  }

  const body = JSON.stringify(req.body);
  const signedPayload = `${webhookId}.${timestamp}.${body}`;
  
  const expectedSignature = crypto
    .createHmac('sha256', env.RESEND_WEB_HOOK)
    .update(signedPayload, 'utf8')
    .digest('base64');

  // Parse signatures (format: v1,signature1 v1,signature2)
  const signatures = signature.split(' ');
  const isValid = signatures.some(sig => {
    const [version, sigValue] = sig.split(',');
    return version === 'v1' && sigValue === expectedSignature;
  });

  if (!isValid) {
    log.warn('Webhook', 'Invalid signature');
    return res.status(401).json({ error: 'Invalid signature' });
  }

  next();
  return;
};

/**
 * Resend webhook endpoint for email events
 */
router.post('/webhook/resend', verifyWebhookSignature, async (req: Request, res: Response) => {
  try {
    const { type, data } = req.body;
    
    log.info('Webhook', `Received Resend webhook - Type: ${type}, Email ID: ${data?.email_id}`);
    
    if (!data?.email_id) {
      log.warn('Webhook', 'No email_id in webhook data');
      return res.status(400).json({ error: 'Missing email_id' });
    }

    switch (type) {
      case 'email.opened':
        await engagementReportingService.storeEmailOpen(data.email_id, data.timestamp);
        break;
        
      case 'email.clicked':
        await engagementReportingService.storeEmailClick(
          data.email_id, 
          data.link?.url || '', 
          data.timestamp
        );
        break;
        
      case 'email.delivered':
        await engagementReportingService.updateEmailStatus(data.email_id, 'delivered');
        break;
        
      case 'email.bounced':
        await engagementReportingService.storeEmailBounce(
          data.email_id, 
          data.bounce?.type || 'hard',
          data.bounce?.reason || '',
          data.timestamp
        );
        await engagementReportingService.updateEmailStatus(data.email_id, 'bounced');
        break;
        
      case 'email.complained':
        await engagementReportingService.updateEmailStatus(data.email_id, 'complained');
        break;
        
      default:
        log.info('Webhook', `Unhandled webhook type: ${type}`);
    }
    
    res.json({ success: true, message: 'Webhook processed' });
  } catch (error) {
    log.error('Webhook', 'Error processing webhook:', error);
    res.status(500).json({ error: 'Failed to process webhook' });
  }
  return;
});

export const webhookRoutes = router;