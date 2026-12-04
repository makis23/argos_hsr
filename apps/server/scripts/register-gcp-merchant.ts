// scripts/register-gcp-merchant.ts

import { google } from 'googleapis';
import env from '../src/config/env';

async function register() {
  const credentials = JSON.parse(env.GMC_CREDENTIALS);
  const auth = new google.auth.GoogleAuth({
    credentials,
    scopes: ['https://www.googleapis.com/auth/content'],
  });
  const client = await auth.getClient();
  const tokenResponse = await client.getAccessToken();
  const token = tokenResponse.token;



  const accountId = '662521162'; 

  const res = await fetch(
    `https://merchantapi.googleapis.com/accounts/v1/accounts/${accountId}/developerRegistration:registerGcp`,
    {
      method: 'POST',
      headers: {
        'Authorization': `Bearer ${token}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        developerEmail: 'ruben@statbid.com', 
      }),
    }

  );
  
  


  
  
  
  
  const data = await res.text();
  console.log('Status:', res.status);
  console.log('Response:', data);
}

register().catch(console.error);