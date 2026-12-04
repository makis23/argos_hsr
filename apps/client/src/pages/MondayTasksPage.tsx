// apps/client/src/pages/MondayTasksPage.tsx
import React, { useState, useEffect, useMemo } from 'react';
import { Clock, User, Users, UserCheck, Timer, History, ChevronLeft, ChevronRight, Loader2, AlertTriangle } from 'lucide-react';
import { useSearchParams } from 'react-router-dom';
import env from '@/config/env';

interface MondayTask {
  id: string;
  name: string;
  status: string;
  start_date: string;
  assignees: string[];
  estimated_hours: string;
  value: string;
  type: string;
  service: string;
  client: string;
  project_lead: string;
  csm: string;
  task_age: number | null;
  created_at: string;
  history_summary: string;
  throughput_qualified: boolean;
  logs?: any[];
}

const WIP_STATUSES = ['Production QA', 'Ready for Delivery', 'In Production', 'SB Implementation', 'Client Implementation', 'Live QA'];
const STALE_EXCLUDE_STATUSES = ['Client Accepted', 'Direction Has Changed', 'Performance Review'];
const ITEMS_PER_PAGE = 20;

export const MondayTasksPage: React.FC = () => {
  const [searchParams] = useSearchParams();
  const csm = searchParams.get('csm') || '';
  const category = searchParams.get('category') || '';

  const [tasks, setTasks] = useState<MondayTask[]>([]);
  const [isLoading, setIsLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [currentPage, setCurrentPage] = useState(1);

  useEffect(() => {
    fetchTasks();
  }, [csm, category]);

  const fetchTasks = async () => {
    setIsLoading(true);
    setError(null);

    try {
      const response = await fetch(`${env.API_URL}/api/monday-tasks?csm=${encodeURIComponent(csm)}&category=${category}`, {
        method: 'GET',
        headers: { 'Content-Type': 'application/json' }
      });

      const data = await response.json();

      if (data.success && data.data) {
        setTasks(data.data);
      } else {
        setError(data.error?.message || 'Failed to fetch tasks');
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unknown error occurred');
    } finally {
      setIsLoading(false);
    }
  };

  const getCategoryTitle = () => {
    switch (category) {
      case 'over7wip': return 'Tasks >7 Days in WIP';
      case 'stale': return 'Stale Tasks (>7 Days)';
      case 'no_assignee': return 'No/Multi Assignee';
      case 'no_hours': return 'No Estimated Hours';
      case 'no_value': return 'No Value';
      case 'no_type': return 'No Type';
      default: return 'Tasks';
    }
  };

  const totalPages = Math.ceil(tasks.length / ITEMS_PER_PAGE);
  const paginatedTasks = useMemo(() => {
    const start = (currentPage - 1) * ITEMS_PER_PAGE;
    return tasks.slice(start, start + ITEMS_PER_PAGE);
  }, [tasks, currentPage]);

  const changePage = (newPage: number) => {
    if (newPage > 0 && newPage <= totalPages) {
      setCurrentPage(newPage);
      window.scrollTo({ top: 0, behavior: 'smooth' });
    }
  };

  if (isLoading) {
    return (
      <div className="min-h-screen bg-gray-50 dark:bg-gray-900 flex items-center justify-center">
        <div className="flex items-center gap-3 text-gray-600 dark:text-gray-400">
          <Loader2 className="w-6 h-6 animate-spin" />
          <span className="text-lg">Loading tasks...</span>
        </div>
      </div>
    );
  }

  if (error) {
    return (
      <div className="min-h-screen bg-gray-50 dark:bg-gray-900 flex items-center justify-center">
        <div className="bg-white dark:bg-gray-800 rounded-lg shadow-lg p-8 max-w-md">
          <div className="flex items-center gap-3 text-red-600 dark:text-red-400 mb-4">
            <AlertTriangle className="w-6 h-6" />
            <h2 className="text-xl font-semibold">Error</h2>
          </div>
          <p className="text-gray-700 dark:text-gray-300">{error}</p>
        </div>
      </div>
    );
  }

  return (
    <div className="min-h-screen bg-gray-50 dark:bg-gray-900 py-8 px-4">
      <div className="max-w-7xl mx-auto">
        {/* Header */}
        <div className="bg-white dark:bg-gray-800 rounded-lg shadow-sm p-6 mb-6">
          <h1 className="text-2xl font-bold text-gray-900 dark:text-white mb-2">
            {getCategoryTitle()}
          </h1>
          <p className="text-gray-600 dark:text-gray-400">
            CSM: <span className="font-medium text-gray-900 dark:text-white">{csm}</span>
          </p>
          <p className="text-sm text-gray-500 dark:text-gray-500 mt-1">
            Total Tasks: <span className="font-medium">{tasks.length}</span>
          </p>
        </div>

        {/* Tasks List */}
        {paginatedTasks.length > 0 ? (
          <div className="space-y-4">
            {paginatedTasks.map((task) => (
              <div
                key={task.id}
                className={`bg-white dark:bg-gray-800 border ${
                  task.throughput_qualified
                    ? 'border-green-400 ring-1 ring-green-400'
                    : 'border-gray-200 dark:border-gray-700'
                } rounded-lg p-4`}
              >
                <div className="flex items-start justify-between mb-2">
                  <div className="flex-1">
                    <h5 className="font-medium text-gray-900 dark:text-white mb-1">{task.name}</h5>
                    <div className="flex items-center gap-2 text-xs">
                      <span className="bg-blue-100 dark:bg-blue-900/30 text-blue-800 dark:text-blue-300 px-2 py-0.5 rounded">
                        {task.status}
                      </span>
                      <span className="text-gray-500 dark:text-gray-400">ID: {task.id}</span>
                    </div>
                  </div>
                  <div className="flex items-center gap-1 text-xs text-gray-500 dark:text-gray-400">
                    <Clock className="w-3 h-3" />
                    {task.task_age !== null
                      ? task.task_age >= 0
                        ? `${task.task_age} days old (UTC)`
                        : `Starts in ${Math.abs(task.task_age)} days`
                      : task.start_date
                      ? 'Future Task / Calc Pending'
                      : 'No Start Date'}
                  </div>
                </div>

                <div className="grid grid-cols-2 md:grid-cols-3 gap-3 text-sm mt-3">
                  <div>
                    <span className="text-gray-500 dark:text-gray-400">Start Date:</span>
                    <p className="text-gray-900 dark:text-white">{task.start_date || 'N/A'}</p>
                  </div>
                  <div>
                    <span className="text-gray-500 dark:text-gray-400">Value:</span>
                    <p className="text-gray-900 dark:text-white">{task.value || 'N/A'}</p>
                  </div>

                  <div>
                    <span className="text-gray-500 dark:text-gray-400 flex items-center gap-1">
                      <User className="w-3 h-3" /> Project Lead:
                    </span>
                    <p className="text-gray-900 dark:text-white font-medium">
                      {task.project_lead || 'Unassigned'}
                    </p>
                  </div>

                  <div>
                    <span className="text-gray-500 dark:text-gray-400 flex items-center gap-1">
                      <UserCheck className="w-3 h-3" /> CSM:
                    </span>
                    <p className="text-gray-900 dark:text-white font-medium">{task.csm || 'Unassigned'}</p>
                  </div>

                  <div>
                    <span className="text-gray-500 dark:text-gray-400 flex items-center gap-1">
                      <Users className="w-3 h-3" /> Assignees:
                    </span>
                    <p
                      className="text-gray-900 dark:text-white font-medium truncate"
                      title={task.assignees.join(', ')}
                    >
                      {task.assignees && task.assignees.length > 0
                        ? task.assignees.join(', ')
                        : 'Unassigned'}
                    </p>
                  </div>

                  <div>
                    <span className="text-gray-500 dark:text-gray-400">Type:</span>
                    <p className="text-gray-900 dark:text-white">{task.type || 'N/A'}</p>
                  </div>
                  <div>
                    <span className="text-gray-500 dark:text-gray-400">Service:</span>
                    <p className="text-gray-900 dark:text-white">{task.service || 'N/A'}</p>
                  </div>
                  <div>
                    <span className="text-gray-500 dark:text-gray-400">Client:</span>
                    <p className="text-gray-900 dark:text-white">{task.client || 'N/A'}</p>
                  </div>

                  <div>
                    <span className="text-gray-500 dark:text-gray-400 flex items-center gap-1">
                      <Timer className="w-3 h-3" /> Est. Production Hours:
                    </span>
                    <p className="text-gray-900 dark:text-white font-medium">
                      {task.estimated_hours || '0'}
                    </p>
                  </div>
                </div>

                <div className="mt-3 pt-3 border-t border-gray-100 dark:border-gray-700">
                  <div className="flex items-center gap-2 text-sm">
                    <History
                      className={`w-4 h-4 ${
                        task.throughput_qualified ? 'text-green-600' : 'text-gray-400'
                      }`}
                    />
                    <span className="font-medium text-gray-700 dark:text-gray-300">Status History:</span>
                    <span
                      className={
                        task.throughput_qualified ? 'text-green-700 font-medium' : 'text-gray-500'
                      }
                    >
                      {task.history_summary}
                    </span>
                  </div>
                </div>
              </div>
            ))}

            {/* Pagination */}
            {totalPages > 1 && (
              <div className="flex items-center justify-between bg-white dark:bg-gray-800 border border-gray-200 dark:border-gray-700 rounded-lg p-4">
                <div className="text-sm text-gray-500 dark:text-gray-400">
                  Page {currentPage} of {totalPages} ({tasks.length} items)
                </div>
                <div className="flex items-center gap-2">
                  <button
                    onClick={() => changePage(currentPage - 1)}
                    disabled={currentPage === 1}
                    className="p-2 border border-gray-300 dark:border-gray-600 rounded hover:bg-gray-100 dark:hover:bg-gray-700 disabled:opacity-50 disabled:cursor-not-allowed"
                  >
                    <ChevronLeft className="w-4 h-4" />
                  </button>
                  <button
                    onClick={() => changePage(currentPage + 1)}
                    disabled={currentPage === totalPages}
                    className="p-2 border border-gray-300 dark:border-gray-600 rounded hover:bg-gray-100 dark:hover:bg-gray-700 disabled:opacity-50 disabled:cursor-not-allowed"
                  >
                    <ChevronRight className="w-4 h-4" />
                  </button>
                </div>
              </div>
            )}
          </div>
        ) : (
          <div className="bg-white dark:bg-gray-800 rounded-lg border border-gray-200 dark:border-gray-700 p-12 text-center">
            <p className="text-gray-500 dark:text-gray-400 text-lg">No tasks found in this category.</p>
          </div>
        )}
      </div>
    </div>
  );
};