// apps/client/src/modules/sem/conflicting-negative-keywords/components/ConflictingNegativeKeywordsTable.tsx
import React from 'react';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { useConflictingNegativeKeywords } from '../contexts/ConflictingNegativeKeywordsContext';
import { useBaseFilters } from '@/contexts/BaseFiltersContext';

export function ConflictingNegativeKeywordsTable() {
  const { state } = useConflictingNegativeKeywords();
  const { state: baseState } = useBaseFilters();
  const { rows, loading, error } = state;

  const renderBody = () => {
    if (!baseState.websiteId) {
      return <p className="text-sm text-muted-foreground">Select a site to view results.</p>;
    }
    if (loading) {
      return <p className="text-sm text-muted-foreground">Loading…</p>;
    }
    if (error) {
      return <p className="text-sm text-destructive">{error}</p>;
    }
    if (rows.length === 0) {
      return (
        <p className="text-sm text-muted-foreground">
          No conflicting negative keywords found for this site.
        </p>
      );
    }
    return (
      <div className="overflow-x-auto">
        <table className="w-full text-sm">
          <thead>
            <tr className="border-b">
              <th className="text-left py-2 pr-4 font-medium">Campaign</th>
              <th className="text-left py-2 pr-4 font-medium">Ad Group</th>
              <th className="text-left py-2 pr-4 font-medium">Blocked Keyword</th>
              <th className="text-left py-2 pr-4 font-medium">Match Type</th>
              <th className="text-left py-2 pr-4 font-medium">Blocking Negative</th>
              <th className="text-left py-2 pr-4 font-medium">Neg. Match Type</th>
              <th className="text-left py-2 pr-4 font-medium">Source</th>
            </tr>
          </thead>
          <tbody>
            {rows.map((row) => (
              <tr key={`${row.campaignName}|${row.adGroupName}|${row.blockedKeyword}|${row.negativeKeyword}|${row.negativeSource}`} className="border-b last:border-0 hover:bg-muted/50">
                <td className="py-2 pr-4">{row.campaignName}</td>
                <td className="py-2 pr-4">{row.adGroupName}</td>
                <td className="py-2 pr-4 font-mono">{row.blockedKeyword}</td>
                <td className="py-2 pr-4">{row.blockedMatchType}</td>
                <td className="py-2 pr-4 font-mono">{row.negativeKeyword}</td>
                <td className="py-2 pr-4">{row.negativeMatchType}</td>
                <td className="py-2 pr-4">{row.negativeSource}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    );
  };

  return (
    <Card>
      <CardHeader>
        <CardTitle>Conflicting Negative Keywords</CardTitle>
      </CardHeader>
      <CardContent>{renderBody()}</CardContent>
    </Card>
  );
}
