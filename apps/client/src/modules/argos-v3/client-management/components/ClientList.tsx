// apps/client/src/modules/argos-v3/client-management/components/ClientList.tsx
import React, { useState, useEffect, useMemo } from 'react';
import { Search, ChevronDown, Globe, Loader } from 'lucide-react';
import { Client2 } from '@argos/types';
import env from '@/config/env';
import ActionMenu from './ActionMenu';
import { Badge } from '@/components/ui/badge';

interface ClientListProps {
  onAddWebsite: (clientId: number) => void;
  onEditClient: (clientId: number) => void;
  onViewClient: (clientId: number, clientName: string) => void;
}

const ClientList: React.FC<ClientListProps> = ({ onAddWebsite, onEditClient, onViewClient }) => {
  const [clients, setClients] = useState<Client2[]>([]);
  const [searchTerm, setSearchTerm] = useState('');
  const [statusFilter, setStatusFilter] = useState('Active');
  const [sortBy, setSortBy] = useState('Last Modified');
  const [isLoading, setIsLoading] = useState(true);
  const [error, setError] = useState('');

  useEffect(() => {
    fetchClients();
  }, []);

  const fetchClients = async () => {
    setIsLoading(true);
    setError('');
    try {
      const response = await fetch(`${env.API_URL}/api/argos-v3/clients`, {
        credentials: 'include'
      });
      const data = await response.json();
      if (data.success) {
        setClients(data.data);
      } else {
        setError(data.error || 'Failed to fetch clients');
      }
    } catch (err) {
      setError('An error occurred while fetching clients');
      console.error('Error fetching clients:', err);
    } finally {
      setIsLoading(false);
    }
  };

  const filteredAndSortedClients = useMemo(() => {
    let filtered = clients;
  
    if (searchTerm) {
      filtered = filtered.filter(client =>
        client.name.toLowerCase().includes(searchTerm.toLowerCase())
      );
    }
  
    if (statusFilter === 'Active') {
      filtered = filtered.filter(client => client.status === 'Active');
    } else if (statusFilter === 'Inactive') {
      filtered = filtered.filter(client => client.status === 'Inactive');
    } else if (statusFilter === 'Needs Attention') {
      filtered = filtered.filter(client => client.needs_attention);
    }
  
    const sorted = [...filtered];
    if (sortBy === 'Last Modified') {
      sorted.sort((a, b) => {
        if (!a.last_modified && !b.last_modified) return 0;
        if (!a.last_modified) return 1;
        if (!b.last_modified) return -1;
        return new Date(b.last_modified).getTime() - new Date(a.last_modified).getTime();
      });
    } else if (sortBy === 'Recently Added') {
      sorted.sort((a, b) => b.record_id - a.record_id);
    }
  
    return sorted;
  }, [clients, searchTerm, statusFilter, sortBy]);

  const formatDate = (dateString: string | null | undefined) => {
    if (!dateString) return '—';
    
    const date = new Date(dateString);
    const now = new Date();
    const diffTime = Math.abs(now.getTime() - date.getTime());
    const diffDays = Math.floor(diffTime / (1000 * 60 * 60 * 24));

    if (diffDays === 0) return 'Today';
    if (diffDays === 1) return 'Yesterday';
    if (diffDays < 7) return `${diffDays} days ago`;
    if (diffDays < 30) return `${Math.floor(diffDays / 7)} weeks ago`;
    if (diffDays < 365) return `${Math.floor(diffDays / 30)} months ago`;
    return `${Math.floor(diffDays / 365)} years ago`;
  };

  const renderLastModifiedBy = (client: Client2) => {
    if (!client.last_modified_by_name) {
      return (
        <div className="flex items-center gap-3">
          <div className="w-8 h-8 rounded-full bg-container-grey dark:bg-container-grey-dark flex items-center justify-center">
            <span className="text-body-xs text-text-caption dark:text-text-caption-dark">—</span>
          </div>
          <div className="text-body-sm text-text-caption dark:text-text-caption-dark">
            {formatDate(client.last_modified)}
          </div>
        </div>
      );
    }

    return (
      <div className="flex items-center gap-3">
        {client.last_modified_by_picture ? (
          <img
            src={client.last_modified_by_picture}
            alt={client.last_modified_by_name}
            className="w-8 h-8 rounded-full"
            referrerPolicy="no-referrer"
          />
        ) : (
          <div className="w-8 h-8 rounded-full bg-brand-primary dark:bg-brand-primary-dark flex items-center justify-center text-white text-body-xs font-medium">
            {client.last_modified_by_name.substring(0, 2).toUpperCase()}
          </div>
        )}
        <div>
          <div className="text-body-sm font-medium text-text-primary dark:text-text-primary-dark">
            {client.last_modified_by_name}
          </div>
          <div className="text-body-xs text-text-caption dark:text-text-caption-dark">
            {formatDate(client.last_modified)}
          </div>
        </div>
      </div>
    );
  };

  if (isLoading) {
    return (
      <div className="bg-container-white dark:bg-container-grey-dark rounded-lg shadow-sm p-12">
        <div className="flex items-center justify-center">
          <Loader className="w-8 h-8 text-brand-primary dark:text-brand-primary-dark animate-spin" />
        </div>
      </div>
    );
  }

  return (
    <div className="space-y-6">
      <div className="flex items-center gap-4">
        <div className="relative flex-1">
          <Search className="absolute left-3 top-1/2 transform -translate-y-1/2 text-text-inactive dark:text-text-inactive-dark w-5 h-5" />
          <input
            type="text"
            placeholder="Search clients by name..."
            value={searchTerm}
            onChange={(e) => setSearchTerm(e.target.value)}
            className="w-full pl-10 pr-4 py-2 bg-container-white dark:bg-container-grey-dark border border-border dark:border-border-dark rounded-lg focus:outline-none focus:ring-2 focus:ring-brand-primary dark:focus:ring-brand-primary-dark text-text-primary dark:text-text-primary-dark text-body-sm"
          />
        </div>

        <div className="relative">
          <select
            value={statusFilter}
            onChange={(e) => setStatusFilter(e.target.value)}
            className="appearance-none px-4 py-2 pr-10 bg-container-white dark:bg-container-grey-dark border border-border dark:border-border-dark rounded-lg focus:outline-none focus:ring-2 focus:ring-brand-primary dark:focus:ring-brand-primary-dark text-body-sm font-medium text-text-subtitle dark:text-text-subtitle-dark cursor-pointer"
          >
            <option value="All">Status: All</option>
            <option value="Active">Status: Active</option>
            <option value="Inactive">Status: Inactive</option>
            <option value="Needs Attention">Status: Needs Attention</option>
          </select>
          <ChevronDown className="absolute right-3 top-1/2 transform -translate-y-1/2 w-4 h-4 text-text-inactive dark:text-text-inactive-dark pointer-events-none" />
        </div>

        <div className="relative">
          <select
            value={sortBy}
            onChange={(e) => setSortBy(e.target.value)}
            className="appearance-none px-4 py-2 pr-10 bg-container-white dark:bg-container-grey-dark border border-border dark:border-border-dark rounded-lg focus:outline-none focus:ring-2 focus:ring-brand-primary dark:focus:ring-brand-primary-dark text-body-sm font-medium text-text-subtitle dark:text-text-subtitle-dark cursor-pointer"
          >
            <option value="Last Modified">Last Modified</option>
            <option value="Recently Added">Recently Added</option>
          </select>
          <ChevronDown className="absolute right-3 top-1/2 transform -translate-y-1/2 w-4 h-4 text-text-inactive dark:text-text-inactive-dark pointer-events-none" />
        </div>
      </div>

      {error && (
        <div className="bg-container-error-muted dark:bg-container-error-muted-dark border border-border-error dark:border-border-error-dark rounded-lg p-4">
          <p className="text-body-sm text-text-error dark:text-text-error-dark">{error}</p>
        </div>
      )}

      <div className="bg-container-white dark:bg-container-grey-dark rounded-lg shadow-sm overflow-hidden border border-border dark:border-border-dark h-[650px] flex flex-col">
        <div className="overflow-y-auto flex-1">
          <table className="w-full relative">
            <thead className="sticky top-0 z-10 bg-container-grey dark:bg-ui-sidebar-dark shadow-sm">
              <tr>
                <th className="px-6 py-3 text-left text-body-xs font-medium text-text-subtitle dark:text-text-subtitle-dark uppercase tracking-wider bg-container-grey dark:bg-ui-sidebar-dark">
                  Client
                </th>
                <th className="px-6 py-3 text-left text-body-xs font-medium text-text-subtitle dark:text-text-subtitle-dark uppercase tracking-wider bg-container-grey dark:bg-ui-sidebar-dark">
                  Websites
                </th>
                <th className="px-6 py-3 text-left text-body-xs font-medium text-text-subtitle dark:text-text-subtitle-dark uppercase tracking-wider bg-container-grey dark:bg-ui-sidebar-dark">
                  Last Modified
                </th>
                <th className="px-6 py-3 text-left text-body-xs font-medium text-text-subtitle dark:text-text-subtitle-dark uppercase tracking-wider bg-container-grey dark:bg-ui-sidebar-dark">
                  Status
                </th>
                <th className="px-6 py-3 text-left text-body-xs font-medium text-text-subtitle dark:text-text-subtitle-dark uppercase tracking-wider bg-container-grey dark:bg-ui-sidebar-dark">
                  Action
                </th>
              </tr>
            </thead>
            <tbody className="bg-container-white dark:bg-container-grey-dark divide-y divide-divider dark:divide-divider-dark">
              {filteredAndSortedClients.length === 0 ? (
                <tr>
                  <td colSpan={5} className="px-6 py-12 text-center">
                    <p className="text-text-caption dark:text-text-caption-dark text-body-sm">
                      {searchTerm || statusFilter !== 'All' 
                        ? 'No clients found matching your filters' 
                        : 'No clients yet'}
                    </p>
                  </td>
                </tr>
              ) : (
                filteredAndSortedClients.map((client) => (
                  <tr key={client.id} className="hover:bg-container-grey dark:hover:bg-ui-sidebar-dark">
                    <td className="px-6 py-4 whitespace-nowrap">
                      <button
                        onClick={() => onViewClient(client.record_id, client.name)}
                        className="flex items-center gap-2 text-left hover:opacity-80 transition"
                      >
                        <Globe className="w-4 h-4 text-text-inactive dark:text-text-inactive-dark" />
                        <span className="text-body-sm font-medium text-brand-primary dark:text-brand-primary-dark hover:underline">
                          {client.name}
                        </span>
                      </button>
                    </td>
                    <td className="px-6 py-4 whitespace-nowrap">
                      <span className="text-body-sm text-text-primary dark:text-text-primary-dark">
                        {client.website_count}
                      </span>
                    </td>
                    <td className="px-6 py-4 whitespace-nowrap">
                      {renderLastModifiedBy(client)}
                    </td>
                    <td className="px-6 py-4 whitespace-nowrap">
                      {client.status === 'Inactive' ? (
                        <Badge variant="neutral">Inactive</Badge>
                      ) : client.needs_attention ? (
                        <Badge variant="warning">Needs attention</Badge>
                      ) : (
                        <Badge variant="success">Active</Badge>
                      )}
                    </td>
                    <td className="px-6 py-4 whitespace-nowrap text-right text-body-sm font-medium">
                      <ActionMenu 
                        clientId={client.record_id} 
                        clientStatus={client.status}
                        onAddWebsite={() => onAddWebsite(client.record_id)}
                        onEditClient={() => onEditClient(client.record_id)}
                        onViewClient={() => onViewClient(client.record_id, client.name)}
                        onStatusChange={fetchClients}
                      />
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
};

export default ClientList;