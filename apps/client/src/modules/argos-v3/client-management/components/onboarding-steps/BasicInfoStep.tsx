// apps/client/src/modules/argos-v3/client-management/components/onboarding-steps/BasicInfoStep.tsx
import React, { useState, useEffect } from 'react';
import { AlertCircle } from 'lucide-react';
import env from '@/config/env';
import { Button, Checkbox } from '@/components/ui';

interface BasicInfoStepProps {
  websiteId: number;
  initialData?: {
    name: string;
    domain: string;
    platform: string;
    seo_only?: boolean;
  };
  onNext: (data: {
    name: string;
    domain: string;
    platform: string;
    seo_only: boolean;
  }) => void;
  onCancel: () => void;
}

const PLATFORMS = ['Shopify', 'Wordpress', 'Magento', 'Custom', 'Other'];

const BasicInfoStep: React.FC<BasicInfoStepProps> = ({ websiteId, initialData, onNext, onCancel }) => {
  const [name, setName] = useState(initialData?.name || '');
  const [domain, setDomain] = useState(initialData?.domain || '');
  const [platform, setPlatform] = useState(initialData?.platform || '');
  const [seoOnly, setSeoOnly] = useState(initialData?.seo_only ?? false);
  const [errors, setErrors] = useState<{ [key: string]: string }>({});
  const [isSubmitting, setIsSubmitting] = useState(false);

  useEffect(() => {
    if (websiteId && websiteId > 0 && !initialData) {
      fetchWebsiteData();
    } else if (initialData) {
      setName(initialData.name);
      setDomain(initialData.domain);
      setPlatform(initialData.platform);
      setSeoOnly(initialData.seo_only ?? false);
    }
  }, [websiteId, initialData]);

  const fetchWebsiteData = async () => {
    try {
      const response = await fetch(`${env.API_URL}/api/argos-v3/websites/${websiteId}/basic-info`, {
        credentials: 'include'
      });
      const data = await response.json();
      if (data.success && data.data) {
        setName(data.data.name || '');
        setDomain(data.data.domain || '');
        setPlatform(data.data.platform || '');
        setSeoOnly(Boolean(data.data.seo_only));
      }
    } catch (err) {
      console.error('Error fetching website data:', err);
    }
  };

  const validate = (): boolean => {
    const newErrors: { [key: string]: string } = {};

    if (!name.trim()) {
      newErrors.name = 'Website name is required';
    } else if (name.trim().length < 2) {
      newErrors.name = 'Website name must be at least 2 characters';
    } else if (name.trim().length > 255) {
      newErrors.name = 'Website name must be less than 255 characters';
    }

    if (!domain.trim()) {
      newErrors.domain = 'Domain is required';
    } 
    if (!platform) {
      newErrors.platform = 'Platform is required';
    }

    setErrors(newErrors);
    return Object.keys(newErrors).length === 0;
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    
    if (!validate()) {
      return;
    }

    setIsSubmitting(true);

    try {
      await onNext({
        name: name.trim(),
        domain: domain.trim().toLowerCase(),
        platform,
        seo_only: seoOnly
      });
    } finally {
      setIsSubmitting(false);
    }
  };

  return (
    <form onSubmit={handleSubmit} className="space-y-md-2">
      <div className="space-y-xs">
        <label className="block text-body-sm font-medium text-text-primary dark:text-text-primary-dark font-inter">
          Website Name <span className="text-brand-error dark:text-brand-error-dark">*</span>
        </label>
        <input
          type="text"
          value={name}
          onChange={(e) => setName(e.target.value)}
          className={`w-full px-3 py-2 border rounded-lg focus:outline-none focus:ring-2 ${
            errors.name 
              ? 'border-border-error dark:border-border-error-dark focus:ring-border-error dark:focus:ring-border-error-dark' 
              : 'border-border dark:border-border-dark focus:ring-brand-primary dark:focus:ring-brand-primary-dark'
          } bg-ui-background dark:bg-ui-background-dark text-text-primary dark:text-text-primary-dark text-body-sm font-inter`}
          placeholder="e.g., MonkeySports"
        />
        {errors.name && (
          <div className="flex items-center gap-2 text-body-sm text-brand-error dark:text-brand-error-dark font-inter">
            <AlertCircle className="w-4 h-4" strokeWidth={1.3} />
            {errors.name}
          </div>
        )}
      </div>

      <div className="space-y-xs">
        <label className="block text-body-sm font-medium text-text-primary dark:text-text-primary-dark font-inter">
          Domain <span className="text-brand-error dark:text-brand-error-dark">*</span>
        </label>
        <input
          type="text"
          value={domain}
          onChange={(e) => setDomain(e.target.value)}
          className={`w-full px-3 py-2 border rounded-lg focus:outline-none focus:ring-2 ${
            errors.domain 
              ? 'border-border-error dark:border-border-error-dark focus:ring-border-error dark:focus:ring-border-error-dark' 
              : 'border-border dark:border-border-dark focus:ring-brand-primary dark:focus:ring-brand-primary-dark'
          } bg-ui-background dark:bg-ui-background-dark text-text-primary dark:text-text-primary-dark text-body-sm font-inter`}
          placeholder="e.g., monkeysports.com"
        />
        {errors.domain && (
          <div className="flex items-center gap-2 text-body-sm text-brand-error dark:text-brand-error-dark font-inter">
            <AlertCircle className="w-4 h-4" strokeWidth={1.3} />
            {errors.domain}
          </div>
        )}
      </div>

      <div className="space-y-xs">
        <label className="block text-body-sm font-medium text-text-primary dark:text-text-primary-dark font-inter">
          Website Platform <span className="text-brand-error dark:text-brand-error-dark">*</span>
        </label>
        <select
          value={platform}
          onChange={(e) => setPlatform(e.target.value)}
          className={`w-full px-3 py-2 border rounded-lg focus:outline-none focus:ring-2 ${
            errors.platform 
              ? 'border-border-error dark:border-border-error-dark focus:ring-border-error dark:focus:ring-border-error-dark' 
              : 'border-border dark:border-border-dark focus:ring-brand-primary dark:focus:ring-brand-primary-dark'
          } bg-ui-background dark:bg-ui-background-dark text-text-primary dark:text-text-primary-dark text-body-sm font-inter`}
        >
          <option value="">Select Platform</option>
          {PLATFORMS.map((p) => (
            <option key={p} value={p}>
              {p}
            </option>
          ))}
        </select>
        {errors.platform && (
          <div className="flex items-center gap-2 text-body-sm text-brand-error dark:text-brand-error-dark font-inter">
            <AlertCircle className="w-4 h-4" strokeWidth={1.3} />
            {errors.platform}
          </div>
        )}
      </div>

      <Checkbox
        appearance="card"
        checked={seoOnly}
        onChange={setSeoOnly}
        label="SEO Only Client"
        description="This client is not running paid ads. Ads Accounts and Budget & Targets will be marked as not applicable in the onboarding checklist."
      />

      <div className="flex justify-end gap-3 pt-md">
        <Button
          type="button"
          onClick={onCancel}
          variant="secondary"
        >
          Cancel
        </Button>
        <Button
          type="submit"
          disabled={isSubmitting}
          variant="primary"
          isLoading={isSubmitting}
        >
          {isSubmitting ? 'Saving...' : 'Save'}
        </Button>
      </div>
    </form>
  );
};

export default BasicInfoStep;