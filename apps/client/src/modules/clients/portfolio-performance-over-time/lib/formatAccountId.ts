// apps/client/src/modules/clients/portfolio-performance-over-time/lib/formatAccountId.ts

/**
 * Render a Google Ads customer ID the way it appears in the Google Ads UI
 * (123-456-7890), so a failed account can be matched against it by eye.
 * IDs that are not 10 digits are returned unchanged rather than mangled.
 */
export function formatAccountId(accountId: string): string {
  const digits = accountId.replace(/\D/g, '');
  if (digits.length !== 10) return accountId;
  return `${digits.slice(0, 3)}-${digits.slice(3, 6)}-${digits.slice(6)}`;
}
