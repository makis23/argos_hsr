// apps/server/src/modules/clients/website-roles/roleChange.ts

/** A caller mistake in a role change; routes surface it as a 400. */
export class RoleChangeError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'RoleChangeError';
  }
}

const ISO_DATE = /^\d{4}-\d{2}-\d{2}$/;

/** A role change takes effect on a real 'YYYY-MM-DD' date that is not in the future. */
export function assertEffectiveDate(effectiveFrom: string, today: string): void {
  if (!ISO_DATE.test(effectiveFrom) || Number.isNaN(Date.parse(effectiveFrom))) {
    throw new RoleChangeError(`Effective date must be YYYY-MM-DD (got ${JSON.stringify(effectiveFrom)})`);
  }
  if (effectiveFrom > today) {
    throw new RoleChangeError(`Effective date ${effectiveFrom} is in the future`);
  }
}
