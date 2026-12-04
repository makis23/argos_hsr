import { argosPool } from '../config/database';
import axios from 'axios';

export interface TokenRefreshResponse {
  access_token: string;
  refresh_token: string;
  token_type: string;
  expires_in: number;
  x_refresh_token_expires_in: number;
}

export interface TokenRefreshConfig {
  clientId: string;
  clientSecret: string;
  access_token: string;
  refreshToken: string;
  tokenEndpoint: string;
}

export class TokenRefreshService {
  private config: TokenRefreshConfig;
  private currentAccessToken: string;
  private currentRefreshToken: string;
  private refreshInterval: NodeJS.Timeout | null = null;
  private static instance: TokenRefreshService;

  private constructor() {
    this.config = {
      clientId: process.env.QUICKBOOKS_PROD_CLIENT_ID || '',
      clientSecret: process.env.QUICKBOOKS_PROD_CLIENT_SECRET || '',
      refreshToken: '',
      access_token: '',
      tokenEndpoint: 'https://oauth.platform.intuit.com/oauth2/v1/tokens/bearer',
    };

    // Set initial tokens
    this.currentRefreshToken = this.config.refreshToken;
    this.currentAccessToken = this.config.access_token;
    console.log('🔧 TokenRefreshService initialized');
  }

  public static getInstance(): TokenRefreshService {
    if (!TokenRefreshService.instance) {
      TokenRefreshService.instance = new TokenRefreshService();
    }
    return TokenRefreshService.instance;
  }

  /**
   * Refresh the access token using the refresh token
   */
  public async refreshAccessToken(): Promise<string> {
    try {
      const currentRefreshToken = await this.getCurrentRefreshToken();
      this.currentRefreshToken = currentRefreshToken;
      // Create Basic Auth header
      const credentials = Buffer.from(
        `${this.config.clientId}:${this.config.clientSecret}`,
      ).toString('base64');
      const response = await axios.post(
        this.config.tokenEndpoint,
        new URLSearchParams({
          grant_type: 'refresh_token',
          refresh_token: this.currentRefreshToken,
        }),
        {
          headers: {
            Authorization: `Basic ${credentials}`,
            'Content-Type': 'application/x-www-form-urlencoded',
            Accept: 'application/json',
          },
        },
      );

      const tokenData: TokenRefreshResponse = response.data;
      // Update tokens
      this.currentAccessToken = tokenData.access_token;
      this.updateRefreshToken(tokenData.refresh_token);
      console.log('✅ Token refresh successful!');
      console.log('🔧 New access token expires in:', tokenData.expires_in, 'seconds');
      console.log(
        '🔧 New refresh token expires in:',
        tokenData.x_refresh_token_expires_in,
        'seconds',
      );
      return this.currentAccessToken;
    } catch (error) {
      console.error('❌ Token refresh failed:', error);
      if (axios.isAxiosError(error)) {
        console.error('❌ Response data:', error.response?.data);
        console.error('❌ Response status:', error.response?.status);
      }
      throw new Error(
        `Token refresh failed: ${error instanceof Error ? error.message : 'Unknown error'}`,
      );
    }
  }

  /**
   * Get the current access token
   */
  public getCurrentAccessToken(): string {
    return this.currentAccessToken;
  }

  /**
   * Get the current refresh token
   */
  public async getCurrentRefreshToken(): Promise<string> {
    const query = `
    SELECT token FROM argos.auth_tokens
    WHERE platform = 'quickbooks'
    AND   type = 'refresh-token'
    `;
    const [rows]: any = await argosPool.execute(query);
    this.currentRefreshToken = rows[0].token;

    return this.currentRefreshToken;
  }

  /**
   * Start automatic token refresh every 2 minutes
   */
  public startAutoRefresh(): void {
    if (this.refreshInterval) {
      console.log('🔄 Auto refresh is already running');
      return;
    }

    console.log('🚀 Starting automatic token refresh every 2 minutes');

    // Refresh immediately on start
    this.refreshAccessToken().catch((error) => {
      console.error('❌ Initial token refresh failed:', error.message);
    });

    // Set up interval for every 2 minutes (120,000 ms)
    this.refreshInterval = setInterval(
      async () => {
        try {
          console.log('⏰ Auto refresh triggered (50-minute interval)');
          await this.refreshAccessToken();
        } catch (error) {
          console.error('❌ Auto refresh failed:', error);
        }
      },
      50 * 60 * 1000,
    );
  }

  /**
   * Stop automatic token refresh
   */
  public stopAutoRefresh(): void {
    if (this.refreshInterval) {
      clearInterval(this.refreshInterval);
      this.refreshInterval = null;
      console.log('⏹️ Automatic token refresh stopped');
    }
  }

  /**
   * Update refresh token manually (if needed)
   */
  public async updateRefreshToken(newRefreshToken: string): Promise<void> {
    const query = `
    UPDATE argos.auth_tokens
    SET token = '${newRefreshToken}'
    WHERE platform = 'quickbooks'
    AND   type = 'refresh-token'
    `;
    const [rows]: any = await argosPool.execute(query);
    this.currentRefreshToken = newRefreshToken;
  }
}

export const tokenRefreshService = TokenRefreshService.getInstance();
