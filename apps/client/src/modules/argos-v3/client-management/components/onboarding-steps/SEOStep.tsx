// apps/client/src/modules/argos-v3/client-management/components/onboarding-steps/SEOStep.tsx
import React, { useState, useEffect } from 'react';
import { AlertCircle, Loader } from 'lucide-react';
import env from '@/config/env';
import { Button } from '@/components/ui';

interface SEOStepProps {
  websiteId: number;
  onFinish: () => void;
  onBack: () => void;
  onCancel: () => void;
}

const SEOStep: React.FC<SEOStepProps> = ({ websiteId, onFinish, onBack, onCancel }) => {
  const [seoStartDate, setSeoStartDate] = useState('');
  const [seoEndDate, setSeoEndDate] = useState('');
  const [error, setError] = useState('');
  const [isLoading, setIsLoading] = useState(true);
  const [isFinishing, setIsFinishing] = useState(false);

  useEffect(() => {
    fetchData();
  }, [websiteId]);

  const fetchData = async () => {
    setIsLoading(true);
    try {
      const response = await fetch(`${env.API_URL}/api/argos-v3/websites/${websiteId}/basic-info`, {
        credentials: 'include',
      });
      const data = await response.json();
      if (data.success && data.data?.seo_start) {
        const dateStr = data.data.seo_start.split('T')[0];
        setSeoStartDate(dateStr || '');
      }
      if (data.success && data.data?.seo_end) {
        const endStr = data.data.seo_end.split('T')[0];
        setSeoEndDate(endStr || '');
      }
    } catch (err) {
      console.error('Error fetching SEO data:', err);
    } finally {
      setIsLoading(false);
    }
  };

  const handleFinish = async () => {
    setError('');
    // An end date can't precede the start date.
    if (seoStartDate && seoEndDate && seoEndDate < seoStartDate) {
      setError('SEO end date cannot be before the start date.');
      return;
    }
    setIsFinishing(true);
    try {
      if (seoStartDate) {
        const response = await fetch(
          `${env.API_URL}/api/argos-v3/websites/${websiteId}/seo-start`,
          {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            credentials: 'include',
            body: JSON.stringify({ seo_start: seoStartDate }),
          },
        );
        const data = await response.json();
        if (!data.success) {
          setError(data.error || 'Failed to save SEO start date');
          setIsFinishing(false);
          return;
        }
      }
      // Always save the end date (empty clears it, reactivating the client).
      {
        const response = await fetch(`${env.API_URL}/api/argos-v3/websites/${websiteId}/seo-end`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          credentials: 'include',
          body: JSON.stringify({ seo_end: seoEndDate || null }),
        });
        const data = await response.json();
        if (!data.success) {
          setError(data.error || 'Failed to save SEO end date');
          setIsFinishing(false);
          return;
        }
      }
      await onFinish();
    } catch (err) {
      setError('Failed to save SEO data');
      console.error('Error saving SEO data:', err);
    } finally {
      setIsFinishing(false);
    }
  };

  if (isLoading) {
    return (
      <div className="flex items-center justify-center py-12">
        <Loader className="w-8 h-8 text-brand-primary dark:text-brand-primary-dark animate-spin" />
      </div>
    );
  }

  return (
    <div className="space-y-md-2">
      <div className="space-y-xs">
        <label className="block text-body-sm font-medium text-text-primary dark:text-text-primary-dark font-inter">
          SEO Start Date
        </label>
        <input
          type="date"
          value={seoStartDate}
          onChange={(e) => {
            setSeoStartDate(e.target.value);
            setError('');
          }}
          className="w-full px-3 py-2 border border-border dark:border-border-dark rounded-lg focus:outline-none focus:ring-2 focus:ring-brand-primary dark:focus:ring-brand-primary-dark bg-ui-background dark:bg-ui-background-dark text-text-primary dark:text-text-primary-dark text-body-sm font-inter"
        />
      </div>

      <div className="space-y-xs">
        <label className="block text-body-sm font-medium text-text-primary dark:text-text-primary-dark font-inter">
          SEO End Date{' '}
          <span className="text-text-secondary dark:text-text-secondary-dark font-normal">
            (optional)
          </span>
        </label>
        <input
          type="date"
          value={seoEndDate}
          min={seoStartDate || undefined}
          onChange={(e) => {
            setSeoEndDate(e.target.value);
            setError('');
          }}
          className="w-full px-3 py-2 border border-border dark:border-border-dark rounded-lg focus:outline-none focus:ring-2 focus:ring-brand-primary dark:focus:ring-brand-primary-dark bg-ui-background dark:bg-ui-background-dark text-text-primary dark:text-text-primary-dark text-body-sm font-inter"
        />
        <p className="text-body-xs text-text-secondary dark:text-text-secondary-dark font-inter">
          Leave empty while SEO is active. Set it when the client stops SEO — they&rsquo;ll no
          longer count as an active SEO client.
        </p>
      </div>

      {error && (
        <div className="flex items-center gap-2 text-body-sm text-brand-error dark:text-brand-error-dark font-inter">
          <AlertCircle className="w-4 h-4" strokeWidth={1.3} />
          {error}
        </div>
      )}

      <div className="flex justify-between pt-md">
        <Button type="button" onClick={onBack} variant="secondary">
          Back
        </Button>
        <div className="flex gap-3">
          <Button type="button" onClick={onCancel} variant="secondary">
            Cancel
          </Button>
          <Button type="button" onClick={handleFinish} variant="primary" isLoading={isFinishing}>
            {isFinishing ? 'Saving...' : 'Save'}
          </Button>
        </div>
      </div>
    </div>
  );
};

export default SEOStep;
