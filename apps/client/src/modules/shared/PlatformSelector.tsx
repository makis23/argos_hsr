// apps/client/src/shared/PlatformSelector.tsx

import React, { useState, useRef, useEffect } from 'react';
import { ChevronDown } from 'lucide-react';

interface PlatformSelectorProps {
  className?: string;
  value: 'google' | 'microsoft' | 'both';
  onChange: (platform: 'google' | 'microsoft' | 'both') => void;
}

const PlatformSelector: React.FC<PlatformSelectorProps> = ({ 
  className = '',
  value,
  onChange
}) => {
  const [isOpen, setIsOpen] = useState(false);
  const dropdownRef = useRef<HTMLDivElement>(null);

  const platforms = [
    { 
      value: 'google' as const, 
      label: 'Google Ads',
      logo: (
        <svg className="w-5 h-5 mr-2" viewBox="0 0 24 24" xmlns="http://www.w3.org/2000/svg">
          <path d="M12.65 10.2h9.38c.11.6.17 1.23.17 1.95 0 5.53-3.7 9.45-9.55 9.45-5.52 0-10-4.48-10-10s4.48-10 10-10c2.7 0 4.96.99 6.69 2.61l-2.72 2.62c-.74-.71-2.03-1.53-3.97-1.53-3.4 0-6.18 2.82-6.18 6.3s2.78 6.3 6.18 6.3c3.95 0 5.43-2.83 5.66-4.3h-5.66v-3.4z" fill="#4285F4"/>
        </svg>
      )
    },
    { 
      value: 'microsoft' as const, 
      label: 'Microsoft Ads',
      logo: (
        <svg className="w-5 h-5 mr-2" viewBox="0 0 24 24" xmlns="http://www.w3.org/2000/svg">
          <path d="M11.4 11.4H0V0h11.4v11.4z" fill="#F25022"/>
          <path d="M24 11.4H12.6V0H24v11.4z" fill="#7FBA00"/>
          <path d="M11.4 24H0V12.6h11.4V24z" fill="#00A4EF"/>
          <path d="M24 24H12.6V12.6H24V24z" fill="#FFB900"/>
        </svg>
      )
    },
    { 
      value: 'both' as const, 
      label: 'Both',
      logo: (
        <div className="flex mr-2">
          <svg className="w-4 h-4" viewBox="0 0 24 24" xmlns="http://www.w3.org/2000/svg">
            <path d="M12.65 10.2h9.38c.11.6.17 1.23.17 1.95 0 5.53-3.7 9.45-9.55 9.45-5.52 0-10-4.48-10-10s4.48-10 10-10c2.7 0 4.96.99 6.69 2.61l-2.72 2.62c-.74-.71-2.03-1.53-3.97-1.53-3.4 0-6.18 2.82-6.18 6.3s2.78 6.3 6.18 6.3c3.95 0 5.43-2.83 5.66-4.3h-5.66v-3.4z" fill="#4285F4"/>
          </svg>
          <svg className="w-4 h-4 ml-1" viewBox="0 0 24 24" xmlns="http://www.w3.org/2000/svg">
            <path d="M11.4 11.4H0V0h11.4v11.4z" fill="#F25022"/>
            <path d="M24 11.4H12.6V0H24v11.4z" fill="#7FBA00"/>
            <path d="M11.4 24H0V12.6h11.4V24z" fill="#00A4EF"/>
            <path d="M24 24H12.6V12.6H24V24z" fill="#FFB900"/>
          </svg>
        </div>
      )
    }
  ];

  const selectedPlatform = platforms.find(p => p.value === value);

  useEffect(() => {
    const handleClickOutside = (event: MouseEvent) => {
      if (dropdownRef.current && !dropdownRef.current.contains(event.target as Node)) {
        setIsOpen(false);
      }
    };

    document.addEventListener('mousedown', handleClickOutside);
    return () => {
      document.removeEventListener('mousedown', handleClickOutside);
    };
  }, []);

  const handlePlatformSelect = (platform: 'google' | 'microsoft' | 'both') => {
    onChange(platform);
    setIsOpen(false);
  };

  return (
    <div className={`flex flex-col space-y-2 ${className}`}>
      <label className="text-body-sm font-medium text-text-subtitle dark:text-text-primary-dark font-inter">Platform</label>
      <div className="relative" ref={dropdownRef}>
        <button
          type="button"
          onClick={() => setIsOpen(!isOpen)}
          className="w-full px-md py-2 border border-border dark:border-border-dark rounded-md 
                   shadow-sm focus:outline-none focus:ring-2 focus:ring-brand-primary dark:focus:ring-brand-primary-dark 
                   focus:border-brand-primary dark:focus:border-brand-primary-dark 
                   bg-ui-background dark:bg-ui-background-dark 
                   text-text-primary dark:text-text-primary-dark 
                   flex items-center justify-between font-inter text-body-sm"
          aria-label="Select platform"
        >
          <div className="flex items-center">
            {selectedPlatform?.logo}
            <span>{selectedPlatform?.label}</span>
          </div>
          <ChevronDown className={`h-4 w-4 text-icon-inactive dark:text-icon-inactive transition-transform ${isOpen ? 'transform rotate-180' : ''}`} strokeWidth={1.3} />
        </button>

        {isOpen && (
          <div className="absolute z-10 w-full mt-1 bg-ui-background dark:bg-ui-background-dark border border-border dark:border-border-dark rounded-md shadow-lg">
            <div className="py-1">
              {platforms.map((platform) => (
                <div
                  key={platform.value}
                  className={`px-md py-2 flex items-center hover:bg-container-grey dark:hover:bg-ui-sidebar-dark cursor-pointer ${
                    value === platform.value ? 'bg-container-grey dark:bg-ui-sidebar-dark' : ''
                  }`}
                  onClick={() => handlePlatformSelect(platform.value)}
                >
                  {platform.logo}
                  <span className="text-body-sm text-text-primary dark:text-text-primary-dark font-inter">
                    {platform.label}
                  </span>
                </div>
              ))}
            </div>
          </div>
        )}
      </div>
    </div>
  );
};

export default PlatformSelector;