// apps/client/src/modules/argos-v3/client-management/components/ClientWebsitesList.tsx
import React, { useState, useEffect } from 'react';
import { Globe, CheckCircle2, Clock, Plus, Edit, Eye } from 'lucide-react';
import env from '@/config/env';
import { Website2 } from '@argos/types';
import { Button, Loading, Badge } from '@/components/ui';

interface ClientWebsitesListProps {
  clientId: number;
  clientName: string;
  onAddWebsite: () => void;
  onEditWebsite: (websiteId: number) => void;
  onViewWebsite: (websiteId: number) => void;  
  onBack: () => void;
}

const ClientWebsitesList: React.FC<ClientWebsitesListProps> = ({ 
  clientId, 
  clientName,
  onAddWebsite,
  onEditWebsite,
  onViewWebsite,
  onBack 
}) => {
  const [websites, setWebsites] = useState<Website2[]>([]);
  const [isLoading, setIsLoading] = useState(true);
  const [error, setError] = useState('');

  useEffect(() => {
    fetchWebsites();
  }, [clientId]);

  const fetchWebsites = async () => {
    setIsLoading(true);
    setError('');
    try {
      const response = await fetch(`${env.API_URL}/api/argos-v3/clients/${clientId}/websites`, {
        credentials: 'include'
      });
      const data = await response.json();
      if (data.success) {
        setWebsites(data.data);
      } else {
        setError(data.error || 'Failed to fetch websites');
      }
    } catch (err) {
      setError('An error occurred while fetching websites');
      console.error('Error fetching websites:', err);
    } finally {
      setIsLoading(false);
    }
  };

  const formatDate = (dateString: string | null | undefined) => {
    if (!dateString) return '—';
    const date = new Date(dateString);
    return date.toLocaleDateString('en-US', { 
      month: 'short', 
      day: 'numeric', 
      year: 'numeric' 
    });
  };

  if (isLoading) {
    return (
      <div className="bg-ui-background dark:bg-ui-background-dark rounded-lg shadow-sm p-12 border border-border dark:border-border-dark">
        <Loading />
      </div>
    );
  }

  return (
    <div className="space-y-md-2">
      <div className="bg-ui-background dark:bg-ui-background-dark rounded-lg shadow-sm p-md-2 border border-border dark:border-border-dark">
        <div className="flex items-center justify-between mb-xs">
          <div>
            <h2 className="text-heading-md text-text-primary dark:text-text-primary-dark font-inter font-medium">
              {clientName}
            </h2>
            <p className="text-body-sm text-text-subtitle dark:text-text-subtitle-dark mt-1 font-inter">
              {websites.length} {websites.length === 1 ? 'website' : 'websites'}
            </p>
          </div>
          <div className="flex gap-3">
            <Button
              onClick={onBack}
              variant="secondary"
            >
              Back to Clients
            </Button>
            <Button
              onClick={onAddWebsite}
              variant="primary"
              leftIcon={<Plus className="w-5 h-5" />}
            >
              Add Website
            </Button>
          </div>
        </div>
      </div>

      {error && (
        <div className="bg-container-error-muted dark:bg-container-error-muted-dark border border-border-error dark:border-border-error-dark rounded-lg p-md">
          <p className="text-body-sm text-text-error dark:text-text-error-dark font-inter">{error}</p>
        </div>
      )}

      <div className="bg-ui-background dark:bg-ui-background-dark rounded-lg shadow-sm overflow-hidden border border-border dark:border-border-dark">
        {websites.length === 0 ? (
          <div className="text-center py-12">
            <Globe className="w-12 h-12 text-text-inactive dark:text-text-inactive-dark mx-auto mb-md" strokeWidth={1.3} />
            <p className="text-text-subtitle dark:text-text-subtitle-dark mb-md text-body-sm font-inter">
              No websites yet
            </p>
            <Button
              onClick={onAddWebsite}
              variant="primary"
              leftIcon={<Plus className="w-5 h-5" />}
            >
              Add Your First Website
            </Button>
          </div>
        ) : (
          <table className="w-full">
            <thead className="bg-container-grey dark:bg-ui-sidebar-dark">
              <tr>
                <th className="px-6 py-3 text-left text-body-xs font-medium text-text-subtitle dark:text-text-subtitle-dark uppercase tracking-wider font-inter">
                  Website Name
                </th>
                <th className="px-6 py-3 text-left text-body-xs font-medium text-text-subtitle dark:text-text-subtitle-dark uppercase tracking-wider font-inter">
                  Domain
                </th>
                <th className="px-6 py-3 text-left text-body-xs font-medium text-text-subtitle dark:text-text-subtitle-dark uppercase tracking-wider font-inter">
                  Platform
                </th>
                <th className="px-6 py-3 text-left text-body-xs font-medium text-text-subtitle dark:text-text-subtitle-dark uppercase tracking-wider font-inter">
                  Status
                </th>
                <th className="px-6 py-3 text-left text-body-xs font-medium text-text-subtitle dark:text-text-subtitle-dark uppercase tracking-wider font-inter">
                  Last Modified
                </th>
                <th className="px-6 py-3 text-left text-body-xs font-medium text-text-subtitle dark:text-text-subtitle-dark uppercase tracking-wider font-inter">
                  Action
                </th>
              </tr>
            </thead>
            <tbody className="bg-ui-background dark:bg-ui-background-dark divide-y divide-divider dark:divide-divider-dark">
              {websites.map((website) => (
                <tr key={website.id} className="hover:bg-container-grey dark:hover:bg-ui-sidebar-dark">
                  <td className="px-6 py-4 whitespace-nowrap">
                    <div className="flex items-center gap-2">
                      <Globe className="w-4 h-4 text-text-inactive dark:text-text-inactive-dark" strokeWidth={1.3} />
                      <span className="text-body-sm font-medium text-text-primary dark:text-text-primary-dark font-inter">
                        {website.name}
                      </span>
                    </div>
                  </td>
                  <td className="px-6 py-4 whitespace-nowrap">
                    <span className="text-body-sm text-text-primary dark:text-text-primary-dark font-inter">
                      {website.domain}
                    </span>
                  </td>
                  <td className="px-6 py-4 whitespace-nowrap">
                    <span className="text-body-sm text-text-primary dark:text-text-primary-dark font-inter">
                      {website.platform}
                    </span>
                  </td>
                  <td className="px-6 py-4 whitespace-nowrap">
                    {website.onboarding_completed ? (
                      <Badge variant="success" icon={CheckCircle2}>
                        Complete
                      </Badge>
                    ) : (
                      <Badge variant="warning" icon={Clock}>
                        Incomplete
                      </Badge>
                    )}
                  </td>
                  <td className="px-6 py-4 whitespace-nowrap">
                    <span className="text-body-sm text-text-caption dark:text-text-caption-dark font-inter">
                      {formatDate(website.last_modified_at)}
                    </span>
                  </td>
                  <td className="px-6 py-4 whitespace-nowrap">
                    <div className="flex items-center gap-2">
                      <button
                        onClick={() => onViewWebsite(website.id)}
                        className="text-text-caption dark:text-text-subtitle-dark hover:text-brand-primary dark:hover:text-brand-primary-dark transition-colors"
                        title="View Details"
                      >
                        <Eye className="w-5 h-5" strokeWidth={1.3} />
                      </button>
                      <button
                        onClick={() => onEditWebsite(website.id)}
                        className="text-text-caption dark:text-text-subtitle-dark hover:text-brand-primary dark:hover:text-brand-primary-dark transition-colors"
                        title="Edit Website"
                      >
                        <Edit className="w-5 h-5" strokeWidth={1.3} />
                      </button>
                    </div>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </div>
    </div>
  );
};

export default ClientWebsitesList;