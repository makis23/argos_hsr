// apps/client/src/modules/dev-tools/test-api-calls/tabs/MondayApiTab.tsx

import React, { useState, useEffect, useMemo } from 'react';
import { Play, Loader2, Download, User, Clock, Save, History, AlertTriangle, ClipboardCheck, BarChart2, Package, TrendingUp, Users, ChevronLeft, ChevronRight, Eye, X, Filter, Layers, Timer, UserCheck } from 'lucide-react';
import env from '@/config/env';
import { Button, Badge, Dropdown } from '@/components/ui';

interface MondayApiTabProps {
  filters: {
    clientId: string | null;
    websiteId: string | null;
  };
}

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
  csm: string; // Added CSM Field
  task_age: number | null; 
  created_at: string;
  history_summary: string;
  throughput_qualified: boolean;
  logs?: any[]; 
}

interface Board {
  id: string;
  name: string;
}

interface BoardColumn {
  id: string;
  title: string;
  type: string;
  settings_str: string;
}

// --- CONSTANTS ---

const CSM_LIST = [
  'Arman Ali', 'Vishves Shah', 'stephen mahlum', 'Kayley King', 
  'Kent Jason Emmanuel Escala', 'Jeff McRitchie', 'Jamie Curcio', 
  'Murat Tekinalp', 'Amy Sams', 'Corey Hartford', 'michael jelley', 
  'Kyno Aquino', 'Roy Steves', 'Shilo Jones', 'Daphne Mae Tagama', 
  'Marlyn', 'Theresa Gollini', 'Andrew Flicker', 'Tom Barr'
];

const TARGET_BOARD_NAME = 'SB Workflow';
const ITEMS_PER_PAGE = 20;

// Status Categories based on Business Rules
const WIP_STATUSES = ['Production QA', 'Ready for Delivery', 'In Production', 'SB Implementation', 'Client Implementation', 'Live QA'];
const QUEUE_STATUSES = ['Not Ready', 'Ready for Production'];
const STALE_EXCLUDE_STATUSES = ['Client Accepted', 'Direction Has Changed', 'Performance Review'];

// New Category Types
type CategoryTab = 'ALL' | 'IMMEDIATE' | 'QUALITY' | 'WIP' | 'QUEUES' | 'PROGRESS';

export const MondayApiTab: React.FC<MondayApiTabProps> = () => {
  // State
  const [boards, setBoards] = useState<Board[]>([]);
  const [selectedBoardId, setSelectedBoardId] = useState<string>('');
  const [selectedCsm, setSelectedCsm] = useState<string>('');
  const [response, setResponse] = useState<any>(null);
  
  // Loading States
  const [isLoadingBoards, setIsLoadingBoards] = useState(false);
  const [isLoadingTasks, setIsLoadingTasks] = useState(false);
  const [isLoadingSnapshot, setIsLoadingSnapshot] = useState(false);
  const [isLoadingColumns, setIsLoadingColumns] = useState(false);
  
  // UI States
  const [error, setError] = useState<string | null>(null);
  const [snapshotSuccess, setSnapshotSuccess] = useState<string | null>(null);
  const [columns, setColumns] = useState<BoardColumn[]>([]);
  const [showColumns, setShowColumns] = useState(false);
  const [showReport, setShowReport] = useState(false);
  
  // Tab State
  const [activeCategory, setActiveCategory] = useState<CategoryTab>('WIP');
  const [activeSubTab, setActiveSubTab] = useState<string>('All');
  
  // Pagination State
  const [currentPage, setCurrentPage] = useState(1);

  useEffect(() => {
    fetchBoards();
  }, []);

  // Reset pagination when tab changes
  useEffect(() => {
    setCurrentPage(1);
  }, [activeCategory, activeSubTab]);

  // Reset Subtab when Category changes
  useEffect(() => {
    setActiveSubTab('All');
  }, [activeCategory]);

  const fetchBoards = async () => {
    setIsLoadingBoards(true);
    setError(null);
    try {
      const result = await fetch(`${env.API_URL}/api/dev-tools/monday/boards`, {
        method: 'GET',
        headers: { 'Content-Type': 'application/json' },
        credentials: 'include',
      });
      const data = await result.json();
      if (data.success && data.data) {
        setBoards(data.data);
        
        // Auto-select 'SB Workflow' if found
        const targetBoard = data.data.find((b: Board) => b.name === TARGET_BOARD_NAME);
        if (targetBoard) {
          setSelectedBoardId(targetBoard.id);
        } else if (data.data.length > 0) {
          setSelectedBoardId(data.data[0].id); // Fallback
        }
      } else {
        setError(data.error?.message || 'Failed to fetch boards');
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unknown error occurred');
    } finally {
      setIsLoadingBoards(false);
    }
  };

  const handleInspectColumns = async () => {
    if (!selectedBoardId) return;
    setIsLoadingColumns(true);
    setError(null);
    setColumns([]);
    setShowColumns(true); // Show the UI immediately
    try {
      const result = await fetch(`${env.API_URL}/api/dev-tools/monday/boards/${selectedBoardId}/columns`, {
        method: 'GET',
        headers: { 'Content-Type': 'application/json' },
        credentials: 'include',
      });
      const data = await result.json();
      if (data.success && data.data) {
        setColumns(data.data);
      } else {
        setError(data.error?.message || 'Failed to fetch columns');
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unknown error occurred');
    } finally {
      setIsLoadingColumns(false);
    }
  };

  const handleFetchTasks = async () => {
    if (!selectedBoardId) {
      setError('Please select a board');
      return;
    }
    setIsLoadingTasks(true);
    setError(null);
    setResponse(null);
    setSnapshotSuccess(null);
    setShowReport(false); // Reset report view on new fetch
    setActiveCategory('WIP');
    setCurrentPage(1);
    try {
      const result = await fetch(`${env.API_URL}/api/dev-tools/monday/tasks`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        credentials: 'include',
        body: JSON.stringify({ boardId: selectedBoardId })
      });
      const data = await result.json();
      setResponse({ status: result.status, statusText: result.statusText, data });
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unknown error occurred');
    } finally {
      setIsLoadingTasks(false);
    }
  };

  const handleSaveSnapshot = async () => {
    if (!selectedBoardId) return;
    setIsLoadingSnapshot(true);
    setSnapshotSuccess(null);
    setError(null);
    try {
      const result = await fetch(`${env.API_URL}/api/dev-tools/monday/snapshot`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        credentials: 'include',
        body: JSON.stringify({ boardId: selectedBoardId })
      });
      const data = await result.json();
      if (data.success) {
        setSnapshotSuccess(`Successfully saved snapshot for ${data.data.inserted_rows} statuses`);
      } else {
        setError(data.error?.message || 'Failed to save snapshot');
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unknown error occurred');
    } finally {
      setIsLoadingSnapshot(false);
    }
  };

  const handleGenerateReport = () => {
    if (!selectedCsm) {
      setError("Please select a CSM to generate the report.");
      return;
    }
    setShowReport(true);
    setCurrentPage(1); 
  };

  const getApiData = () => {
    return response?.data?.data; 
  };
  
  const apiData = getApiData();
  const allTasks = (apiData?.tasks || []) as MondayTask[];

  // 1. Filter Tasks logic (Reused for Report and List View)
  const csmTasks = useMemo(() => {
    if (!allTasks.length || !selectedCsm) return [];
    
    // Convert selection to lowercase for case-insensitive matching
    const searchName = selectedCsm.toLowerCase();

    return allTasks.filter(t => {
        // Check Project Lead
        const matchProjectLead = t.project_lead && t.project_lead.toLowerCase().includes(searchName);
        
        // Check Assignees (Array)
        const matchAssignee = t.assignees && t.assignees.some(a => a.toLowerCase().includes(searchName));
        
        // Check CSM (Mirror Field) - NEW LOGIC ADDED HERE
        const matchCsm = t.csm && t.csm.toLowerCase().includes(searchName);

        // Return true if ANY match
        return matchProjectLead || matchAssignee || matchCsm;
    });
  }, [allTasks, selectedCsm]);

  // --- REPORT GENERATION LOGIC ---
  const reportData = useMemo(() => {
    if (!csmTasks.length || !selectedCsm) return null;

    const tasksOver14Wip = csmTasks.filter(t => 
        t.task_age !== null && t.task_age > 14 && WIP_STATUSES.includes(t.status)
    );
    const over14Breakdown: Record<string, number> = {};
    tasksOver14Wip.forEach(t => {
        over14Breakdown[t.status] = (over14Breakdown[t.status] || 0) + 1;
    });

    const staleTasks = csmTasks.filter(t => 
        t.task_age !== null && t.task_age > 7 && !STALE_EXCLUDE_STATUSES.includes(t.status)
    );

    const quality = {
        noAssignee: csmTasks.filter(t => !t.assignees || t.assignees.length === 0 || t.assignees.length > 1).length,
        noEstHours: csmTasks.filter(t => !t.estimated_hours || t.estimated_hours === '0').length,
        noValue: csmTasks.filter(t => !t.value || t.value === '0').length,
        noType: csmTasks.filter(t => !t.type).length,
    };

    const calcStatusMetrics = (tasksInStatus: MondayTask[]) => {
        if (tasksInStatus.length === 0) return null;
        
        const ages = tasksInStatus
            .map(t => t.task_age)
            .filter(a => a !== null && a >= 0) as number[];
            
        const count = tasksInStatus.length;
        if (ages.length === 0) return { count, avgAge: 0, median: 0, maxAge: 0, over14: 0 };

        const totalAge = ages.reduce((a, b) => a + b, 0);
        const avgAge = (totalAge / ages.length).toFixed(1);
        
        ages.sort((a, b) => a - b);
        const mid = Math.floor(ages.length / 2);
        const median = ages.length % 2 !== 0 ? ages[mid] : (ages[mid - 1]! + ages[mid]!) / 2;
        const maxAge = Math.max(...ages);
        const over14 = ages.filter(a => a > 14).length;

        return { count, avgAge, median, maxAge, over14 };
    };

    const wipMetrics: Record<string, any> = {};
    WIP_STATUSES.forEach(status => {
        const t = csmTasks.filter(task => task.status === status);
        if (t.length > 0) wipMetrics[status] = calcStatusMetrics(t);
    });

    const queueMetrics: Record<string, any> = {};
    QUEUE_STATUSES.forEach(status => {
        const t = csmTasks.filter(task => task.status === status);
        if (t.length > 0) queueMetrics[status] = calcStatusMetrics(t);
    });

    // Helper for "This Week" Calculation (UTC)
    const getUTCMidnight = (offsetDays = 0) => {
        const d = new Date();
        d.setUTCHours(0,0,0,0);
        d.setUTCDate(d.getUTCDate() + offsetDays);
        return d;
    };

    const today = getUTCMidnight();
    const dayOfWeek = today.getUTCDay(); // 0=Sun, 1=Mon
    const diffToMon = dayOfWeek === 0 ? -6 : 1 - dayOfWeek;
    
    const thisWeekStart = getUTCMidnight(diffToMon); 
    const lastWeekStart = getUTCMidnight(diffToMon - 7); 

    const termStates = ['Client Accepted', 'Performance Review'];
    
    let throughputThisWeek = 0;
    let countThisWeek = 0;
    let throughputLastWeek = 0;
    
    csmTasks.forEach(t => {
        if (!t.logs || t.logs.length === 0) return;
        
        const val = parseFloat(String(t.value).replace(/[^0-9.]/g, '')) || 0;
        const sortedLogs = [...t.logs].sort((a: any, b: any) => Number(b.created_at) - Number(a.created_at));
        
        let creditedThis = false;
        let creditedLast = false;

        for (const log of sortedLogs) {
            try {
                const logData = JSON.parse(log.data);
                const newVal = logData?.value?.label?.text || logData?.value?.label || logData?.value?.text || '';
                
                if (termStates.some(s => newVal.toLowerCase().includes(s.toLowerCase()))) {
                    const timeMs = parseInt(log.created_at) / 10000;
                    const logDate = new Date(timeMs); 
                    
                    if (!creditedThis && logDate >= thisWeekStart) {
                        throughputThisWeek += val;
                        countThisWeek++;
                        creditedThis = true;
                    } else if (!creditedLast && logDate >= lastWeekStart && logDate < thisWeekStart) {
                        throughputLastWeek += val;
                        creditedLast = true;
                    }
                }
            } catch(e) {}
        }
    });

    const now = new Date();
    const msSinceStart = now.getTime() - thisWeekStart.getTime();
    const daysElapsed = Math.max(1, msSinceStart / (1000 * 60 * 60 * 24));
    const projection = (throughputThisWeek / daysElapsed) * 7;

    return {
        csmName: selectedCsm,
        tasksOver14Wip,
        over14Breakdown,
        staleTasksCount: staleTasks.length,
        quality,
        wipMetrics,
        queueMetrics,
        throughput: {
            thisWeek: throughputThisWeek,
            count: countThisWeek,
            lastWeek: throughputLastWeek,
            projection
        },
        dateStr: today.toLocaleDateString('en-US', { weekday: 'long', month: 'long', day: 'numeric', year: 'numeric', timeZone: 'UTC' })
    };
  }, [csmTasks, selectedCsm]);













  
  // --- TAB & LIST VIEW LOGIC ---

  // 0. Base Source of Tasks
  const sourceTasks = useMemo(() => {
    return selectedCsm ? csmTasks : allTasks;
  }, [selectedCsm, csmTasks, allTasks]);

  // 1. Predicate Helpers for Filters
  const isImmediate = (t: MondayTask) => {
    const isOver14 = t.task_age !== null && t.task_age > 14 && WIP_STATUSES.includes(t.status);
    const isStale = t.task_age !== null && t.task_age > 7 && !STALE_EXCLUDE_STATUSES.includes(t.status);
    return isOver14 || isStale;
  };
  const isQuality = (t: MondayTask) => {
    const noAssignee = !t.assignees || t.assignees.length === 0 || t.assignees.length > 1;
    const noHours = !t.estimated_hours || t.estimated_hours === '0';
    const noValue = !t.value || t.value === '0';
    const noType = !t.type;
    return noAssignee || noHours || noValue || noType;
  };
  const isWip = (t: MondayTask) => WIP_STATUSES.includes(t.status);
  const isQueue = (t: MondayTask) => QUEUE_STATUSES.includes(t.status);
  const isProgress = (t: MondayTask) => {
    if (t.throughput_qualified) return true;
    if (!t.logs?.length) return false;
    
    // Reuse date logic roughly for filter check
    const getUTCMidnight = (offsetDays = 0) => {
        const d = new Date();
        d.setUTCHours(0,0,0,0);
        d.setUTCDate(d.getUTCDate() + offsetDays);
        return d;
    };
    const today = getUTCMidnight();
    const diffToMon = today.getUTCDay() === 0 ? -6 : 1 - today.getUTCDay();
    const thisWeekStart = getUTCMidnight(diffToMon);
    const lastWeekStart = getUTCMidnight(diffToMon - 7);
    const termStates = ['Client Accepted', 'Performance Review'];

    return t.logs.some(log => {
       try {
           const d = JSON.parse(log.data);
           const val = d?.value?.label?.text || d?.value?.label || d?.value?.text || '';
           if (!termStates.some(s => val.toLowerCase().includes(s.toLowerCase()))) return false;
           const logDate = new Date(parseInt(log.created_at) / 10000);
           return logDate >= lastWeekStart && logDate < thisWeekStart;
       } catch { return false; }
    });
  };

  // 2. Pre-calculate Category Counts
  const categoryCounts = useMemo(() => {
    return {
      ALL: sourceTasks.length,
      IMMEDIATE: sourceTasks.filter(isImmediate).length,
      QUALITY: sourceTasks.filter(isQuality).length,
      WIP: sourceTasks.filter(isWip).length,
      QUEUES: sourceTasks.filter(isQueue).length,
      PROGRESS: sourceTasks.filter(isProgress).length
    };
  }, [sourceTasks]);

  // 3. Filter by Level 1 Category
  const categoryTasks = useMemo(() => {
    switch (activeCategory) {
        case 'ALL': return sourceTasks;
        case 'IMMEDIATE': return sourceTasks.filter(isImmediate);
        case 'QUALITY': return sourceTasks.filter(isQuality);
        case 'WIP': return sourceTasks.filter(isWip);
        case 'QUEUES': return sourceTasks.filter(isQueue);
        case 'PROGRESS': return sourceTasks.filter(isProgress);
        default: return sourceTasks;
    }
  }, [activeCategory, sourceTasks]);

  // 4. Determine Available Sub-Tabs dynamically
  const availableSubTabs = useMemo(() => {
      if (activeCategory === 'IMMEDIATE') return ['All', '>14 Days WIP', 'Stale (>7d)'];
      if (activeCategory === 'QUALITY') return ['All', 'No/Multi Assignee', 'No Est Hours', 'No Value', 'No Type'];
      if (activeCategory === 'PROGRESS') return ['All', 'This Week', 'Last Week'];
      
      // For WIP/Queues, use actual statuses present
      const statuses = new Set(categoryTasks.map(t => t.status));
      return ['All', ...Array.from(statuses).sort()];
  }, [activeCategory, categoryTasks]);

  // 5. Filter by Level 2 Sub-Tab
  const subTabFilteredTasks = useMemo(() => {
    if (activeSubTab === 'All') return categoryTasks;

    if (activeCategory === 'IMMEDIATE') {
        if (activeSubTab === '>14 Days WIP') return categoryTasks.filter(t => t.task_age !== null && t.task_age > 14 && WIP_STATUSES.includes(t.status));
        if (activeSubTab === 'Stale (>7d)') return categoryTasks.filter(t => t.task_age !== null && t.task_age > 7 && !STALE_EXCLUDE_STATUSES.includes(t.status));
    }

    if (activeCategory === 'QUALITY') {
        if (activeSubTab === 'No/Multi Assignee') return categoryTasks.filter(t => !t.assignees || t.assignees.length === 0 || t.assignees.length > 1);
        if (activeSubTab === 'No Est Hours') return categoryTasks.filter(t => !t.estimated_hours || t.estimated_hours === '0');
        if (activeSubTab === 'No Value') return categoryTasks.filter(t => !t.value || t.value === '0');
        if (activeSubTab === 'No Type') return categoryTasks.filter(t => !t.type);
    }
    
    if (activeCategory === 'PROGRESS') {
        if (activeSubTab === 'This Week') return categoryTasks.filter(t => t.throughput_qualified);
        if (activeSubTab === 'Last Week') return categoryTasks.filter(t => !t.throughput_qualified); 
    }

    // Default: Filter by exact status string (WIP/QUEUES)
    return categoryTasks.filter(t => t.status === activeSubTab);

  }, [categoryTasks, activeSubTab, activeCategory]);

  // 6. Paginate
  const totalPages = Math.ceil(subTabFilteredTasks.length / ITEMS_PER_PAGE);
  const paginatedTasks = useMemo(() => {
    const start = (currentPage - 1) * ITEMS_PER_PAGE;
    return subTabFilteredTasks.slice(start, start + ITEMS_PER_PAGE);
  }, [subTabFilteredTasks, currentPage]);
  
  // Handlers
  const handleDownloadCSV = () => {
    const tasksToExport = subTabFilteredTasks; 
    if (!tasksToExport.length) return;
    const headers = [
      'Task ID', 'Task Name', 'Status', 'Start Date', 'Assignees', 
      'Estimated Hours', 'Value', 'Type', 'Service', 'Client', 
      'Project Lead', 'CSM', 'Task Age (Days)', 'History Summary'
    ];
    const rows = tasksToExport.map((task: MondayTask) => [
      task.id, task.name, task.status, task.start_date, task.assignees.join('; '),
      task.estimated_hours, task.value, task.type, task.service, task.client,
      task.project_lead, task.csm, task.task_age, task.history_summary
    ]);
    const csvContent = [
      headers.join(','),
      ...rows.map((row: any[]) => row.map((cell: any) => `"${String(cell).replace(/"/g, '""')}"`).join(','))
    ].join('\n');
    const blob = new Blob([csvContent], { type: 'text/csv;charset=utf-8;' });
    const link = document.createElement('a');
    const url = URL.createObjectURL(blob);
    link.setAttribute('href', url);
    link.setAttribute('download', `monday_tasks_${selectedBoardId}_${new Date().toISOString().split('T')[0]}.csv`);
    link.style.visibility = 'hidden';
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
  };

  const changePage = (newPage: number) => {
    if (newPage > 0 && newPage <= totalPages) {
        setCurrentPage(newPage);
    }
  };

  // Helper to calculate count for a specific sub-tab without filtering the whole list again if possible
  // We can just reuse logic used in subTabFilteredTasks but apply it to categoryTasks
  const getSubTabCount = (subTab: string) => {
      if (subTab === 'All') return categoryTasks.length;
      
      // Reuse logic from subTabFilteredTasks, but just get length
      if (activeCategory === 'IMMEDIATE') {
        if (subTab === '>14 Days WIP') return categoryTasks.filter(t => t.task_age !== null && t.task_age > 14 && WIP_STATUSES.includes(t.status)).length;
        if (subTab === 'Stale (>7d)') return categoryTasks.filter(t => t.task_age !== null && t.task_age > 7 && !STALE_EXCLUDE_STATUSES.includes(t.status)).length;
      }
      if (activeCategory === 'QUALITY') {
        if (subTab === 'No/Multi Assignee') return categoryTasks.filter(t => !t.assignees || t.assignees.length === 0 || t.assignees.length > 1).length;
        if (subTab === 'No Est Hours') return categoryTasks.filter(t => !t.estimated_hours || t.estimated_hours === '0').length;
        if (subTab === 'No Value') return categoryTasks.filter(t => !t.value || t.value === '0').length;
        if (subTab === 'No Type') return categoryTasks.filter(t => !t.type).length;
      }
      if (activeCategory === 'PROGRESS') {
          if (subTab === 'This Week') return categoryTasks.filter(t => t.throughput_qualified).length;
          if (subTab === 'Last Week') return categoryTasks.filter(t => !t.throughput_qualified).length;
      }
      // Default Status
      return categoryTasks.filter(t => t.status === subTab).length;
  };

  return (
    <div className="space-y-md-2 font-inter">
      {/* Configuration Section */}
      <div className="bg-container-grey dark:bg-ui-sidebar-dark rounded-lg p-md-2 space-y-sm border border-border dark:border-border-dark">
        <h3 className="text-body-md font-medium text-text-primary dark:text-text-primary-dark font-inter">Configuration</h3>
        
        {isLoadingBoards && (
             <div className="flex items-center gap-xs text-text-subtitle dark:text-text-subtitle-dark text-body-sm">
                <Loader2 className="w-3 h-3 animate-spin" />
                <span>Finding 'SB Workflow'...</span>
             </div>
        )}
        {!isLoadingBoards && selectedBoardId && (
            <div className="text-body-xs text-text-caption dark:text-text-caption-dark">Target Board Active: SB Workflow ({selectedBoardId})</div>
        )}

        <div className="max-w-md">
            <label className="block text-body-sm font-medium text-text-primary dark:text-text-primary-dark mb-xs font-inter">Select CSM / Project Lead</label>
            <Dropdown
              value={selectedCsm}
              onChange={(value) => {
                setSelectedCsm(value);
                setShowReport(false); 
                setActiveCategory('WIP');
                setCurrentPage(1);
              }}
              options={[
                { value: '', label: '-- Select User --' },
                ...CSM_LIST.map(name => ({ value: name, label: name }))
              ]}
              placeholder="-- Select User --"
            />
        </div>

        <div className="flex flex-wrap gap-sm mt-sm">
            <Button
              onClick={handleInspectColumns}
              disabled={!selectedBoardId}
              variant="ghost"
              leftIcon={isLoadingColumns ? <Loader2 className="w-4 h-4 animate-spin" /> : <Eye className="w-4 h-4" />}
            >
              Inspect Board Columns
            </Button>
            
            <Button
              onClick={handleFetchTasks}
              disabled={isLoadingTasks || !selectedBoardId}
              variant="primary"
              isLoading={isLoadingTasks}
              leftIcon={<Play className="w-4 h-4" />}
            >
              {isLoadingTasks ? 'Running...' : 'Fetch Tasks'}
            </Button>
            
            <Button
              onClick={handleGenerateReport}
              disabled={!selectedCsm || !apiData}
              variant="secondary"
              leftIcon={<ClipboardCheck className="w-4 h-4" />}
            >
              Generate Report
            </Button>

            <Button
              onClick={handleSaveSnapshot}
              disabled={isLoadingSnapshot || !selectedBoardId}
              variant="success"
              isLoading={isLoadingSnapshot}
              leftIcon={<Save className="w-4 h-4" />}
            >
              {isLoadingSnapshot ? 'Saving...' : 'Get Avg Age & Save Snapshot'}
            </Button>
        </div>
      </div>

      {snapshotSuccess && (
        <div className="bg-container-success-muted dark:bg-container-success-muted-dark border border-border-success dark:border-border-success-dark text-brand-success dark:text-brand-success-dark px-sm py-2 rounded-lg flex items-center gap-xs font-inter text-body-sm">
          <Save className="w-4 h-4" /> <strong>Success:</strong> {snapshotSuccess}
        </div>
      )}
      {error && (
        <div className="bg-container-error-muted dark:bg-container-error-muted-dark border border-border-error dark:border-border-error-dark text-brand-error dark:text-brand-error-dark px-sm py-2 rounded-lg font-inter text-body-sm">
          <strong>Error:</strong> {error}
        </div>
      )}

      {/* COLUMNS INSPECTOR */}
      {showColumns && columns.length > 0 && (
        <div className="bg-ui-background dark:bg-ui-background-dark border border-border dark:border-border-dark rounded-lg p-md-2 shadow-lg relative">
            <button onClick={() => setShowColumns(false)} className="absolute top-sm right-sm text-icon-inactive dark:text-icon-inactive-dark hover:text-text-primary dark:hover:text-text-primary-dark">
              <X className="w-5 h-5" />
            </button>
            <h3 className="text-body-md font-bold mb-sm text-text-primary dark:text-text-primary-dark font-inter">Board Columns ({columns.length})</h3>
            <div className="overflow-x-auto max-h-96 overflow-y-auto">
                <table className="min-w-full divide-y divide-border dark:divide-border-dark text-body-sm">
                    <thead>
                        <tr><th className="px-2 py-2 text-left text-body-xs font-medium text-text-subtitle dark:text-text-subtitle-dark uppercase">Title</th><th className="px-2 py-2 text-left text-body-xs font-medium text-text-subtitle dark:text-text-subtitle-dark uppercase">ID</th><th className="px-2 py-2 text-left text-body-xs font-medium text-text-subtitle dark:text-text-subtitle-dark uppercase">Type</th></tr>
                    </thead>
                    <tbody className="divide-y divide-border dark:divide-border-dark">
                        {columns.map(c => <tr key={c.id}><td className="px-2 py-2 font-medium text-text-primary dark:text-text-primary-dark">{c.title}</td><td className="px-2 py-2 text-text-subtitle dark:text-text-subtitle-dark font-mono">{c.id}</td><td className="px-2 py-2 text-text-subtitle dark:text-text-subtitle-dark">{c.type}</td></tr>)}
                    </tbody>
                </table>
            </div>
        </div>
      )}

      {/* REPORT PREVIEW (Hidden in Main View) */}
      {showReport && reportData && (
          <div className="bg-ui-background dark:bg-ui-background-dark border border-border dark:border-border-dark rounded-lg overflow-hidden shadow-sm mb-md-2">
             <div className="bg-container-grey dark:bg-ui-sidebar-dark px-md-2 py-sm border-b border-border dark:border-border-dark flex justify-between items-center">
                 <h3 className="text-body-md font-semibold text-text-primary dark:text-text-primary-dark flex items-center gap-xs font-inter">
                   DAILY MONDAY REPORT - {reportData.csmName}
                 </h3>
                 <span className="text-body-sm text-text-subtitle dark:text-text-subtitle-dark">{reportData.dateStr}</span>
             </div>
             <div className="p-md-2 space-y-md-2 font-inter">
                 {/* Immediate Attention */}
                 <div className="space-y-sm">
                     <h4 className="font-bold text-text-primary dark:text-text-primary-dark flex items-center gap-xs"><AlertTriangle className="w-5 h-5 text-brand-error dark:text-brand-error-dark" /> IMMEDIATE ATTENTION</h4>
                     <div className="pl-7 space-y-xs text-body-sm text-text-primary dark:text-text-primary-dark">
                        <div><span className="text-text-caption dark:text-text-caption-dark mr-2">•</span> Tasks &gt;14 days in WIP: <strong>{reportData.tasksOver14Wip.length}</strong></div>
                        <div><span className="text-text-caption dark:text-text-caption-dark mr-2">•</span> Tasks with Start Date &gt;7 days old: <strong>{reportData.staleTasksCount}</strong></div>
                     </div>
                 </div>
                 {/* Data Quality */}
                 <div className="space-y-sm">
                     <h4 className="font-bold text-text-primary dark:text-text-primary-dark flex items-center gap-xs"><ClipboardCheck className="w-5 h-5 text-brand-info dark:text-brand-info-dark" /> DATA QUALITY</h4>
                     <div className="pl-7 grid grid-cols-2 md:grid-cols-4 gap-xs text-body-sm text-text-primary dark:text-text-primary-dark">
                        <div>No/Multi Assignee: <strong>{reportData.quality.noAssignee}</strong></div>
                        <div>No Est Hours: <strong>{reportData.quality.noEstHours}</strong></div>
                        <div>No Value: <strong>{reportData.quality.noValue}</strong></div>
                        <div>No Type: <strong>{reportData.quality.noType}</strong></div>
                     </div>
                 </div>
                 {/* Section 3: Work In Progress (RESTORED) */}
                 <div className="space-y-sm">
                     <h4 className="font-bold text-text-primary dark:text-text-primary-dark flex items-center gap-xs">
                        <BarChart2 className="w-5 h-5 text-brand-primary dark:text-brand-primary-dark" /> WORK IN PROGRESS
                     </h4>
                     <div className="pl-7 space-y-xs text-body-sm">
                        {Object.keys(reportData.wipMetrics).length === 0 && <p className="text-text-subtitle dark:text-text-subtitle-dark italic">No tasks in WIP.</p>}
                        {Object.entries(reportData.wipMetrics).map(([status, m]: [string, any]) => {
                            // Look up Global Trend from apiData
                            const globalMetric = apiData?.status_metrics?.[status];
                            let trendStr = '';
                            if (globalMetric) {
                                const arrow = globalMetric.trend === 'up' ? '↑' : globalMetric.trend === 'down' ? '↓' : '→';
                                trendStr = `(${arrow}${Math.abs(globalMetric.trendDiff || 0)}d)`;
                            }

                            return (
                                <div key={status} className="text-text-primary dark:text-text-primary-dark">
                                    <span className="font-medium text-text-primary dark:text-text-primary-dark">{status}:</span> {m.count} tasks | Median: {m.median}d, Avg: {m.avgAge}d {trendStr} 
                                    {m.over14 > 0 ? <span className="text-brand-error dark:text-brand-error-dark"> | {m.over14} tasks &gt;14d</span> : ''} | Oldest: {m.maxAge}d
                                </div>
                            );
                        })}
                     </div>
                 </div>

                 {/* Section 4: Queues (RESTORED) */}
                 <div className="space-y-sm">
                     <h4 className="font-bold text-text-primary dark:text-text-primary-dark flex items-center gap-xs">
                        <Package className="w-5 h-5 text-brand-warning dark:text-brand-warning-dark" /> QUEUES
                     </h4>
                     <div className="pl-7 space-y-xs text-body-sm">
                        {Object.keys(reportData.queueMetrics).length === 0 && <p className="text-text-subtitle dark:text-text-subtitle-dark italic">No tasks in Queues.</p>}
                        {Object.entries(reportData.queueMetrics).map(([status, m]: [string, any]) => (
                            <div key={status} className="text-text-primary dark:text-text-primary-dark">
                                <span className="font-medium text-text-primary dark:text-text-primary-dark">{status}:</span> {m.count} tasks | Avg age: {m.avgAge}d
                            </div>
                        ))}
                     </div>
                 </div>
                 {/* Throughput */}
                 <div className="space-y-sm">
                     <h4 className="font-bold text-text-primary dark:text-text-primary-dark flex items-center gap-xs"><TrendingUp className="w-5 h-5 text-brand-success dark:text-brand-success-dark" /> WEEKLY PROGRESS</h4>
                     <div className="pl-7 space-y-1 text-body-sm text-text-primary dark:text-text-primary-dark">
                         <div>Throughput This Week: <strong>${reportData.throughput.thisWeek.toLocaleString()}</strong> ({reportData.throughput.count} tasks)</div>
                         <div>Last week: ${reportData.throughput.lastWeek.toLocaleString()}</div>
                     </div>
                 </div>
             </div>
          </div>
      )}

      {/* TABBED LIST VIEW */}
      {response && (
        <div className="space-y-sm">
          <div className="flex items-center justify-between border-t border-border dark:border-border-dark pt-md-2">
            <h3 className="text-body-md font-medium text-text-primary dark:text-text-primary-dark font-inter">
                {selectedCsm ? `Task List for ${selectedCsm}` : 'All Board Tasks'} ({categoryTasks.length})
            </h3>
            <div className="flex items-center gap-xs">
              <Badge variant={response.status >= 200 && response.status < 300 ? 'success' : 'error'}>
                {response.status} {response.statusText}
              </Badge>
              {subTabFilteredTasks.length > 0 && (
                <Button
                  onClick={handleDownloadCSV}
                  disabled={subTabFilteredTasks.length === 0}
                  variant="success"
                  size="sm"
                  leftIcon={<Download className="w-4 h-4" />}
                >
                  Download CSV
                </Button>
              )}
            </div>
          </div>
          
          {/* LEVEL 1: CATEGORY TABS */}
          <div className="flex gap-xs overflow-x-auto pb-1">
             {[
                { id: 'ALL', label: 'All Tasks', icon: <Layers className="w-4 h-4" /> },
                { id: 'IMMEDIATE', label: 'Immediate Attention', icon: <AlertTriangle className="w-4 h-4" /> },
                { id: 'QUALITY', label: 'Data Quality', icon: <ClipboardCheck className="w-4 h-4" /> },
                { id: 'WIP', label: 'Work In Progress', icon: <BarChart2 className="w-4 h-4" /> },
                { id: 'QUEUES', label: 'Queues', icon: <Package className="w-4 h-4" /> },
                { id: 'PROGRESS', label: 'Weekly Progress', icon: <TrendingUp className="w-4 h-4" /> },
             ].map(cat => (
                 <button
                    key={cat.id}
                    onClick={() => setActiveCategory(cat.id as CategoryTab)}
                    className={`flex items-center gap-xs px-sm py-2 text-body-sm font-medium rounded-lg transition-colors whitespace-nowrap font-inter ${
                      activeCategory === cat.id 
                        ? 'bg-brand-primary dark:bg-brand-primary-dark text-white shadow-md' 
                        : 'bg-ui-background dark:bg-ui-background-dark text-text-subtitle dark:text-text-subtitle-dark hover:bg-container-grey dark:hover:bg-ui-sidebar-dark border border-border dark:border-border-dark'
                    }`}
                 >
                     {cat.icon} {cat.label} ({categoryCounts[cat.id as CategoryTab]})
                 </button>
             ))}
          </div>

          {/* LEVEL 2: SUB-TABS (Dynamic) */}
          <div className="flex gap-xs overflow-x-auto pb-2 border-b border-border dark:border-border-dark">
                 {availableSubTabs.map(subTab => (
                     <button
                        key={subTab}
                        onClick={() => setActiveSubTab(subTab)}
                        className={`px-sm py-2 text-body-sm font-medium whitespace-nowrap rounded-t-lg transition-colors relative top-[1px] font-inter ${
                          activeSubTab === subTab 
                            ? 'bg-container-grey dark:bg-ui-sidebar-dark text-brand-primary dark:text-brand-primary-dark border-b-2 border-brand-primary dark:border-brand-primary-dark' 
                            : 'text-text-subtitle dark:text-text-subtitle-dark hover:text-text-primary dark:hover:text-text-primary-dark'
                        }`}
                     >
                         {subTab} ({getSubTabCount(subTab)})
                     </button>
                 ))}
          </div>

          {/* TASKS DISPLAY */}
          {paginatedTasks.length > 0 ? (
            <div className="space-y-sm">
              <div className="space-y-xs">
                {paginatedTasks.map((task: MondayTask, index: number) => (
                  <div key={index} className={`bg-ui-background dark:bg-ui-background-dark border ${task.throughput_qualified ? 'border-brand-success ring-1 ring-brand-success' : 'border-border dark:border-border-dark'} rounded-lg p-sm font-inter`}>
                    <div className="flex items-start justify-between mb-xs">
                      <div className="flex-1">
                        <h5 className="font-medium text-text-primary dark:text-text-primary-dark mb-1 text-body-sm">{task.name}</h5>
                        <div className="flex items-center gap-xs text-body-xs">
                          <Badge variant="info">{task.status}</Badge>
                          <span className="text-text-subtitle dark:text-text-subtitle-dark">ID: {task.id}</span>
                        </div>
                      </div>
                      {/* Fixed Age Display Logic */}
                      <div className="flex items-center gap-1 text-body-xs text-text-subtitle dark:text-text-subtitle-dark">
                          <Clock className="w-3 h-3" /> 
                          {task.task_age !== null 
                             ? (task.task_age >= 0 ? `${task.task_age} days old (UTC)` : `Starts in ${Math.abs(task.task_age)} days`)
                             : (task.start_date ? 'Future Task / Calc Pending' : 'No Start Date')
                          }
                      </div>
                    </div>
                    
                    <div className="grid grid-cols-2 md:grid-cols-3 gap-sm text-body-sm mt-sm">
                      <div><span className="text-text-subtitle dark:text-text-subtitle-dark">Start Date:</span> <p className="text-text-primary dark:text-text-primary-dark">{task.start_date || 'N/A'}</p></div>
                      <div><span className="text-text-subtitle dark:text-text-subtitle-dark">Value:</span> <p className="text-text-primary dark:text-text-primary-dark">{task.value || 'N/A'}</p></div>
                      
                      <div>
                          <span className="text-text-subtitle dark:text-text-subtitle-dark flex items-center gap-1"><User className="w-3 h-3" /> Project Lead:</span> 
                          <p className="text-text-primary dark:text-text-primary-dark font-medium">{task.project_lead || 'Unassigned'}</p>
                      </div>

                      <div>
                          <span className="text-text-subtitle dark:text-text-subtitle-dark flex items-center gap-1"><UserCheck className="w-3 h-3" /> CSM:</span> 
                          <p className="text-text-primary dark:text-text-primary-dark font-medium">{task.csm || 'Unassigned'}</p>
                      </div>

                      <div>
                          <span className="text-text-subtitle dark:text-text-subtitle-dark flex items-center gap-1"><Users className="w-3 h-3" /> Assignees:</span> 
                          <p className="text-text-primary dark:text-text-primary-dark font-medium truncate" title={task.assignees.join(', ')}>
                              {task.assignees && task.assignees.length > 0 ? task.assignees.join(', ') : 'Unassigned'}
                          </p>
                      </div>

                      <div><span className="text-text-subtitle dark:text-text-subtitle-dark">Type:</span> <p className="text-text-primary dark:text-text-primary-dark">{task.type || 'N/A'}</p></div>
                      <div><span className="text-text-subtitle dark:text-text-subtitle-dark">Service:</span> <p className="text-text-primary dark:text-text-primary-dark">{task.service || 'N/A'}</p></div>
                      <div><span className="text-text-subtitle dark:text-text-subtitle-dark">Client:</span> <p className="text-text-primary dark:text-text-primary-dark">{task.client || 'N/A'}</p></div>
                      
                      <div>
                          <span className="text-text-subtitle dark:text-text-subtitle-dark flex items-center gap-1"><Timer className="w-3 h-3" /> Est. Production Hours:</span> 
                          <p className="text-text-primary dark:text-text-primary-dark font-medium">{task.estimated_hours || '0'}</p>
                      </div>
                    </div>

                    <div className="mt-sm pt-sm border-t border-border dark:border-border-dark">
                         <div className="flex items-center gap-xs text-body-sm">
                            <History className={`w-4 h-4 ${task.throughput_qualified ? 'text-brand-success dark:text-brand-success-dark' : 'text-text-caption dark:text-text-caption-dark'}`} />
                            <span className="font-medium text-text-primary dark:text-text-primary-dark">Status History:</span>
                            <span className={task.throughput_qualified ? 'text-brand-success dark:text-brand-success-dark font-medium' : 'text-text-subtitle dark:text-text-subtitle-dark'}>{task.history_summary}</span>
                         </div>
                    </div>
                  </div>
                ))}
              </div>
              
              {/* Pagination Controls */}
              {totalPages > 1 && (
                  <div className="flex items-center justify-between border-t border-border dark:border-border-dark pt-sm">
                      <div className="text-body-sm text-text-subtitle dark:text-text-subtitle-dark">
                          Page {currentPage} of {totalPages} ({subTabFilteredTasks.length} items)
                      </div>
                      <div className="flex items-center gap-xs">
                          <button 
                            onClick={() => changePage(currentPage - 1)} 
                            disabled={currentPage === 1} 
                            className="p-2 border border-border dark:border-border-dark rounded hover:bg-container-grey dark:hover:bg-ui-sidebar-dark disabled:opacity-50 disabled:cursor-not-allowed"
                          >
                            <ChevronLeft className="w-4 h-4" />
                          </button>
                          <button 
                            onClick={() => changePage(currentPage + 1)} 
                            disabled={currentPage === totalPages} 
                            className="p-2 border border-border dark:border-border-dark rounded hover:bg-container-grey dark:hover:bg-ui-sidebar-dark disabled:opacity-50 disabled:cursor-not-allowed"
                          >
                            <ChevronRight className="w-4 h-4" />
                          </button>
                      </div>
                  </div>
              )}
            </div>
          ) : (
            <div className="text-center py-12 bg-container-grey dark:bg-ui-sidebar-dark rounded-lg border border-dashed border-border dark:border-border-dark">
                <Filter className="w-10 h-10 text-icon-inactive dark:text-icon-inactive-dark mx-auto mb-sm" />
                <p className="text-text-subtitle dark:text-text-subtitle-dark font-medium">No tasks found in this category.</p>
                <p className="text-body-sm text-text-caption dark:text-text-caption-dark mt-1">Try selecting a different tab or changing the CSM filter.</p>
            </div>
          )}
        </div>
      )}
    </div>
  );
};