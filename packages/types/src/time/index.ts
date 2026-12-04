// packages/types/src/time/index.ts
import type { BenefitPaymentRail } from '../benefits/jurisdiction';

/** A local calendar date with no time and no zone, formatted 'YYYY-MM-DD'. */
export type LocalDate = string;

/** An IANA timezone identifier, e.g. 'America/Los_Angeles'. */
export type IanaTimezone = string;

export type TimeCategoryType = 'module' | 'leave' | 'legacy';

export interface TimeCategory {
  id: number;
  code: string;
  displayName: string;
  categoryType: TimeCategoryType;
  systemArea: string | null;
  isSelectable: boolean;
  displayOrder: number;
}

export interface CategoryCreateInput {
  code: string;
  displayName: string;
  categoryType: TimeCategoryType;
  systemArea: string | null;
  isSelectable: boolean;
  displayOrder: number;
}

/** Every field an admin may change after creation. `code` is absent by design:
 *  time_import_rule maps Harvest project/task pairs to categories by code. */
export interface CategoryUpdateInput {
  displayName?: string;
  categoryType?: TimeCategoryType;
  systemArea?: string | null;
  isSelectable?: boolean;
  displayOrder?: number;
}

export interface ProfileCreateInput {
  /** Null for departed staff with no Argos login (HM-01). */
  userId: number | null;
  displayName: string;
  timezone: string;
  isPaidHourly: boolean;
  trackingStartDate: LocalDate | null;
}

export interface ProfileUpdateInput {
  /**
   * FIRST ASSIGNMENT ONLY: linking a history-only profile (`userId === null`)
   * to the Argos account of the person it belongs to, once that person has
   * one. Deliberately `number` and not `number | null` — unlinking and
   * re-pointing are not expressible, because either would move a profile's
   * entire history between people. `profileWrites.updateProfile` enforces the
   * `NULL ->` half against the locked current row, which a pure validator
   * cannot see.
   */
  userId?: number;
  displayName?: string;
  timezone?: string;
  isPaidHourly?: boolean;
  isActive?: boolean;
  trackingStartDate?: LocalDate | null;
}

export type EntityType = 'external' | 'internal' | 'lab';

export interface TimeEntityConfig {
  clientId: number;
  defaultBillable: boolean;
}

export interface TimeProfile {
  id: number;
  userId: number | null;
  displayName: string;
  timezone: IanaTimezone;
  isPaidHourly: boolean;
  isActive: boolean;
  trackingStartDate: LocalDate | null;
}

export interface TimeProfileRate {
  id: number;
  profileId: number;
  effectiveFrom: LocalDate;
  roleName: string;
  expectedWeeklyHours: number;
  costRate: number;
  billableRate: number;
}

export type EntryMethod = 'manual' | 'timer' | 'import';

/** One local date's worth of minutes produced by splitting a timer span. */
export interface TimerSegment {
  localDate: LocalDate;
  minutes: number;
}

export interface TimeCapabilities {
  /** Baseline module access: may log own time and view team time. */
  canViewTime: boolean;
  canViewCost: boolean;
  canViewSubmissions: boolean;
  canLockPayment: boolean;
  canEditOthersTime: boolean;
  canOverrideBillability: boolean;
  canManageProfiles: boolean;
}

export type ReportView =
  | 'team-time'
  | 'utilization'
  | 'client-labor'
  | 'payment-prep'
  | 'paid-leave'
  | 'submission-status'
  | 'client-forecast';

// ---- Reporting (Phase 4) ----

/**
 * One cell of a report row.
 *
 * Rows are keyed by PUBLISHED COLUMN NAME rather than being a fixed interface
 * per view, because the column set legitimately varies by capability
 * (`exportColumnsFor`): a caller without `canViewCost` receives a row with no
 * cost key on it at all, not a row with nulls where the cost would be. A fixed
 * interface would have to declare those keys optional and would then lie about
 * which ones are present. This record shape is also what lets the on-screen
 * table and the CSV read from ONE substrate — the CSV is this array serialized,
 * not a second query (parent spec EX-04).
 */
export type ReportCellValue = string | number | boolean | null;

export type ReportRow = Record<string, ReportCellValue>;

/**
 * The filter set every view composes against (parent spec §6.1).
 *
 * `role` filters `time_entry.role_snapshot`, never the member's current role
 * (§6.3, AC-13). `from`/`to` are required for the five range-scoped views and
 * ignored by payment-prep, which is scoped by `batchId` instead (design D2).
 */
export interface ReportFilters {
  from: LocalDate;
  to: LocalDate;
  profileId?: number;
  /** Matched against `time_entry.role_snapshot` (AC-13). */
  role?: string;
  clientRecordId?: number;
  categoryId?: number;
  /** Filters on `effective_billable` — the post-override value. */
  billable?: boolean;
  /**
   * The admin cost opt-in for the paid-leave view (design D1, §6.4 decision 1).
   * Honoured only when the caller already holds `canViewCost`, so it can widen
   * nothing they were not already entitled to.
   */
  includeCost?: boolean;
  /** Payment-prep only: the batch this report reports on (design D2). */
  batchId?: number;
}

export interface ReportClientTotal {
  clientRecordId: number;
  clientName: string | null;
  hours: number;
  /** Null — never 0 — when the caller may not see cost. 0 is a real amount. */
  laborCost: number | null;
  billableAmount: number | null;
}

/**
 * Totals computed in JavaScript from the rows the report already read — no
 * extra query, the way `readWeek` computes `byClient`/`byCategory`.
 *
 * The cost fields are null rather than 0 when the caller may not see cost, for
 * the reason `WeekOutstandingRow.laborCost` documents: 0 is a real amount, and
 * a screen cannot otherwise tell "no cost" from "not allowed to know".
 */
export interface ReportSummary {
  rowCount: number;
  totalHours: number;
  billableHours: number;
  totalLaborCost: number | null;
  totalBillableAmount: number | null;
  /**
   * Populated for every entry-grain view (team-time, client-labor, paid-leave,
   * payment-prep) — the computation is free, it comes from rows already read,
   * and a future view may want it. Empty for the two views that are not
   * entry-grain at all (utilization, submission-status), which have no `rows`
   * to roll up in the first place. The client-labor screen is the one that
   * currently renders it.
   */
  byClient: ReportClientTotal[];
}

export interface ReportResponse {
  view: ReportView;
  /**
   * The published column names, in render order, exactly as
   * `exportColumnsFor` produced them. Travels with the response so the client
   * renders what it was actually sent rather than keeping a second opinion
   * about which columns it got.
   */
  columns: string[];
  rows: ReportRow[];
  /**
   * The Grand Total row, keyed by the same published column names as `rows`,
   * or null when there is nothing to total.
   *
   * Computed on the server rather than in the table, so the on-screen footer
   * and the CSV's last line are the same numbers by construction. Ratio
   * columns are RECOMPUTED from the column totals, never summed and never
   * averaged across rows; per-entry hourly rates carry null, because adding
   * rates produces a figure with no meaning.
   */
  totals: ReportRow | null;
  /** Null for the views where a roll-up is meaningless (submission-status). */
  summary: ReportSummary | null;
  /** Payment-prep only: the per-week paid-versus-current comparison (D2a). */
  paymentWeeks?: PaymentPrepWeekTotal[];
}

/**
 * Everything the Reports filter bar needs, in one payload.
 *
 * One endpoint rather than composing `/setup`, `/admin/profiles` and a roles
 * query at the screen: each request costs roughly 556ms of fixed middleware
 * here, so collapsing three calls into one is the difference the user feels.
 *
 * `clients` lists only entities that actually have time against them and
 * DELIBERATELY includes inactive ones — 17 of the 47 clients carrying imported
 * history are inactive and hold 54% of its hours, so an active-only list would
 * hide most of the data on a historical reporting screen. That is also why the
 * shared `ClientSelector` is not reused here: it filters to active clients and
 * keys on `clients.id` rather than `record_id`.
 *
 * `roles` are the DISTINCT `role_snapshot` values actually present, so the
 * filter can only offer values that will match something (§6.3, AC-13 — role
 * means the snapshot, never the member's current role).
 *
 * `members` is the full roster for any caller who may view time. It was once
 * admin-only, on the reasoning that no endpoint a plain member may call
 * returns the roster — but `team-time` is ungated and carries
 * `tp.display_name` on every row, so the names were never private and the
 * restriction only cost a member the ability to narrow a report.
 */
export interface ReportFilterOptions {
  capabilities: TimeCapabilities;
  roles: string[];
  clients: { clientRecordId: number; clientName: string | null; isActive: boolean }[];
  categories: { id: number; displayName: string; categoryType: TimeCategoryType }[];
  members: { profileId: number; displayName: string; isActive: boolean }[];
}

/** One payment batch, for the payment-prep view's picker (design D2). */
export interface PaymentBatchSummary {
  id: number;
  periodStart: LocalDate;
  periodEnd: LocalDate;
  generatedAtUtc: string;
  weekCount: number;
  /** Summed from `payment_batch_week`; `payment_batch` stores no totals. */
  hours: number;
  costAmount: number;
}

/**
 * One week inside a payment batch, as paid and as it stands now (design D2a).
 *
 * `paidHours`/`paidCostAmount` are READ FROM `payment_batch_week`, frozen at
 * lock time — never re-aggregated from `time_entry`, because a week reopened
 * and edited after payment would then report today's numbers as though they
 * had been paid. `currentHours`/`currentCostAmount` are today's sum, reported
 * BESIDE the paid figures rather than instead of them: when the two disagree
 * the week changed after payment, and that is a fact to surface, not to
 * reconcile away.
 *
 * `paidCostAmount` and `currentCostAmount` are optional, and ABSENT — never
 * 0 — when the caller was granted no cost columns (`runPaymentPrepReport`'s
 * `includeCost`, derived from the same granted-column gate `rows` obeys).
 * Absent is what makes "no cost" distinguishable from "not allowed to know",
 * for the same reason `EntryView`'s cost keys are optional.
 */
export interface PaymentPrepWeekTotal {
  timesheetWeekId: number;
  profileId: number;
  displayName: string;
  weekStart: LocalDate;
  submissionVersionAtLock: number;
  currentSubmissionVersion: number;
  currentStatus: TimesheetWeekStatus;
  paidHours: number;
  paidCostAmount?: number;
  currentHours: number;
  currentCostAmount?: number;
  /**
   * True when this week's `submission_version` has moved past
   * `submission_version_at_lock`, or its current total no longer matches what
   * was paid. Either means it was reopened and edited after payment.
   */
  divergedSincePayment: boolean;
  /**
   * The member's CURRENT `time_profile.payment_rail` — not a snapshot. It
   * decides who the QBO bills export includes, so the screen can name the
   * batch members it would leave out for having no rail set.
   */
  paymentRail: BenefitPaymentRail | null;
}

/** One payment batch, as the QBO bills export reads it. */
export interface QboBillBatch {
  id: number;
  periodStart: LocalDate;
  periodEnd: LocalDate;
  generatedAtUtc: string;
}

/** One QBO bill: a member's LOCKED hours and amount across the batch. */
export interface QboBillMember {
  displayName: string;
  hours: number;
  amount: number;
}

// ---- Harvest migration ----

export type ImportScope = 'external_client' | 'statbid_internal' | 'poolaroo' | 'any';

export type RuleConfidence = 'high' | 'medium' | 'low';

export type ClassificationStatus = 'auto' | 'review' | 'unmapped' | 'resolved';

/** One row of the Harvest CSV, parsed but not interpreted. */
export interface HarvestRow {
  date: LocalDate;
  client: string;
  project: string;
  task: string;
  notes: string;
  hours: number;
  billable: boolean;
  firstName: string;
  lastName: string;
  roles: string;
  billableRate: number | null;
  costRate: number | null;
}

export interface ImportRule {
  id: number;
  scope: ImportScope;
  legacyProject: string;
  legacyTask: string;
  /** null means "a rule exists, but it always needs human judgment". */
  categoryCode: string | null;
  confidence: RuleConfidence;
  ruleSummary: string | null;
  isActive: boolean;
}

export interface ClassificationResult {
  status: ClassificationStatus;
  categoryCode: string | null;
  matchedRuleId: number | null;
}

/** What the setup screen needs in one shape, including whether this caller
 *  may edit — so the UI never has to infer permission from a failed write. */
export interface TimeSetupPayload {
  categories: TimeCategory[];
  entities: EntityConfigEntry[];
  canManage: boolean;
  /** Whether this caller may override an entry's derived billability (BL-04).
   *  Separate from `canManage` even though both resolve from the same admin flag
   *  today: `services/capabilities.ts` is deliberately shaped so a third
   *  permission tier is a change in that one file, and a screen reading
   *  `canManage` as a proxy for the override capability would silently break the
   *  moment those two split. */
  canOverrideBillability: boolean;
  /** The caller's own profile timezone, or null when they have no profile.
   *  Present so the entry screen can notice it disagrees with the browser's zone
   *  and offer a correction — timezone decides which local date, and therefore
   *  which Monday-to-Sunday week, an entry lands in. */
  ownTimezone: string | null;
  /**
   * The full capability set (Phase 4). `canManage` and `canOverrideBillability`
   * above predate this field and are kept exactly as they are so the screens
   * already reading them are untouched. The Reports screen needs more than
   * those two booleans: design §8 requires a view be absent from the switcher
   * when the caller may not run it, which means checking `canViewCost`,
   * `canLockPayment` and `canViewSubmissions` individually rather than
   * inferring them from `canManage` — that boolean is a coincidence of today's
   * two-tier permission model, and `services/capabilities.ts`'s own doc
   * comment warns it stops meaning "all admin capabilities" the moment a third
   * tier arrives.
   */
  capabilities: TimeCapabilities;
}

/** A client with its time-tracking billability default, for the admin screen. */
export interface EntityConfigEntry {
  clientRecordId: number;
  /** Null when the client row has no name; the screen renders a placeholder. */
  clientName: string | null;
  clientStatus: string | null;
  entityType: EntityType;
  defaultBillable: boolean;
  /** False when no time_entity_config row exists yet for this client. */
  configured: boolean;
  /**
   * True when this row was created by an entry write rather than chosen by an
   * admin (audit action `entity_config.autocreate`).
   *
   * Derived from the audit trail, not from a column: `time_entity_config` has no
   * field distinguishing the two, and adding one would need DDL. It stays true
   * after an admin reviews the value — the trail records that the row was
   * auto-created, which remains a fact — so the screen treats it as "worth a
   * look", not as an unresolved task.
   */
  autoCreated: boolean;
}

/**
 * A rate as returned to a caller.
 *
 * `costRate` and `billableRate` are optional because they are omitted from the
 * SQL SELECT entirely for a caller without `canViewCost` (spec §2.2). Absent
 * means "you may not see this", which is distinguishable from a real zero —
 * unlike the zeroing this replaced.
 */
export interface ProfileRateView {
  id: number;
  profileId: number;
  effectiveFrom: LocalDate;
  roleName: string;
  expectedWeeklyHours: number;
  costRate?: number;
  billableRate?: number;
}

/** Input shape for creating a time profile rate. */
export interface RateCreateInput {
  effectiveFrom: LocalDate;
  roleName: string;
  expectedWeeklyHours: number;
  costRate: number;
  billableRate: number;
}

/** A profile plus the rate row in effect on a given date. */
export interface ProfileWithRate {
  profile: TimeProfile;
  /** Null when the profile has no rate effective on or before that date. */
  effectiveRate: ProfileRateView | null;
}

/**
 * A user eligible to be linked to a time profile, for the new-profile
 * dropdown. Deliberately just `id`, `email` and `name` — this module has no
 * business with the rest of the user directory (module permissions, profile
 * pictures), and borrowing the admin module's richer endpoint is exactly the
 * cross-module coupling this type exists to avoid.
 */
export interface AssignableUser {
  id: number;
  email: string;
  /** Null when the user row has no name; the dropdown falls back to email. */
  name: string | null;
}

/** What the seeder inspects before writing, to confirm the target is the live database. */
export interface SeedTargetState {
  /** Newest job_execution_logs timestamp, or null if the table is empty. */
  newestJobAtMs: number | null;
  /** Count of module rows with slug 'time'. Should be exactly 1. */
  timeModuleRows: number;
}

/** The seeder guard's answer: safe to write, or the reason it is not. */
export type SeedTargetVerdict = { ok: true } | { ok: false; reason: string };

// ---- Audit trail ----

/** Audit actions this module writes. The column is VARCHAR(64), not an enum,
 *  so later phases add members here without a schema change. */
export type TimeAuditAction =
  | 'category.create'
  | 'category.update'
  | 'entity_config.update'
  | 'entity_config.autocreate'
  | 'profile.create'
  | 'profile.update'
  | 'rate.create'
  | 'rate.delete'
  | 'entry.create'
  | 'entry.update'
  | 'entry.delete'
  | 'billability.override'
  | 'billability.clear'
  | 'timer.discard'
  | 'timer.pause'
  | 'timer.resume'
  | 'timer.stop_partial'
  /** An appending timer was stopped into the entry it was bound to. Sits
   *  ALONGSIDE the `entry.update` the append performs, not instead of it: that
   *  event carries the before/after entry, this one carries the timer's own
   *  span and target, which the entry views cannot show. The same division
   *  `timer.stop_partial` already draws beside `entry.create`. */
  | 'timer.append'
  | 'week.resubmit'
  | 'week.submit'
  | 'week.force_submit'
  | 'week.lock'
  | 'week.reopen'
  // The Benefits Accrual Module's first audit writers. Technical Design §1
  // records that benefit events reuse this mechanism, and the column is
  // VARCHAR(64) rather than an enum precisely so members are added here.
  | 'benefit_policy.create'
  | 'benefit_policy.replace'
  // Profitability by Client, Phase 2: forecast snapshots, overrides and their settings.
  | 'role_forecast.snapshot'
  | 'role_forecast.rerun'
  | 'role_forecast.override'
  | 'role_forecast.override_clear'
  | 'forecast_rate.create'
  | 'hourly_contract.create'
  | 'hourly_contract.end';

export interface TimeAuditEventInput {
  actorUserId: number;
  action: TimeAuditAction;
  recordType:
    | 'time_category'
    | 'time_entity_config'
    | 'time_profile'
    | 'time_profile_rate'
    | 'time_entry'
    | 'time_timer'
    | 'timesheet_week'
    | 'benefit_policy_version'
    | 'website_role_forecast'
    | 'forecast_rate_version'
    | 'website_hourly_contract';
  recordId: number;
  /** State before the change. Null for a create. */
  priorValue: Record<string, unknown> | null;
  /** State after the change. Null for a delete. */
  newValue: Record<string, unknown> | null;
  reason: string | null;
}

// ---------------------------------------------------------------------------
// Phase 2 — entry, timer, billability
// ---------------------------------------------------------------------------

/**
 * A week's submission status.
 *
 * `'open'` has NO `timesheet_week` row — it is the absence of one, and the
 * stored ENUM has only the other three values. Every query producing this must
 * LEFT JOIN and coalesce. This is the single most error-prone point in the
 * design (parent spec §5.1).
 */
export type TimesheetWeekStatus = 'open' | 'submitted' | 'resubmission_required' | 'payment_locked';

/** A week's identity and status together. `id` is null exactly when `status` is
 *  `'open'`, because an open week has no row to have an id. */
export interface WeekStatusRow {
  id: number | null;
  status: TimesheetWeekStatus;
}

export interface EntryCreateInput {
  localWorkDate: LocalDate;
  clientRecordId: number;
  categoryId: number;
  minutes: number;
  note: string | null;
}

/** Every field an entry's owner or an admin may change. Absent keys are left
 *  alone. Snapshot columns, `entryMethod` and the override columns are absent
 *  by design — snapshots re-resolve only as a consequence of a date change,
 *  and the override has its own endpoint. */
export interface EntryUpdateInput {
  localWorkDate?: LocalDate;
  clientRecordId?: number;
  categoryId?: number;
  minutes?: number;
  note?: string | null;
}

/**
 * One entry as the API returns it.
 *
 * The five cost keys are OPTIONAL because their presence reflects whether the
 * columns were selected at all, not whether they were blanked afterwards —
 * the same contract `ProfileRateView` uses. A caller without `canViewCost`
 * receives an object with no cost key on it, including for their own entries
 * (Requirements §4.2 restricts cost from all team members).
 */
export interface EntryView {
  id: number;
  profileId: number;
  profileDisplayName: string;
  localWorkDate: LocalDate;
  clientRecordId: number;
  clientName: string | null;
  categoryId: number;
  categoryDisplayName: string;
  categoryType: TimeCategoryType;
  minutes: number;
  note: string | null;
  entryMethod: EntryMethod;
  roleSnapshot: string;
  derivedBillable: boolean;
  effectiveBillable: boolean;
  /** True when an admin has overridden billability on this entry. Derived from
   *  `billability_override_at IS NOT NULL`, so it is available without the
   *  cost-gated reason text. */
  isOverridden: boolean;
  weekStatus: TimesheetWeekStatus;
  /** (own OR canEditOthersTime) AND the week is not payment-locked. */
  canEdit: boolean;
  /** TE-10, derived at read time: this single entry is over 16 hours. */
  isLongEntry: boolean;
  costRateSnapshot?: number;
  billableRateSnapshot?: number;
  laborCost?: number;
  billableAmount?: number;
  billabilityOverrideReason?: string | null;
}

/**
 * One member's day.
 *
 * This is the shape of the `GET /entries?date=` response only. It is not the
 * screen-wide aggregate payload that was considered and cut — the timer and
 * recent combinations keep their own endpoints.
 */
export interface DayEntriesView {
  profileId: number;
  localWorkDate: LocalDate;
  entries: EntryView[];
  totalMinutes: number;
  /** TE-09/TE-10 derived at read time: the day's total is over 24 hours. Only
   *  reachable via a timer stop, which saves and flags where a manual entry is
   *  rejected. */
  exceedsDailyCap: boolean;
  /**
   * The status of the week this day falls in, so the Daily Log can say whether
   * the week still needs submitting without fetching the whole `WeekView` for
   * one word.
   *
   * Present at the DAY level as well as on each `EntryView` because an empty day
   * has no entry to carry it, and "you have not submitted this week" is most
   * worth saying on a day with nothing logged. `'open'` here means the same
   * thing it means everywhere else in this module: no `timesheet_week` row
   * exists yet, not a stored ENUM value.
   */
  weekStatus: TimesheetWeekStatus;
}

/** A client-and-category pair the member used recently (TE-07). Derived per
 *  request from the last 30 days; nothing is stored. */
export interface RecentCombo {
  clientRecordId: number;
  clientName: string | null;
  categoryId: number;
  categoryDisplayName: string;
  useCount: number;
}

export interface TimerView {
  profileId: number;
  clientRecordId: number;
  clientName: string | null;
  categoryId: number;
  categoryDisplayName: string;
  note: string | null;
  /** ISO 8601 with an explicit `Z`, built by `DATE_FORMAT` in SQL rather than
   *  by the driver — see the DATETIME hazard in the plan's constraints. */
  startedAtUtc: string;
  /** The instant the member paused, same explicit-Z form as `startedAtUtc`, or
   *  null while the timer is running. A paused timer freezes at
   *  `pausedAtUtc - startedAtUtc` and stops into that span rather than into the
   *  wall-clock one, so paused minutes are never recorded. */
  pausedAtUtc: string | null;
  elapsedMinutes: number;
  /**
   * The entry this timer TOPS UP, or null for an ordinary timer.
   *
   * Server state, not a client convenience: it lives in
   * `time_timer.target_entry_id` so the binding survives reload, navigation
   * and a later login exactly as `startedAtUtc` does. The column's FK is
   * `ON DELETE SET NULL`, so an entry deleted mid-run turns this back to null
   * and the timer degrades into an ordinary one rather than being orphaned.
   */
  targetEntryId: number | null;
}

export interface TimerStartInput {
  clientRecordId: number;
  categoryId: number;
  note: string | null;
  /**
   * Start an APPENDING timer bound to this entry.
   *
   * When set, the server takes the client, the category and the note from the
   * ENTRY and ignores the three fields above — the appended span belongs to
   * that entry, so they are not separately choosable. They stay required here
   * because an ordinary start still needs them and making them conditional
   * would buy nothing but a wider type.
   */
  targetEntryId?: number | null;
}

/** Both fields absent is the normal stop. `confirm` accepts a span over 24
 *  hours as-is; `correctedMinutes` replaces the elapsed span entirely. */
export interface TimerStopInput {
  confirm?: boolean;
  correctedMinutes?: number;
}

export type TimerStopVerdict =
  /** Under the confirmation threshold — proceed. */
  | 'split'
  /** Over the threshold, and the member confirmed. Proceed with the split. */
  | 'confirmed'
  /** The member supplied a duration. One entry on the start's local date. */
  | 'corrected'
  /** Over the threshold with no confirmation. Ask. */
  | 'needsConfirm'
  /** Over MAX_TIMER_MINUTES — the span cannot be split, so confirm is refused
   *  and only correct or discard remain. */
  | 'tooLong';

export interface TimerStopDecision {
  verdict: TimerStopVerdict;
  /** Set only for `'corrected'`. */
  minutes: number | null;
  /** False above MAX_TIMER_MINUTES, so the UI knows not to offer confirm. */
  canConfirm: boolean;
}

/** A midnight-split segment that could not be written because its week is
 *  payment-locked. Reported to the caller AND recorded in a
 *  `timer.stop_partial` audit event, so the hours are not lost with the
 *  response. */
export interface SkippedSegment {
  localDate: LocalDate;
  minutes: number;
  reason: string;
}

export interface TimerStopResult {
  entries: EntryView[];
  skipped: SkippedSegment[];
  /**
   * The entry an appending stop GREW, or null when the stop wrote new entries
   * the ordinary way.
   *
   * Distinguishes the two outcomes for a caller that cannot tell them apart
   * from `entries` alone: an append returns the updated entry there too, and a
   * one-day ordinary stop returns exactly one entry as well. It also reports
   * the DEGRADED case honestly — a timer started against an entry that was
   * since deleted, or whose week locked, stops into a new entry and answers
   * null here, so the client can say what actually happened instead of
   * claiming an append that did not occur.
   */
  appendedToEntryId: number | null;
}

export interface BillabilityOverrideInput {
  effectiveBillable: boolean;
  reason: string;
}

export interface BillabilityClearInput {
  reason: string;
}

/** Everything `planEntry` needs, all of it already read. `clientRecordId` is
 *  the COERCED entity — `resolveEntityForCategory` runs before the entity
 *  config is read, because which config row to read depends on it. */
export interface EntryPlanInput {
  entryMethod: EntryMethod;
  localWorkDate: LocalDate;
  clientRecordId: number;
  categoryId: number;
  categoryType: TimeCategoryType;
  categoryIsSelectable: boolean;
  entityDefaultBillable: boolean;
  rates: TimeProfileRate[];
  /** Total minutes already on this local date for this member, EXCLUDING the
   *  entry being edited when this is an update. */
  existingMinutes: number;
  minutes: number;
}

export interface EntryPlan {
  clientRecordId: number;
  minutes: number;
  roleSnapshot: string;
  costRateSnapshot: number;
  billableRateSnapshot: number;
  derivedBillable: boolean;
  effectiveBillable: boolean;
  /** True only for a timer entry that breached the cap and was saved anyway.
   *  A manual breach throws instead of reaching here. */
  exceedsDailyCap: boolean;
  totalMinutesForDate: number;
}

// ---------------------------------------------------------------------------
// Phase 3 — weekly workflow (submission, resubmission, payment lock)
// ---------------------------------------------------------------------------

/** Derived-at-read-time review flags for one week (TE-10). None of these are
 *  stored; they are recomputed from the week's entries on every read so a
 *  rate or expected-hours change is reflected immediately rather than going
 *  stale against a cached flag. */
export interface WeekExceptionFlags {
  /** Any single entry in the week exceeds `LONG_ENTRY_MINUTES`. */
  hasLongEntry: boolean;
  /** The week's total exceeds `HIGH_WEEK_MULTIPLIER` of expected hours. */
  isHighWeek: boolean;
  /** Any single calendar date's total exceeds the 24-hour cap. */
  hasOverCapDay: boolean;
}

/** One day inside a `WeekView`. */
export interface WeekDayGroup {
  localDate: LocalDate;
  entries: EntryView[];
  totalMinutes: number;
}

/**
 * One in-progress entry form on the Weekly Review screen — either the add form
 * a day row opens, or the edit form an existing entry opens.
 *
 * `hours` and `minutes` are strings, not numbers, because they are raw text
 * inputs: an empty field is a legitimate intermediate state while someone is
 * typing, and a number type has no way to represent it other than as 0, which
 * would silently submit a duration nobody entered.
 *
 * `error` is per-form rather than per-screen. The Weekly Review can have an add
 * form open on several days at once, and a validation failure on Tuesday must
 * not blank Thursday's form or push a message to the top of the page where it
 * reads as though the whole week failed.
 */
export interface WeeklyEntryDraft {
  clientRecordId: number | null;
  categoryId: number | null;
  hours: string;
  minutes: string;
  note: string;
  error: string | null;
}

/**
 * A totals bucket keyed by client, for the "where did the hours go" summary
 * on the review-and-submit screen. Keyed by `clientRecordId` rather than
 * folded into a flat list because the screen groups rows under a client
 * heading, and null (an entry's client resolved to no live client record)
 * is a real bucket the screen must still render rather than lose entries into.
 */
export interface WeekClientTotal {
  clientRecordId: number | null;
  clientName: string | null;
  totalMinutes: number;
}

/**
 * A totals bucket keyed by category, for the same summary. Kept separate
 * from `WeekClientTotal` rather than combined into one client-and-category
 * cross table because the two groupings answer different questions ("which
 * clients" vs "which kind of work") and the screen renders them as two
 * independent lists, not a matrix.
 */
export interface WeekCategoryTotal {
  categoryId: number;
  categoryDisplayName: string;
  totalMinutes: number;
}

/** The review-and-submit payload for one member's one week. */
export interface WeekView {
  profileId: number;
  weekStart: LocalDate;
  weekEnd: LocalDate;
  status: TimesheetWeekStatus;
  /** Null exactly when `status` is `'open'` — no `timesheet_week` row exists
   *  yet, so there is no version to report. */
  submissionVersion: number | null;
  /** ISO 8601 with an explicit `Z`. Null exactly when `status` is `'open'`. */
  submittedAtUtc: string | null;
  days: WeekDayGroup[];
  totalMinutes: number;
  exceptions: WeekExceptionFlags;
  /**
   * True when this week starts before the profile's `tracking_start_date` —
   * imported Harvest history, shown with its hours but never counted as an
   * outstanding submission, because TS-12 and HM-08 forbid imported history
   * generating submission tasks.
   *
   * Derived rather than stored: TS-02 permits only the four
   * `TimesheetWeekStatus` values, and a fifth ("historical") would break
   * that closed set. Keeping it a separate boolean lets a week be both
   * `'open'` and historical without inventing a status that isn't one.
   */
  isHistorical: boolean;
  /** True when this profile has a timer running right now, regardless of
   *  which week it will land in once stopped. */
  timerRunning: boolean;
  byClient: WeekClientTotal[];
  byCategory: WeekCategoryTotal[];
}

/** One row of the submission dashboard: one profile's one outstanding week. */
export interface WeekOutstandingRow {
  profileId: number;
  displayName: string;
  weekStart: LocalDate;
  status: TimesheetWeekStatus;
  submissionVersion: number | null;
  totalMinutes: number;
  exceptions: WeekExceptionFlags;
  isHistorical: boolean;
  isPaidHourly: boolean;
  /**
   * The week's labor cost, or null when the caller may not see cost.
   *
   * TS-08 asks for payment-ready amounts on this surface, not only in the Phase 4
   * payment-prep export: §5.5 makes that export the OUTPUT of locking, so an
   * amount visible only there would mean approving a lock before seeing what it
   * is worth. Null rather than 0 when withheld — 0 is a real amount, and a
   * dashboard cannot distinguish "free week" from "not allowed to know".
   *
   * Computed from `time_entry.cost_rate_snapshot`, never a current profile rate
   * (AC-13): promoting someone must not retroactively restate what an earlier
   * week cost.
   */
  laborCost: number | null;

  /** When the week was last submitted, null while it has never been.
   *  `SUBMISSION_COLUMNS` in `capabilities.ts` lists this among what an
   *  authorised export carries, so the dashboard should have it too. */
  submittedAtUtc: string | null;

  /**
   * The `timesheet_week` row's id, or null when the week has no row.
   *
   * Null is the common case and is not an error: `'open'` IS the absence of a
   * row, so an unsubmitted week has no id to carry. Actions keyed on the row —
   * `POST /weeks/:id/reopen` — are therefore only ever available for a week that
   * has one, which is exactly the set of weeks those actions apply to.
   *
   * Every other identifier on this type is `(profileId, weekStart)`, because that
   * is what identifies a week whether or not a row exists. This field is the one
   * place the row's own surrogate key surfaces, and it exists because the reopen
   * endpoint is keyed on it.
   */
  timesheetWeekId: number | null;

  /**
   * Whether this week already appears in `payment_batch_week` — i.e. it was
   * locked in a payment batch at some point in the past, whether or not it is
   * locked right now.
   *
   * This exists because reopening a week sets its status back to `'submitted'`
   * (`reopenWeek`, `weekWrites.ts`) — which is exactly the status
   * `createPaymentBatch` qualifies weeks on. `payment_batch_week`'s primary key
   * is `(batch_id, timesheet_week_id)`, not `timesheet_week_id` alone, so a
   * second batch over the same period inserts a SECOND row for the same week
   * with no conflict and no error: the week is paid twice with nothing to stop
   * it or announce it. This field is the only signal on this surface that a
   * week has been paid before — reopening it does not clear it, cannot clear
   * it (no DDL, no write path touches `payment_batch_week` after it is
   * written), and the dashboard and the batch preview both use it to warn an
   * admin before they lock the same week into a second batch, rather than
   * silently excluding it (the server would still lock it either way, so
   * hiding it here would just make the preview lie about what confirming
   * does).
   */
  previouslyLockedInBatch: boolean;
}

/** Input to run a payment-lock batch over a pay period. */
export interface PaymentBatchInput {
  periodStart: LocalDate;
  periodEnd: LocalDate;
}

/**
 * Input to reopen a payment-locked week.
 *
 * Reopening returns the week to `submitted`, NOT to `resubmission_required`
 * (parent spec §5.5). The difference is load-bearing: §5.5 excludes
 * resubmission-required weeks from payment preparation, so landing there would
 * quietly drop the week out of the next batch — the opposite of what an admin
 * reopening it for correction intends. The batch's own
 * `submission_version_at_lock` is left frozen, so what was actually paid stays
 * answerable after the reopen.
 */
export interface WeekReopenInput {
  reason: string;
}

/**
 * Input to force-submit a profile's week (admin override).
 *
 * Unlike `submitWeek`, which resolves the profile from the caller's own
 * session, force-submit acts on someone ELSE's profile — so the profile is
 * named explicitly here rather than implied. `reason` is mandatory for the
 * same audit-trail reasoning as `WeekReopenInput.reason`: this is a decision,
 * not a click, and the trail should say why an admin closed out a week the
 * member themselves never submitted.
 */
export interface ForceSubmitWeekInput {
  profileId: number;
  reason: string;
}

// ---- Google Calendar import ----

/** One importable calendar event, as the sidebar receives it.
 *
 *  `suggestedClientRecordId` / `suggestedCategoryId` come from the caller's own
 *  most recent entry carrying this exact title (design D3) and are null the
 *  first time a title is seen. `alreadyLogged` is true when an entry already
 *  exists on this local date with this title — marked, never hidden (I4). */
export interface CalendarEventView {
  eventId: string;
  title: string;
  /** RFC 3339 instants, straight from Google. Real UTC instants. */
  startUtc: string;
  endUtc: string;
  minutes: number;
  suggestedClientRecordId: number | null;
  suggestedCategoryId: number | null;
  alreadyLogged: boolean;
}

/** Whether this session holds a usable calendar grant. Never carries a token. */
export interface CalendarStatus {
  connected: boolean;
  /** ISO instant the access token expires, when known. */
  expiresAtUtc: string | null;
}

/** One profile-week that should receive a submission reminder (#834). */
export interface SubmissionReminderCandidate {
  profileId: number;
  userId: number;
  displayName: string;
  email: string;
  slackId: string | null;
  timezone: string;
  weekStart: LocalDate;
  status: 'open' | 'resubmission_required';
  totalMinutes: number;
}

/** Time-module admin who receives Sunday escalation digests (#834). */
export interface TimeSubmissionEscalationAdmin {
  userId: number;
  name: string;
  email: string;
  slackId: string | null;
}

/**
 * Which way a table column is currently sorted on screen.
 *
 * `null` is a real, reachable state, not an absence: the third click on a
 * header returns the table to the order the server sent, which for several
 * reports is a deliberate ordering (submission weeks newest-first, the
 * client-labour roll-up by hours) that no ascending or descending sort on a
 * single column reproduces.
 */
export type SortDirection = 'asc' | 'desc';

/** The sort a table is displaying. `key` is null exactly when `direction` is. */
export interface TableSortState {
  key: string | null;
  direction: SortDirection | null;
}

// Moved from apps/server/src/modules/time/services/calendarAuth.ts, apps/server/src/modules/time/services/calendarDefaults.ts, apps/server/src/modules/time/services/calendarRules.ts, apps/server/src/modules/time/services/categories.ts, apps/server/src/modules/time/services/clientForecastReport.ts, apps/server/src/modules/time/services/entryReads.ts, apps/server/src/modules/time/services/entryRules.ts, apps/server/src/modules/time/services/entryWrites.ts, apps/server/src/modules/time/services/forecastProration.ts, apps/server/src/modules/time/services/timerPause.ts, apps/server/src/modules/time/services/validation.ts, apps/server/src/modules/time/services/weekTouchRules.ts, apps/server/src/modules/time/services/writeErrors.ts

export interface CalendarTokens {
  accessToken: string;
  refreshToken?: string;
  expiryDate?: number;
}

export interface TitleDefault {
  clientRecordId: number;
  categoryId: number;
  alreadyLoggedToday: boolean;
}

/** The subset of Google's Calendar `Event` this feature reads. Declared here
 *  rather than importing googleapis' type so this file pulls in nothing. */
export interface RawCalendarEvent {
  id?: string | null;
  summary?: string | null;
  status?: string | null;
  start?: { dateTime?: string | null; date?: string | null } | null;
  end?: { dateTime?: string | null; date?: string | null } | null;
  attendees?: Array<{ self?: boolean | null; responseStatus?: string | null }> | null;
}

export interface CalendarDraft {
  eventId: string;
  title: string;
  startUtc: string;
  endUtc: string;
  minutes: number;
}

/**
 * The complete `time_category` seed: 15 system modules, 5 paid-leave types,
 * and one migration-only category.
 *
 * `code` is the stable identifier. It is what the Harvest mapping rules point
 * at (`apps/server/scripts/harvest-rules-seed.json`) and what any future
 * migration or export will join on, so a code must never be renamed once it
 * has been seeded — change `displayName` instead.
 *
 * Modules come from requirements §3.1, leave types from §3.2. `training` and
 * `process_improvement` were added later (Setup page request, 2026-08-27) —
 * see `apps/server/scripts/ph5-reclassify-training-process-improvement.ts`
 * for the corrective backfill onto Harvest-imported history that predates them.
 */
export type TimeCategorySeed = Omit<TimeCategory, 'id'>;

export interface ClientHoursRow {
  clientRecordId: number;
  clientName: string;
  /** 'external' | 'internal' | 'lab' from `clients.entity_type`. */
  entityType: string | null;
  totalMinutes: number;
  specialistMinutes: number;
  laborCost: number;
}

export interface ComposeInput {
  from: LocalDate;
  to: LocalDate;
  hoursByClient: ClientHoursRow[];
  forecastByClient: Map<number, {
    amountByMonth: Record<string, number>; oldestRecordedAt: string;
  }>;
  /** Name and entity type for clients that have a forecast but no hours, and
   *  so do not appear in `hoursByClient`. */
  clientMeta: Map<number, { clientName: string; entityType: string | null }>;
}

/**
 * Exported for `weekReads.ts`, which needs the exact same shape to compute
 * `canEdit` for the entries inside a week view via `canEditRow` below.
 */
export interface ViewOptions {
  includeCost: boolean;
  canEditOthers: boolean;
  /** The caller's own profile id, for the ownership half of `canEdit`. */
  ownProfileId: number;
}

/**
 * What a stop should do with the entry an appending timer was bound to.
 *
 * Pure, so the degradation rules are testable without a database — they are
 * the part of this feature most likely to be got wrong, because every one of
 * them fires only when something has changed UNDER a running timer.
 *
 * `targetWeekStatus` is null when the entry is no longer there. That is a real
 * case rather than a defensive one: `fk_tt_target_entry` is ON DELETE SET
 * NULL, so deleting the entry mid-run nulls the column — but a stop that read
 * the timer row before the delete committed can still arrive holding an id
 * whose entry has since gone.
 *
 * Every verdict other than `'append'` means "write a new entry the ordinary
 * way". NONE of them mean "fail": the member tracked that time, and refusing
 * the stop would make them choose between losing it and retyping it.
 */
export type TimerAppendVerdict =
  /** No target — an ordinary timer, and the overwhelmingly common case. */
  | 'noTarget'
  /** Add the span to the target entry. */
  | 'append'
  /** The target entry no longer exists. Fall back to a new entry. */
  | 'targetGone'
  /** The target's week is locked for payment, so it cannot be grown. Fall back
   *  to a new entry — which, for a span worked on a DIFFERENT day, lands in an
   *  unlocked week and is written normally. */
  | 'targetLocked';

/**
 * One entry's worth of input, before any resolution.
 *
 * `clientRecordId` is what the CALLER asked for — a leave category may move it
 * (see `resolveEntityForCategory`). `excludeEntryId` is set only by an update,
 * so the entry being edited is not counted twice against the daily cap.
 *
 * `startedAtUtc`/`endedAtUtc` are MySQL DATETIME strings ('YYYY-MM-DD HH:MM:SS')
 * already in UTC, set only by the timer path.
 */
export interface EntryWriteParams {
  entryMethod: EntryMethod;
  localWorkDate: LocalDate;
  clientRecordId: number;
  categoryId: number;
  minutes: number;
  note: string | null;
  startedAtUtc?: string | null;
  endedAtUtc?: string | null;
  excludeEntryId?: number;
}

export interface MonthSpan {
  /** First of the month, 'YYYY-MM-01' — the key of `time_client_forecast.forecast_month`. */
  month: string;
  daysInRange: number;
  daysInMonth: number;
}

/** What a pause or resume request should do about a timer's current state. */
export type TimerPauseVerdict =
  /** Apply the change. */
  | 'ok'
  /** Pause was asked for, but the timer is already paused (409). */
  | 'alreadyPaused'
  /** Resume was asked for, but the timer is running (409). */
  | 'notPaused';

export interface DailyCapResult {
  withinCap: boolean;
  totalMinutes: number;
  /** How far past 24 hours the day would land. Zero when within the cap. */
  overageMinutes: number;
}

/** What `touchWeek` should do about a week in a given status. */
export type WeekTouchVerdict =
  /** Leave the week alone. */
  | 'none'
  /** Move it to `resubmission_required` and audit the transition (TS-06). */
  | 'flip'
  /** Refuse the write entirely (TS-10). */
  | 'reject';

/** What `forceSubmitWeek` should do about a week in a given status. */
export type ForceSubmitVerdict =
  /** Write it to `submitted`, same as a normal first-time submission. */
  | 'ok'
  /** Already submitted — nothing to force. */
  | 'alreadySubmitted'
  /** Locked for payment — must be reopened before it can be touched at all. */
  | 'paymentLocked';

export interface WriteErrorResponse {
  status: number;
  error: string;
}
