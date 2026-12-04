// apps/client/src/modules/argos-v3/client-management/components/onboarding-steps/EmailReportingStep.tsx
import React, { useState, useEffect } from 'react';
import { X, AlertCircle, Loader } from 'lucide-react';
import env from '@/config/env';
import { Button } from '@/components/ui';

interface EmailReportingStepProps {
  websiteId: number;
  onFinish: () => void;
  onBack: () => void;
  onCancel: () => void;
}

const PRODUCT_CATEGORIES = [
  'Product Type L1',
  'Product Type L1 > L2',
  'Product Type L1 > L2 > L3',
  'Product Type L1 > L2 > L3 > L4',
  'Product Type L1 > L2 > L3 > L4 > L5',
  'Google Category L1',
  'Google Category L1 > L2',
  'Google Category L1 > L2 > L3',
  'Google Category L1 > L2 > L3 > L4',
  'Google Category L1 > L2 > L3 > L4 > L5',
  'Custom Label 0',
  'Custom Label 1',
  'Custom Label 2',
  'Custom Label 3',
  'Custom Label 4',
  'Brand',
  'Product ID',
  'Product Title'
];

const DAYS = [
  { value: '1', label: 'Monday' },
  { value: '2', label: 'Tuesday' },
  { value: '3', label: 'Wednesday' },
  { value: '4', label: 'Thursday' },
  { value: '5', label: 'Friday' },
  { value: '6', label: 'Saturday' },
  { value: '7', label: 'Sunday' }
];

const TIME_SLOTS = Array.from({ length: 48 }, (_, i) => {
  const hour = Math.floor(i / 2);
  const minute = i % 2 === 0 ? '00' : '30';
  return `${hour.toString().padStart(2, '0')}:${minute}`;
});

const EmailReportingStep: React.FC<EmailReportingStepProps> = ({
  websiteId,
  onFinish,
  onBack,
  onCancel
}) => {
  const [selectedDays, setSelectedDays] = useState<string[]>([]);
  const [selectedTime, setSelectedTime] = useState('');
  const [emails, setEmails] = useState<string[]>([]);
  const [newEmail, setNewEmail] = useState('');
  const [productCategory, setProductCategory] = useState('');
  const [noReporting, setNoReporting] = useState(false);
  const [error, setError] = useState('');
  const [isLoading, setIsLoading] = useState(true);
  const [isSaving, setIsSaving] = useState(false);

  useEffect(() => {
    fetchEmailReporting();
  }, [websiteId]);

  const fetchEmailReporting = async () => {
    setIsLoading(true);
    try {
      const response = await fetch(`${env.API_URL}/api/argos-v3/websites/${websiteId}/email-reporting`, {
        credentials: 'include'
      });
      const data = await response.json();
      
      if (data.success && data.data) {
        setSelectedDays(data.data.days || []);
        setSelectedTime(data.data.time || '');
        
        if (data.data.emails && Array.isArray(data.data.emails)) {
          setEmails(data.data.emails);
        }
        
        setProductCategory(data.data.product_category || '');
        setNoReporting(data.data.no_reporting || false);
      }
    } catch (err) {
      console.error('Error fetching email reporting:', err);
    } finally {
      setIsLoading(false);
    }
  };

  const toggleDay = (day: string) => {
    setSelectedDays(prev => 
      prev.includes(day) 
        ? prev.filter(d => d !== day)
        : [...prev, day]
    );
  };

  const validateEmail = (email: string): boolean => {
    const emailRegex = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
    return emailRegex.test(email);
  };

  const handleAddEmail = () => {
    setError('');
    const trimmedEmail = newEmail.trim().toLowerCase();

    if (!trimmedEmail) {
      setError('Please enter an email address');
      return;
    }

    if (!validateEmail(trimmedEmail)) {
      setError('Please enter a valid email address');
      return;
    }

    if (emails.includes(trimmedEmail)) {
      setError('This email has already been added');
      return;
    }

    setEmails([...emails, trimmedEmail]);
    setNewEmail('');
  };

  const handleRemoveEmail = (emailToRemove: string) => {
    setEmails(emails.filter(e => e !== emailToRemove));
  };

  const handleKeyPress = (e: React.KeyboardEvent) => {
    if (e.key === 'Enter') {
      e.preventDefault();
      handleAddEmail();
    }
  };

  const handleFinish = async () => {
    setError('');

    if (!noReporting) {
      if (selectedDays.length === 0) {
        setError('Please select at least one receiving day');
        return;
      }
      if (!selectedTime) {
        setError('Please select a report time');
        return;
      }
      if (emails.length === 0) {
        setError('Please add at least one email recipient');
        return;
      }
    }

    setIsSaving(true);

    try {
      const response = await fetch(`${env.API_URL}/api/argos-v3/websites/${websiteId}/email-reporting`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        credentials: 'include',
        body: JSON.stringify({
          days: selectedDays,
          time: selectedTime,
          emails: emails,
          product_category: productCategory,
          no_reporting: noReporting
        })
      });

      const data = await response.json();
      if (data.success) {
        await onFinish();
      } else {
        setError(data.error || 'Failed to save email reporting');
      }
    } catch (err) {
      setError('Failed to save email reporting');
      console.error('Error saving email reporting:', err);
    } finally {
      setIsSaving(false);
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
        <label className="flex items-start gap-2 cursor-pointer p-3 bg-container-grey dark:bg-ui-sidebar-dark rounded-lg">
          <input
            type="checkbox"
            checked={noReporting}
            onChange={(e) => setNoReporting(e.target.checked)}
            className="mt-1 w-4 h-4 text-brand-primary dark:text-brand-primary-dark border-border dark:border-border-dark rounded focus:ring-brand-primary dark:focus:ring-brand-primary-dark"
          />
          <span className="text-body-sm text-text-primary dark:text-text-primary-dark font-inter">
            This client will not receive email reports
          </span>
        </label>
      </div>

      {!noReporting && (
        <>
          <div className="space-y-xs">
            <label className="block text-body-sm font-medium text-text-primary dark:text-text-primary-dark font-inter">
              Receiving Days
            </label>
            <div className="flex flex-wrap gap-2">
              {DAYS.map(day => (
                <button
                  key={day.value}
                  type="button"
                  onClick={() => toggleDay(day.value)}
                  className={`px-4 py-2 rounded-lg font-medium transition font-inter text-body-sm ${
                    selectedDays.includes(day.value)
                      ? 'bg-brand-primary dark:bg-brand-primary-dark text-white'
                      : 'bg-container-grey dark:bg-ui-sidebar-dark text-text-primary dark:text-text-primary-dark hover:bg-border dark:hover:bg-container-grey-dark'
                  }`}
                >
                  {day.label}
                </button>
              ))}
            </div>
          </div>

          <div className="space-y-xs">
            <label className="block text-body-sm font-medium text-text-primary dark:text-text-primary-dark font-inter">
              Report Time
              <span className="ml-2 text-body-xs text-text-caption dark:text-text-caption-dark font-inter">
                (Pacific Time, 24-hour format)
              </span>
            </label>
            <select
              value={selectedTime}
              onChange={(e) => setSelectedTime(e.target.value)}
              className="w-full px-3 py-2 border border-border dark:border-border-dark rounded-lg focus:outline-none focus:ring-2 focus:ring-brand-primary dark:focus:ring-brand-primary-dark bg-ui-background dark:bg-ui-background-dark text-text-primary dark:text-text-primary-dark text-body-sm font-inter"
            >
              <option value="">Select time</option>
              {TIME_SLOTS.map(time => (
                <option key={time} value={time}>
                  {time}
                </option>
              ))}
            </select>
          </div>

          <div className="space-y-xs">
            <label className="block text-body-sm font-medium text-text-primary dark:text-text-primary-dark font-inter">
              Product Category
            </label>
            <select
              value={productCategory}
              onChange={(e) => setProductCategory(e.target.value)}
              className="w-full px-3 py-2 border border-border dark:border-border-dark rounded-lg focus:outline-none focus:ring-2 focus:ring-brand-primary dark:focus:ring-brand-primary-dark bg-ui-background dark:bg-ui-background-dark text-text-primary dark:text-text-primary-dark text-body-sm font-inter"
            >
              <option value="">Select category</option>
              {PRODUCT_CATEGORIES.map(category => (
                <option key={category} value={category}>
                  {category}
                </option>
              ))}
            </select>
          </div>

          <div className="space-y-xs">
            <label className="block text-body-sm font-medium text-text-primary dark:text-text-primary-dark font-inter">
              Email Recipients
            </label>
            <div className="flex gap-2">
              <input
                type="email"
                value={newEmail}
                onChange={(e) => {
                  setNewEmail(e.target.value);
                  setError('');
                }}
                onKeyPress={handleKeyPress}
                placeholder="Enter email address"
                className="flex-1 px-3 py-2 border border-border dark:border-border-dark rounded-lg focus:outline-none focus:ring-2 focus:ring-brand-primary dark:focus:ring-brand-primary-dark bg-ui-background dark:bg-ui-background-dark text-text-primary dark:text-text-primary-dark text-body-sm font-inter"
              />
              <Button
                type="button"
                onClick={handleAddEmail}
                variant="primary"
              >
                Add
              </Button>
            </div>
            {error && (
              <div className="flex items-center gap-2 text-body-sm text-brand-error dark:text-brand-error-dark font-inter">
                <AlertCircle className="w-4 h-4" strokeWidth={1.3} />
                {error}
              </div>
            )}
          </div>

          {emails.length > 0 && (
            <div className="space-y-xs">
              <label className="block text-body-sm font-medium text-text-primary dark:text-text-primary-dark font-inter">
                Added Recipients ({emails.length})
              </label>
              <div className="space-y-2">
                {emails.map((email) => (
                  <div
                    key={email}
                    className="flex items-center justify-between px-4 py-3 bg-container-grey dark:bg-ui-sidebar-dark rounded-lg border border-border dark:border-border-dark"
                  >
                    <span className="text-body-sm text-text-primary dark:text-text-primary-dark font-medium font-inter">
                      {email}
                    </span>
                    <button
                      onClick={() => handleRemoveEmail(email)}
                      className="text-text-caption dark:text-text-subtitle-dark hover:text-brand-error dark:hover:text-brand-error-dark transition-colors"
                    >
                      <X className="w-5 h-5" strokeWidth={1.3} />
                    </button>
                  </div>
                ))}
              </div>
            </div>
          )}
        </>
      )}

      <div className="flex justify-between pt-md">
        <Button
          type="button"
          onClick={onBack}
          variant="secondary"
        >
          Back
        </Button>
        <div className="flex gap-3">
          <Button
            type="button"
            onClick={onCancel}
            variant="secondary"
          >
            Cancel
          </Button>
          <Button
            type="button"
            onClick={handleFinish}
            disabled={isSaving}
            variant="primary"
            isLoading={isSaving}
          >
            {isSaving ? 'Saving...' : 'Save'}
          </Button>
        </div>
      </div>
    </div>
  );
};

export default EmailReportingStep;