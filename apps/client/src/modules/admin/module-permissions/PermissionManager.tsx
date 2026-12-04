// apps/client/src/modules/admin/module-permissions/PermissionManager.tsx
import React from 'react';
import { Shield, Search, Save, CheckCircle, XCircle, ChevronLeft, ChevronRight } from 'lucide-react';
import { usePermissions } from '@/hooks/usePermissions';
import env from '@/config/env';
import { ModuleData, UserPermissionData } from '@argos/types';
import { Button, Checkbox } from '@/components/ui';
import Loading from '@/components/ui/Loading';
import SearchTermGraderPagination from '../../dev-tools/search-term-grader/components/SearchTermGraderPagination';

export const PermissionManager: React.FC = () => {
  const [users, setUsers] = React.useState<UserPermissionData[]>([]);
  const [modules, setModules] = React.useState<ModuleData[]>([]);
  const [loading, setLoading] = React.useState(true);
  const [searchTerm, setSearchTerm] = React.useState('');
  const [saving, setSaving] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);
  const [startIndex, setStartIndex] = React.useState(0);
  const [currentPage, setCurrentPage] = React.useState(1);
  const [pageSize, setPageSize] = React.useState(10);
  const [saveStatus, setSaveStatus] = React.useState<{
    show: boolean;
    message: string;
    type: 'success' | 'error';
  } | null>(null);

  const maxVisibleModules = 3;

  const getPermissionStatus = (user: UserPermissionData, moduleId: number) => {
    return user.modulePermissions[moduleId] || { access: false, admin: false };
  };

  const { hasAccess, hasAdmin } = usePermissions();
  const ADMIN_MODULE_ID = 1;
  const hasAdminPermission = hasAdmin(ADMIN_MODULE_ID);

  const fetchData = async () => {
    try {
      const [modulesRes, usersRes] = await Promise.all([
        fetch(`${env.API_URL}/api/permissions/modules`, { credentials: 'include' }),
        fetch(`${env.API_URL}/api/permissions/users`, { credentials: 'include' }),
      ]);

      const modulesData = await modulesRes.json();
      const usersData = await usersRes.json();

      if (!modulesData.success || !usersData.success) {
        throw new Error('Failed to fetch data');
      }

      setModules(modulesData.data);
      setUsers(Array.isArray(usersData.data) ? usersData.data : []);
    } catch (error) {
      console.error('Error fetching data:', error);
      setError('Failed to load permissions data');
    } finally {
      setLoading(false);
    }
  };

  React.useEffect(() => {
    fetchData();
  }, []);

  const handlePermissionChange = (
    userId: number,
    moduleId: number,
    type: 'access' | 'admin',
    checked: boolean,
  ) => {
    if (!hasAdminPermission) return;

    setUsers((prev) =>
      prev.map((user) => {
        if (user.id === userId) {
          return {
            ...user,
            modulePermissions: {
              ...user.modulePermissions,
              [moduleId]: {
                ...user.modulePermissions[moduleId],
                [type]: checked,
              },
            },
          };
        }
        return user;
      }),
    );
  };

  const saveChanges = async () => {
    setSaving(true);
    setSaveStatus(null);
    try {
      const permissions = users.flatMap((user) =>
        modules.map((module) => ({
          userId: user.id,
          moduleId: module.id,
          access: user.modulePermissions[module.id]?.access || false,
          admin: user.modulePermissions[module.id]?.admin || false,
        })),
      );

      const response = await fetch(`${env.API_URL}/api/permissions/update`, {
        method: 'POST',
        credentials: 'include',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ permissions }),
      });

      if (!response.ok) {
        throw new Error('Failed to save permissions');
      }

      setSaveStatus({
        show: true,
        message: 'Permissions updated successfully',
        type: 'success',
      });

      setTimeout(() => {
        setSaveStatus(null);
      }, 3000);
    } catch (error) {
      console.error('Error saving permissions:', error);
      setSaveStatus({
        show: true,
        message: 'Failed to save permissions',
        type: 'error',
      });
    } finally {
      setSaving(false);
    }
  };

  const handleScrollLeft = () => {
    setStartIndex((prev) => (prev - 1 + modules.length) % modules.length);
  };

  const handleScrollRight = () => {
    setStartIndex((prev) => (prev + 1) % modules.length);
  };

  const getVisibleModules = (): ModuleData[] => {
    if (!modules.length) return [];
    const visible: ModuleData[] = [];
    for (let i = 0; i < Math.min(maxVisibleModules, modules.length); i++) {
      const index = (startIndex + i) % modules.length;
      const mod = modules[index];
      if (mod) visible.push(mod);
    }
    return visible;
  };

  if (loading) {
    return <Loading />;
  }

  if (error) {
    return (
      <div className="bg-ui-background dark:bg-ui-background-dark rounded-lg shadow-sm p-md-2 border border-border dark:border-border-dark">
        <div className="text-brand-error dark:text-brand-error-dark text-body-sm font-inter">{error}</div>
      </div>
    );
  }

  const filteredUsers = users.filter(
    (user) =>
      user.email.toLowerCase().includes(searchTerm.toLowerCase()) ||
      (user.name?.toLowerCase() || '').includes(searchTerm.toLowerCase()),
  );

  const paginatedUsers = filteredUsers.slice(
    (currentPage - 1) * pageSize,
    currentPage * pageSize,
  );

  const visibleModules = getVisibleModules();
  const showCarouselNav = modules.length > maxVisibleModules;

  const handleSearchChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    setSearchTerm(e.target.value);
    setCurrentPage(1);
  };

  const handlePageSizeChange = (newSize: number) => {
    setPageSize(newSize);
    setCurrentPage(1);
  };

  return (
    <div className="bg-ui-background dark:bg-ui-background-dark rounded-lg shadow-sm border border-border dark:border-border-dark">
      <div className="px-md-2 py-md border-b border-border dark:border-border-dark flex justify-between items-center">
        <div className="flex items-center gap-2">
          <Shield className="w-6 h-6 text-brand-primary dark:text-brand-primary-dark" strokeWidth={1.3} />
          <div>
            <h2 className="text-heading-md font-medium text-text-primary dark:text-text-primary-dark font-inter">
              User Permissions
            </h2>
            <p className="text-body-sm text-text-subtitle dark:text-text-subtitle-dark mt-1 font-inter">
              Manage user access and admin permissions across modules
            </p>
          </div>
        </div>
        {hasAdminPermission && (
          <Button
            onClick={saveChanges}
            disabled={saving}
            isLoading={saving}
            leftIcon={!saving ? <Save className="w-4 h-4" strokeWidth={1.3} /> : undefined}
          >
            {saving ? 'Saving...' : 'Save Changes'}
          </Button>
        )}
      </div>

      <div className="px-md-2 py-md border-b border-border dark:border-border-dark">
        <div className="relative">
          <Search className="absolute left-3 top-1/2 transform -translate-y-1/2 text-icon-inactive dark:text-icon-inactive-dark" strokeWidth={1.3} />
          <input
            type="text"
            value={searchTerm}
            onChange={handleSearchChange}
            className="w-full px-md py-2 pl-10 bg-container-grey dark:bg-ui-sidebar-dark border border-border dark:border-border-dark rounded-lg focus:ring-2 focus:ring-brand-primary dark:focus:ring-brand-primary-dark text-text-primary dark:text-text-primary-dark text-body-sm font-inter focus:outline-none"
            placeholder="Search users..."
          />
        </div>
      </div>

      {saveStatus && (
        <div className={`fixed top-4 right-4 p-md rounded-lg shadow-lg transition-all transform z-50 ${
          saveStatus.show ? 'translate-y-0 opacity-100' : '-translate-y-2 opacity-0'
        } ${
          saveStatus.type === 'success'
            ? 'bg-container-success-muted dark:bg-container-success-muted-dark border border-border-success dark:border-border-success-dark'
            : 'bg-container-error-muted dark:bg-container-error-muted-dark border border-border-error dark:border-border-error-dark'
        }`}>
          <div className="flex items-center">
            {saveStatus.type === 'success' ? (
              <CheckCircle className="w-5 h-5 mr-2 text-brand-success dark:text-brand-success-dark" strokeWidth={1.3} />
            ) : (
              <XCircle className="w-5 h-5 mr-2 text-brand-error dark:text-brand-error-dark" strokeWidth={1.3} />
            )}
            <p className={`text-body-sm font-medium font-inter ${
              saveStatus.type === 'success'
                ? 'text-text-success dark:text-text-success-dark'
                : 'text-text-error dark:text-text-error-dark'
            }`}>
              {saveStatus.message}
            </p>
          </div>
        </div>
      )}

      <div className="overflow-auto" style={{ maxHeight: '65vh' }}>
        <table className="w-full border-collapse">
          <thead className="sticky top-0 z-10">
            <tr className="bg-container-grey dark:bg-ui-sidebar-dark border-b border-border dark:border-border-dark">
              <th className="text-left px-md-2 py-sm text-body-sm font-medium text-text-primary dark:text-text-primary-dark font-inter w-[250px] min-w-[250px] border-r border-border dark:border-border-dark bg-container-grey dark:bg-ui-sidebar-dark">
                User
              </th>
              {visibleModules.map((mod, index) => (
                <th
                  key={mod.id}
                  className="relative text-center px-xl py-sm text-body-sm font-medium text-text-primary dark:text-text-primary-dark font-inter border-r border-border dark:border-border-dark last:border-r-0 bg-container-grey dark:bg-ui-sidebar-dark"
                >
                  {showCarouselNav && index === 0 && (
                    <button
                      onClick={handleScrollLeft}
                      className="absolute left-2 top-1/2 -translate-y-1/2 p-1 rounded-full bg-ui-background dark:bg-ui-background-dark hover:bg-border dark:hover:bg-border-dark transition-colors border border-border dark:border-border-dark z-10"
                      aria-label="Scroll left"
                    >
                      <ChevronLeft className="w-4 h-4 text-text-caption dark:text-text-subtitle-dark" strokeWidth={2} />
                    </button>
                  )}
                  {mod.name}
                  {showCarouselNav && index === visibleModules.length - 1 && (
                    <button
                      onClick={handleScrollRight}
                      className="absolute right-2 top-1/2 -translate-y-1/2 p-1 rounded-full bg-ui-background dark:bg-ui-background-dark hover:bg-border dark:hover:bg-border-dark transition-colors border border-border dark:border-border-dark z-10"
                      aria-label="Scroll right"
                    >
                      <ChevronRight className="w-4 h-4 text-text-caption dark:text-text-subtitle-dark" strokeWidth={2} />
                    </button>
                  )}
                </th>
              ))}
            </tr>
          </thead>
          <tbody className="bg-ui-background dark:bg-ui-background-dark">
            {paginatedUsers.length > 0 ? (
              paginatedUsers.map((user) => (
                <tr
                  key={user.id}
                  className="border-b border-border dark:border-border-dark last:border-b-0 hover:bg-container-grey/50 dark:hover:bg-ui-sidebar-dark/50 transition-colors"
                >
                  <td className="px-md-2 py-sm border-r border-border dark:border-border-dark">
                    <div className="flex items-center">
                      <img
                        src={user.profilePicture}
                        alt={user.name}
                        className="h-8 w-8 rounded-full mr-sm flex-shrink-0"
                        referrerPolicy="no-referrer"
                      />
                      <div className="min-w-0">
                        <p className="text-body-sm font-medium text-text-primary dark:text-text-primary-dark font-inter truncate">
                          {user.name}
                        </p>
                        <p className="text-body-xs text-text-caption dark:text-text-caption-dark font-inter truncate">
                          {user.email}
                        </p>
                      </div>
                    </div>
                  </td>
                  {visibleModules.map((mod) => {
                    const permissions = getPermissionStatus(user, mod.id);
                    return (
                      <td
                        key={mod.id}
                        className="px-md py-sm border-r border-border dark:border-border-dark last:border-r-0"
                      >
                        <div className="flex flex-col gap-xs">
                          <Checkbox
                            checked={permissions.access}
                            onChange={(checked) =>
                              handlePermissionChange(user.id, mod.id, 'access', checked)
                            }
                            disabled={!hasAdminPermission}
                            label="Access"
                          />
                          <Checkbox
                            checked={permissions.admin}
                            onChange={(checked) =>
                              handlePermissionChange(user.id, mod.id, 'admin', checked)
                            }
                            disabled={!hasAdminPermission}
                            label="Admin"
                          />
                        </div>
                      </td>
                    );
                  })}
                </tr>
              ))
            ) : (
              <tr>
                <td
                  colSpan={1 + visibleModules.length}
                  className="px-md-2 py-xl text-center text-text-subtitle dark:text-text-subtitle-dark font-inter text-body-sm"
                >
                  No users found.
                </td>
              </tr>
            )}
          </tbody>
        </table>
      </div>

      <SearchTermGraderPagination
        currentPage={currentPage}
        totalItems={filteredUsers.length}
        pageSize={pageSize}
        onPageChange={setCurrentPage}
        onPageSizeChange={handlePageSizeChange}
      />
    </div>
  );
};