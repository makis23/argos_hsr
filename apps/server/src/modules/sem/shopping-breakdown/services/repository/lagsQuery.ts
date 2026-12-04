// apps/server/src/modules/sem/shopping-breakdown/services/repository/lagsQuery.ts

export const gAccountLagQuery = (accountId: string) => `SELECT * FROM g_account_lag WHERE account_id = '${accountId}'`;