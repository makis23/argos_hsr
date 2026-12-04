// googleAdsAuth.ts
import { GoogleAdsApi, Customer } from 'google-ads-api';
import env from './env';


export interface GoogleAdsConfig {
  client_id: string;
  client_secret: string;
  developer_token: string;
  refresh_token: string;
  login_customer_id: string;
}

export interface GoogleAdsClientConfig {
  client_id: string;
  client_secret: string;
  developer_token: string;
}

export interface CustomerConfig {
  customer_id: string;
  client_customer_id?: string;
  login_customer_id?: string;
  refresh_token: string;
}

export interface GoogleAdsError extends Error {
  details?: string;
  response?: {
    data?: any;
    status?: number;
    headers?: any;
  };
}

export class GoogleAdsAuth {
  private static instance: GoogleAdsAuth;
  private client: GoogleAdsApi;
  private customer: Customer;
  private readonly MAX_RETRIES = 3;
  private readonly RETRY_DELAY = 2000;

  private config: GoogleAdsConfig;

  private constructor() {
    this.config = {
      client_id: env.GOOGLE_ADS_CLIENT_ID,
      client_secret: env.GOOGLE_ADS_CLIENT_SECRET,
      developer_token: env.GOOGLE_ADS_DEVELOPER_TOKEN,
      refresh_token: env.GOOGLE_ADS_REFRESH_TOKEN,
      login_customer_id: process.env.GOOGLE_ADS_LOGIN_CUSTOMER_ID!,
    };



    const clientConfig: GoogleAdsClientConfig = {
      client_id: this.config.client_id,
      client_secret: this.config.client_secret,
      developer_token: this.config.developer_token,
    };

    this.client = new GoogleAdsApi(clientConfig);

    const customerConfig: CustomerConfig = {
      customer_id: this.config.login_customer_id,
      refresh_token: this.config.refresh_token,
    };

    this.customer = this.client.Customer(customerConfig);
  }

  public static getInstance(): GoogleAdsAuth {
    if (!GoogleAdsAuth.instance) {
      GoogleAdsAuth.instance = new GoogleAdsAuth();
    }
    return GoogleAdsAuth.instance;
  }

  public getClient(): GoogleAdsApi {
    return this.client;
  }

  public getCustomer(): Customer {
    return this.customer;
  }

  private async delay(ms: number): Promise<void> {
    return new Promise(resolve => setTimeout(resolve, ms));
  }

  public async refreshClient(): Promise<void> {

    try {
  
      const clientConfig: GoogleAdsClientConfig = {
        client_id: env.GOOGLE_ADS_CLIENT_ID,
        client_secret: env.GOOGLE_ADS_CLIENT_SECRET,
        developer_token: env.GOOGLE_ADS_DEVELOPER_TOKEN,
      };

      this.client = new GoogleAdsApi(clientConfig);

      const customerConfig: CustomerConfig = {
        customer_id: env.GOOGLE_ADS_LOGIN_CUSTOMER_ID!,
        refresh_token: env.GOOGLE_ADS_REFRESH_TOKEN!,
      };

      this.customer = this.client.Customer(customerConfig);
  
    } catch (error: any) {
      const googleAdsError: GoogleAdsError = {
        name: error.name,
        message: error.message,
        details: error.details,
        response: error.response,
      };
      throw googleAdsError;
    }
  }


  public async queryGoogleAds(
    queryText: string,
    g_account: string,
    customerId: string,
    refreshToken: string
  ): Promise<any> {
    const customerConfig: CustomerConfig = {
      customer_id: g_account,
      login_customer_id: customerId,
      refresh_token: refreshToken,
    };
  
    const customer = this.client.Customer(customerConfig);
    return await customer.query(queryText);
  }
}
