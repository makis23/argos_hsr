// apps/client/src/modules/argos-v3/client-management/components/onboarding-steps/AccountTeamStep.tsx
import React, { useState, useEffect, useRef } from 'react';
import { AlertCircle, ChevronDown, Loader, X } from 'lucide-react';
import env from '@/config/env';
import { Button } from '@/components/ui';
import type { EditableRoleHolder, WebsiteRole, WebsiteRoleHolder } from '@argos/types';
import RoleHoldersEditor from '@/modules/clients/shared/RoleHoldersEditor';

interface AccountTeamStepProps {
  websiteId: number;
  onFinish: () => void;
  onBack: () => void;
  onCancel: () => void;
}

interface SlackChannel {
  id: string;
  name: string;
  is_private: boolean;
}

interface SlackMember {
  id: string;
  name: string;
  profile_picture: string | null;
}

/** The roles with history, edited here with the same holder editor as Team Directory. */
const ROLE_ROWS: Array<{ role: WebsiteRole; label: string; required?: boolean }> = [
  { role: 'CSM', label: 'Client Success Manager', required: true },
  { role: 'SEM_ANALYST', label: 'SEM Analyst' },
  { role: 'SEM_SPECIALIST', label: 'SEM Specialist' },
  { role: 'SEO_ANALYST', label: 'SEO Analyst' },
  { role: 'SEO_SPECIALIST', label: 'SEO Specialist' },
];

const AccountTeamStep: React.FC<AccountTeamStepProps> = ({
  websiteId,
  onFinish,
  onBack,
  onCancel
}) => {
  const [channels, setChannels] = useState<SlackChannel[]>([]);
  const [members, setMembers] = useState<SlackMember[]>([]);
  const [selectedChannel, setSelectedChannel] = useState('');
  const [selectedProductDataAnalyst, setSelectedProductDataAnalyst] = useState('');
  const [channelNote, setChannelNote] = useState('');
  /** Each role's holders, as loaded and then as edited. */
  const [roleHolders, setRoleHolders] = useState<Partial<Record<WebsiteRole, EditableRoleHolder[]>>>({});
  /** Roles edited in this step: only these are sent on Finish, so untouched roles never change. */
  const [editedRoles, setEditedRoles] = useState<WebsiteRole[]>([]);
  const [editingRole, setEditingRole] = useState<WebsiteRole | null>(null);
  /** The 'YYYY-MM-DD' each edited role's change takes effect. */
  const [roleEffectiveFrom, setRoleEffectiveFrom] = useState<Partial<Record<WebsiteRole, string>>>({});
  const [error, setError] = useState('');
  const [isLoading, setIsLoading] = useState(true);
  const [isSaving, setIsSaving] = useState(false);
  const [showProductDataDropdown, setShowProductDataDropdown] = useState(false);

  const productDataDropdownRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    fetchData();
  }, [websiteId]);

  useEffect(() => {
    const handleClickOutside = (event: MouseEvent) => {
      if (productDataDropdownRef.current && !productDataDropdownRef.current.contains(event.target as Node)) {
        setShowProductDataDropdown(false);
      }
    };

    document.addEventListener('mousedown', handleClickOutside);
    return () => {
      document.removeEventListener('mousedown', handleClickOutside);
    };
  }, []);

  const fetchData = async () => {
    setIsLoading(true);
    try {
      const channelsResponse = await fetch(`${env.API_URL}/api/argos-v3/slack/channels`, {
        credentials: 'include'
      });
      const channelsData = await channelsResponse.json();
      if (channelsData.success) {
        setChannels(channelsData.data);
        if (channelsData.note) {
          setChannelNote(channelsData.note);
        }
      }

      const membersResponse = await fetch(`${env.API_URL}/api/argos-v3/slack/members`, {
        credentials: 'include'
      });
      const membersData = await membersResponse.json();
      if (membersData.success) {
        setMembers(membersData.data);
      }

      const teamResponse = await fetch(`${env.API_URL}/api/argos-v3/websites/${websiteId}/account-team`, {
        credentials: 'include'
      });
      const teamData = await teamResponse.json();
      if (teamData.success && teamData.data) {
        setSelectedChannel(teamData.data.slack_channel_id || '');
        const current = (teamData.data.role_holders_current ?? {}) as Partial<Record<WebsiteRole, WebsiteRoleHolder[]>>;
        setRoleHolders(Object.fromEntries(Object.entries(current).map(([role, holders]) => [
          role, (holders ?? []).map((h) => ({ slackId: h.slackId, name: h.name, splitPct: h.splitPct })),
        ])));
        setSelectedProductDataAnalyst(teamData.data.product_data_analyst_slack_id || '');
      }
    } catch (err) {
      console.error('Error fetching data:', err);
      setError('Failed to load Slack data');
    } finally {
      setIsLoading(false);
    }
  };

  const handleFinish = async () => {
    setError('');
    setIsSaving(true);

    try {
      const response = await fetch(`${env.API_URL}/api/argos-v3/websites/${websiteId}/account-team`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        credentials: 'include',
        // Only roles edited here are sent, each as its full holder set; the rest stay as they are.
        body: JSON.stringify({
          slack_channel_id: selectedChannel || null,
          product_data_analyst_slack_id: selectedProductDataAnalyst || null,
          role_holders: Object.fromEntries(editedRoles.map((role) => [role, {
            holders: (roleHolders[role] ?? []).map(({ slackId, splitPct }) => (splitPct === undefined ? { slackId } : { slackId, splitPct })),
            effectiveFrom: roleEffectiveFrom[role],
          }])),
        })
      });

      const data = await response.json();
      if (data.success) {
        await onFinish();
      } else {
        setError(data.error || 'Failed to save account team');
      }
    } catch (err) {
      setError('Failed to save account team');
      console.error('Error saving account team:', err);
    } finally {
      setIsSaving(false);
    }
  };

  const renderSelectedMember = (memberId: string) => {
    const member = members.find(m => m.id === memberId);
    if (!member) return <span className="text-text-caption dark:text-text-caption-dark font-inter">Select a member</span>;

    return (
      <div className="flex items-center gap-3">
        {member.profile_picture ? (
          <img
            src={member.profile_picture}
            alt={member.name}
            className="w-8 h-8 rounded-full"
            referrerPolicy="no-referrer"
          />
        ) : (
          <div className="w-8 h-8 rounded-full bg-container-grey dark:bg-container-grey-dark flex items-center justify-center text-body-xs font-medium text-text-primary dark:text-text-primary-dark font-inter">
            {member.name.substring(0, 2).toUpperCase()}
          </div>
        )}
        <span className="text-body-sm text-text-primary dark:text-text-primary-dark font-inter">{member.name}</span>
      </div>
    );
  };

  const CustomDropdown = ({
    value,
    onChange,
    label,
    isOpen,
    setIsOpen,
    dropdownRef,
    required = true
  }: {
    value: string;
    onChange: (value: string) => void;
    label: string;
    isOpen: boolean;
    setIsOpen: (open: boolean) => void;
    dropdownRef: React.RefObject<HTMLDivElement>;
    required?: boolean;
  }) => {
    const handleToggle = () => {
      if (!isOpen) {
        setShowProductDataDropdown(false);
      }
      setIsOpen(!isOpen);
    };

    const handleClear = (e: React.MouseEvent) => {
      e.stopPropagation();
      onChange('');
      setIsOpen(false);
    };

    return (
      <div className="space-y-xs" ref={dropdownRef}>
        <label className="block text-body-sm font-medium text-text-primary dark:text-text-primary-dark font-inter">
          {label} {required && <span className="text-brand-error dark:text-brand-error-dark">*</span>}
        </label>
        <div className="relative">
          <button
            type="button"
            onClick={handleToggle}
            className="w-full px-3 py-2 border border-border dark:border-border-dark rounded-lg focus:outline-none focus:ring-2 focus:ring-brand-primary dark:focus:ring-brand-primary-dark bg-ui-background dark:bg-ui-background-dark text-left flex items-center justify-between"
          >
            {renderSelectedMember(value)}
            <div className="flex items-center gap-2">
              {value && (
                <X
                  className="w-4 h-4 text-text-caption dark:text-text-caption-dark hover:text-brand-error dark:hover:text-brand-error-dark transition-colors"
                  strokeWidth={1.3}
                  onClick={handleClear}
                />
              )}
              <ChevronDown className={`w-4 h-4 text-text-caption dark:text-text-caption-dark transition-transform ${isOpen ? 'rotate-180' : ''}`} strokeWidth={1.3} />
            </div>
          </button>
          {isOpen && (
            <div className="absolute z-10 w-full mt-1 bg-ui-background dark:bg-ui-background-dark border border-border dark:border-border-dark rounded-lg shadow-lg max-h-60 overflow-y-auto">
              {members.map(member => (
                <div
                  key={member.id}
                  onClick={() => {
                    onChange(member.id);
                    setIsOpen(false);
                  }}
                  className={`flex items-center gap-3 px-3 py-2 cursor-pointer hover:bg-container-grey dark:hover:bg-ui-sidebar-dark ${
                    value === member.id ? 'bg-container-grey dark:bg-ui-sidebar-dark' : ''
                  }`}
                >
                  {member.profile_picture ? (
                    <img
                      src={member.profile_picture}
                      alt={member.name}
                      className="w-8 h-8 rounded-full"
                      referrerPolicy="no-referrer"
                    />
                  ) : (
                    <div className="w-8 h-8 rounded-full bg-container-grey dark:bg-container-grey-dark flex items-center justify-center text-body-xs font-medium text-text-primary dark:text-text-primary-dark font-inter">
                      {member.name.substring(0, 2).toUpperCase()}
                    </div>
                  )}
                  <span className="text-body-sm text-text-primary dark:text-text-primary-dark font-inter">{member.name}</span>
                </div>
              ))}
            </div>
          )}
        </div>
      </div>
    );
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
          Slack Channel <span className="text-brand-error dark:text-brand-error-dark">*</span>
        </label>
        <div className="relative">
          <select
            value={selectedChannel}
            onChange={(e) => setSelectedChannel(e.target.value)}
            className="w-full appearance-none px-3 py-2 pr-10 border border-border dark:border-border-dark rounded-lg focus:outline-none focus:ring-2 focus:ring-brand-primary dark:focus:ring-brand-primary-dark bg-ui-background dark:bg-ui-background-dark text-text-primary dark:text-text-primary-dark text-body-sm font-inter"
          >
            <option value="">Select a channel</option>
            {channels.map(channel => (
              <option key={channel.id} value={channel.id}>
                #{channel.name} {channel.is_private ? '(Private)' : ''}
              </option>
            ))}
          </select>
          <div className="absolute right-3 top-1/2 -translate-y-1/2 flex items-center gap-2 pointer-events-none">
            {selectedChannel && (
              <X
                className="w-4 h-4 text-text-caption dark:text-text-caption-dark hover:text-brand-error dark:hover:text-brand-error-dark transition-colors pointer-events-auto cursor-pointer"
                strokeWidth={1.3}
                onClick={(e) => {
                  e.stopPropagation();
                  setSelectedChannel('');
                }}
              />
            )}
            <ChevronDown className="w-4 h-4 text-text-caption dark:text-text-caption-dark" strokeWidth={1.3} />
          </div>
        </div>
        {channelNote && (
          <p className="text-body-xs text-text-caption dark:text-text-caption-dark font-inter">
            {channelNote}
          </p>
        )}
      </div>

      {ROLE_ROWS.map(({ role, label, required }) => {
        const holders = roleHolders[role] ?? [];
        const evenPending = holders.length > 1 && holders.some((h) => h.splitPct === undefined);
        return (
          <div key={role} className="space-y-xs">
            <span className="block text-body-sm font-medium text-text-primary font-inter">
              {label} {required && <span className="text-brand-error">*</span>}
            </span>
            <div className="flex items-start justify-between gap-3 rounded-lg border border-border bg-ui-background px-3 py-2">
              <div className="text-body-sm font-inter">
                {holders.length === 0
                  ? <span className="text-text-caption">Nobody yet</span>
                  : holders.map((h) => (
                    <div key={h.slackId} className="text-text-primary">
                      {h.name}
                      {holders.length > 1 && h.splitPct !== undefined && <span className="text-text-caption">{` ${h.splitPct}%`}</span>}
                    </div>
                  ))}
                {evenPending && <div className="text-body-xs text-text-caption">Split evenly when you finish</div>}
                {editedRoles.includes(role) && roleEffectiveFrom[role] && (
                  <div className="text-body-xs text-text-caption">{`Takes effect ${roleEffectiveFrom[role]}`}</div>
                )}
              </div>
              <Button variant="secondary" size="sm" onClick={() => setEditingRole(role)}>
                {holders.length === 0 ? 'Add' : 'Edit'}
              </Button>
            </div>
          </div>
        );
      })}

      {editingRole && (
        <RoleHoldersEditor
          title={ROLE_ROWS.find((r) => r.role === editingRole)!.label}
          holders={roleHolders[editingRole] ?? []}
          initialEffectiveFrom={roleEffectiveFrom[editingRole]}
          users={members.map((m) => ({ slackId: m.id, name: m.name }))}
          onClose={() => setEditingRole(null)}
          onSave={async (next, effectiveFrom) => {
            setRoleHolders((prev) => ({ ...prev, [editingRole]: next }));
            setRoleEffectiveFrom((prev) => ({ ...prev, [editingRole]: effectiveFrom }));
            setEditedRoles((prev) => (prev.includes(editingRole) ? prev : [...prev, editingRole]));
            setEditingRole(null);
          }}
        />
      )}






      <CustomDropdown
        value={selectedProductDataAnalyst}
        onChange={setSelectedProductDataAnalyst}
        label="Product Data Analyst"
        isOpen={showProductDataDropdown}
        setIsOpen={setShowProductDataDropdown}
        dropdownRef={productDataDropdownRef}
        required={false}
      />

      {error && (
        <div className="flex items-center gap-2 text-body-sm text-brand-error dark:text-brand-error-dark font-inter">
          <AlertCircle className="w-4 h-4" strokeWidth={1.3} />
          {error}
        </div>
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

export default AccountTeamStep;