// apps/client/src/modules/dev-tools/ab-testing/screens/TestIdentity.tsx
import React, { useState, useEffect } from 'react';
import { MapPin, LayoutGrid, Clock } from 'lucide-react';
import { tokens } from '../tokens';
import { StepIndicator } from '../components/StepIndicator';

import { fetchTests } from '../abApi';
import type { TestDraft, TestRow, AbTestListItem } from '@argos/types/src/ab-testing';
import type { FilterClientOption, FilterScope, FilterWebsiteOption } from '@argos/types';
import { Button } from '../components/Button';
import { buildDraftTest } from '../saveDraft';
import ClientSelector from '../../../shared/ClientSelector';
import WebsiteSelector from '../../../shared/WebsiteSelector';

// Clients the shared list can test: active, with a website that has active services and GA4.
const AB_TEST_SCOPE: FilterScope = { requires: 'ga4' };

interface TestIdentityProps {
  setCurrentScreen: (screen: string) => void;
  testDraft: TestDraft;
  setTestDraft: React.Dispatch<React.SetStateAction<TestDraft>>;
  onAddTest?: (test: TestRow) => void;
}

function FieldLabel({ children }: { children: React.ReactNode }) {
  return (
    <p
      style={{
        fontFamily: tokens.fontUI,
        fontSize: tokens.fontSize.sm,
        fontWeight: tokens.fontWeight.semibold,
        color: tokens.textPrimary,
        marginBottom: '6px',
      }}
    >
      {children}
    </p>
  );
}

function StyledInput({
  value,
  onChange,
  placeholder,
}: {
  value: string;
  onChange: React.ChangeEventHandler<HTMLInputElement>;
  placeholder?: string;
}) {
  const [focused, setFocused] = useState(false);
  return (
    <input
      value={value}
      onChange={onChange}
      placeholder={placeholder}
      onFocus={() => setFocused(true)}
      onBlur={() => setFocused(false)}
      style={{
        width: '100%',
        height: tokens.inputHeight,
        border: `1px solid ${focused ? tokens.accentBlue : tokens.border}`,
        borderRadius: tokens.radius.lg,
        padding: '0 12px',
        fontFamily: tokens.fontUI,
        fontSize: tokens.fontSize.base,
        color: tokens.textPrimary,
        background: tokens.surfaceBg,
        outline: 'none',
        transition: 'border-color 150ms',
        boxSizing: 'border-box',
      }}
    />
  );
}

export function TestIdentity({
  setCurrentScreen,
  testDraft,
  setTestDraft,
  onAddTest,
}: TestIdentityProps) {
  // The draft stores the client's NAME; the shared picker keys on clients.id. The id is resolved
  // from the name once the list loads. `clientMissing`: the draft's client isn't in the list
  // (no longer active, or no GA4 website with active services).
  const [clientId, setClientId] = useState('');
  const [clientMissing, setClientMissing] = useState(false);
  // Existing tests for the selected website — used to enforce unique test names per website.
  const [existingTests, setExistingTests] = useState<AbTestListItem[]>([]);
  const [showDupModal, setShowDupModal] = useState(false);
  const [showDraftToast, setShowDraftToast] = useState(false);

  function handleSaveAsDraft() {
    if (onAddTest) onAddTest(buildDraftTest(testDraft));
    setShowDraftToast(true);
    setTimeout(() => {
      setShowDraftToast(false);
      setCurrentScreen('testList');
    }, 1500);
  }

  // Load this website's tests whenever the website changes, so we can block a duplicate name.
  useEffect(() => {
    if (!testDraft.websiteId) {
      setExistingTests([]);
      return;
    }
    fetchTests(testDraft.websiteId)
      .then((res) => setExistingTests(res.data ?? []))
      .catch(() => setExistingTests([]));
  }, [testDraft.websiteId]);

  // A name is a duplicate if another test on the same website already uses it (case-insensitive,
  // trimmed). The test currently being edited (dbTestId) is excluded so re-saving it is allowed.
  const nameTrim = testDraft.testName.trim().toLowerCase();
  const dupTest = nameTrim
    ? existingTests.find(
        (t) =>
          (t.name ?? '').trim().toLowerCase() === nameTrim &&
          String(t.id) !== String(testDraft.dbTestId ?? ''),
      )
    : undefined;
  const nameCollision = !!dupTest;

  const canProceed =
    testDraft.client && testDraft.website && testDraft.testType && testDraft.testName.trim();

  function update(key: keyof TestDraft, val: unknown) {
    setTestDraft((prev) => ({ ...prev, [key]: val }));
  }

  function handleClientsLoaded(clients: FilterClientOption[]) {
    if (clientId || !testDraft.client) return;
    const match = clients.find((c) => c.name === testDraft.client);
    if (match) setClientId(match.id);
    else setClientMissing(true);
  }

  function handleClientChange(client: FilterClientOption | null) {
    setClientMissing(false);
    setTestDraft((prev) => ({ ...prev, client: client?.name ?? '', website: '', websiteId: null }));
  }

  function handleWebsiteChange(website: FilterWebsiteOption | null) {
    setTestDraft((prev) => ({
      ...prev,
      website: website?.name ?? '',
      websiteId: website ? Number(website.id) : null,
    }));
  }

  // Until the id resolves (or if the client is missing), the saved name still shows via selectedLabel.
  const clientValue = clientId || (testDraft.client ? `name:${testDraft.client}` : '');

  return (
    <>
      <StepIndicator
        currentStep={1}
        onStepClick={(s) =>
          setCurrentScreen(
            s === 2
              ? 'testConfig'
              : s === 3
                ? testDraft.testType === 'time_series'
                  ? 'timeSeriesReport'
                  : 'splitPreview'
                : 'testIdentity',
          )
        }
      />

      <div style={{ padding: '32px 32px 60px', maxWidth: '860px' }}>
        <div style={{ marginBottom: '20px' }}>
          <h1
            style={{
              fontFamily: tokens.fontUI,
              fontSize: tokens.fontSize.xl,
              fontWeight: tokens.fontWeight.semibold,
              color: tokens.textPrimary,
              letterSpacing: '-0.48px',
              lineHeight: 1.2,
            }}
          >
            Create New Test
          </h1>
          <p
            style={{
              fontFamily: tokens.fontUI,
              fontSize: tokens.fontSize.base,
              fontWeight: tokens.fontWeight.regular,
              color: tokens.textSecondary,
              marginTop: '6px',
              letterSpacing: tokens.letterSpacing,
            }}
          >
            Start by identifying what you are testing and for which client
          </p>
        </div>

        <div
          style={{
            background: tokens.surfaceBg,
            border: `1px solid ${tokens.border}`,
            borderRadius: tokens.radius.lg,
            padding: '24px',
          }}
        >
          <p
            style={{
              fontFamily: tokens.fontUI,
              fontSize: tokens.fontSize.md,
              fontWeight: tokens.fontWeight.semibold,
              color: tokens.textPrimary,
              marginBottom: '20px',
            }}
          >
            Test Identity
          </p>

          <div style={{ display: 'flex', flexDirection: 'column', gap: '16px' }}>
            <div style={{ display: 'flex', gap: '16px' }}>
              <div style={{ flex: 1 }}>
                <FieldLabel>Client</FieldLabel>
                <ClientSelector
                  label={null}
                  placeholder="Select client..."
                  scope={AB_TEST_SCOPE}
                  value={clientValue}
                  onChange={setClientId}
                  selectedLabel={testDraft.client || undefined}
                  onSelectOption={handleClientChange}
                  onOptionsLoaded={handleClientsLoaded}
                />
              </div>
              <div style={{ flex: 1 }}>
                <FieldLabel>Website</FieldLabel>
                <WebsiteSelector
                  label={null}
                  placeholder="Select website..."
                  scope={AB_TEST_SCOPE}
                  clientId={clientId}
                  disableAllOption
                  disabled={!clientId}
                  value={testDraft.websiteId ? String(testDraft.websiteId) : ''}
                  // The draft (name + id) is written from the full option in onSelectOption.
                  onChange={() => {}}
                  selectedLabel={testDraft.website || undefined}
                  onSelectOption={handleWebsiteChange}
                />
                {!testDraft.client && (
                  <p
                    style={{
                      fontFamily: tokens.fontUI,
                      fontSize: tokens.fontSize.hint,
                      color: tokens.textSecondary,
                      marginTop: '4px',
                    }}
                  >
                    Select a client first
                  </p>
                )}
                {clientMissing && (
                  <p className="mt-xxs text-body-xs text-text-subtitle">
                    {testDraft.client} has no active website with GA4 now. Pick another client to change the website.
                  </p>
                )}
              </div>
            </div>

            <div>
              <FieldLabel>Test Type</FieldLabel>
              <div style={{ display: 'flex', gap: '12px' }}>
                {[
                  { value: 'geo', label: 'Geo Split', Icon: MapPin },
                  { value: 'product', label: 'Product Split', Icon: LayoutGrid },
                  { value: 'time_series', label: 'Time Series', Icon: Clock },
                ].map(({ value, label, Icon }) => {
                  const sel = testDraft.testType === value;
                  return (
                    <button
                      key={value}
                      onClick={() => update('testType', value)}
                      style={{
                        flex: 1,
                        height: '56px',
                        display: 'flex',
                        alignItems: 'center',
                        justifyContent: 'flex-start',
                        paddingLeft: '20px',
                        gap: '10px',
                        borderRadius: tokens.radius.lg,
                        border: `1px solid ${sel ? tokens.accentBlue : tokens.border}`,
                        background: sel ? 'rgb(var(--ds-brand-primary) / 0.08)' : tokens.pageBg,
                        cursor: 'pointer',
                        fontFamily: tokens.fontUI,
                        fontSize: tokens.fontSize.base,
                        fontWeight: sel ? tokens.fontWeight.semibold : tokens.fontWeight.medium,
                        color: sel ? tokens.accentBlue : tokens.textSecondary,
                        transition: 'all 150ms',
                      }}
                    >
                      <Icon
                        style={{ color: sel ? tokens.accentBlue : tokens.textSecondary }}
                        size={18}
                        strokeWidth={1.75}
                      />
                      {label}
                    </button>
                  );
                })}
              </div>
            </div>

            <div>
              <FieldLabel>Test Name</FieldLabel>
              <StyledInput
                value={testDraft.testName}
                onChange={(e) => update('testName', e.target.value)}
                placeholder="e.g. Chantelle Title Optimization Q1 2026"
              />
              {nameCollision && (
                <p
                  style={{
                    fontFamily: tokens.fontUI,
                    fontSize: tokens.fontSize.hint,
                    color: tokens.dangerRed,
                    marginTop: '4px',
                  }}
                >
                  A test named &ldquo;{testDraft.testName.trim()}&rdquo; already exists for{' '}
                  {testDraft.website}. Delete it first or choose a different name.
                </p>
              )}
            </div>
          </div>
        </div>

        <div
          style={{
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'space-between',
            marginTop: '32px',
          }}
        >
          <Button variant="ghost" onClick={() => setCurrentScreen('testList')}>
            Cancel
          </Button>
          <div style={{ display: 'flex', gap: '8px' }}>
            <Button variant="outlined" onClick={handleSaveAsDraft}>
              Save as Draft
            </Button>
            <Button
              variant="primary"
              disabled={!canProceed}
              onClick={() => {
                if (nameCollision) {
                  setShowDupModal(true);
                  return;
                }
                setCurrentScreen('testConfig');
              }}
            >
              Next: Configuration →
            </Button>
          </div>
        </div>
      </div>
      {showDupModal && (
        <div
          onClick={() => setShowDupModal(false)}
          style={{
            position: 'fixed',
            inset: 0,
            background: 'rgba(0,0,0,0.45)',
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center',
            zIndex: 1000,
          }}
        >
          <div
            onClick={(e) => e.stopPropagation()}
            style={{
              background: tokens.surfaceBg,
              border: `1px solid ${tokens.border}`,
              borderRadius: tokens.radius.lg,
              padding: '24px',
              maxWidth: '440px',
              width: 'calc(100% - 48px)',
              boxShadow: '0 10px 40px rgba(0,0,0,0.25)',
            }}
          >
            <p
              style={{
                fontFamily: tokens.fontUI,
                fontSize: tokens.fontSize.md,
                fontWeight: tokens.fontWeight.semibold,
                color: tokens.textPrimary,
                marginBottom: '8px',
              }}
            >
              Test name already in use
            </p>
            <p
              style={{
                fontFamily: tokens.fontUI,
                fontSize: tokens.fontSize.base,
                color: tokens.textSecondary,
                lineHeight: 1.5,
                marginBottom: '20px',
              }}
            >
              A test named &ldquo;{testDraft.testName.trim()}&rdquo; already exists for{' '}
              {testDraft.website}. Each test name must be unique per website — delete the existing
              test first, or choose a different name.
            </p>
            <div style={{ display: 'flex', justifyContent: 'flex-end' }}>
              <Button variant="primary" onClick={() => setShowDupModal(false)}>
                OK
              </Button>
            </div>
          </div>
        </div>
      )}

      {showDraftToast && (
        <div
          style={{
            position: 'fixed',
            bottom: '24px',
            left: '50%',
            transform: 'translateX(-50%)',
            background: tokens.textPrimary,
            color: tokens.surfaceBg,
            padding: '10px 20px',
            borderRadius: tokens.radius.md,
            fontFamily: tokens.fontUI,
            fontSize: tokens.fontSize.sm,
            fontWeight: tokens.fontWeight.medium,
            boxShadow: '0 4px 16px rgba(0,0,0,0.2)',
            zIndex: 1000,
          }}
        >
          Saved as draft
        </div>
      )}
    </>
  );
}
