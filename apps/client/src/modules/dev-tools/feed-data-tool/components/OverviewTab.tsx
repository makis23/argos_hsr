// apps/client/src/modules/dev-tools/feed-data-tool/components/OverviewTab.tsx

import React, { useState, useEffect, useCallback } from 'react';
import { 
  Download, Upload, Eye, ArrowRight, Package, Calendar, 
  Loader2, CheckCircle2, XCircle, Clock
} from 'lucide-react';
import env from '@/config/env';
import { Badge } from '@/components/ui';

interface ActivityLogEntry {
  id: number;
  dataCollectionId: number;
  activityType: string;
  description: string;
  itemCount: number | null;
  status: 'completed' | 'failed';
  userId: number | null;
  userName: string | null;
  userPicture: string | null;
  createdAt: string;
}

interface CollectionStats {
  totalSkus: number;
  importsScheduled: number;
  exportsScheduled: number;
}

interface OverviewTabProps {
  collectionId: number;
  onNavigateToImports: () => void;
  onNavigateToDataView: () => void;
  onNavigateToExports: () => void;
}

const OverviewTab: React.FC<OverviewTabProps> = ({
  collectionId,
  onNavigateToImports,
  onNavigateToDataView,
  onNavigateToExports,
}) => {
  const [activities, setActivities] = useState<ActivityLogEntry[]>([]);
  const [stats, setStats] = useState<CollectionStats | null>(null);
  const [loading, setLoading] = useState(true);

  const fetchData = useCallback(async () => {
    setLoading(true);
    try {
      const [activitiesRes, statsRes] = await Promise.all([
        fetch(`${env.API_URL}/api/dev-tools/feed-data-tool/collections/${collectionId}/activities?limit=10`, {
          credentials: 'include',
        }),
        fetch(`${env.API_URL}/api/dev-tools/feed-data-tool/collections/${collectionId}/stats`, {
          credentials: 'include',
        }),
      ]);

      const activitiesJson = await activitiesRes.json();
      const statsJson = await statsRes.json();

      if (activitiesJson.success) {
        setActivities(activitiesJson.data);
      }
      if (statsJson.success) {
        setStats(statsJson.data);
      }
    } catch (e) {
      console.error('Failed to fetch overview data:', e);
    } finally {
      setLoading(false);
    }
  }, [collectionId]);

  useEffect(() => {
    fetchData();
  }, [fetchData]);

  const formatRelativeTime = (dateString: string): string => {
    const date = new Date(dateString);
    const now = new Date();
    const diffMs = now.getTime() - date.getTime();
    const diffMins = Math.floor(diffMs / 60000);
    const diffHours = Math.floor(diffMs / 3600000);
    const diffDays = Math.floor(diffMs / 86400000);

    if (diffMins < 1) return 'Just now';
    if (diffMins < 60) return `${diffMins} mins ago`;
    if (diffHours < 24) return `${diffHours}hr ago`;
    if (diffDays < 7) return `${diffDays} days ago`;
    return date.toLocaleDateString();
  };

  const getActivityLabel = (activityType: string): string => {
    const labels: Record<string, string> = {
      import_completed: 'Import completed',
      import_failed: 'Import failed',
      import_deleted: 'Import deleted',
      import_schema_changed: 'Import schema changed',
      export_completed: 'Export completed',
      export_failed: 'Export failed',
      transformer_created: 'Transformer created',
      transformer_modified: 'Transformer modified',
      transformer_deleted: 'Transformer deleted',
    };
    return labels[activityType] || activityType;
  };

  const renderUserAvatar = (activity: ActivityLogEntry) => {
    if (!activity.userName) {
      return (
        <div className="w-8 h-8 rounded-full bg-brand-primary dark:bg-brand-primary-dark flex items-center justify-center">
          <span className="text-white text-body-xs font-medium">SY</span>
        </div>
      );
    }

    if (activity.userPicture) {
      return (
        <img
          src={activity.userPicture}
          alt={activity.userName}
          className="w-8 h-8 rounded-full object-cover"
          referrerPolicy="no-referrer"
        />
      );
    }

    return (
      <div className="w-8 h-8 rounded-full bg-brand-primary dark:bg-brand-primary-dark flex items-center justify-center">
        <span className="text-white text-body-xs font-medium">
          {activity.userName.substring(0, 2).toUpperCase()}
        </span>
      </div>
    );
  };

  if (loading) {
    return (
      <div className="flex items-center justify-center h-64">
        <Loader2 className="w-6 h-6 animate-spin text-brand-primary dark:text-brand-primary-dark" />
      </div>
    );
  }

  return (
    <div className="space-y-md-2">
      {/* Quick Actions */}
      <div className="grid grid-cols-3 gap-4">
        <button
          onClick={onNavigateToImports}
          className="flex items-center justify-between p-4 bg-ui-background dark:bg-ui-background-dark border border-border dark:border-border-dark rounded-lg hover:border-brand-primary dark:hover:border-brand-primary-dark transition-colors group"
        >
          <div className="flex items-center gap-3">
            <Upload className="w-5 h-5 text-text-subtitle dark:text-text-subtitle-dark group-hover:text-brand-primary dark:group-hover:text-brand-primary-dark" strokeWidth={1.3} />
            <span className="text-body-sm font-medium text-text-primary dark:text-text-primary-dark font-inter">Run Import</span>
          </div>
          <ArrowRight className="w-4 h-4 text-text-caption dark:text-text-caption-dark group-hover:text-brand-primary dark:group-hover:text-brand-primary-dark" strokeWidth={1.3} />
        </button>

        <button
          onClick={onNavigateToDataView}
          className="flex items-center justify-between p-4 bg-ui-background dark:bg-ui-background-dark border border-border dark:border-border-dark rounded-lg hover:border-brand-primary dark:hover:border-brand-primary-dark transition-colors group"
        >
          <div className="flex items-center gap-3">
            <Eye className="w-5 h-5 text-text-subtitle dark:text-text-subtitle-dark group-hover:text-brand-primary dark:group-hover:text-brand-primary-dark" strokeWidth={1.3} />
            <span className="text-body-sm font-medium text-text-primary dark:text-text-primary-dark font-inter">View Data</span>
          </div>
          <ArrowRight className="w-4 h-4 text-text-caption dark:text-text-caption-dark group-hover:text-brand-primary dark:group-hover:text-brand-primary-dark" strokeWidth={1.3} />
        </button>

        <button
          onClick={onNavigateToExports}
          className="flex items-center justify-between p-4 bg-ui-background dark:bg-ui-background-dark border border-border dark:border-border-dark rounded-lg hover:border-brand-primary dark:hover:border-brand-primary-dark transition-colors group"
        >
          <div className="flex items-center gap-3">
            <Download className="w-5 h-5 text-text-subtitle dark:text-text-subtitle-dark group-hover:text-brand-primary dark:group-hover:text-brand-primary-dark" strokeWidth={1.3} />
            <span className="text-body-sm font-medium text-text-primary dark:text-text-primary-dark font-inter">Run Export</span>
          </div>
          <ArrowRight className="w-4 h-4 text-text-caption dark:text-text-caption-dark group-hover:text-brand-primary dark:group-hover:text-brand-primary-dark" strokeWidth={1.3} />
        </button>
      </div>

      {/* Stats Cards */}
      <div className="grid grid-cols-3 gap-4">
        <div className="p-4 bg-ui-background dark:bg-ui-background-dark border border-border dark:border-border-dark rounded-lg">
          <div className="text-body-xs text-text-subtitle dark:text-text-subtitle-dark font-inter mb-1">Total SKUs</div>
          <div className="text-heading-lg font-medium text-text-primary dark:text-text-primary-dark font-inter">
            {stats?.totalSkus?.toLocaleString() || '0'}
          </div>
        </div>

        <div className="p-4 bg-ui-background dark:bg-ui-background-dark border border-border dark:border-border-dark rounded-lg">
          <div className="text-body-xs text-text-subtitle dark:text-text-subtitle-dark font-inter mb-1">Imports Scheduled</div>
          <div className="flex items-baseline gap-2">
            <span className="text-heading-lg font-medium text-text-primary dark:text-text-primary-dark font-inter">
              {stats?.importsScheduled || 0}
            </span>
            <span className="text-body-xs text-text-caption dark:text-text-caption-dark font-inter">
              {/* Placeholder - will show last run time when schedules are implemented */}
            </span>
          </div>
        </div>

        <div className="p-4 bg-ui-background dark:bg-ui-background-dark border border-border dark:border-border-dark rounded-lg">
          <div className="text-body-xs text-text-subtitle dark:text-text-subtitle-dark font-inter mb-1">Exports Scheduled</div>
          <div className="flex items-baseline gap-2">
            <span className="text-heading-lg font-medium text-text-primary dark:text-text-primary-dark font-inter">
              {stats?.exportsScheduled || 0}
            </span>
            <span className="text-body-xs text-text-caption dark:text-text-caption-dark font-inter">
              {/* Placeholder */}
            </span>
          </div>
        </div>
      </div>

      {/* Recent Activities */}
      <div className="bg-ui-background dark:bg-ui-background-dark border border-border dark:border-border-dark rounded-lg">
        <div className="px-4 py-3 border-b border-border dark:border-border-dark">
          <h3 className="text-body-md font-medium text-text-primary dark:text-text-primary-dark font-inter">Recent Activities</h3>
        </div>

        {activities.length === 0 ? (
          <div className="px-4 py-8 text-center">
            <p className="text-body-sm text-text-caption dark:text-text-caption-dark font-inter">
              No recent activities. Run an import to get started.
            </p>
          </div>
        ) : (
          <table className="w-full text-left text-body-sm">
            <thead className="bg-container-grey dark:bg-container-grey-dark border-b border-border dark:border-border-dark">
              <tr>
                <th className="px-4 py-3 font-medium uppercase text-xs tracking-wide text-text-subtitle dark:text-text-subtitle-dark font-inter">Activity</th>
                <th className="px-4 py-3 font-medium uppercase text-xs tracking-wide text-text-subtitle dark:text-text-subtitle-dark font-inter">Status</th>
                <th className="px-4 py-3 font-medium uppercase text-xs tracking-wide text-text-subtitle dark:text-text-subtitle-dark font-inter">Modified By</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-border dark:divide-border-dark">
              {activities.map((activity) => (
                <tr key={activity.id} className="hover:bg-container-grey dark:hover:bg-container-grey-dark">
                  <td className="px-4 py-3">
                    <span className="text-text-primary dark:text-text-primary-dark font-inter">
                      {activity.description}
                    </span>
                  </td>
                  <td className="px-4 py-3">
                    <Badge 
                      variant={activity.status === 'completed' ? 'success' : 'error'}
                    >
                      {activity.status === 'completed' ? 'Completed' : 'Failed'}
                    </Badge>
                  </td>
                  <td className="px-4 py-3">
                    <div className="flex items-center gap-3">
                      {renderUserAvatar(activity)}
                      <div>
                        <div className="text-body-sm font-medium text-text-primary dark:text-text-primary-dark font-inter">
                          {activity.userName || 'System'}
                        </div>
                       <div className="text-body-xs text-text-caption dark:text-text-caption-dark font-inter">
                          {formatRelativeTime(activity.createdAt)}
                        </div>
                      </div>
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

export default OverviewTab;