// apps/client/src/modules/argos-v3/client-management/ClientManagement.tsx
import React, { useState } from 'react';
import { Plus } from 'lucide-react';
import ClientList from './components/ClientList';
import ClientForm from './components/ClientForm';
import WebsiteOnboarding from './components/WebsiteOnboarding';
import ClientWebsitesList from './components/ClientWebsitesList';
import OnboardingSuccessPage from './components/OnboardingSuccessPage';
import env from '@/config/env';
import WebsiteSummary from './components/WebsiteSummary';
import { Button } from '@/components/ui';

type ViewState = 
  | { type: 'list' }
  | { type: 'add-client' }
  | { type: 'add-website'; clientId: number }
  | { type: 'edit-website'; clientId: number; websiteId: number }
  | { type: 'view-client'; clientId: number; clientName: string }
  | { type: 'view-website'; websiteId: number }
  | { type: 'onboarding-success'; clientId: number; websiteId: number };

const ClientManagement: React.FC = () => {
  const [view, setView] = useState<ViewState>({ type: 'list' });
  const [error, setError] = useState('');

  const handleAddClient = () => {
    setView({ type: 'add-client' });
  };
  const handleViewWebsite = (websiteId: number) => {
    setView({ type: 'view-website', websiteId });
  };

  const handleClientFormNext = async (data: { name: string; status: string; business_type: string }) => {
    setError('');
    try {
      const response = await fetch(`${env.API_URL}/api/argos-v3/clients`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        credentials: 'include',
        body: JSON.stringify(data)
      });

      const result = await response.json();
      if (result.success) {
        setView({ 
          type: 'add-website', 
          clientId: result.data.record_id
        });
      } else {
        setError(result.error || 'Failed to create client');
      }
    } catch (err) {
      setError('An error occurred while creating client');
      console.error('Error creating client:', err);
    }
  };

  const handleEditClient = async (clientId: number) => {
    setError('');
    try {
      const response = await fetch(`${env.API_URL}/api/argos-v3/clients/${clientId}/websites`, {
        credentials: 'include'
      });
      const data = await response.json();
      
      if (data.success && data.data.length > 0) {
        const incompleteWebsite = data.data.find((w: any) => !w.onboarding_completed);
        const websiteToEdit = incompleteWebsite || data.data[0];
        
        setView({ 
          type: 'edit-website', 
          clientId: clientId,
          websiteId: websiteToEdit.id
        });
      } else {
        setView({ type: 'add-website', clientId });
      }
    } catch (err) {
      setError('Failed to load client data');
      console.error('Error fetching client websites:', err);
    }
  };

  const handleViewClient = async (clientId: number, clientName: string) => {
    setView({ 
      type: 'view-client', 
      clientId: clientId,
      clientName: clientName
    });
  };

  const handleAddWebsite = (clientId: number) => {
    setView({ type: 'add-website', clientId });
  };

  const handleEditWebsite = (clientId: number, websiteId: number) => {
    setView({ type: 'edit-website', clientId, websiteId });
  };

  const handleWebsiteOnboardingComplete = async (clientId: number, websiteId: number) => {
    try {
      const response = await fetch(`${env.API_URL}/api/argos-v3/websites/${websiteId}/onboarding-status`, {
        credentials: 'include'
      });
      const data = await response.json();
      
      if (data.success && data.data.completionPercentage === 100) {
        setView({ type: 'onboarding-success', clientId, websiteId });
      } else {
        const clientsResponse = await fetch(`${env.API_URL}/api/argos-v3/clients`, {
          credentials: 'include'
        });
        const clientsData = await clientsResponse.json();
        if (clientsData.success) {
          const client = clientsData.data.find((c: any) => c.record_id === clientId);
          if (client) {
            setView({ 
              type: 'view-client', 
              clientId: clientId,
              clientName: client.name
            });
          } else {
            setView({ type: 'list' });
          }
        } else {
          setView({ type: 'list' });
        }
      }
    } catch (err) {
      console.error('Error checking onboarding completion:', err);
      setView({ type: 'list' });
    }
  };

  const handleSuccessPageBack = async (clientId: number) => {
    try {
      const response = await fetch(`${env.API_URL}/api/argos-v3/clients`, {
        credentials: 'include'
      });
      const data = await response.json();
      if (data.success) {
        const client = data.data.find((c: any) => c.record_id === clientId);
        if (client) {
          setView({ 
            type: 'view-client', 
            clientId: clientId,
            clientName: client.name
          });
        } else {
          setView({ type: 'list' });
        }
      } else {
        setView({ type: 'list' });
      }
    } catch (err) {
      console.error('Error fetching client:', err);
      setView({ type: 'list' });
    }
  };

  const handleSuccessPageEdit = (clientId: number, websiteId: number) => {
    setView({ type: 'edit-website', clientId, websiteId });
  };

  const handleCancel = () => {
    setView({ type: 'list' });
  };

  const handleBackToList = () => {
    setView({ type: 'list' });
  };

  return (
    <div className="space-y-md-2">
      <div className="bg-ui-background dark:bg-ui-background-dark rounded-lg shadow-sm p-md-2 border border-border dark:border-border-dark">
        <div className="flex items-center justify-between mb-xs">
          <div>
            <h1 className="text-heading-md text-text-primary dark:text-text-primary-dark font-inter font-medium">
              Client Management Dashboard
            </h1>
            <p className="text-body-sm text-text-subtitle dark:text-text-subtitle-dark mt-1 font-inter">
              Manage clients, websites, and all related assets in one place
            </p>
          </div>
          {view.type === 'list' && (
            <Button 
              onClick={handleAddClient}
              variant="primary"
              leftIcon={<Plus className="w-5 h-5" />}
            >
              Add Client
            </Button>
          )}
        </div>
      </div>

      {error && (
        <div className="bg-container-error-muted dark:bg-container-error-muted-dark border-l-4 border-brand-error dark:border-brand-error-dark p-md rounded">
          <p className="text-body-sm text-brand-error dark:text-brand-error-dark font-inter">{error}</p>
        </div>
      )}

      {view.type === 'list' && (
        <ClientList 
          onAddWebsite={handleAddWebsite}
          onEditClient={handleEditClient}
          onViewClient={handleViewClient}
        />
      )}

      {view.type === 'add-client' && (
        <ClientForm 
          onNext={handleClientFormNext}
          onCancel={handleCancel}
        />
      )}

      {view.type === 'add-website' && (
        <WebsiteOnboarding
          clientId={view.clientId}
          onComplete={handleWebsiteOnboardingComplete}
          onCancel={handleCancel}
        />
      )}

      {view.type === 'edit-website' && (
        <WebsiteOnboarding
          clientId={view.clientId}
          websiteId={view.websiteId}
          onComplete={handleWebsiteOnboardingComplete}
          onCancel={handleCancel}
        />
      )}

    {view.type === 'view-client' && (
  <ClientWebsitesList
    clientId={view.clientId}
    clientName={view.clientName}
    onAddWebsite={() => handleAddWebsite(view.clientId)}
    onEditWebsite={(websiteId) => handleEditWebsite(view.clientId, websiteId)}
    onViewWebsite={handleViewWebsite}
    onBack={handleBackToList}
  />
)}

      {view.type === 'onboarding-success' && (
        <OnboardingSuccessPage
          websiteId={view.websiteId}
          clientId={view.clientId}
          onBack={() => handleSuccessPageBack(view.clientId)}
          onEdit={() => handleSuccessPageEdit(view.clientId, view.websiteId)}
        />
      )}

{view.type === 'view-website' && (
  <WebsiteSummary
    websiteId={view.websiteId}
    onBack={handleBackToList}
  />
)}

    </div>
  );
};

export default ClientManagement;