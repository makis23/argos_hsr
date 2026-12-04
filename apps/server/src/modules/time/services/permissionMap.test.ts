// apps/server/src/modules/time/services/permissionMap.test.ts
import { describe, it, expect } from 'vitest';
import { capabilitiesFromPermissionMap } from './permissionMap';

const TIME_MODULE_ID = 14;

describe('capabilitiesFromPermissionMap', () => {
  it('grants a team member baseline access and nothing restricted', () => {
    const map = new Map([[TIME_MODULE_ID, { access: true, admin: false }]]);
    const caps = capabilitiesFromPermissionMap(map, TIME_MODULE_ID);

    expect(caps.canViewTime).toBe(true);
    expect(caps.canViewCost).toBe(false);
    expect(caps.canManageProfiles).toBe(false);
  });

  it('grants an admin every capability', () => {
    const map = new Map([[TIME_MODULE_ID, { access: true, admin: true }]]);
    expect(Object.values(capabilitiesFromPermissionMap(map, TIME_MODULE_ID)).every(Boolean)).toBe(true);
  });

  it('grants nothing when the user has no row for the module', () => {
    const map = new Map([[2, { access: true, admin: true }]]);
    const caps = capabilitiesFromPermissionMap(map, TIME_MODULE_ID);
    expect(Object.values(caps).some(Boolean)).toBe(false);
  });

  it('grants nothing when the module could not be resolved', () => {
    // moduleService returns undefined for an unknown slug; that must deny,
    // not throw and not accidentally match module 0.
    const map = new Map([[TIME_MODULE_ID, { access: true, admin: true }]]);
    const caps = capabilitiesFromPermissionMap(map, undefined);
    expect(Object.values(caps).some(Boolean)).toBe(false);
  });

  it('grants nothing on an empty permission map', () => {
    const caps = capabilitiesFromPermissionMap(new Map(), TIME_MODULE_ID);
    expect(Object.values(caps).some(Boolean)).toBe(false);
  });

  it('treats admin without access as no access at all', () => {
    const map = new Map([[TIME_MODULE_ID, { access: false, admin: true }]]);
    const caps = capabilitiesFromPermissionMap(map, TIME_MODULE_ID);
    expect(Object.values(caps).some(Boolean)).toBe(false);
  });
});
