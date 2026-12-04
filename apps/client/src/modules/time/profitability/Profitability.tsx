// apps/client/src/modules/time/profitability/Profitability.tsx
import { useCallback, useEffect, useState } from 'react';
import type { ProfitabilityReport, ProfitabilitySettings } from '@argos/types';
import {
  Button, Dropdown, FormField, Input, Modal, Page, PageHeader, Tabs, TabsContent, TabsList, TabsTrigger,
} from '@/components/ui';
import { getJson, sendJson } from '../apiClient';
import { currentMonth, formatMonth, monthOptions } from '../forecasting/forecastingFormat';
import MonthForecastTab from '../forecasting/MonthForecastTab';
import RatesTab from '../forecasting/RatesTab';
import HourlyContractsTab from '../forecasting/HourlyContractsTab';
import MonthView from './MonthView';
import TrendView from './TrendView';

/** The report tabs, which the header's month picker and Thresholds apply to. */
const REPORT_TABS = new Set(['month', 'trend']);

/**
 * Profitability by Client: margin, cost and hours vs forecast per client and website (Phase 3),
 * with the forecast inputs it reads (Phase 2: monthly forecast, rates, hourly contracts) as tabs.
 */
export default function Profitability() {
  // Default to last month: the current month is incomplete.
  const [month, setMonth] = useState(() => monthOptions(1, 0)[1] ?? currentMonth());
  const [report, setReport] = useState<ProfitabilityReport | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [editingSettings, setEditingSettings] = useState(false);
  const [tab, setTab] = useState('month');

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      setReport(await getJson<ProfitabilityReport>(`/admin/profitability?month=${month}`));
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setLoading(false);
    }
  }, [month]);
  // Reload on returning to the report too: a snapshot or override made on a forecast tab changes it.
  useEffect(() => { if (REPORT_TABS.has(tab)) void load(); }, [load, tab]);

  return (
    <Page>
      <PageHeader
        title="Profitability by Client"
        description="Forecast invoice against labor cost, and each role's hours against its forecast. Hours count toward the role the person held on that website on the day they logged them."
        actionsAlign="end"
        actions={REPORT_TABS.has(tab) && (
          <div className="flex items-center gap-2">
            <Dropdown
              className="w-[140px]"
              aria-label="Month"
              value={month}
              onChange={setMonth}
              options={monthOptions(12, 0).map((m) => ({ value: m, label: formatMonth(m) }))}
            />
            <Button variant="secondary" onClick={() => setEditingSettings(true)} disabled={!report}>Thresholds</Button>
          </div>
        )}
      />
      {error && REPORT_TABS.has(tab) && <p className="text-sm text-text-error">{error}</p>}
      <Tabs value={tab} onValueChange={setTab}>
        <TabsList>
          <TabsTrigger value="month">{formatMonth(month)}</TabsTrigger>
          <TabsTrigger value="trend">3-month trend</TabsTrigger>
          <TabsTrigger value="forecast">Monthly forecast</TabsTrigger>
          <TabsTrigger value="rates">Forecast rates</TabsTrigger>
          <TabsTrigger value="hourly">Hourly contracts</TabsTrigger>
        </TabsList>
        <TabsContent value="month"><MonthView report={report} loading={loading} /></TabsContent>
        <TabsContent value="trend"><TrendView month={month} /></TabsContent>
        <TabsContent value="forecast"><MonthForecastTab /></TabsContent>
        <TabsContent value="rates"><RatesTab /></TabsContent>
        <TabsContent value="hourly"><HourlyContractsTab /></TabsContent>
      </Tabs>
      {editingSettings && report && (
        <SettingsModal
          settings={report.settings}
          onClose={() => setEditingSettings(false)}
          onSaved={async () => { setEditingSettings(false); await load(); }}
        />
      )}
    </Page>
  );
}

function SettingsModal({ settings, onClose, onSaved }: {
  settings: ProfitabilitySettings;
  onClose: () => void;
  onSaved: () => Promise<void>;
}) {
  const [margin, setMargin] = useState(settings.marginTargetPct === null ? '' : String(settings.marginTargetPct));
  const [overBudget, setOverBudget] = useState(String(settings.roleOverBudgetPct));
  const [minHours, setMinHours] = useState(String(settings.roleOverBudgetMinHours));
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const save = async () => {
    setBusy(true);
    setError(null);
    try {
      await sendJson('/admin/profitability/settings', 'PUT', {
        marginTargetPct: margin.trim() === '' ? null : Number(margin),
        roleOverBudgetPct: Number(overBudget),
        roleOverBudgetMinHours: Number(minHours),
      });
      await onSaved();
    } catch (e) {
      setError((e as Error).message);
      setBusy(false);
    }
  };

  return (
    <Modal
      open
      onClose={onClose}
      busy={busy}
      closeOnOutsideClick={false}
      title="Report thresholds"
      footer={<Button onClick={save} disabled={busy}>Save</Button>}
    >
      <div className="space-y-3">
        <FormField label="Margin target (%)" hint="Rows below this gross margin are flagged. Leave empty to turn the flag off.">
          {({ id }) => <Input id={id} type="number" value={margin} onChange={(e) => setMargin(e.target.value)} />}
        </FormField>
        <FormField label="Role over budget (%)" required hint="A role is flagged when its hours run more than this far over its forecast.">
          {({ id }) => <Input id={id} type="number" min={0} value={overBudget} onChange={(e) => setOverBudget(e.target.value)} />}
        </FormField>
        <FormField label="Minimum hours over" required hint="...and by at least this many hours, so a small budget does not flag on a few minutes.">
          {({ id }) => <Input id={id} type="number" min={0} step="0.5" value={minHours} onChange={(e) => setMinHours(e.target.value)} />}
        </FormField>
        {error && <p className="text-sm text-text-error">{error}</p>}
      </div>
    </Modal>
  );
}
