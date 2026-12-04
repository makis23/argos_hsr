// apps/server/src/modules/time/services/writeErrors.test.ts
import { describe, it, expect } from 'vitest';
import {
  classifyWriteError, NotFoundError, ValidationError, ConflictError, isDuplicateKeyError,
  isForeignKeyViolationError,
} from './writeErrors';

describe('classifyWriteError', () => {
  it('maps a MySQL ER_DUP_ENTRY error to 409', () => {
    const driverError = Object.assign(new Error('Duplicate entry'), { code: 'ER_DUP_ENTRY' });
    const result = classifyWriteError(driverError);
    expect(result.status).toBe(409);
    expect(result.error).toMatch(/already exists/);
  });

  it('maps a MySQL ER_NO_REFERENCED_ROW_2 error to 404', () => {
    const driverError = Object.assign(new Error('a foreign key constraint fails'), {
      code: 'ER_NO_REFERENCED_ROW_2',
    });
    const result = classifyWriteError(driverError);
    expect(result.status).toBe(404);
    expect(result.error).toMatch(/does not exist/);
  });

  it('maps the older MySQL ER_NO_REFERENCED_ROW error to 404', () => {
    const driverError = Object.assign(new Error('a foreign key constraint fails'), {
      code: 'ER_NO_REFERENCED_ROW',
    });
    const result = classifyWriteError(driverError);
    expect(result.status).toBe(404);
    expect(result.error).toMatch(/does not exist/);
  });

  it('maps a NotFoundError to 404 with its message', () => {
    const result = classifyWriteError(new NotFoundError('no category with id 9'));
    expect(result.status).toBe(404);
    expect(result.error).toBe('no category with id 9');
  });

  it('maps a ValidationError to 400 with its message', () => {
    const result = classifyWriteError(new ValidationError('displayName must be a non-empty string'));
    expect(result.status).toBe(400);
    expect(result.error).toBe('displayName must be a non-empty string');
  });

  it('maps a ConflictError to 409 with its message verbatim', () => {
    const result = classifyWriteError(
      new ConflictError('1 time entry already falls on or after this date. Add a later rate instead of changing this one.'),
    );
    expect(result.status).toBe(409);
    expect(result.error).toBe(
      '1 time entry already falls on or after this date. Add a later rate instead of changing this one.',
    );
  });

  it('maps an unrecognised error to 500 without forwarding its message', () => {
    const result = classifyWriteError(new Error('boom'));
    expect(result.status).toBe(500);
    expect(result.error).not.toBe('boom');
    expect(result.error).not.toMatch(/boom/);
  });

  it('maps a non-Error thrown value to 500 without forwarding it', () => {
    const result = classifyWriteError('some string thrown');
    expect(result.status).toBe(500);
    expect(result.error).not.toMatch(/some string thrown/);
  });

  it('does not treat an unrelated error carrying an unrelated code as a duplicate', () => {
    const driverError = Object.assign(new Error('connection lost'), { code: 'PROTOCOL_CONNECTION_LOST' });
    const result = classifyWriteError(driverError);
    expect(result.status).toBe(500);
  });
});

describe('isDuplicateKeyError', () => {
  it('is true for a driver error carrying code ER_DUP_ENTRY', () => {
    const driverError = Object.assign(new Error('Duplicate entry'), { code: 'ER_DUP_ENTRY' });
    expect(isDuplicateKeyError(driverError)).toBe(true);
  });

  it('is false for a driver error carrying an unrelated code', () => {
    const driverError = Object.assign(new Error('connection lost'), { code: 'PROTOCOL_CONNECTION_LOST' });
    expect(isDuplicateKeyError(driverError)).toBe(false);
  });

  it('is false for a plain Error with no code', () => {
    expect(isDuplicateKeyError(new Error('boom'))).toBe(false);
  });

  it('is false for a non-object thrown value', () => {
    expect(isDuplicateKeyError('some string thrown')).toBe(false);
    expect(isDuplicateKeyError(null)).toBe(false);
    expect(isDuplicateKeyError(undefined)).toBe(false);
  });
});

describe('isForeignKeyViolationError', () => {
  it('is true for a driver error carrying code ER_NO_REFERENCED_ROW_2', () => {
    const driverError = Object.assign(new Error('a foreign key constraint fails'), {
      code: 'ER_NO_REFERENCED_ROW_2',
    });
    expect(isForeignKeyViolationError(driverError)).toBe(true);
  });

  it('is true for a driver error carrying the older code ER_NO_REFERENCED_ROW', () => {
    const driverError = Object.assign(new Error('a foreign key constraint fails'), {
      code: 'ER_NO_REFERENCED_ROW',
    });
    expect(isForeignKeyViolationError(driverError)).toBe(true);
  });

  it('is false for a driver error carrying an unrelated code', () => {
    const driverError = Object.assign(new Error('connection lost'), { code: 'PROTOCOL_CONNECTION_LOST' });
    expect(isForeignKeyViolationError(driverError)).toBe(false);
  });

  it('is false for a plain Error with no code', () => {
    expect(isForeignKeyViolationError(new Error('boom'))).toBe(false);
  });

  it('is false for a non-object thrown value', () => {
    expect(isForeignKeyViolationError('some string thrown')).toBe(false);
    expect(isForeignKeyViolationError(null)).toBe(false);
    expect(isForeignKeyViolationError(undefined)).toBe(false);
  });
});
