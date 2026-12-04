// packages/types/src/dev-tools/gmc-api.ts

export interface GmcCredentials {
  type: string;
  project_id: string;
  private_key_id: string;
  private_key: string;
  client_email: string;
  client_id: string;
  auth_uri: string;
  token_uri: string;
  auth_provider_x509_cert_url: string;
  client_x509_cert_url: string;
}

export interface GmcServiceResponse {
  success: boolean;
  merchantId?: string;
  data?: any;
  error?: { message: string; status?: number; details?: any };
}

