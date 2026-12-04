// apps/server/src/modules/dev-tools/test-api-calls/api-versions/service.ts
import env from '../../../../config/env';
import { ApiVersionsResponse } from '@argos/types';

class ApiVersionsService {
  getVersions(): ApiVersionsResponse {
    return {
      gsc: {
        tabId: 'gsc',
        label: 'GSC API',
        currentVersion: 'Webmasters v3 + Inspection v1',
        docsUrl: 'https://developers.google.com/webmaster-tools/v1/api_reference_index',
        note: `base URL: ${env.GSC_API_BASE_URL}`
      },
      ga4: {
        tabId: 'ga4',
        label: 'GA4 API',
        currentVersion: 'v1beta',
        docsUrl: 'https://developers.google.com/analytics/devguides/reporting/data/v1',
        note: 'via @google-analytics/data SDK'
      },
      'bing-ads': {
        tabId: 'bing-ads',
        label: 'Bing Ads API',
        currentVersion: 'v13',
        docsUrl: 'https://learn.microsoft.com/en-us/advertising/guides/release-notes'
      },
      'google-ads': {
        tabId: 'google-ads',
        label: 'Google Ads API',
        currentVersion: 'pinned via google-ads-api SDK (23.0.0)',
        docsUrl: 'https://developers.google.com/google-ads/api/docs/release-notes'
      },
      'google-ads-change-history': {
        tabId: 'google-ads-change-history',
        label: 'Google Ads Change History',
        currentVersion: 'pinned via google-ads-api SDK (23.0.0)',
        docsUrl: 'https://developers.google.com/google-ads/api/docs/release-notes'
      },
      monday: {
        tabId: 'monday',
        label: 'Monday.com',
        currentVersion: 'v2 (GraphQL)',
        docsUrl: 'https://developer.monday.com/api-reference/docs/api-versioning',
        note: 'no dated schema version header set'
      },
      confluence: {
        tabId: 'confluence',
        label: 'Confluence',
        currentVersion: 'hybrid: REST v1 + v2',
        docsUrl: 'https://developer.atlassian.com/cloud/confluence/rest/v2/intro/',
        note: 'v2 used where supported, falls back to v1'
      },
      hubspot: {
        tabId: 'hubspot',
        label: 'HubSpot',
        currentVersion: 'CRM v3 / Marketing v3',
        docsUrl: 'https://developers.hubspot.com/docs/api/versioning',
        note: 'one legacy email/public/v1 endpoint still in use'
      },
      shopify: {
        tabId: 'shopify',
        label: 'Shopify',
        currentVersion: env.SHOPIFY_API_VERSION,
        docsUrl: 'https://shopify.dev/docs/api/usage/versioning'
      },
      gmc: {
        tabId: 'gmc',
        label: 'GMC API',
        currentVersion: 'v2.1',
        docsUrl: 'https://developers.google.com/shopping-content/reference/rest'
      },
      'slack-treasure-hunt': {
        tabId: 'slack-treasure-hunt',
        label: 'Treasure Hunt',
        currentVersion: 'unversioned',
        docsUrl: 'https://api.slack.com/changelog',
        note: 'Slack Web API is method-based, no version segment'
      }
    };
  }
}

export const apiVersionsService = new ApiVersionsService();
