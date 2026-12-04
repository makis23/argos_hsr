// packages/types/src/time/daily/index.ts

// Moved from apps/client/src/modules/time/daily/EntryForm.tsx

/** What the calendar panel hands over when an event is clicked. Null fields
 *  mean "no suggestion" — the member picks, exactly as they would for a
 *  hand-typed entry. */
export interface EntryFormPrefill {
  clientRecordId: number | null;
  categoryId: number | null;
  minutes: number;
  note: string;
}
