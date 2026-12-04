// apps/client/src/config/env.ts


const env = {
  API_URL: import.meta.env.VITE_API_URL || 'http://localhost:5000',
  ENV: import.meta.env.VITE_ENV || 'development',
 
 
SHOPIFY_STORE_URL: import.meta.env.SHOPIFY_STORE_URL || 'seo-test-pool.myshopify.com',

  R_API_URL: import.meta.env.VITE_R_API_URL || 'http://35.199.191.104:8001',

  ALLOWED_DOMAINS: typeof import.meta.env.VITE_ALLOWED_DOMAINS === 'string' 
    ? import.meta.env.VITE_ALLOWED_DOMAINS.split(',').map(domain => domain.trim())
    : [],
};





export default env;