// apps/server/src/config/types.ts
export interface BaseUser {
  id: string;
  email: string;
  name: string;
  role: 'admin' | 'user';
  googleId?: string;
  profilePicture?: string;
}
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
  refresh_token: string;
  login_customer_id?: string;
}

export interface GoogleAdsError extends Error {
  details?: string;
  response?: {

    data?: any;
    status?: number;
    headers?: any;
  };
}