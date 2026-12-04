// apps/client/src/hooks/useActivityTracking.ts
//
// Records how long each page is actually used.
//
// Replaces the previous implementation, which timed the gap between mounting
// and unmounting and called that "time spent". That measured an open browser
// tab: 2,405 of the stored rows exceeded an hour and the largest was 16 days.
// Here the page is sampled every bucket and only counted when the tab is
// visible, focused, and recently touched.
//
// The rule itself lives in usageBucketTracker.ts, free of browser globals.

import { useEffect } from 'react';
import { USAGE_BUCKET_SECONDS, type UsageIntervalInput } from '@argos/types';
import env from '@/config/env';
import { UsageBucketTracker, type PageState } from './usageBucketTracker';

/** How often accumulated buckets are sent. A crash loses at most this much. */
const FLUSH_INTERVAL_MS = 2 * 60 * 1000;

/** Input events that count as the person being present. */
const INPUT_EVENTS = ['pointerdown', 'keydown', 'scroll', 'wheel', 'pointermove'] as const;

/**
 * Listened for on the capture phase, which `scroll` requires.
 *
 * The app scrolls inside `<main className="overflow-auto">` rather than the
 * window, and a scroll event does not bubble. A listener on the window only
 * sees it on the way down, so without this the most common way of reading a
 * page registers as no input at all and the page is judged idle.
 */
const INPUT_LISTENER_OPTIONS: AddEventListenerOptions = { passive: true, capture: true };

/** Pointer moves fire constantly; one recorded move per bucket is plenty. */
const INPUT_THROTTLE_MS = 1000;

/**
 * Intervals that could not be delivered, retried on the next flush.
 *
 * Module-level so a page that unmounts mid-failure hands its rows to the next
 * page rather than dropping them. Bounded, because an unreachable server must
 * not grow this without limit.
 */
const MAX_RETRY_QUEUE = 120;
let retryQueue: UsageIntervalInput[] = [];

function trackUrl(): string {
  return `${env.API_URL}/api/usage/track`;
}

/**
 * Send with `fetch`, keeping anything that did not make it.
 *
 * Failure is silent by design: usage tracking must never surface an error to
 * someone trying to do their job.
 */
async function sendIntervals(intervals: UsageIntervalInput[]): Promise<void> {
  if (intervals.length === 0) return;
  try {
    const response = await fetch(trackUrl(), {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      credentials: 'include',
      body: JSON.stringify({ intervals }),
    });
    if (!response.ok) throw new Error(`usage ingest returned ${response.status}`);
  } catch {
    retryQueue = [...retryQueue, ...intervals].slice(-MAX_RETRY_QUEUE);
  }
}

/**
 * Send during page teardown.
 *
 * `sendBeacon` is the only transport the browser guarantees to finish once the
 * page is going away; a fetch started here is routinely cancelled.
 */
function beaconIntervals(intervals: UsageIntervalInput[]): void {
  if (intervals.length === 0) return;
  const body = JSON.stringify({ intervals });
  if (typeof navigator !== 'undefined' && typeof navigator.sendBeacon === 'function') {
    const blob = new Blob([body], { type: 'application/json' });
    if (navigator.sendBeacon(trackUrl(), blob)) return;
  }
  // No beacon available, or the browser refused it. Hold the rows for the
  // next page rather than losing them.
  retryQueue = [...retryQueue, ...intervals].slice(-MAX_RETRY_QUEUE);
}

function takeRetryQueue(): UsageIntervalInput[] {
  const pending = retryQueue;
  retryQueue = [];
  return pending;
}

/**
 * Track use of one feature for as long as the component is mounted.
 *
 * `featureSlug` must be an explicit slug that matches a row in the `feature`
 * table. An unrecognised slug is still recorded and shows up on the usage
 * screens as an unmapped route, so a wrong one is visible rather than silent.
 */
export function useActivityTracking(featureSlug: string): void {
  useEffect(() => {
    if (!featureSlug) return undefined;

    const path = typeof window !== 'undefined' ? window.location.pathname : '';
    const tracker = new UsageBucketTracker(featureSlug, path, Date.now());

    // Treated as present on arrival: navigating here was itself an action, and
    // without it the first bucket of every page would always read idle.
    let lastInputAt: number | null = Date.now();
    let lastInputRecordedAt = 0;

    const readState = (): PageState => ({
      visible: typeof document === 'undefined' || document.visibilityState === 'visible',
      focused: typeof document === 'undefined' || document.hasFocus(),
      lastInputAt,
    });

    const noteInput = (): void => {
      const now = Date.now();
      if (now - lastInputRecordedAt < INPUT_THROTTLE_MS) return;
      lastInputRecordedAt = now;
      lastInputAt = now;
    };

    const flush = (): void => {
      const drained = tracker.drain(Date.now());
      const batch = [...takeRetryQueue(), ...(drained ? [drained] : [])];
      void sendIntervals(batch);
    };

    const flushWithBeacon = (): void => {
      const drained = tracker.drain(Date.now());
      const batch = [...takeRetryQueue(), ...(drained ? [drained] : [])];
      beaconIntervals(batch);
    };

    const onVisibilityChange = (): void => {
      // Hiding a tab is the last reliable moment on mobile, where pagehide
      // often never fires.
      if (document.visibilityState === 'hidden') flushWithBeacon();
    };

    for (const eventName of INPUT_EVENTS) {
      window.addEventListener(eventName, noteInput, INPUT_LISTENER_OPTIONS);
    }
    document.addEventListener('visibilitychange', onVisibilityChange);
    window.addEventListener('pagehide', flushWithBeacon);

    const tickTimer = window.setInterval(() => {
      tracker.tick(Date.now(), readState());
    }, USAGE_BUCKET_SECONDS * 1000);

    const flushTimer = window.setInterval(flush, FLUSH_INTERVAL_MS);

    return () => {
      window.clearInterval(tickTimer);
      window.clearInterval(flushTimer);
      for (const eventName of INPUT_EVENTS) {
        // The capture flag has to match the one used to add, or the listener
        // survives the unmount and every navigation leaks another one.
        window.removeEventListener(eventName, noteInput, { capture: true });
      }
      document.removeEventListener('visibilitychange', onVisibilityChange);
      window.removeEventListener('pagehide', flushWithBeacon);

      // Navigating within the app is an ordinary unmount, so a normal request
      // is both allowed and more reliable than a beacon here.
      tracker.tick(Date.now(), readState());
      flush();
    };
  }, [featureSlug]);
}

export default useActivityTracking;
