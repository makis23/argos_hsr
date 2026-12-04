// packages/types/src/feed-data-tool/json-column.ts

/**
 * A MySQL `json` column, typed as it actually arrives from mysql2.
 *
 * mysql2 decodes `json` columns itself, so such a column reaches the
 * application as an already-parsed value — not as a string. Typing one
 * `string | null` is therefore a lie that compiles cleanly and fails at
 * runtime: `JSON.parse(row.col)` becomes `JSON.parse("[object Object]")`,
 * which throws `SyntaxError`. Where that throw is caught and mapped to a
 * "not configured" branch, the feature reports a configuration problem that
 * does not exist.
 *
 * The `string` arm is deliberate rather than defensive noise. Values really
 * can arrive as strings — a column that predates its migration to `json`, or
 * a projection that casts to CHAR — and keeping both arms is what makes the
 * compiler reject a bare `JSON.parse(...)` and push callers through a parse
 * helper that handles both shapes.
 *
 * Narrow with `typeof value === 'string'`, or use the column's parse helper.
 */
export type JsonColumn<T> = T | string | null;
