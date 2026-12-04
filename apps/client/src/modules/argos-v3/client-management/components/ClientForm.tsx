// apps/client/src/modules/argos-v3/client-management/components/ClientForm.tsx
import React, { useState } from 'react';
import { AlertCircle } from 'lucide-react';
import { Button } from '@/components/ui';

interface ClientFormProps {
  onNext: (data: { name: string; status: string; business_type: string }) => void;
  onCancel: () => void;
}

const BUSINESS_TYPES = ['B2B', 'B2C', 'D2C', 'Other'];

const ClientForm: React.FC<ClientFormProps> = ({ onNext, onCancel }) => {
  const [name, setName] = useState('');
  const [businessType, setBusinessType] = useState('');
  const [errors, setErrors] = useState<{ [key: string]: string }>({});
  const [isSubmitting, setIsSubmitting] = useState(false);

  const validate = (): boolean => {
    const newErrors: { [key: string]: string } = {};

    if (!name.trim()) {
      newErrors.name = 'Client name is required';
    } else if (name.trim().length < 2) {
      newErrors.name = 'Client name must be at least 2 characters';
    } else if (name.trim().length > 30) {
      newErrors.name = 'Client name must be less than 30 characters';
    }

    if (!businessType) {
      newErrors.businessType = 'Business type is required';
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
        status: 'Active',
        business_type: businessType
      });
    } finally {
      setIsSubmitting(false);
    }
  };

  return (
    <div className="bg-ui-background dark:bg-ui-background-dark rounded-lg shadow-sm p-md-2 border border-border dark:border-border-dark">
      <div className="mb-md-2">
        <h2 className="text-heading-md text-text-primary dark:text-text-primary-dark font-inter font-medium mb-xs">
          Add a Client
        </h2>
        <p className="text-body-sm text-text-subtitle dark:text-text-subtitle-dark font-inter">
          Set up a new client profile with key details
        </p>
      </div>

      <form onSubmit={handleSubmit} className="space-y-md-2">
        <div className="space-y-xs">
          <label className="block text-body-sm font-medium text-text-primary dark:text-text-primary-dark font-inter">
            Client Name <span className="text-brand-error dark:text-brand-error-dark">*</span>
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
            Business Type <span className="text-brand-error dark:text-brand-error-dark">*</span>
          </label>
          <select
            value={businessType}
            onChange={(e) => setBusinessType(e.target.value)}
            className={`w-full px-3 py-2 border rounded-lg focus:outline-none focus:ring-2 ${
              errors.businessType 
                ? 'border-border-error dark:border-border-error-dark focus:ring-border-error dark:focus:ring-border-error-dark' 
                : 'border-border dark:border-border-dark focus:ring-brand-primary dark:focus:ring-brand-primary-dark'
            } bg-ui-background dark:bg-ui-background-dark text-text-primary dark:text-text-primary-dark text-body-sm font-inter`}
          >
            <option value="">Select Business Type</option>
            {BUSINESS_TYPES.map((type) => (
              <option key={type} value={type}>
                {type}
              </option>
            ))}
          </select>
          {errors.businessType && (
            <div className="flex items-center gap-2 text-body-sm text-brand-error dark:text-brand-error-dark font-inter">
              <AlertCircle className="w-4 h-4" strokeWidth={1.3} />
              {errors.businessType}
            </div>
          )}
        </div>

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
            {isSubmitting ? 'Saving...' : 'Next'}
          </Button>
        </div>
      </form>
    </div>
  );
};

export default ClientForm;