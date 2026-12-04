// apps/client/src/modules/argos-v3/client-management/components/ActionMenu.tsx
import React, { useState, useRef, useEffect } from 'react';
import { MoreVertical, Eye, Edit, Plus, Power, Loader } from 'lucide-react';
import env from '@/config/env';

interface ActionMenuProps {
  clientId: number;
  clientStatus: string;
  onAddWebsite: () => void;
  onEditClient: () => void;
  onViewClient: () => void;
  onStatusChange: () => void;
}

const ActionMenu: React.FC<ActionMenuProps> = ({ 
  clientId, 
  clientStatus,
  onAddWebsite, 
  onEditClient, 
  onViewClient,
  onStatusChange 
}) => {
  const [isOpen, setIsOpen] = useState(false);
  const [isUpdating, setIsUpdating] = useState(false);
  const menuRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const handleClickOutside = (event: MouseEvent) => {
      if (menuRef.current && !menuRef.current.contains(event.target as Node)) {
        setIsOpen(false);
      }
    };

    document.addEventListener('mousedown', handleClickOutside);
    return () => document.removeEventListener('mousedown', handleClickOutside);
  }, []);

  const handleAddWebsite = () => {
    setIsOpen(false);
    onAddWebsite();
  };

  const handleEditClient = () => {
    setIsOpen(false);
    onEditClient();
  };

  const handleViewClient = () => {
    setIsOpen(false);
    onViewClient();
  };

  const handleToggleStatus = async () => {
    const newStatus = clientStatus === 'Active' ? 'Inactive' : 'Active';
    setIsUpdating(true);

    try {
      const response = await fetch(`${env.API_URL}/api/argos-v3/clients/${clientId}/status`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        credentials: 'include',
        body: JSON.stringify({ status: newStatus })
      });

      const data = await response.json();
      if (data.success) {
        onStatusChange();
        setIsOpen(false);
      } else {
        console.error('Failed to update status:', data.error);
      }
    } catch (err) {
      console.error('Error updating status:', err);
    } finally {
      setIsUpdating(false);
    }
  };

  return (
    <div className="relative" ref={menuRef}>
      <button
        onClick={() => setIsOpen(!isOpen)}
        className="text-text-caption dark:text-text-subtitle-dark hover:text-text-subtitle dark:hover:text-text-primary-dark transition-colors"
      >
        <MoreVertical className="w-5 h-5" strokeWidth={1.3} />
      </button>

      {isOpen && (
        <div className="absolute right-0 mt-2 w-56 bg-ui-background dark:bg-ui-sidebar-dark rounded-lg shadow-lg border border-border dark:border-border-dark z-10">
          <div className="py-1">
            <button
              onClick={handleViewClient}
              className="w-full px-4 py-2 text-left text-body-sm text-text-primary dark:text-text-primary-dark hover:bg-container-grey dark:hover:bg-container-grey-dark flex items-center gap-2 transition-colors font-inter"
            >
              <Eye className="w-4 h-4" strokeWidth={1.3} />
              View Client
            </button>
            <button
              onClick={handleEditClient}
              className="w-full px-4 py-2 text-left text-body-sm text-text-primary dark:text-text-primary-dark hover:bg-container-grey dark:hover:bg-container-grey-dark flex items-center gap-2 transition-colors font-inter"
            >
              <Edit className="w-4 h-4" strokeWidth={1.3} />
              Edit Client
            </button>
            <hr className="my-1 border-divider dark:border-divider-dark" />
            <button
              onClick={handleAddWebsite}
              className="w-full px-4 py-2 text-left text-body-sm text-text-primary dark:text-text-primary-dark hover:bg-container-grey dark:hover:bg-container-grey-dark flex items-center gap-2 transition-colors font-inter"
            >
              <Plus className="w-4 h-4" strokeWidth={1.3} />
              Add Website
            </button>
            <hr className="my-1 border-divider dark:border-divider-dark" />
            <button
              onClick={handleToggleStatus}
              disabled={isUpdating}
              className="w-full px-4 py-2 text-left text-body-sm text-text-primary dark:text-text-primary-dark hover:bg-container-grey dark:hover:bg-container-grey-dark flex items-center gap-2 transition-colors disabled:opacity-50 disabled:cursor-not-allowed font-inter"
            >
              {isUpdating ? (
                <Loader className="w-4 h-4 animate-spin" strokeWidth={1.3} />
              ) : (
                <Power className="w-4 h-4" strokeWidth={1.3} />
              )}
              {isUpdating 
                ? 'Updating...' 
                : clientStatus === 'Active' 
                  ? 'Set as Inactive' 
                  : 'Set as Active'
              }
            </button>
          </div>
        </div>
      )}
    </div>
  );
};

export default ActionMenu;