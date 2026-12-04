// apps/client/src/modules/dev-tools/ab-testing/AbTestingPage.tsx
import { useEffect, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { tokens } from './tokens';
import { TestListScreen } from './screens/TestList';
import { TestIdentity } from './screens/TestIdentity';
import { TestConfig } from './screens/TestConfig';
import { SplitPreview } from './screens/SplitPreview';
import { TestReport } from './screens/TestReport';
import { TimeSeriesReport } from './screens/TimeSeriesReport';
import type { TestDraft, TestRow } from '@argos/types/src/ab-testing';
import { INITIAL_DRAFT } from './saveDraft';
import { draftFromSplitDeepLink, draftFromTimeSeriesDeepLink } from './deepLink';

export default function AbTestingPage() {
  const [searchParams, setSearchParams] = useSearchParams();
  const [currentScreen, setCurrentScreen] = useState('testList');
  const [testDraft, setTestDraft] = useState<TestDraft>(INITIAL_DRAFT);
  const [tests, setTests] = useState<TestRow[]>([]);
  const [selectedTest, setSelectedTest] = useState<TestRow | null>(null);
  const [launchedTest, setLaunchedTest] = useState<TestDraft | null>(null);
  const [hasExistingData, setHasExistingData] = useState(true);
  /**
   * Keep Configuration mounted while the wizard is on the time-series report.
   *
   * Remounting used to re-run validation (and older builds re-scanned settle dates), so "Back to
   * configuration" looked like a full recalculate and could overwrite the dates already chosen.
   * Only hold after the user actually opened Configuration in this session — not when opening a
   * launched report from the list.
   */
  const [holdTimeSeriesConfig, setHoldTimeSeriesConfig] = useState(false);

  useEffect(() => {
    // Either tool can be opened pre-filled from the synthesis plan. They are mutually exclusive
    // (?ts=1 vs ?split=1), so the first one that parses wins.
    const draft = draftFromTimeSeriesDeepLink(searchParams) ?? draftFromSplitDeepLink(searchParams);
    if (!draft) return;
    setTestDraft(draft);
    setHoldTimeSeriesConfig(true);
    setCurrentScreen('testConfig');
    setSearchParams({}, { replace: true });
  }, [searchParams, setSearchParams]);

  function navigateTo(screen: string, test?: TestRow, existingData?: boolean) {
    if (screen === 'testIdentity') {
      setTestDraft(INITIAL_DRAFT);
      setHoldTimeSeriesConfig(false);
    }
    if (screen === 'testList') {
      setLaunchedTest(null);
      setHoldTimeSeriesConfig(false);
    }
    if (screen === 'testReport' && existingData !== undefined) setHasExistingData(existingData);
    // Don't carry a prior launch snapshot into another test's report.
    if (screen === 'testReport' && test?._apiId) {
      setLaunchedTest((lt) => (lt?.dbTestId && lt.dbTestId === test._apiId ? lt : null));
    }
    if (test !== undefined) setSelectedTest(test);
    // Re-open a launched time-series test from the list: restore persisted config (read-only).
    // Prefer test.draft (built in apiTestToRow via draftFromTimeSeriesRow); fall back to row fields.
    if (screen === 'timeSeriesReport' && test) {
      setTestDraft(
        test.draft
          ? { ...test.draft, dbTestId: test._apiId ?? test.draft.dbTestId, readOnly: true }
          : {
              ...INITIAL_DRAFT,
              client: test.client || '',
              website: test.website || '',
              websiteId: test.websiteId ?? null,
              testType: 'time_series',
              testName: test.name || '',
              dataSource: test.dataSource || INITIAL_DRAFT.dataSource,
              treatmentDate: test.treatmentDate ?? '',
              beforeLookbackMonths: test.lookbackMonths ?? 12,
              forecastEnabled: !!test.forecastEnabled,
              tsSegmentFilterType:
                test.dataSource === 'google_ads'
                  ? 'google_ads_segment'
                  : test.channelValue
                    ? 'channel'
                    : 'none',
              tsSegmentFilterValue:
                test.dataSource === 'google_ads'
                  ? test.channelValue || 'whole_account'
                  : (test.channelValue ?? undefined),
              tsEndDate: test.tsEndDate ?? undefined,
              tsSelectedPeriods: test.beforePeriods ?? undefined,
              dbTestId: test._apiId,
              readOnly: true,
            },
      );
    }
    setCurrentScreen(screen);
  }

  function addTest(newTest: TestRow) {
    setTests((prev) => [newTest, ...prev]);
  }

  function editDraft(test: TestRow) {
    const restored = test.draft
      ? test.draft
      : {
          ...INITIAL_DRAFT,
          client: test.client || '',
          website: test.website || '',
          // Carry the data source so a launched Google Ads test reads as conversion value (#779 3b).
          dataSource: test.dataSource || INITIAL_DRAFT.dataSource,
          testType:
            test.type === 'Product'
              ? 'product'
              : test.type === 'Geo'
                ? 'geo'
                : test.type === 'Time Series'
                  ? 'time_series'
                  : '',
          testName: test.name || '',
        };
    // Carry the DB id into the draft so SplitPreview can activate Launch immediately
    const restoredWithId: typeof restored = test._apiId
      ? { ...restored, dbTestId: test._apiId }
      : restored;
    setTestDraft(restoredWithId);
    // Jump straight to split preview for saved drafts; restart wizard for unsaved ones
    setCurrentScreen(test._apiId ? 'splitPreview' : 'testIdentity');
  }

  // Open Split Preview in read-only review mode from a launched/completed test's report.
  // The split is frozen after launch, so all mutating actions are suppressed downstream.
  function viewSplit(test: TestRow) {
    const base: TestDraft = test.draft
      ? { ...test.draft }
      : {
          ...INITIAL_DRAFT,
          client: test.client || '',
          website: test.website || '',
          // Carry the data source so a launched Google Ads split reads as conversion value (#779 3b).
          dataSource: test.dataSource || INITIAL_DRAFT.dataSource,
          testType: test.type === 'Product' ? 'product' : test.type === 'Geo' ? 'geo' : '',
          testName: test.name || '',
        };
    setTestDraft({ ...base, dbTestId: test._apiId ?? base.dbTestId, readOnly: true });
    setCurrentScreen('splitPreview');
  }

  return (
    <div style={{ background: tokens.pageBg, fontFamily: tokens.fontUI, minHeight: '100%' }}>
      {currentScreen === 'testList' && (
        <TestListScreen
          setCurrentScreen={navigateTo}
          tests={tests}
          setTests={setTests}
          onEditDraft={editDraft}
        />
      )}
      {currentScreen === 'testIdentity' && (
        <TestIdentity
          setCurrentScreen={(screen) => {
            if (screen === 'testConfig') setHoldTimeSeriesConfig(true);
            setCurrentScreen(screen);
          }}
          testDraft={testDraft}
          setTestDraft={setTestDraft}
          onAddTest={addTest}
        />
      )}
      {(currentScreen === 'testConfig' ||
        (holdTimeSeriesConfig &&
          currentScreen === 'timeSeriesReport' &&
          testDraft.testType === 'time_series' &&
          !testDraft.readOnly)) && (
        <div
          style={{ display: currentScreen === 'testConfig' ? 'block' : 'none' }}
          aria-hidden={currentScreen !== 'testConfig'}
        >
          <TestConfig
            setCurrentScreen={(screen) => {
              if (screen === 'timeSeriesReport') setHoldTimeSeriesConfig(true);
              if (screen === 'testIdentity' || screen === 'testList') {
                setHoldTimeSeriesConfig(false);
              }
              setCurrentScreen(screen);
            }}
            testDraft={testDraft}
            setTestDraft={setTestDraft}
            onAddTest={addTest}
          />
        </div>
      )}
      {currentScreen === 'splitPreview' && (
        <SplitPreview
          setCurrentScreen={navigateTo}
          testDraft={testDraft}
          setTestDraft={setTestDraft}
          onAddTest={addTest}
          setLaunchedTest={setLaunchedTest}
          onStepNavigate={setCurrentScreen}
        />
      )}
      {currentScreen === 'testReport' && (
        <TestReport
          key={selectedTest?._apiId ?? selectedTest?.id ?? 'none'}
          setCurrentScreen={navigateTo}
          test={selectedTest}
          launchedTest={launchedTest}
          hasExistingData={hasExistingData}
          onViewSplit={viewSplit}
        />
      )}
      {currentScreen === 'timeSeriesReport' && (
        <TimeSeriesReport
          key={testDraft.dbTestId ?? `${testDraft.websiteId}-${testDraft.treatmentDate}`}
          setCurrentScreen={navigateTo}
          testDraft={testDraft}
          onAddTest={addTest}
          onStepNavigate={setCurrentScreen}
        />
      )}
    </div>
  );
}
