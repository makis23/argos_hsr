// apps/server/src/modules/time/services/profitability/forecastSettings.ts
import type { RowDataPacket, ResultSetHeader } from 'mysql2/promise';
import type { ForecastRates, ForecastRateVersion, HourlyContract } from '@argos/types';
import { argosPool } from '../../../../config/database';
import { buildAuditInsert } from '../audit';
import { ForecastRequestError, assertMonth } from './forecastSnapshot';

const ISO_DATE = /^\d{4}-\d{2}-\d{2}$/;

export async function listRateVersions(): Promise<ForecastRateVersion[]> {
  const [rows] = await argosPool.query<RowDataPacket[]>(
    `SELECT v.*, DATE_FORMAT(v.effective_from, '%Y-%m-%d') AS effective_from_s, u.name AS created_by_name
       FROM forecast_rate_version v LEFT JOIN user u ON u.id = v.created_by
      ORDER BY v.effective_from DESC`,
  );
  return rows.map((r) => ({
    id: Number(r.id),
    effectiveFrom: String(r.effective_from_s),
    csmRate: Number(r.csm_rate),
    semAnalystRate: Number(r.sem_analyst_rate),
    semSpecialistRate: Number(r.sem_specialist_rate),
    seoAnalystRate: Number(r.seo_analyst_rate),
    seoSpecialistRate: Number(r.seo_specialist_rate),
    csmMinHours: Number(r.csm_min_hours),
    csmMaxHours: Number(r.csm_max_hours),
    note: r.note === null ? null : String(r.note),
    createdByName: r.created_by_name === null ? null : String(r.created_by_name),
  }));
}

/**
 * Add a rate version effective from the first of a month (R2.4). Versions are never edited: a
 * change is a new version, and months already snapshotted keep the version they were run with
 * until someone re-runs them.
 */
export async function createRateVersion(
  input: ForecastRates & { effectiveFrom: string; note: string | null },
  actorUserId: number,
): Promise<number> {
  assertMonth(input.effectiveFrom);
  const rates = [input.csmRate, input.semAnalystRate, input.semSpecialistRate, input.seoAnalystRate, input.seoSpecialistRate];
  if (rates.some((r) => !Number.isFinite(r) || r < 0 || r >= 1)) {
    throw new ForecastRequestError('Rates are hours per dollar of invoice, between 0 and 1 (0.0039 is 0.39%)', 400);
  }
  if (!Number.isFinite(input.csmMinHours) || !Number.isFinite(input.csmMaxHours) || input.csmMinHours < 0 || input.csmMinHours > input.csmMaxHours) {
    throw new ForecastRequestError('CSM minimum must be 0 or more and no higher than the maximum', 400);
  }
  const connection = await argosPool.getConnection();
  try {
    await connection.beginTransaction();
    const [result] = await connection.query<ResultSetHeader>(
      `INSERT INTO forecast_rate_version
         (effective_from, csm_rate, sem_analyst_rate, sem_specialist_rate, seo_analyst_rate, seo_specialist_rate,
          csm_min_hours, csm_max_hours, note, created_by)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [input.effectiveFrom, ...rates, input.csmMinHours, input.csmMaxHours, input.note?.trim() || null, actorUserId],
    );
    const audit = buildAuditInsert({
      actorUserId, action: 'forecast_rate.create', recordType: 'forecast_rate_version', recordId: result.insertId,
      priorValue: null, newValue: { ...input }, reason: null,
    });
    await connection.query(audit.sql, audit.params);
    await connection.commit();
    return result.insertId;
  } catch (error) {
    await connection.rollback();
    if ((error as { code?: string }).code === 'ER_DUP_ENTRY') {
      throw new ForecastRequestError(`A rate version already starts on ${input.effectiveFrom}`, 409);
    }
    throw error;
  } finally {
    connection.release();
  }
}

export async function listHourlyContracts(): Promise<HourlyContract[]> {
  const [rows] = await argosPool.query<RowDataPacket[]>(
    `SELECT h.id, h.website_id, w.name AS website_name, c.name AS client_name, h.service_line, h.contracted_hours,
            DATE_FORMAT(h.effective_from, '%Y-%m-%d') AS effective_from,
            DATE_FORMAT(h.effective_to, '%Y-%m-%d') AS effective_to
       FROM website_hourly_contract h
       JOIN websites w ON w.id = h.website_id
       LEFT JOIN clients c ON CAST(w.client_id AS CHAR) = c.id
      ORDER BY c.name, w.name, h.service_line, h.effective_from DESC`,
  );
  return rows.map((r) => ({
    id: Number(r.id),
    websiteId: Number(r.website_id),
    websiteName: String(r.website_name ?? ''),
    clientName: String(r.client_name ?? ''),
    serviceLine: r.service_line as 'SEM' | 'SEO',
    contractedHours: Number(r.contracted_hours),
    effectiveFrom: String(r.effective_from),
    effectiveTo: r.effective_to === null ? null : String(r.effective_to),
  }));
}

/**
 * Start an hourly contract on a website line. An open contract on the same website and line is
 * ended where the new one starts, so a line never has two at once.
 */
export async function createHourlyContract(
  input: { websiteId: number; serviceLine: 'SEM' | 'SEO'; contractedHours: number; effectiveFrom: string },
  actorUserId: number,
): Promise<number> {
  if (input.serviceLine !== 'SEM' && input.serviceLine !== 'SEO') throw new ForecastRequestError('Service line must be SEM or SEO', 400);
  if (!Number.isFinite(input.contractedHours) || input.contractedHours <= 0 || input.contractedHours > 9999) {
    throw new ForecastRequestError('Contracted hours must be more than 0 and below 10,000 a month', 400);
  }
  if (!ISO_DATE.test(input.effectiveFrom)) throw new ForecastRequestError('Start date must be YYYY-MM-DD', 400);

  const connection = await argosPool.getConnection();
  try {
    await connection.beginTransaction();
    const [site] = await connection.query<RowDataPacket[]>('SELECT id FROM websites WHERE id = ?', [input.websiteId]);
    if (site.length === 0) throw new ForecastRequestError(`Website ${input.websiteId} not found`, 404);
    const [open] = await connection.query<RowDataPacket[]>(
      `SELECT id, DATE_FORMAT(effective_from, '%Y-%m-%d') AS effective_from FROM website_hourly_contract
        WHERE website_id = ? AND service_line = ? AND effective_to IS NULL FOR UPDATE`,
      [input.websiteId, input.serviceLine],
    );
    const current = open[0];
    if (current && input.effectiveFrom < String(current.effective_from)) {
      throw new ForecastRequestError(`The current contract started ${current.effective_from}; a new one cannot start before it`, 400);
    }
    if (current) await connection.query('UPDATE website_hourly_contract SET effective_to = ? WHERE id = ?', [input.effectiveFrom, current.id]);
    const [result] = await connection.query<ResultSetHeader>(
      `INSERT INTO website_hourly_contract (website_id, service_line, contracted_hours, effective_from, created_by)
       VALUES (?, ?, ?, ?, ?)`,
      [input.websiteId, input.serviceLine, input.contractedHours, input.effectiveFrom, actorUserId],
    );
    const audit = buildAuditInsert({
      actorUserId, action: 'hourly_contract.create', recordType: 'website_hourly_contract', recordId: result.insertId,
      priorValue: current ? { endedContractId: Number(current.id) } : null, newValue: { ...input }, reason: null,
    });
    await connection.query(audit.sql, audit.params);
    await connection.commit();
    return result.insertId;
  } catch (error) {
    await connection.rollback();
    throw error;
  } finally {
    connection.release();
  }
}

/** End an open contract; effectiveTo is exclusive (the first day it no longer applies). */
export async function endHourlyContract(id: number, effectiveTo: string, actorUserId: number): Promise<void> {
  if (!ISO_DATE.test(effectiveTo)) throw new ForecastRequestError('End date must be YYYY-MM-DD', 400);
  const connection = await argosPool.getConnection();
  try {
    await connection.beginTransaction();
    const [rows] = await connection.query<RowDataPacket[]>(
      `SELECT DATE_FORMAT(effective_from, '%Y-%m-%d') AS effective_from, effective_to
         FROM website_hourly_contract WHERE id = ? FOR UPDATE`,
      [id],
    );
    const row = rows[0];
    if (!row) throw new ForecastRequestError(`Contract ${id} not found`, 404);
    if (row.effective_to !== null) throw new ForecastRequestError('That contract has already ended', 409);
    if (effectiveTo < String(row.effective_from)) throw new ForecastRequestError('A contract cannot end before it starts', 400);
    await connection.query('UPDATE website_hourly_contract SET effective_to = ? WHERE id = ?', [effectiveTo, id]);
    const audit = buildAuditInsert({
      actorUserId, action: 'hourly_contract.end', recordType: 'website_hourly_contract', recordId: id,
      priorValue: null, newValue: { effectiveTo }, reason: null,
    });
    await connection.query(audit.sql, audit.params);
    await connection.commit();
  } catch (error) {
    await connection.rollback();
    throw error;
  } finally {
    connection.release();
  }
}
