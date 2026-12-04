export function decodeRollback(rollback: string): { startDate: string; endDate: string } {
  const now = new Date();
  const yesterday = new Date(now);
  yesterday.setDate(now.getDate() - 1);

  const toIso = (d: Date) =>
    `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;

  let start: Date;
  let end: Date;

  if (/^\d+$/.test(rollback)) {
    const days = parseInt(rollback, 10);
    if (days < 1) throw new Error(`Invalid numeric rollback: ${rollback}`);
    end = new Date(yesterday);
    start = new Date(yesterday);
    start.setDate(yesterday.getDate() - (days - 1));
    return { startDate: toIso(start), endDate: toIso(end) };
  }

  const year = now.getFullYear();
  const month = now.getMonth();

  switch (rollback) {
    case 'month':
      start = new Date(year, month, 1);
      end = new Date(yesterday);
      return { startDate: toIso(start), endDate: toIso(end) };

    case 'month_last':
      start = new Date(year, month - 1, 1);
      end = new Date(year, month, 0);
      return { startDate: toIso(start), endDate: toIso(end) };

    case 'year':
      start = new Date(year, 0, 1);
      end = new Date(yesterday);
      return { startDate: toIso(start), endDate: toIso(end) };

    case 'year_last':
      start = new Date(year - 1, 0, 1);
      end = new Date(year - 1, 11, 31);
      return { startDate: toIso(start), endDate: toIso(end) };

    default:
      throw new Error(`Unsupported rollback value: ${rollback}`);
  }
}