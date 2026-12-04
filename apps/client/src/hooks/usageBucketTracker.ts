// apps/client/src/hooks/usageBucketTracker.ts
//
// The active/idle rule, with no DOM in it.
//
// This is what makes the usage numbers mean anything: the column it replaces
// recorded the clock time between opening a page and closing it, which is why
// a single stored row once read 16 days. Here, time only counts as active when
// the person was actually there.
//
// Kept free of browser globals so it can be exercised against a scripted
// timeline rather than a real tab.

import {
  USAGE_BUCKET_SECONDS,
  USAGE_IDLE_AFTER_SECONDS,
  type UsageIntervalInput,
} from '@argos/types';

export interface PageState {
  /** `document.visibilityState === 'visible'`. */
  visible: boolean;
  /** `document.hasFocus()`. */
  focused: boolean;
  /** Epoch ms of the most recent input event, or null if there has been none. */
  lastInputAt: number | null;
}

export type BucketVerdict = 'active' | 'idle';

/**
 * Whether the bucket ending at `now` counts as active.
 *
 * The spec states the rule twice, once as "produced an input event during the
 * bucket" and once as "idle after 60 seconds with no input". Taken literally
 * the first would mark someone reading a long report idle every other bucket,
 * so the grace period is the operative rule: input inside the last
 * USAGE_IDLE_AFTER_SECONDS keeps the bucket active, and a hidden or unfocused
 * tab is idle regardless.
 */
export function classifyBucket(now: number, state: PageState): BucketVerdict {
  if (!state.visible || !state.focused) return 'idle';
  if (state.lastInputAt === null) return 'idle';
  if (now - state.lastInputAt > USAGE_IDLE_AFTER_SECONDS * 1000) return 'idle';
  return 'active';
}

/**
 * Accumulates buckets for one page view and hands back whole intervals to send.
 *
 * One tracker lives for as long as a person is on one route. It is drained
 * every couple of minutes, on a tab hide, and when the page goes away.
 */
export class UsageBucketTracker {
  private readonly featureSlug: string;

  private readonly path: string;

  /** Start of the stretch not yet drained. */
  private windowStart: number;

  private activeSecs = 0;

  private idleSecs = 0;

  /** End of the last counted bucket, so a drain reports a real span. */
  private lastTickAt: number;

  constructor(featureSlug: string, path: string, startedAt: number) {
    this.featureSlug = featureSlug;
    this.path = path;
    this.windowStart = startedAt;
    this.lastTickAt = startedAt;
  }

  /**
   * Count one bucket.
   *
   * `elapsedSeconds` is derived from the clock rather than assumed, because a
   * background tab is throttled and a sleeping machine stops timers entirely.
   * It is capped at one bucket so a resumed laptop cannot donate hours of
   * credit to whichever bucket happened to be open.
   */
  tick(now: number, state: PageState): void {
    const elapsedSeconds = Math.min(
      Math.max((now - this.lastTickAt) / 1000, 0),
      USAGE_BUCKET_SECONDS,
    );
    this.lastTickAt = now;
    if (elapsedSeconds <= 0) return;

    if (classifyBucket(now, state) === 'active') this.activeSecs += elapsedSeconds;
    else this.idleSecs += elapsedSeconds;
  }

  /** True when there is something worth sending. */
  hasPending(): boolean {
    return Math.round(this.activeSecs) > 0 || Math.round(this.idleSecs) > 0;
  }

  /**
   * Take everything counted so far and start a fresh window.
   *
   * Returns null when nothing has accumulated, so a flush on an untouched page
   * sends no request at all.
   */
  drain(now: number): UsageIntervalInput | null {
    // A drain can arrive between ticks; count the part-bucket since the last one.
    this.tickWithoutState(now);

    const activeSecs = Math.round(this.activeSecs);
    const idleSecs = Math.round(this.idleSecs);
    const startedAt = this.windowStart;
    const endedAt = Math.max(now, startedAt + 1000);

    this.windowStart = now;
    this.activeSecs = 0;
    this.idleSecs = 0;

    if (activeSecs === 0 && idleSecs === 0) return null;

    return {
      featureSlug: this.featureSlug,
      path: this.path,
      startedAt: new Date(startedAt).toISOString(),
      endedAt: new Date(endedAt).toISOString(),
      activeSecs,
      idleSecs,
    };
  }

  /**
   * Advance the clock without judging the gap.
   *
   * Used only by drain: the leftover between the last tick and the flush is
   * credited to idle, never to active, so a flush can never manufacture active
   * time that no bucket ever observed.
   */
  private tickWithoutState(now: number): void {
    const elapsedSeconds = Math.min(
      Math.max((now - this.lastTickAt) / 1000, 0),
      USAGE_BUCKET_SECONDS,
    );
    this.lastTickAt = now;
    if (elapsedSeconds > 0) this.idleSecs += elapsedSeconds;
  }
}
