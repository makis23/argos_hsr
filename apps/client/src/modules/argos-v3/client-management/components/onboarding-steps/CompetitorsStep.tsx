// apps/client/src/modules/argos-v3/client-management/components/onboarding-steps/CompetitorsStep.tsx
import React, { useState, useEffect } from 'react';
import { Plus, X, Star, AlertCircle, Loader } from 'lucide-react';
import env from '@/config/env';
import { Competitor } from '@argos/types';
import { Button } from '@/components/ui';

interface CompetitorsStepProps {
  websiteId: number;
  onFinish: () => void;
  onBack: () => void;
  onCancel: () => void;
}

const CompetitorsStep: React.FC<CompetitorsStepProps> = ({
  websiteId,
  onFinish,
  onBack,
  onCancel,
}) => {
  const [competitors, setCompetitors] = useState<Competitor[]>([]);
  const [newDomain, setNewDomain] = useState('');
  const [error, setError] = useState('');
  const [isLoading, setIsLoading] = useState(true);
  const [isAdding, setIsAdding] = useState(false);
  const [isFinishing, setIsFinishing] = useState(false);
  const [togglingIds, setTogglingIds] = useState<Set<number>>(new Set());

  useEffect(() => {
    fetchCompetitors();
  }, [websiteId]);

  const fetchCompetitors = async () => {
    setIsLoading(true);
    try {
      const response = await fetch(`${env.API_URL}/api/argos-v3/websites/${websiteId}/competitors`, {
        credentials: 'include',
      });
      const data = await response.json();
      if (data.success) {
        setCompetitors(data.data);
      }
    } catch (err) {
      console.error('Error fetching competitors:', err);
    } finally {
      setIsLoading(false);
    }
  };

  const handleAddCompetitor = async () => {
    setError('');
    const trimmedInput = newDomain.trim();

    if (!trimmedInput) return;

    const domains = trimmedInput
      .split(',')
      .map(d => d.trim())
      .filter(d => d.length > 0);

    if (domains.length === 0) return;

    setIsAdding(true);
    try {
      const response = await fetch(`${env.API_URL}/api/argos-v3/websites/${websiteId}/competitors`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        credentials: 'include',
        body: JSON.stringify({ domains }),
      });
      const data = await response.json();
      if (data.success) {
        await fetchCompetitors();
        setNewDomain('');
      } else {
        setError(data.error || 'Failed to add competitors');
      }
    } catch (err) {
      setError('Failed to add competitors');
      console.error('Error adding competitors:', err);
    } finally {
      setIsAdding(false);
    }
  };

  const handleRemoveCompetitor = async (competitorId: number) => {
    try {
      const response = await fetch(`${env.API_URL}/api/argos-v3/competitors/${competitorId}`, {
        method: 'DELETE',
        credentials: 'include',
      });
      if (response.ok) {
        await fetchCompetitors();
      }
    } catch (err) {
      console.error('Error removing competitor:', err);
    }
  };

  const handleTogglePrimary = async (competitor: Competitor) => {
    if (!competitor.id || togglingIds.has(competitor.id)) return;

    setTogglingIds(prev => new Set(prev).add(competitor.id!));

    // Optimistic update
    setCompetitors(prev =>
      prev.map(c => c.id === competitor.id ? { ...c, is_primary: !c.is_primary } : c)
    );

    try {
      const response = await fetch(`${env.API_URL}/api/argos-v3/competitors/${competitor.id}`, {
        method: 'PATCH',
        credentials: 'include',
      });
      const data = await response.json();
      if (!data.success) {
        setCompetitors(prev =>
          prev.map(c => c.id === competitor.id ? { ...c, is_primary: competitor.is_primary } : c)
        );
      }
    } catch (err) {
      setCompetitors(prev =>
        prev.map(c => c.id === competitor.id ? { ...c, is_primary: competitor.is_primary } : c)
      );
      console.error('Error toggling primary:', err);
    } finally {
      setTogglingIds(prev => {
        const next = new Set(prev);
        next.delete(competitor.id!);
        return next;
      });
    }
  };

  const handleFinish = async () => {
    if (competitors.length === 0) {
      setError('Please add at least one competitor to continue');
      return;
    }
    setIsFinishing(true);
    try {
      await onFinish();
    } finally {
      setIsFinishing(false);
    }
  };

  const handleKeyPress = (e: React.KeyboardEvent) => {
    if (e.key === 'Enter') {
      e.preventDefault();
      handleAddCompetitor();
    }
  };

  const primaryCompetitors = competitors.filter(c => c.is_primary);
  const nonPrimaryCompetitors = competitors.filter(c => !c.is_primary);
  const hasPrimaries = primaryCompetitors.length > 0;

  const renderRow = (competitor: Competitor) => (
    <div
      key={competitor.id}
      className="flex items-center justify-between px-4 py-3 bg-container-grey dark:bg-ui-sidebar-dark rounded-lg border border-border dark:border-border-dark"
    >
      <div className="flex items-center gap-2">
        <button
          onClick={() => handleTogglePrimary(competitor)}
          disabled={competitor.id !== undefined && togglingIds.has(competitor.id)}
          className={`transition-colors ${
            competitor.is_primary
              ? 'text-brand-warning dark:text-brand-warning-dark'
              : 'text-text-caption dark:text-text-caption-dark hover:text-brand-warning dark:hover:text-brand-warning-dark'
          } disabled:opacity-50 disabled:cursor-not-allowed`}
        >
          <Star
            className={`w-4 h-4 ${competitor.is_primary ? 'fill-current' : ''}`}
            strokeWidth={1.5}
          />
        </button>
        <span className="text-body-sm text-text-primary dark:text-text-primary-dark font-medium">
          {competitor.domain}
        </span>
      </div>
      <button
        onClick={() => competitor.id && handleRemoveCompetitor(competitor.id)}
        className="text-text-inactive dark:text-text-inactive-dark hover:text-text-error dark:hover:text-text-error-dark transition"
      >
        <X className="w-5 h-5" />
      </button>
    </div>
  );

  if (isLoading) {
    return (
      <div className="flex items-center justify-center py-12">
        <Loader className="w-8 h-8 text-brand-primary dark:text-brand-primary-dark animate-spin" />
      </div>
    );
  }

  return (
    <div className="space-y-6">
      <div className="space-y-2">
        <label className="block text-body-sm font-medium text-text-primary dark:text-text-primary-dark">
          Competitor Domain <span className="text-text-error dark:text-text-error-dark">*</span>
        </label>
        <p className="text-body-xs text-text-caption dark:text-text-caption-dark">
          You can add multiple domains separated by commas (e.g., competitor1.com, competitor2.net)
        </p>
        <div className="flex gap-2">
          <input
            type="text"
            value={newDomain}
            onChange={(e) => {
              setNewDomain(e.target.value);
              setError('');
            }}
            onKeyPress={handleKeyPress}
            placeholder="e.g., competitor.com or competitor1.com, competitor2.net"
            className="flex-1 px-3 py-2 border border-border dark:border-border-dark rounded-lg focus:outline-none focus:ring-2 focus:ring-brand-primary dark:focus:ring-brand-primary-dark bg-container-white dark:bg-container-grey-dark text-text-primary dark:text-text-primary-dark text-body-sm"
          />
          <Button
            variant="primary"
            onClick={handleAddCompetitor}
            isLoading={isAdding}
            leftIcon={<Plus className="w-4 h-4" />}
          >
            Add
          </Button>
        </div>
        {error && (
          <div className="flex items-center gap-2 text-body-sm text-text-error dark:text-text-error-dark">
            <AlertCircle className="w-4 h-4" />
            {error}
          </div>
        )}
      </div>

      <div className="space-y-2">
        <label className="block text-body-sm font-medium text-text-primary dark:text-text-primary-dark">
          Added Competitors ({competitors.length})
        </label>
        <p className="text-body-xs text-text-caption dark:text-text-caption-dark">
          Click the ★ to mark a competitor as primary
        </p>
        {competitors.length === 0 ? (
          <div className="text-body-sm text-text-caption dark:text-text-caption-dark py-4 text-center border border-dashed border-border dark:border-border-dark rounded-lg">
            No competitors added yet. Add at least one to continue.
          </div>
        ) : hasPrimaries ? (
          <div className="space-y-2">
            <p className="text-body-xs font-semibold font-inter text-text-subtitle dark:text-text-subtitle-dark uppercase tracking-[0.5px]">
              Primary
            </p>
            {primaryCompetitors.map(renderRow)}
            {nonPrimaryCompetitors.length > 0 && (
              <>
                <div className="border-t border-divider dark:border-divider-dark my-3" />
                {nonPrimaryCompetitors.map(renderRow)}
              </>
            )}
          </div>
        ) : (
          <div className="space-y-2">
            {competitors.map(renderRow)}
          </div>
        )}
      </div>

      <div className="flex justify-between pt-4">
        <Button variant="secondary" onClick={onBack}>
          Back
        </Button>
        <div className="flex gap-3">
          <Button variant="secondary" onClick={onCancel}>
            Cancel
          </Button>
          <Button
            variant="primary"
            onClick={handleFinish}
            isLoading={isFinishing}
            disabled={competitors.length === 0}
          >
            Next
          </Button>
        </div>
      </div>
    </div>
  );
};

export default CompetitorsStep;
