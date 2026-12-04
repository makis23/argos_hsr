// packages/types/src/accountStatus.ts
export interface AccountStatus {
  id: string;
  accountName: string;
  status: 'Enabled' | 'Disabled';
}

export interface AccountStatusResponse {
  accounts: AccountStatus[];
  total: number;
}
