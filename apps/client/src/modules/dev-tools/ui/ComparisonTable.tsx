// apps/client/src/modules/dev-tools/ui/ComparisonTable.tsx
import React from 'react';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui';

interface ComparisonTableProps {
  leftHeader: string;
  rightHeader: string;
  rows: { left: React.ReactNode; right: React.ReactNode }[];
}

/**
 * The two-column "Use this when… / Use [alternative] when…" table, for components that
 * look interchangeable (Tooltip vs. Popover, RadioGroup vs. Dropdown) and need the choice
 * stated outright.
 */
const ComparisonTable: React.FC<ComparisonTableProps> = ({ leftHeader, rightHeader, rows }) => (
  <Table>
    <TableHeader>
      <TableRow>
        <TableHead className="text-body-sm normal-case tracking-normal text-text-primary">{leftHeader}</TableHead>
        <TableHead className="text-body-sm normal-case tracking-normal text-text-primary">{rightHeader}</TableHead>
      </TableRow>
    </TableHeader>
    <TableBody>
      {rows.map((row, i) => (
        <TableRow key={i} className="hover:bg-transparent">
          <TableCell className="align-top text-text-subtitle">{row.left}</TableCell>
          <TableCell className="align-top text-text-subtitle">{row.right}</TableCell>
        </TableRow>
      ))}
    </TableBody>
  </Table>
);

export default ComparisonTable;
