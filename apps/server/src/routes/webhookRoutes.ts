// apps/server/src/routes/webhookRoutes.ts
import express, { Router, Request, Response } from 'express';
import crypto from 'crypto';
import env from '../config/env';
import { engagementReportingService } from '../modules/dev-tools/engagement-reporting/service';
import { log } from '../utils/log';

const router: Router = express.Router();

// The verifyWebhookSignature middleware remains unchanged as it's working correctly.
const verifyWebhookSignature = (req: Request, res: Response, next: Function) => {
  const signature = req.get('svix-signature');
  const timestamp = req.get('svix-timestamp');
  const webhookId = req.get('svix-id');

  log.info('Webhook', 'Headers received:');
  log.info('webhookRoutes', '- svix-signature:', signature);
  log.info('webhookRoutes', '- svix-timestamp:', timestamp);
  log.info('webhookRoutes', '- svix-id:', webhookId);
  log.info('webhookRoutes', '- All headers:', JSON.stringify(req.headers, null, 2));

  if (!signature || !timestamp || !webhookId) {
    log.warn('Webhook', 'Missing required headers');
    log.warn('webhookRoutes', '- signature present:', !!signature);
    log.warn('webhookRoutes', '- timestamp present:', !!timestamp);
    log.warn('webhookRoutes', '- webhookId present:', !!webhookId);
    return res.status(400).json({ error: 'Missing required headers' });
  }

  const body = JSON.stringify(req.body);
  log.info('Webhook', 'Body for signature verification:', body);
  log.info('Webhook', 'Body length:', body.length);

  const signedContent = `${webhookId}.${timestamp}.${body}`;
  log.info('Webhook', 'Signed content:', signedContent);

  const secret = env.RESEND_WEB_HOOK;
  log.info('Webhook', 'Secret format check - starts with whsec_:', secret.startsWith('whsec_'));
  
  if (!secret.startsWith('whsec_')) {
    log.error('Webhook', 'Invalid secret format - should start with whsec_');
    return res.status(500).json({ error: 'Invalid webhook secret configuration' });
  }

  const secretParts = secret.split('_');
  if (secretParts.length !== 2) {
    log.error('Webhook', 'Invalid secret format - should be whsec_<base64_string>');
    return res.status(500).json({ error: 'Invalid webhook secret format' });
  }
  
  const secretBytes = Buffer.from(secretParts[1]!, 'base64');
  log.info('Webhook', 'Secret bytes length:', secretBytes.length);

  const expectedSignature = crypto
    .createHmac('sha256', secretBytes)
    .update(signedContent, 'utf8')
    .digest('base64');

  log.info('Webhook', 'Expected signature:', expectedSignature);

  const signatures = signature.split(' ');
  log.info('Webhook', 'Received signatures array:', signatures);

  const isValid = signatures.some(sig => {
    const [version, sigValue] = sig.split(',');
    log.info('Webhook', 'Checking signature - version:', version, 'value:', sigValue);
    return version === 'v1' && sigValue === expectedSignature;
  });

  log.info('Webhook', 'Signature validation result:', isValid);

  if (!isValid) {
    log.warn('Webhook', 'Invalid signature');
    log.warn('Webhook', 'Expected one of signatures to match:', expectedSignature);
    log.warn('Webhook', 'Received signatures:', signatures);
    return res.status(401).json({ error: 'Invalid signature' });
  }

  const currentTime = Math.floor(Date.now() / 1000);
  const webhookTime = parseInt(timestamp);
  const timeDifference = Math.abs(currentTime - webhookTime);
  
  log.info('Webhook', 'Timestamp validation:');
  log.info('webhookRoutes', '- Current time:', currentTime);
  log.info('webhookRoutes', '- Webhook time:', webhookTime);
  log.info('webhookRoutes', '- Time difference (seconds):', timeDifference);

  if (timeDifference > 300) { 
    log.warn('Webhook', 'Timestamp too old - possible replay attack');
    return res.status(401).json({ error: 'Request timestamp too old' });
  }

  log.info('Webhook', 'Signature verification successful');
  next();
  return;
};


router.post('/webhook/resend', verifyWebhookSignature, async (req: Request, res: Response) => {
  try {
    const { type, data } = req.body;
    
    const resendId = data?.email_id;

    log.info('Webhook', `Processing webhook - Type: ${type}, Resend ID: ${resendId}`);
    log.info('Webhook', 'Full webhook data:', JSON.stringify(req.body, null, 2));
    
    if (!resendId) {
      log.warn('Webhook', 'No email_id in webhook data');
      return res.status(400).json({ error: 'Missing email_id' });
    }

    switch (type) {
      case 'email.sent':
        // This is handled by the initial send, but we could update status if needed.
        break;
        
      case 'email.opened':
        const openTimestamp = data.open?.timestamp || data.created_at || new Date().toISOString();
        await engagementReportingService.storeEmailOpen(resendId, openTimestamp);
        break;
        
      case 'email.clicked':
        const clickedUrl = data.click?.link || '';
        const clickTimestamp = data.click?.timestamp || data.created_at || new Date().toISOString();
        await engagementReportingService.storeEmailClick(resendId, clickedUrl, clickTimestamp);
        break;
        
      case 'email.delivered':
        await engagementReportingService.updateEmailStatus(resendId, 'delivered');
        break;
        
      case 'email.bounced':
        await engagementReportingService.storeEmailBounce(
          resendId, 
          data.bounce?.type || 'hard',
          data.bounce?.reason || '',
          data.created_at || new Date().toISOString()
        );
        await engagementReportingService.updateEmailStatus(resendId, 'bounced');
        break;
        
      case 'email.complained':
        await engagementReportingService.updateEmailStatus(resendId, 'complained');
        break;
        
      default:
        log.info('Webhook', `Unhandled webhook type: ${type}`);
    }
    
    log.info('Webhook', `Successfully processed ${type} for Resend ID: ${resendId}`);
    res.json({ success: true, message: 'Webhook processed' });
  } catch (error) {
    log.error('Webhook', 'Error processing webhook:', error);
    res.status(500).json({ error: 'Failed to process webhook' });
  }
  return;
});

export const webhookRoutes = router;
