// apps/client/src/components/app/LoginError.tsx
import React, { useState, useEffect } from 'react';
import env from '@/config/env';
import { AlertCircle, ShieldX, XCircle } from 'lucide-react';

interface LoginErrorProps {
  errorType: string | null;
}

export const LoginError: React.FC<LoginErrorProps> = ({ errorType }) => {
  const [domains, setDomains] = useState<string[]>(env.ALLOWED_DOMAINS.length > 0 
    ? env.ALLOWED_DOMAINS 
    : ['authorized']);

  useEffect(() => {
    if (env.ALLOWED_DOMAINS.length === 0) {
      fetch(`${env.API_URL}/auth/allowed-domains`, {
        credentials: 'include'
      })
        .then(res => res.json())
        .then(data => {
          if (data.success && Array.isArray(data.domains)) {
            setDomains(data.domains);
          }
        })
        .catch(() => {
          // If API fails, keep default message
        });
    }
  }, []);

  if (!errorType) return null;

  const errorConfig: Record<string, {
    icon: React.ReactNode;
    title: string;
    message: string;
  }> = {
    domain: {
      icon: <ShieldX size={20} className="text-[#D72225] dark:text-[#E7686B]" />,
      title: 'Domain Not Authorized',
      message: `Access is restricted to ${domains.join(' or ')} email addresses. Please sign in with an authorized account.`,
    },
    whitelist: {
      icon: <AlertCircle size={20} className="text-[#D72225] dark:text-[#E7686B]" />,
      title: 'Email Not Authorized',
      message: 'Your email address has not been authorized for access. Please contact an administrator to request access.',
    },
    error: {
      icon: <XCircle size={20} className="text-[#D72225] dark:text-[#E7686B]" />,
      title: 'Authentication Failed',
      message: 'An error occurred during sign in. Please try again or contact support if the problem persists.',
    },
  };

  const config = errorConfig[errorType];
  
  if (!config) return null;

  return (
    <div className="bg-[#FFF0F0] dark:bg-[#322526] border-l-4 border-[#D72225] dark:border-[#E24245] rounded-r-lg p-4 mb-4">
      <div className="flex items-start gap-3">
        <div className="flex-shrink-0 mt-0.5">
          {config.icon}
        </div>
        <div>
          <h3 className="text-sm font-medium text-[#D72225] dark:text-[#E7686B]">
            {config.title}
          </h3>
          <p className="mt-1 text-sm text-[#58657D] dark:text-[#BBC0C8]">
            {config.message}
          </p>
        </div>
      </div>
    </div>
  );
};