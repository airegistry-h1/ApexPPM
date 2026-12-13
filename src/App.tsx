import React, { useState, useEffect, useMemo, useRef } from 'react';
import { User } from '@supabase/supabase-js';
import {
  DependencyType,
  DurationMode,
  GanttScale,
  HolidayRegion,
  OperationalCadence,
  ProcurementOrder,
  RecurrenceRule,
  ResourceAssignment,
  RiskItem,
  TaskFilterMode,
  TaskItem,
  TaskItemType,
  WorkspaceState
} from './types/ppm';
import { dbClient } from './lib/supabase';
import {
  addDaysISO,
  computeTaskEndDate,
  DAY_LABELS,
  diffDaysISO,
  diffWorkingDaysISO,
  formatShortDate,
  getHolidaysForRegion,
  isWorkingDay,
  parseISO,
  TODAY_ISO
} from './lib/dates';
import {
  getNextProgramWbs,
  insertTaskWithCascade,
  resequenceProjectWbsList
} from './lib/wbs';
import { computeCpmSchedule } from './lib/cpm';
import {
  formatRecurrenceLabel,
  getOperationRunsOnDate,
  getPresetRecurrence,
  normalizeOpRecurrence
} from './lib/recurrence';
import { BrandLogo } from './components/BrandLogo';

const THEME_KEY = 'apexpms_theme';

const INITIAL_EMPTY_WORKSPACE: WorkspaceState = {
  programs: [
    { id: 'pgm-1', code: 'PGM-01', name: 'Main Program', manager: 'Program Manager', budget: 100000 }
  ],
  projects: [
    { id: 'prj-1', programId: 'pgm-1', code: 'PRJ-01', name: 'Core Project', methodology: 'Hybrid Agile', baselineStart: TODAY_ISO }
  ],
  teamMembers: [],
  resources: [
    { id: 'res-1', name: 'Mustafa Nisar', role: 'Program Director / Lead', dailyHours: 10, daysPerWeek: 7, isAgent: false },
    { id: 'res-2', name: 'Gemini', role: 'Autonomous AI Agent', dailyHours: 8, daysPerWeek: 7, isAgent: true },
    { id: 'res-3', name: 'Lovable', role: 'Fullstack App Builder Agent', dailyHours: 6, daysPerWeek: 7, isAgent: true }
  ],
  tasks: [],
  operations: [
    {
      id: 'ops-1',
      name: 'Daily AI Tech Chronicle Newsletter Digest',
      cadence: 'weekly_mwf',
      recurrence: { interval: 1, unit: 'week', daysOfWeek: [1, 3, 5], runsPerDay: 1, startDate: '', endType: 'never', endDate: '', occurrences: 12 },
      active: true,
      assignments: [
        { name: 'Mustafa Nisar', allocation: 25, dailyHours: 2.5 },
        { name: 'Gemini', allocation: 50, dailyHours: 4.0 }
      ]
    },
    {
      id: 'ops-2',
      name: 'Compliance & Dossier Audit Sweeps (2x Daily)',
      cadence: 'twice_daily',
      recurrence: { interval: 1, unit: 'week', daysOfWeek: [1, 2, 3, 4, 5], runsPerDay: 2, startDate: '', endType: 'never', endDate: '', occurrences: 10 },
      active: true,
      assignments: [
        { name: 'Gemini', allocation: 50, dailyHours: 4.0 }
      ]
    },
    {
      id: 'ops-3',
      name: 'Weekly Frontier Labs Audit',
      cadence: 'weekly_mon',
      recurrence: { interval: 1, unit: 'week', daysOfWeek: [1], runsPerDay: 1, startDate: '', endType: 'never', endDate: '', occurrences: 10 },
      active: true,
      assignments: [
        { name: 'Gemini', allocation: 30, dailyHours: 2.4 }
      ]
    },
    {
      id: 'ops-4',
      name: 'Daily Tracker Catalog DB Synchronization',
      cadence: 'daily_7days',
      recurrence: { interval: 1, unit: 'day', daysOfWeek: [0, 1, 2, 3, 4, 5, 6], runsPerDay: 1, startDate: '', endType: 'never', endDate: '', occurrences: 10 },
      active: true,
      assignments: [
        { name: 'Mustafa Nisar', allocation: 15, dailyHours: 1.5 },
        { name: 'Lovable', allocation: 25, dailyHours: 1.5 }
      ]
    }
  ],
  risks: [],
  procurements: []
};

export default function App() {
  const [theme, setTheme] = useState<'dark' | 'light'>(() => (localStorage.getItem(THEME_KEY) as 'dark' | 'light') || 'dark');

  useEffect(() => {
    const root = document.documentElement;
    if (theme === 'dark') root.classList.add('dark');
    else root.classList.remove('dark');
    localStorage.setItem(THEME_KEY, theme);
  }, [theme]);

  const toggleTheme = () => setTheme(prev => (prev === 'dark' ? 'light' : 'dark'));

  const [user, setUser] = useState<User | null>(null);
  const [authEmail, setAuthEmail] = useState('');
  const [authPassword, setAuthPassword] = useState('');
  const [authMessage, setAuthMessage] = useState('');
  const [isAuthLoading, setIsAuthLoading] = useState(true);

  const [showUserMenu, setShowUserMenu] = useState(false);
  const userMenuRef = useRef<HTMLDivElement | null>(null);

  const [rowContextMenu, setRowContextMenu] = useState<{
    taskId: string;
    wbs: string;
    name: string;
    projectId: string;
    x: number;
    y: number;
  } | null>(null);

  const [focusedTaskId, setFocusedTaskId] = useState<string | null>(null);
  const titleInputRefs = useRef<Record<string, HTMLTextAreaElement | null>>({});

  useEffect(() => {
    if (focusedTaskId && titleInputRefs.current[focusedTaskId]) {
      titleInputRefs.current[focusedTaskId]?.focus();
      setFocusedTaskId(null);
    }
  }, [focusedTaskId]);

  useEffect(() => {
    const handleGlobalClick = (e: MouseEvent) => {
      if (userMenuRef.current && !userMenuRef.current.contains(e.target as Node)) {
        setShowUserMenu(false);
      }
      setRowContextMenu(null);
    };
    document.addEventListener('mousedown', handleGlobalClick);
    return () => document.removeEventListener('mousedown', handleGlobalClick);
  }, []);

  const [syncStatus, setSyncStatus] = useState('Initializing DB...');
  const isInitialCloudLoadComplete = useRef(false);
  const isPullingRef = useRef(false);

  const [data, setData] = useState<WorkspaceState>(INITIAL_EMPTY_WORKSPACE);

  // Filters
  const [selectedProgramId, setSelectedProgramId] = useState('ALL');
  const [selectedProjectId, setSelectedProjectId] = useState('ALL');
  const [activeTab, setActiveTab] = useState<'gantt' | 'operations' | 'loading' | 'tasks' | 'risks' | 'procurement'>('gantt');
  const [taskViewFilter, setTaskViewFilter] = useState<TaskFilterMode>('active');

  // Drag-and-Drop State
  const [draggedTaskId, setDraggedTaskId] = useState<string | null>(null);
  const [dragOverTarget, setDragOverTarget] = useState<{ type: 'project' | 'task'; id: string } | null>(null);

  // Heatmap Metric
  const [heatmapMetric, setHeatmapMetric] = useState<'hours' | 'percentage'>('hours');

  // Gantt Zoom & Timeline Scale & Holiday Region Selector
  const [ganttScale, setGanttScale] = useState<GanttScale>('day');
  const [holidayRegion, setHolidayRegion] = useState<HolidayRegion>('BOTH');

  const activeStatHolidays = useMemo(() => getHolidaysForRegion(holidayRegion), [holidayRegion]);
  const activeHolidaySet = useMemo(() => new Set(activeStatHolidays.map(h => h.date)), [activeStatHolidays]);

  // Modals
  const [showManageModal, setShowManageModal] = useState(false);
  const [showReportModal, setShowReportModal] = useState(false);
  const [multiDepModalTask, setMultiDepModalTask] = useState<TaskItem | null>(null);
  const [depModalProgramFilter, setDepModalProgramFilter] = useState('ALL');
  const [depModalSearch, setDepModalSearch] = useState('');
  const [assignModalTask, setAssignModalTask] = useState<TaskItem | null>(null);
  const [descModalTask, setDescModalTask] = useState<TaskItem | null>(null);
  const [editingOpWorkers, setEditingOpWorkers] = useState<OperationalCadence | null>(null);
  const [recurrenceModal, setRecurrenceModal] = useState<{
    target: string;
    opName: string;
    rule: RecurrenceRule;
  } | null>(null);

  // Management Form State
  const [manageAction, setManageAction] = useState<'create' | 'edit' | 'list'>('edit');
  const [manageType, setManageType] = useState<'project' | 'program' | 'resource' | 'team'>('project');
  const [selectedEditProgramId, setSelectedEditProgramId] = useState('');
  const [selectedEditProjectId, setSelectedEditProjectId] = useState('');
  const [selectedEditResourceId, setSelectedEditResourceId] = useState('');
  const [editCode, setEditCode] = useState('');
  const [editName, setEditName] = useState('');
  const [editManager, setEditManager] = useState('');
  const [editBudget, setEditBudget] = useState(100000);
  const [editMethodology, setEditMethodology] = useState('Hybrid Agile');
  const [editParentPgmId, setEditParentPgmId] = useState('');

  // Resource / Team Form State
  const [newResourceName, setNewResourceName] = useState('');
  const [newResourceRole, setNewResourceRole] = useState('Team Member');
  const [newResourceHours, setNewResourceHours] = useState(10);
  const [newResourceDaysWeek, setNewResourceDaysWeek] = useState(7);
  const [newResourceIsAgent, setNewResourceIsAgent] = useState(false);
  const [newMemberEmail, setNewMemberEmail] = useState('');
  const [newMemberRole, setNewMemberRole] = useState('Editor');

  // Quick-Add Inputs
  const [qaType, setQaType] = useState<TaskItemType>('Task');
  const [qaWbs, setQaWbs] = useState('');
  const [qaName, setQaName] = useState('');
  const [qaStartDate, setQaStartDate] = useState(TODAY_ISO);
  const [qaDuration, setQaDuration] = useState('1');
  const [qaDurationMode, setQaDurationMode] = useState<DurationMode>('working');
  const [qaResource, setQaResource] = useState('');
  const [qaHoursPerDay, setQaHoursPerDay] = useState(10);
  const [qaAllocation, setQaAllocation] = useState(100);

  // Operations Quick-Add State
  const [newOpName, setNewOpName] = useState('');
  const [newOpCadence, setNewOpCadence] = useState('daily_weekdays');
  const [newOpRecurrence, setNewOpRecurrence] = useState<RecurrenceRule>(() => getPresetRecurrence('daily_weekdays', TODAY_ISO));
  const [newOpResource, setNewOpResource] = useState('');
  const [newOpHours, setNewOpHours] = useState(2.5);
  const [newOpAlloc, setNewOpAlloc] = useState(25);

  useEffect(() => {
    if (!qaResource && data.resources && data.resources.length > 0) {
      setQaResource(data.resources[0].name);
    }
    if (!newOpResource && data.resources && data.resources.length > 0) {
      setNewOpResource(data.resources[0].name);
    }
  }, [data.resources]);

  const getResourceCapacity = (resourceName: string) => {
    const found = (data.resources || []).find(r => r.name === resourceName);
    if (found) {
      return {
        dailyHours: Number(found.dailyHours || (resourceName === 'Mustafa Nisar' ? 10 : 8)),
        daysPerWeek: Number(found.daysPerWeek || (resourceName === 'Mustafa Nisar' ? 7 : 5))
      };
    }
    return {
      dailyHours: resourceName === 'Mustafa Nisar' ? 10 : 8,
      daysPerWeek: resourceName === 'Mustafa Nisar' ? 7 : 5
    };
  };

  const handleInsertTaskRelative = (anchorTaskId: string, position: 'above' | 'below' | 'subtask') => {
    setData(prev => {
      const res = insertTaskWithCascade(prev.tasks, prev.resources, anchorTaskId, position, activeHolidaySet);
      if (res.newTaskId) setFocusedTaskId(res.newTaskId);
      return { ...prev, tasks: res.tasks };
    });
    setRowContextMenu(null);
  };

  const handleResequenceProjectWbs = (projectId: string) => {
    setData(prev => ({
      ...prev,
      tasks: resequenceProjectWbsList(prev.projects, prev.tasks, projectId)
    }));
    setRowContextMenu(null);
  };

  const openLinkModal = (task: TaskItem) => {
    const prj = data.projects.find(p => p.id === task.projectId || p.code === task.projectId);
    setDepModalProgramFilter(prj?.programId || (selectedProgramId !== 'ALL' ? selectedProgramId : 'ALL'));
    setDepModalSearch('');
    setMultiDepModalTask(task);
  };

  const loadProjectForEdit = (prjId: string) => {
    const prj = data.projects.find(p => p.id === prjId) || data.projects[0];
    if (prj) {
      setSelectedEditProjectId(prj.id);
      setEditCode(prj.code);
      setEditName(prj.name);
      setEditMethodology(prj.methodology || 'Hybrid Agile');
    }
  };

  const loadProgramForEdit = (pgmId: string) => {
    const pgm = data.programs.find(p => p.id === pgmId) || data.programs[0];
    if (pgm) {
      setSelectedEditProgramId(pgm.id);
      setEditCode(pgm.code);
      setEditName(pgm.name);
      setEditManager(pgm.manager || '');
      setEditBudget(pgm.budget || 100000);
    }
  };

  const loadResourceForEdit = (resId: string) => {
    const res = data.resources.find(r => r.id === resId) || data.resources[0];
    if (res) {
      setSelectedEditResourceId(res.id);
      setNewResourceName(res.name);
      setNewResourceRole(res.role || 'Team Member');
      setNewResourceHours(Number(res.dailyHours || (res.name === 'Mustafa Nisar' ? 10 : 8)));
      setNewResourceDaysWeek(Number(res.daysPerWeek || (res.name === 'Mustafa Nisar' ? 7 : 5)));
      setNewResourceIsAgent(!!res.isAgent);
    }
  };

  const openManageModal = () => {
    setManageAction('edit');
    setManageType('project');
    const targetPrjId = selectedProjectId !== 'ALL' ? selectedProjectId : (data.projects[0]?.id || '');
    loadProjectForEdit(targetPrjId);
    const targetPgmId = selectedProgramId !== 'ALL' ? selectedProgramId : (data.programs[0]?.id || '');
    loadProgramForEdit(targetPgmId);
    if (data.resources.length > 0) loadResourceForEdit(data.resources[0].id);
    setShowManageModal(true);
  };

  // Risk Quick-Add State
  const [newRisk, setNewRisk] = useState<Omit<RiskItem, 'id' | 'score'>>({
    code: `RSK-0${(data?.risks?.length || 0) + 1}`,
    title: '',
    category: 'Technical',
    probability: 3,
    impact: 3,
    strategy: 'Mitigate',
    owner: '',
    status: 'Open'
  });

  // Procurement Quick-Add State
  const [newPO, setNewPO] = useState<Omit<ProcurementOrder, 'id'>>({
    poNumber: `PO-${new Date().getFullYear()}-${String(Math.floor(Math.random() * 900) + 100)}`,
    vendor: '',
    category: 'Software License',
    contractType: 'FFP',
    committed: 5000,
    actual: 0,
    status: 'Draft',
    terms: 'Net 30',
    deliveryDate: addDaysISO(TODAY_ISO, 14)
  });

  useEffect(() => {
    dbClient.auth.getSession().then(({ data: { session } }) => {
      setUser(session?.user ?? null);
      setIsAuthLoading(false);
    });
    const { data: { subscription } } = dbClient.auth.onAuthStateChange((_event, session) => {
      setUser(session?.user ?? null);
      setIsAuthLoading(false);
    });
    return () => subscription.unsubscribe();
  }, []);

  const pullWorkspace = async (activeUser: User) => {
    if (!activeUser) return;
    try {
      isPullingRef.current = true;
      setSyncStatus('Syncing with Cloud DB...');
      const { data: row, error } = await dbClient
        .from('workspaces')
        .select('state, updated_at')
        .eq('user_id', activeUser.id)
        .maybeSingle();

      if (error) throw error;

      if (row && row.state && row.state.programs) {
        const rawState = row.state as WorkspaceState;
        const sanitizedState: WorkspaceState = {
          ...rawState,
          programs: rawState.programs || [],
          projects: rawState.projects || [],
          teamMembers: rawState.teamMembers || [],
          resources: (rawState.resources || INITIAL_EMPTY_WORKSPACE.resources).map(r => ({
            ...r,
            dailyHours: Number(r.dailyHours || (r.name === 'Mustafa Nisar' ? 10 : 8)),
            daysPerWeek: Number(r.daysPerWeek || (r.name === 'Mustafa Nisar' ? 7 : 5))
          })),
          operations: (rawState.operations || INITIAL_EMPTY_WORKSPACE.operations).map(op => ({
            ...op,
            recurrence: normalizeOpRecurrence(op),
            assignments: op.assignments || [{ name: 'Mustafa Nisar', allocation: 25, dailyHours: 2.5 }]
          })),
          risks: rawState.risks || [],
          procurements: rawState.procurements || [],
          tasks: (rawState.tasks || []).map((t: any) => {
            const isM = t.itemType === 'Milestone' || Number(t.duration) === 0;
            let taskAssignments: ResourceAssignment[] = t.assignments;
            if (!taskAssignments || taskAssignments.length === 0) {
              const rName = t.resource || 'Lead';
              const cap = getResourceCapacity(rName);
              const alloc = Number(t.allocation || 100);
              taskAssignments = [{
                name: rName,
                allocation: alloc,
                dailyHours: Math.round(cap.dailyHours * (alloc / 100) * 10) / 10
              }];
            } else {
              taskAssignments = taskAssignments.map(a => {
                const cap = getResourceCapacity(a.name);
                const alloc = Number(a.allocation || 100);
                return {
                  ...a,
                  allocation: alloc,
                  dailyHours: a.dailyHours !== undefined ? Number(a.dailyHours) : Math.round(cap.dailyHours * (alloc / 100) * 10) / 10
                };
              });
            }
            const durVal = Number(t.duration !== undefined ? t.duration : 1);
            const dMode: DurationMode = t.durationMode || 'working';
            const sDate = t.startDate || TODAY_ISO;
            const eDate = t.endDate || (isM ? sDate : computeTaskEndDate(sDate, durVal, dMode, activeHolidaySet));

            return {
              ...t,
              startDate: sDate,
              endDate: eDate,
              durationMode: dMode,
              itemType: t.itemType || (isM ? 'Milestone' : 'Task'),
              description: t.description || '',
              duration: durVal,
              assignments: taskAssignments,
              resource: taskAssignments[0]?.name || 'Lead',
              allocation: taskAssignments[0]?.allocation || 100,
              predecessors: t.predecessors || (t.predecessorId ? [{ id: t.predecessorId, type: t.depType || 'FS', lag: Number(t.lag || 0) }] : [])
            };
          })
        };
        setData(sanitizedState);
        setSyncStatus('Cloud DB Synced');
      } else {
        const userHandle = activeUser.email ? activeUser.email.split('@')[0] : 'Project Lead';
        const freshPgmId = 'pgm-' + Date.now();
        const freshPrjId = 'prj-' + (Date.now() + 1);
        const freshResId = 'res-' + Date.now();

        const newAccountWorkspace: WorkspaceState = {
          programs: [
            { id: freshPgmId, code: 'PGM-01', name: 'Main Program', manager: userHandle, budget: 100000 }
          ],
          projects: [
            { id: freshPrjId, programId: freshPgmId, code: 'PRJ-01', name: 'Core Project', methodology: 'Hybrid Agile', baselineStart: TODAY_ISO }
          ],
          teamMembers: [
            { id: 'tm-1', email: activeUser.email || '', role: 'Owner', permission: 'Read-Write', addedAt: TODAY_ISO }
          ],
          resources: [
            { id: freshResId, name: userHandle, role: 'Program Director / Lead', dailyHours: 10, daysPerWeek: 7, isAgent: false },
            { id: 'res-agent-gemini', name: 'Gemini', role: 'Autonomous AI Agent', dailyHours: 8, daysPerWeek: 7, isAgent: true },
            { id: 'res-agent-lovable', name: 'Lovable', role: 'Fullstack App Builder Agent', dailyHours: 6, daysPerWeek: 7, isAgent: true }
          ],
          operations: INITIAL_EMPTY_WORKSPACE.operations,
          tasks: [],
          risks: [],
          procurements: []
        };

        setData(newAccountWorkspace);
        await pushWorkspace(newAccountWorkspace, activeUser);
      }
    } catch {
      setSyncStatus('Offline Cache');
    } finally {
      isInitialCloudLoadComplete.current = true;
      setTimeout(() => {
        isPullingRef.current = false;
      }, 300);
    }
  };

  const pushWorkspace = async (stateToSave: WorkspaceState, activeUser: User) => {
    if (!activeUser || !isInitialCloudLoadComplete.current) return;
    try {
      setSyncStatus('Saving to DB...');
      const { error } = await dbClient
        .from('workspaces')
        .upsert({
          user_id: activeUser.id,
          email: activeUser.email,
          state: stateToSave,
          updated_at: new Date().toISOString()
        });
      if (error) throw error;
      setSyncStatus('Cloud DB Synced');
    } catch {
      setSyncStatus('Offline Cache');
    }
  };

  useEffect(() => {
    if (user) {
      isInitialCloudLoadComplete.current = false;
      pullWorkspace(user);
    }
  }, [user]);

  useEffect(() => {
    if (!user || isPullingRef.current || !isInitialCloudLoadComplete.current) return;
    const timer = setTimeout(() => {
      pushWorkspace(data, user);
    }, 600);
    return () => clearTimeout(timer);
  }, [data, user]);

  const handleAuth = async (mode: 'login' | 'signup' | 'magic') => {
    setAuthMessage('Processing...');
    try {
      if (mode === 'magic') {
        const { error } = await dbClient.auth.signInWithOtp({ email: authEmail });
        if (error) throw error;
        setAuthMessage('Magic link sent!');
      } else if (mode === 'signup') {
        const { error } = await dbClient.auth.signUp({ email: authEmail, password: authPassword });
        if (error) throw error;
        setAuthMessage('Account created! Check your email to confirm.');
      } else {
        const { error } = await dbClient.auth.signInWithPassword({ email: authEmail, password: authPassword });
        if (error) throw error;
        setAuthMessage('Signed in!');
      }
    } catch (err: any) {
      setAuthMessage(err.message || 'Authentication failed');
    }
  };

  const programProjects = useMemo(() => {
    if (selectedProgramId === 'ALL') return data.projects;
    return data.projects.filter(p => p.programId === selectedProgramId);
  }, [data.projects, selectedProgramId]);

  const groupedVisibleTasks = useMemo(() => {
    const activeProjects =
      selectedProjectId !== 'ALL'
        ? data.projects.filter(p => p.id === selectedProjectId)
        : selectedProgramId !== 'ALL'
          ? programProjects
          : data.projects;

    return activeProjects
      .map((prj, pIdx) => {
        const prjTasks = data.tasks.filter(t => t.projectId === prj.id || t.projectId === prj.code);
        const completedCount = prjTasks.filter(t => t.done).length;
        return {
          project: prj,
          projectIndex: pIdx + 1,
          tasks: prjTasks,
          totalCount: prjTasks.length,
          completedCount,
          pctComplete: prjTasks.length > 0 ? Math.round((completedCount / prjTasks.length) * 100) : 0
        };
      })
      .filter(g => g.tasks.length > 0 || selectedProjectId !== 'ALL' || draggedTaskId !== null);
  }, [data.tasks, data.projects, selectedProjectId, selectedProgramId, programProjects, draggedTaskId]);

  const visibleTasks = useMemo(() => groupedVisibleTasks.flatMap(g => g.tasks), [groupedVisibleTasks]);

  const taskStatusCounts = useMemo(() => {
    const total = visibleTasks.length;
    const completed = visibleTasks.filter(t => t.done).length;
    const active = total - completed;
    return { total, completed, active };
  }, [visibleTasks]);

  const displayedGroupedTasks = useMemo(() => {
    return groupedVisibleTasks
      .map(g => {
        const filtered = g.tasks.filter(t => {
          if (taskViewFilter === 'active') return !t.done;
          if (taskViewFilter === 'completed') return !!t.done;
          return true;
        });
        return {
          ...g,
          displayedTasks: filtered
        };
      })
      .filter(g => g.displayedTasks.length > 0 || selectedProjectId !== 'ALL' || draggedTaskId !== null);
  }, [groupedVisibleTasks, taskViewFilter, selectedProjectId, draggedTaskId]);

  const cpmSchedule = useMemo(
    () => computeCpmSchedule(data.tasks, visibleTasks, activeHolidaySet),
    [data.tasks, visibleTasks, activeHolidaySet]
  );

  const displayedGanttTasks = useMemo(() => {
    return cpmSchedule.tasks.filter(t => {
      if (taskViewFilter === 'active') return !t.done;
      if (taskViewFilter === 'completed') return !!t.done;
      return true;
    });
  }, [cpmSchedule.tasks, taskViewFilter]);

  // Resource Loading Heatmap
  const resourceLoadingMap = useMemo(() => {
    const loading: Record<
      string,
      {
        totalOverAllocDays: number;
        capacity: { dailyHours: number; daysPerWeek: number };
        days: Record<
          string,
          {
            totalHours: number;
            projectHours: number;
            opsHours: number;
            items: { type: string; name: string; hours: number; alloc: number }[];
          }
        >;
      }
    > = {};

    (data.resources || []).forEach(r => {
      const cap = getResourceCapacity(r.name);
      loading[r.name] = { totalOverAllocDays: 0, capacity: cap, days: {} };
    });

    data.tasks.forEach(task => {
      if (task.done || task.itemType === 'Milestone' || task.itemType === 'Summary') return;
      const start = task.startDate || TODAY_ISO;
      const dMode = task.durationMode || 'working';
      const end = computeTaskEndDate(start, task.duration || 1, dMode, activeHolidaySet);
      const spanDays = Math.max(1, diffDaysISO(start, end));
      const taskAssignments = task.assignments || [{ name: task.resource || 'Lead', allocation: Number(task.allocation || 100) }];

      for (let d = 0; d < spanDays; d++) {
        const dateISO = addDaysISO(start, d);
        if (dMode === 'working' && !isWorkingDay(dateISO, activeHolidaySet)) continue;

        taskAssignments.forEach(asgn => {
          const rName = asgn.name;
          const cap = getResourceCapacity(rName);
          if (!loading[rName]) loading[rName] = { totalOverAllocDays: 0, capacity: cap, days: {} };
          if (!loading[rName].days[dateISO]) loading[rName].days[dateISO] = { totalHours: 0, projectHours: 0, opsHours: 0, items: [] };

          const dailyH =
            asgn.dailyHours !== undefined
              ? Number(asgn.dailyHours)
              : Math.round(cap.dailyHours * (Number(asgn.allocation || 100) / 100) * 10) / 10;

          loading[rName].days[dateISO].totalHours += dailyH;
          loading[rName].days[dateISO].projectHours += dailyH;
          loading[rName].days[dateISO].items.push({
            type: 'Project Deliverable',
            name: `[${task.wbs}] ${task.name}`,
            hours: dailyH,
            alloc: Math.round((dailyH / cap.dailyHours) * 100)
          });
        });
      }
    });

    const totalHorizonDays = cpmSchedule.totalSpanDays || 105;
    const anchorISO = cpmSchedule.anchorDate || TODAY_ISO;

    (data.operations || []).forEach(op => {
      if (!op.active) return;
      const opAssignments = op.assignments || [];

      for (let d = 0; d < totalHorizonDays; d++) {
        const dateISO = addDaysISO(anchorISO, d);
        const runsCount = getOperationRunsOnDate(op, dateISO, anchorISO);

        if (runsCount > 0) {
          opAssignments.forEach(asgn => {
            const rName = asgn.name;
            const cap = getResourceCapacity(rName);
            if (!loading[rName]) loading[rName] = { totalOverAllocDays: 0, capacity: cap, days: {} };
            if (!loading[rName].days[dateISO]) loading[rName].days[dateISO] = { totalHours: 0, projectHours: 0, opsHours: 0, items: [] };

            const dailyH =
              asgn.dailyHours !== undefined
                ? Number(asgn.dailyHours)
                : Math.round(cap.dailyHours * (Number(asgn.allocation || 25) / 100) * 10) / 10;

            loading[rName].days[dateISO].totalHours += dailyH;
            loading[rName].days[dateISO].opsHours += dailyH;
            loading[rName].days[dateISO].items.push({
              type: runsCount > 1 ? `Recurring Operation (${runsCount}x/day)` : 'Recurring Operation',
              name: op.name,
              hours: dailyH,
              alloc: Math.round((dailyH / cap.dailyHours) * 100)
            });
          });
        }
      }
    });

    Object.keys(loading).forEach(rName => {
      let overCount = 0;
      const maxDailyH = loading[rName].capacity.dailyHours;
      Object.values(loading[rName].days).forEach(day => {
        if (day.totalHours > maxDailyH) overCount++;
      });
      loading[rName].totalOverAllocDays = overCount;
    });

    return loading;
  }, [data.tasks, data.resources, data.operations, cpmSchedule.anchorDate, cpmSchedule.totalSpanDays, activeHolidaySet]);

  const timelineUnits = useMemo(() => {
    const totalDays = cpmSchedule.totalSpanDays;
    const anchor = cpmSchedule.anchorDate;

    if (ganttScale === 'day') {
      return Array.from({ length: totalDays }, (_, i) => {
        const iso = addDaysISO(anchor, i);
        const holiday = activeStatHolidays.find(h => h.date === iso);
        const dow = parseISO(iso).getDay();
        return {
          key: i,
          label: formatShortDate(iso),
          subLabel: `D${i + 1}`,
          iso,
          widthPx: 42,
          isWeekend: dow === 0 || dow === 6,
          isHoliday: !!holiday,
          holidayName: holiday?.name
        };
      });
    } else if (ganttScale === 'week') {
      const numWeeks = Math.ceil(totalDays / 7);
      return Array.from({ length: numWeeks }, (_, i) => {
        const startISO = addDaysISO(anchor, i * 7);
        const endISO = addDaysISO(startISO, 6);
        const holidaysInWeek = activeStatHolidays.filter(h => h.date >= startISO && h.date <= endISO);
        return {
          key: i,
          label: `W${i + 1}`,
          subLabel: formatShortDate(startISO),
          iso: startISO,
          widthPx: 64,
          isWeekend: false,
          isHoliday: holidaysInWeek.length > 0,
          holidayName: holidaysInWeek.map(h => h.name).join(', ')
        };
      });
    } else if (ganttScale === 'month') {
      const numMonths = Math.ceil(totalDays / 30);
      return Array.from({ length: numMonths }, (_, i) => {
        const startISO = addDaysISO(anchor, i * 30);
        const endISO = addDaysISO(startISO, 29);
        const d = parseISO(startISO);
        const holidaysInMonth = activeStatHolidays.filter(h => h.date >= startISO && h.date <= endISO);
        return {
          key: i,
          label: d.toLocaleDateString('en-US', { month: 'short', year: '2-digit' }),
          subLabel: `M${i + 1}`,
          iso: startISO,
          widthPx: 110,
          isWeekend: false,
          isHoliday: holidaysInMonth.length > 0,
          holidayName: holidaysInMonth.map(h => h.name).join(', ')
        };
      });
    } else {
      const numQuarters = Math.ceil(totalDays / 90);
      return Array.from({ length: numQuarters }, (_, i) => {
        const startISO = addDaysISO(anchor, i * 90);
        const endISO = addDaysISO(startISO, 89);
        const holidaysInQ = activeStatHolidays.filter(h => h.date >= startISO && h.date <= endISO);
        return {
          key: i,
          label: `Q${Math.floor(i % 4) + 1} '${String(parseISO(startISO).getFullYear()).slice(2)}`,
          subLabel: formatShortDate(startISO),
          iso: startISO,
          widthPx: 160,
          isWeekend: false,
          isHoliday: holidaysInQ.length > 0,
          holidayName: holidaysInQ.map(h => h.name).join(', ')
        };
      });
    }
  }, [cpmSchedule.totalSpanDays, cpmSchedule.anchorDate, ganttScale, activeStatHolidays]);

  const pxPerDay = useMemo(() => {
    if (ganttScale === 'day') return 42;
    if (ganttScale === 'week') return 64 / 7;
    if (ganttScale === 'month') return 110 / 30;
    return 160 / 90;
  }, [ganttScale]);

  const moveTaskOrder = (taskId: string, direction: 'up' | 'down') => {
    const index = data.tasks.findIndex(t => t.id === taskId);
    if (index < 0) return;
    const targetIndex = direction === 'up' ? index - 1 : index + 1;
    if (targetIndex < 0 || targetIndex >= data.tasks.length) return;

    const updated = [...data.tasks];
    const [moved] = updated.splice(index, 1);
    updated.splice(targetIndex, 0, moved);
    setData(prev => ({ ...prev, tasks: updated }));
  };

  const moveTaskToProject = (taskId: string, targetProjectId: string) => {
    if (!targetProjectId) return;
    const nextWbs = getNextProgramWbs(data.projects, data.tasks, targetProjectId, taskId);

    setData(prev => {
      const movingTask = prev.tasks.find(t => t.id === taskId);
      if (!movingTask || movingTask.projectId === targetProjectId) return prev;
      const remaining = prev.tasks.filter(t => t.id !== taskId);
      return {
        ...prev,
        tasks: [...remaining, { ...movingTask, projectId: targetProjectId, wbs: nextWbs }]
      };
    });
  };

  const handleTaskDrop = (e: React.DragEvent, targetType: 'project' | 'task', targetId: string) => {
    e.preventDefault();
    e.stopPropagation();
    const sourceId = draggedTaskId || e.dataTransfer.getData('text/plain');
    setDraggedTaskId(null);
    setDragOverTarget(null);

    if (!sourceId) return;

    if (targetType === 'project') {
      moveTaskToProject(sourceId, targetId);
    } else if (targetType === 'task' && sourceId !== targetId) {
      setData(prev => {
        const sourceTask = prev.tasks.find(t => t.id === sourceId);
        const targetTask = prev.tasks.find(t => t.id === targetId);
        if (!sourceTask || !targetTask) return prev;

        const destProjectId = targetTask.projectId;
        const isCrossProject = sourceTask.projectId !== destProjectId;
        const updatedWbs = isCrossProject
          ? getNextProgramWbs(prev.projects, prev.tasks, destProjectId, sourceId)
          : sourceTask.wbs;

        const movedItem = { ...sourceTask, projectId: destProjectId, wbs: updatedWbs };
        const withoutSource = prev.tasks.filter(t => t.id !== sourceId);
        const insertIdx = withoutSource.findIndex(t => t.id === targetId);
        if (insertIdx < 0) return prev;

        const nextTasks = [...withoutSource];
        nextTasks.splice(insertIdx, 0, movedItem);
        return { ...prev, tasks: nextTasks };
      });
    }
  };

  const handleAddItem = (e: React.FormEvent) => {
    e.preventDefault();
    if (!qaName.trim()) return;
    const targetPrjId = selectedProjectId !== 'ALL' ? selectedProjectId : (programProjects[0]?.id || data.projects[0]?.id);
    const isMilestone = qaType === 'Milestone';
    const parsedDur = isMilestone ? 0 : Math.max(0.01, parseFloat(qaDuration) || 1);
    const assignedRes = qaResource || (data.resources[0]?.name || 'Lead');
    const cap = getResourceCapacity(assignedRes);

    const suggestedWbs = getNextProgramWbs(data.projects, data.tasks, targetPrjId);

    const verifiedStart = qaStartDate || TODAY_ISO;
    const verifiedEnd = isMilestone ? verifiedStart : computeTaskEndDate(verifiedStart, parsedDur, qaDurationMode, activeHolidaySet);
    const hoursVal = Number(qaHoursPerDay || cap.dailyHours * (Number(qaAllocation || 100) / 100));

    const newItem: TaskItem = {
      id: 'tsk-' + Date.now(),
      projectId: targetPrjId,
      itemType: qaType,
      wbs: qaWbs.trim() || suggestedWbs,
      name: qaName.trim(),
      description: '',
      startDate: verifiedStart,
      endDate: verifiedEnd,
      duration: parsedDur,
      durationMode: qaDurationMode,
      predecessors: [],
      assignments: [{ name: assignedRes, allocation: Number(qaAllocation || 100), dailyHours: hoursVal }],
      resource: assignedRes,
      allocation: Number(qaAllocation || 100),
      status: 'To Do',
      done: false,
      pv: isMilestone ? 0 : 5000,
      ac: 0
    };

    setData(prev => ({ ...prev, tasks: [...prev.tasks, newItem] }));
    setQaName('');
    setQaWbs('');
  };

  const updateTaskField = (taskId: string, field: keyof TaskItem, value: any) => {
    setData(prev => ({
      ...prev,
      tasks: prev.tasks.map(t => {
        if (t.id !== taskId) return t;
        const updated: TaskItem = { ...t };
        const dMode = updated.durationMode || 'working';

        if (field === 'itemType') {
          updated.itemType = value;
          if (value === 'Milestone') {
            updated.duration = 0;
            updated.endDate = updated.startDate;
          } else if (value === 'Task' && Number(updated.duration) <= 0) {
            updated.duration = 1;
            updated.endDate = computeTaskEndDate(updated.startDate, 1, dMode, activeHolidaySet);
          }
        } else if (field === 'durationMode') {
          updated.durationMode = value;
          if (updated.itemType !== 'Milestone' && Number(updated.duration) > 0) {
            updated.endDate = computeTaskEndDate(updated.startDate, updated.duration, value, activeHolidaySet);
          }
        } else if (field === 'duration') {
          const parsed = parseFloat(value);
          if (isNaN(parsed) || parsed <= 0) {
            updated.duration = 0;
            updated.itemType = 'Milestone';
            updated.endDate = updated.startDate;
          } else {
            updated.duration = parsed;
            if (updated.itemType === 'Milestone') updated.itemType = 'Task';
            updated.endDate = computeTaskEndDate(updated.startDate, parsed, dMode, activeHolidaySet);
          }
        } else if (field === 'startDate') {
          updated.startDate = value;
          updated.endDate =
            updated.itemType === 'Milestone'
              ? value
              : computeTaskEndDate(value, updated.duration, dMode, activeHolidaySet);
        } else if (field === 'endDate') {
          updated.endDate = value;
          const diff =
            dMode === 'calendar'
              ? diffDaysISO(updated.startDate || TODAY_ISO, value)
              : diffWorkingDaysISO(updated.startDate || TODAY_ISO, value, activeHolidaySet);
          if (diff > 0) {
            updated.duration = diff;
            if (updated.itemType === 'Milestone') updated.itemType = 'Task';
          } else {
            updated.duration = 0;
            updated.itemType = 'Milestone';
          }
        } else if (field === 'done') {
          updated.done = value;
          updated.status = value ? 'Done' : 'In Progress';
        } else {
          (updated as any)[field] = value;
        }
        return updated;
      })
    }));
  };

  const deleteTask = (taskId: string) => {
    if (!confirm('Delete this deliverable?')) return;
    setData(prev => ({
      ...prev,
      tasks: prev.tasks
        .filter(t => t.id !== taskId)
        .map(t => ({
          ...t,
          predecessors: (t.predecessors || []).filter(p => p.id !== taskId)
        }))
    }));
  };

  const updateTaskAssignments = (taskId: string, newAssignments: ResourceAssignment[]) => {
    setData(prev => ({
      ...prev,
      tasks: prev.tasks.map(t => {
        if (t.id !== taskId) return t;
        return {
          ...t,
          assignments: newAssignments,
          resource: newAssignments[0]?.name || 'Lead',
          allocation: newAssignments[0]?.allocation || 100
        };
      })
    }));
  };

  const addPredecessor = (taskId: string, predId: string, type: DependencyType = 'FS', lag = 0) => {
    if (!predId || predId === taskId) return;
    setData(prev => ({
      ...prev,
      tasks: prev.tasks.map(t => {
        if (t.id !== taskId) return t;
        const existing = t.predecessors || [];
        if (existing.some(p => p.id === predId)) return t;
        return { ...t, predecessors: [...existing, { id: predId, type, lag: Number(lag || 0) }] };
      })
    }));
  };

  const removePredecessor = (taskId: string, predId: string) => {
    setData(prev => ({
      ...prev,
      tasks: prev.tasks.map(t => {
        if (t.id !== taskId) return t;
        return { ...t, predecessors: (t.predecessors || []).filter(p => p.id !== predId) };
      })
    }));
  };

  // Operations CRUD Handlers
  const handleAddOperation = (e: React.FormEvent) => {
    e.preventDefault();
    if (!newOpName.trim()) return;
    const rName = newOpResource || (data.resources[0]?.name || 'Lead');
    const cap = getResourceCapacity(rName);
    const hoursVal = Number(newOpHours || cap.dailyHours * (Number(newOpAlloc || 25) / 100));

    const newOp: OperationalCadence = {
      id: 'ops-' + Date.now(),
      name: newOpName.trim(),
      cadence: newOpCadence,
      recurrence: newOpRecurrence,
      active: true,
      assignments: [{ name: rName, allocation: Number(newOpAlloc || 25), dailyHours: hoursVal }]
    };
    setData(prev => ({ ...prev, operations: [...(prev.operations || []), newOp] }));
    setNewOpName('');
  };

  const updateOperationField = (opId: string, field: keyof OperationalCadence, value: any) => {
    setData(prev => ({
      ...prev,
      operations: (prev.operations || []).map(o => (o.id === opId ? { ...o, [field]: value } : o))
    }));
  };

  const applyOperationRecurrence = (opId: string, presetOrRule: string | RecurrenceRule) => {
    setData(prev => ({
      ...prev,
      operations: (prev.operations || []).map(o => {
        if (o.id !== opId) return o;
        if (typeof presetOrRule === 'string') {
          return {
            ...o,
            cadence: presetOrRule,
            recurrence: getPresetRecurrence(presetOrRule, o.recurrence?.startDate || '')
          };
        }
        return { ...o, cadence: 'custom', recurrence: presetOrRule };
      })
    }));
  };

  const updateOperationAssignments = (opId: string, newAssignments: ResourceAssignment[]) => {
    setData(prev => ({
      ...prev,
      operations: (prev.operations || []).map(o => (o.id === opId ? { ...o, assignments: newAssignments } : o))
    }));
  };

  const toggleOperationActive = (opId: string) => {
    setData(prev => ({
      ...prev,
      operations: (prev.operations || []).map(o => (o.id === opId ? { ...o, active: !o.active } : o))
    }));
  };

  const deleteOperation = (opId: string) => {
    if (!confirm('Delete this recurring operation?')) return;
    setData(prev => ({
      ...prev,
      operations: (prev.operations || []).filter(o => o.id !== opId)
    }));
  };

  const handleProgramProjectSubmit = async (e: React.FormEvent) => {
    e.preventDefault();

    if (manageAction === 'create') {
      if (manageType === 'team') {
        if (!newMemberEmail.trim()) return;
        const newMember = {
          id: 'tm-' + Date.now(),
          email: newMemberEmail.trim(),
          role: newMemberRole,
          permission: (newMemberRole === 'Editor' ? 'Read-Write' : 'Read-Only') as 'Read-Write' | 'Read-Only',
          addedAt: TODAY_ISO
        };
        setData(prev => ({ ...prev, teamMembers: [...(prev.teamMembers || []), newMember] }));
        try {
          await dbClient.auth.signInWithOtp({ email: newMemberEmail.trim() });
          alert(`Invitation sent to ${newMemberEmail.trim()}!`);
        } catch (err: any) {
          alert(`Team member added. Notice could not be dispatched: ${err.message}`);
        }
        setNewMemberEmail('');
      } else if (manageType === 'resource') {
        if (!newResourceName.trim()) return;
        const newRes = {
          id: 'res-' + Date.now(),
          name: newResourceName.trim(),
          role: newResourceRole,
          dailyHours: Number(newResourceHours || 8),
          daysPerWeek: Number(newResourceDaysWeek || 5),
          isAgent: !!newResourceIsAgent
        };
        setData(prev => ({ ...prev, resources: [...(prev.resources || []), newRes] }));
        setNewResourceName('');
        setNewResourceIsAgent(false);
      } else if (manageType === 'program') {
        if (!editName.trim()) return;
        const newId = 'pgm-' + Date.now();
        const newPgm = {
          id: newId,
          code: editCode.trim() || `PGM-0${data.programs.length + 1}`,
          name: editName.trim(),
          manager: editManager || (user?.email?.split('@')[0] || 'Program Manager'),
          budget: Number(editBudget || 100000)
        };
        setData(prev => ({ ...prev, programs: [...prev.programs, newPgm] }));
        setSelectedProgramId(newId);
      } else {
        if (!editName.trim()) return;
        const newId = 'prj-' + Date.now();
        const parentPgm = editParentPgmId || (selectedProgramId !== 'ALL' ? selectedProgramId : data.programs[0]?.id);
        const count = data.projects.filter(p => p.programId === parentPgm).length;
        const newPrj = {
          id: newId,
          programId: parentPgm,
          code: editCode.trim() || `PRJ-0${count + 1}`,
          name: editName.trim(),
          methodology: editMethodology || 'Hybrid Agile',
          baselineStart: TODAY_ISO
        };
        setData(prev => ({ ...prev, projects: [...prev.projects, newPrj] }));
        setSelectedProjectId(newId);
      }
    } else if (manageAction === 'edit') {
      if (manageType === 'program') {
        setData(prev => ({
          ...prev,
          programs: prev.programs.map(p =>
            p.id === selectedEditProgramId
              ? { ...p, code: editCode, name: editName, manager: editManager, budget: Number(editBudget || 0) }
              : p
          )
        }));
      } else if (manageType === 'project') {
        setData(prev => ({
          ...prev,
          projects: prev.projects.map(p =>
            p.id === selectedEditProjectId ? { ...p, code: editCode, name: editName, methodology: editMethodology } : p
          )
        }));
      } else if (manageType === 'resource') {
        setData(prev => ({
          ...prev,
          resources: prev.resources.map(r =>
            r.id === selectedEditResourceId
              ? {
                  ...r,
                  name: newResourceName,
                  role: newResourceRole,
                  dailyHours: Number(newResourceHours || 8),
                  daysPerWeek: Number(newResourceDaysWeek || 5),
                  isAgent: !!newResourceIsAgent
                }
              : r
          )
        }));
      }
    }
    setShowManageModal(false);
  };

  const deleteProgram = (pgmId: string) => {
    if (data.programs.length <= 1) {
      alert('Cannot delete the only remaining program.');
      return;
    }
    if (!confirm('Are you sure? This will delete all child projects and deliverables.')) return;
    const prjIds = data.projects.filter(p => p.programId === pgmId).map(p => p.id);
    setData(prev => ({
      ...prev,
      programs: prev.programs.filter(p => p.id !== pgmId),
      projects: prev.projects.filter(p => p.programId !== pgmId),
      tasks: prev.tasks.filter(t => !prjIds.includes(t.projectId))
    }));
    setSelectedProgramId('ALL');
  };

  const deleteProject = (prjId: string) => {
    if (data.projects.length <= 1) {
      alert('Cannot delete the only remaining project.');
      return;
    }
    if (!confirm('Delete project and its tasks?')) return;
    setData(prev => ({
      ...prev,
      projects: prev.projects.filter(p => p.id !== prjId),
      tasks: prev.tasks.filter(t => t.projectId !== prjId)
    }));
    setSelectedProjectId('ALL');
  };

  const deleteResource = (resId: string) => {
    setData(prev => ({ ...prev, resources: prev.resources.filter(r => r.id !== resId) }));
  };

  const updateTeamPermission = (memberId: string, newPerm: 'Read-Write' | 'Read-Only') => {
    setData(prev => ({
      ...prev,
      teamMembers: (prev.teamMembers || []).map(m =>
        m.id === memberId
          ? { ...m, permission: newPerm, role: newPerm === 'Read-Write' ? 'Editor' : 'Viewer' }
          : m
      )
    }));
  };

  const deleteTeamMember = (memberId: string) => {
    setData(prev => ({
      ...prev,
      teamMembers: (prev.teamMembers || []).filter(m => m.id !== memberId)
    }));
  };

  const handleAddRisk = (e: React.FormEvent) => {
    e.preventDefault();
    if (!newRisk.title.trim()) return;
    const score = Number(newRisk.probability) * Number(newRisk.impact);
    setData(prev => ({
      ...prev,
      risks: [...(prev.risks || []), { ...newRisk, score, id: 'rsk-' + Date.now() }]
    }));
    setNewRisk({
      code: `RSK-0${(data?.risks?.length || 0) + 2}`,
      title: '',
      category: 'Technical',
      probability: 3,
      impact: 3,
      strategy: 'Mitigate',
      owner: user?.email?.split('@')[0] || 'Risk Lead',
      status: 'Open'
    });
  };

  const deleteRisk = (id: string) => {
    setData(prev => ({ ...prev, risks: prev.risks.filter(r => r.id !== id) }));
  };

  const handleAddPO = (e: React.FormEvent) => {
    e.preventDefault();
    if (!newPO.vendor.trim()) return;
    setData(prev => ({
      ...prev,
      procurements: [...prev.procurements, { ...newPO, id: 'po-' + Date.now() }]
    }));
    setNewPO({
      poNumber: `PO-${new Date().getFullYear()}-${String(Math.floor(Math.random() * 900) + 100)}`,
      vendor: '',
      category: 'Software License',
      contractType: 'FFP',
      committed: 5000,
      actual: 0,
      status: 'Draft',
      terms: 'Net 30',
      deliveryDate: addDaysISO(TODAY_ISO, 14)
    });
  };

  const updatePOStatus = (id: string, status: ProcurementOrder['status']) => {
    setData(prev => ({
      ...prev,
      procurements: prev.procurements.map(p => (p.id === id ? { ...p, status } : p))
    }));
  };

  const deletePO = (id: string) => {
    setData(prev => ({ ...prev, procurements: prev.procurements.filter(p => p.id !== id) }));
  };

  const copyReportToClipboard = () => {
    const reportElement = document.getElementById('executive-report-content');
    if (!reportElement) return;
    const html = reportElement.innerHTML;
    const blob = new Blob([html], { type: 'text/html' });
    const textBlob = new Blob([reportElement.innerText], { type: 'text/plain' });
    navigator.clipboard
      .write([new ClipboardItem({ 'text/html': blob, 'text/plain': textBlob })])
      .then(() => alert('Executive Report copied! You can paste directly into Google Docs.'));
  };

  const holidayRegionLabel = useMemo(() => {
    if (holidayRegion === 'BOTH') return '🌎 Cross-Border (CA + US)';
    if (holidayRegion === 'CA_AB') return '🇨🇦 Canadian / Alberta';
    if (holidayRegion === 'US') return '🇺🇸 US Federal';
    return 'Off / Hidden';
  }, [holidayRegion]);

  if (isAuthLoading) {
    return (
      <div className="min-h-screen bg-brand-navy flex items-center justify-center text-slate-400 text-sm">
        Connecting to Apex PPM DB...
      </div>
    );
  }

  if (!user) {
    return (
      <div className="min-h-screen bg-brand-navy text-slate-100 flex flex-col items-center justify-center p-6">
        <div className="max-w-md w-full bg-[#111827] border border-slate-800 rounded-3xl p-8 shadow-2xl space-y-6">
          <div className="flex items-center gap-3">
            <BrandLogo className="w-12 h-12 rounded-2xl shadow-lg shadow-emerald-500/10" />
            <div>
              <h1 className="text-xl font-bold tracking-tight text-white">Apex PPM</h1>
              <p className="text-xs text-brand-emerald font-medium">Enterprise Program &amp; Portfolio Suite</p>
            </div>
          </div>

          <div className="text-xs text-slate-400 leading-relaxed">
            Welcome to your multi-tenant PPM workspace. Flexible Hours &amp; Allocation resource loading, working-day holiday calendars, and CPM scheduling powered by your secure DB.
          </div>

          <div className="space-y-3 pt-2">
            <input
              type="email"
              value={authEmail}
              onChange={(e) => setAuthEmail(e.target.value)}
              placeholder="name@company.com"
              className="w-full bg-[#0b1120] border border-slate-700 rounded-xl px-4 py-3 text-sm text-white focus:outline-none focus:border-brand-emerald"
            />
            <input
              type="password"
              value={authPassword}
              onChange={(e) => setAuthPassword(e.target.value)}
              placeholder="Password (leave blank for Magic Link)"
              className="w-full bg-[#0b1120] border border-slate-700 rounded-xl px-4 py-3 text-sm text-white focus:outline-none focus:border-brand-emerald"
            />
            {authMessage && <div className="text-xs font-medium text-brand-emerald">{authMessage}</div>}

            <div className="grid grid-cols-3 gap-2 pt-2">
              <button
                onClick={() => handleAuth('login')}
                className="bg-brand-emerald hover:bg-brand-emeraldHover text-brand-navy font-bold text-xs py-3 rounded-xl transition shadow-lg shadow-emerald-500/20"
              >
                Sign In
              </button>
              <button
                onClick={() => handleAuth('signup')}
                className="bg-slate-800 hover:bg-slate-700 text-slate-200 text-xs font-semibold py-3 rounded-xl transition border border-slate-700"
              >
                Sign Up
              </button>
              <button
                onClick={() => handleAuth('magic')}
                className="bg-slate-700 hover:bg-slate-600 text-white text-xs font-semibold py-3 rounded-xl transition"
              >
                Magic Link
              </button>
            </div>
          </div>
        </div>
      </div>
    );
  }

  return (
    <div className="min-h-screen flex flex-col transition-colors duration-200">
      {/* Top Header */}
      <header className="border-b border-slate-200 dark:border-slate-800 bg-white dark:bg-[#111827] flex items-stretch justify-between shadow-sm no-print">
        {/* Top-Left Brand + Pinned Account Profile & Settings */}
        <div className="w-64 shrink-0 px-4 py-3 border-r border-slate-200 dark:border-slate-800 flex items-center justify-between gap-2 relative" ref={userMenuRef}>
          <div className="flex items-start gap-2.5 min-w-0">
            <BrandLogo className="w-10 h-10 shrink-0 rounded-2xl shadow-md mt-0.5" />
            <div className="min-w-0">
              <div className="flex items-center gap-1.5 flex-wrap">
                <h1 className="text-sm font-bold tracking-tight text-slate-900 dark:text-white leading-tight">Apex PPM</h1>
                <span className="text-[9px] px-1.5 py-0.5 rounded-full border bg-emerald-500/10 text-emerald-600 dark:text-emerald-400 border-emerald-500/30 font-medium whitespace-nowrap">
                  ● {syncStatus}
                </span>
              </div>
              <div className="text-[10px] text-slate-500 dark:text-slate-400 leading-snug mt-0.5 truncate">
                Enterprise Portfolio &amp; CPM
              </div>
            </div>
          </div>

          <button
            type="button"
            onClick={() => setShowUserMenu(!showUserMenu)}
            className="shrink-0 w-9 h-9 rounded-full bg-brand-emerald hover:bg-brand-emeraldHover text-brand-navy font-bold flex items-center justify-center text-xs shadow-sm ring-2 ring-emerald-500/20 transition cursor-pointer"
            title={`Account & Workspace Settings (${user.email})`}
          >
            {(user.email || 'AP').slice(0, 2).toUpperCase()}
          </button>

          {showUserMenu && (
            <div className="absolute left-3 top-full mt-2 w-72 bg-white dark:bg-[#111827] border border-slate-200 dark:border-slate-800 rounded-2xl shadow-2xl py-2.5 z-50 text-xs">
              <div className="px-4 py-2 border-b border-slate-200 dark:border-slate-800">
                <div className="flex items-center justify-between">
                  <p className="font-bold text-slate-900 dark:text-white truncate">{user.email}</p>
                  <span className="text-[10px] px-1.5 py-0.5 rounded bg-emerald-500/10 text-brand-emerald font-semibold">Owner</span>
                </div>
                <p className="text-[10px] text-brand-emerald mt-0.5">● {syncStatus}</p>
              </div>

              {/* Statutory Calendar Selector inside Account Settings */}
              <div className="px-4 py-3 border-b border-slate-200 dark:border-slate-800 space-y-1.5">
                <div className="flex items-center justify-between">
                  <label className="text-[10px] font-bold uppercase tracking-wider text-slate-500 dark:text-slate-400">
                    Statutory Calendar (2026–2028)
                  </label>
                </div>
                <select
                  value={holidayRegion}
                  onChange={(e) => setHolidayRegion(e.target.value as HolidayRegion)}
                  className="w-full bg-slate-50 dark:bg-slate-900 border border-slate-300 dark:border-slate-700 rounded-xl px-2.5 py-1.5 text-xs text-slate-800 dark:text-slate-200 font-medium"
                >
                  <option value="BOTH">🌎 Cross-Border (CA + US)</option>
                  <option value="CA_AB">🇨🇦 Canadian / Alberta</option>
                  <option value="US">🇺🇸 US Federal (2-Day Thanksgiving)</option>
                  <option value="NONE">Off / Hide Holidays</option>
                </select>
                <p className="text-[10px] text-slate-400 leading-snug">
                  Excluded from Working Days &amp; highlighted in amber on the timeline.
                </p>
              </div>

              <div className="py-1">
                <button
                  type="button"
                  onClick={() => { toggleTheme(); setShowUserMenu(false); }}
                  className="w-full text-left px-4 py-2 hover:bg-slate-100 dark:hover:bg-slate-800 flex items-center justify-between text-slate-700 dark:text-slate-300"
                >
                  <span>Appearance</span>
                  <span className="font-semibold">{theme === 'dark' ? '🌙 Dark' : '☀️ Light'}</span>
                </button>

                <button
                  type="button"
                  onClick={() => { pullWorkspace(user); setShowUserMenu(false); }}
                  className="w-full text-left px-4 py-2 hover:bg-slate-100 dark:hover:bg-slate-800 flex items-center justify-between text-slate-700 dark:text-slate-300"
                >
                  <span>Force Sync from DB</span>
                  <span className="text-slate-400 text-[10px]">↻</span>
                </button>
              </div>

              <div className="border-t border-slate-200 dark:border-slate-800 pt-1 mt-1">
                <button
                  type="button"
                  onClick={async () => { await dbClient.auth.signOut(); setUser(null); }}
                  className="w-full text-left px-4 py-2 text-rose-500 hover:bg-rose-50 dark:hover:bg-rose-950/30 font-semibold"
                >
                  Sign out
                </button>
              </div>
            </div>
          )}
        </div>

        {/* Top-Right Global Controls */}
        <div className="flex-1 px-4 md:px-6 py-3 flex items-center justify-between gap-3 flex-wrap">
          <div className="flex items-center gap-2 flex-wrap">
            <button
              onClick={openManageModal}
              className="bg-slate-100 hover:bg-slate-200 dark:bg-slate-800 dark:hover:bg-slate-700 text-slate-800 dark:text-slate-100 border border-slate-300 dark:border-slate-700 text-xs font-bold px-3.5 py-1.5 rounded-lg transition shadow-xs flex items-center gap-1.5"
            >
              <span>⚙️ Manage</span>
            </button>

            <select
              value={selectedProgramId}
              onChange={(e) => setSelectedProgramId(e.target.value)}
              className="bg-slate-50 dark:bg-slate-900 border border-slate-300 dark:border-slate-700 rounded-lg px-2.5 py-1.5 text-xs text-slate-800 dark:text-slate-200 font-medium max-w-[260px]"
            >
              <option value="ALL">All Programs ({data.programs.length})</option>
              {data.programs.map((p) => (
                <option key={p.id} value={p.id}>{p.code}: {p.name}</option>
              ))}
            </select>

            <select
              value={selectedProjectId}
              onChange={(e) => setSelectedProjectId(e.target.value)}
              className="bg-slate-50 dark:bg-slate-900 border border-slate-300 dark:border-slate-700 rounded-lg px-2.5 py-1.5 text-xs text-slate-800 dark:text-slate-200 font-medium max-w-[220px]"
            >
              <option value="ALL">All Projects ({programProjects.length})</option>
              {programProjects.map((p) => (
                <option key={p.id} value={p.id}>{p.code}: {p.name}</option>
              ))}
            </select>
          </div>

          <div className="flex items-center gap-2.5">
            <button
              type="button"
              onClick={() => setShowUserMenu(true)}
              className="hidden lg:inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg bg-slate-100 dark:bg-slate-800/80 border border-slate-200 dark:border-slate-700 text-[11px] font-medium text-slate-600 dark:text-slate-300 hover:border-brand-emerald transition"
              title="Click to change Statutory Calendar or Theme in Account Settings"
            >
              <span>{holidayRegionLabel}</span>
            </button>

            <button
              onClick={() => setShowReportModal(true)}
              className="bg-brand-emerald hover:bg-brand-emeraldHover text-brand-navy font-bold text-xs px-3 py-1.5 rounded-lg shadow-sm transition"
            >
              📄 Export Report
            </button>
          </div>
        </div>
      </header>

      <div className="flex-1 flex overflow-hidden">
        {/* Clean Left Navigation Sidebar */}
        <aside className="hidden md:flex w-64 border-r border-slate-200 dark:border-slate-800 bg-white dark:bg-[#0f172a] p-4 flex-col justify-between shrink-0 no-print">
          <div className="space-y-1.5">
            {[
              { id: 'gantt', label: 'Gantt & CPM Engine', badge: `${cpmSchedule.criticalCount} CP` },
              { id: 'operations', label: 'Operations (Cadence)', badge: `${(data.operations || []).filter(o => o.active).length} Active` },
              { id: 'loading', label: 'Resource Loading', badge: `${Object.values(resourceLoadingMap).filter(r => r.totalOverAllocDays > 0).length} Over` },
              { id: 'tasks', label: 'Tasks & Effort Board', badge: visibleTasks.length },
              { id: 'risks', label: 'Risk Register (RAID)', badge: (data.risks || []).length },
              { id: 'procurement', label: 'Procurement & POs', badge: data.procurements.length }
            ].map((item) => (
              <button
                key={item.id}
                onClick={() => setActiveTab(item.id as any)}
                className={`w-full flex items-center justify-between px-3.5 py-2.5 rounded-xl text-xs font-semibold transition ${
                  activeTab === item.id
                    ? 'bg-brand-emerald text-brand-navy shadow-sm'
                    : 'text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800/60'
                }`}
              >
                <span>{item.label}</span>
                <span className="text-[10px] px-2 py-0.5 rounded-md bg-black/10 dark:bg-black/30">{item.badge}</span>
              </button>
            ))}
          </div>
        </aside>

        {/* Main Workspace Area */}
        <main className="flex-1 p-4 md:p-6 overflow-y-auto space-y-5 bg-slate-50/50 dark:bg-[#0b1120]">
          {/* Deliverables Quick-Add Bar */}
          {activeTab === 'gantt' && (
            <form
              onSubmit={handleAddItem}
              className="bg-white dark:bg-[#111827] border border-slate-200 dark:border-slate-800 rounded-2xl p-4 shadow-sm flex flex-wrap items-end gap-2.5 no-print"
            >
              <div className="w-28">
                <label className="block text-[10px] font-bold uppercase tracking-wider text-slate-500 dark:text-slate-400 mb-1">Type</label>
                <select
                  value={qaType}
                  onChange={(e) => {
                    const val = e.target.value as TaskItemType;
                    setQaType(val);
                    if (val === 'Milestone') setQaDuration('0');
                    else if (qaDuration === '0') setQaDuration('1');
                  }}
                  className="w-full bg-slate-50 dark:bg-slate-900 border border-slate-300 dark:border-slate-700 rounded-lg px-2 py-1.5 text-xs text-slate-900 dark:text-white font-semibold"
                >
                  <option value="Task">Task</option>
                  <option value="Summary">Summary Task</option>
                  <option value="Milestone">◆ Milestone</option>
                </select>
              </div>
              <div className="w-16">
                <label className="block text-[10px] font-bold uppercase tracking-wider text-slate-500 dark:text-slate-400 mb-1">WBS</label>
                <input
                  type="text"
                  value={qaWbs}
                  onChange={(e) => setQaWbs(e.target.value)}
                  placeholder="Auto"
                  className="w-full bg-slate-50 dark:bg-slate-900 border border-slate-300 dark:border-slate-700 rounded-lg px-2 py-1.5 text-xs text-slate-900 dark:text-white"
                />
              </div>
              <div className="flex-1 min-w-[180px]">
                <label className="block text-[10px] font-bold uppercase tracking-wider text-slate-500 dark:text-slate-400 mb-1">Deliverable Title</label>
                <input
                  type="text"
                  value={qaName}
                  onChange={(e) => setQaName(e.target.value)}
                  placeholder={qaType === 'Summary' ? 'e.g. 1.0 Proposal Creation' : qaType === 'Milestone' ? 'Stage Gate / Review Signoff...' : 'Deliverable description...'}
                  className="w-full bg-slate-50 dark:bg-slate-900 border border-slate-300 dark:border-slate-700 rounded-lg px-3 py-1.5 text-xs text-slate-900 dark:text-white"
                />
              </div>
              <div>
                <label className="block text-[10px] font-bold uppercase tracking-wider text-slate-500 dark:text-slate-400 mb-1">Start Date</label>
                <input
                  type="date"
                  value={qaStartDate}
                  onChange={(e) => setQaStartDate(e.target.value)}
                  className="bg-slate-50 dark:bg-slate-900 border border-slate-300 dark:border-slate-700 rounded-lg px-2 py-1.5 text-xs text-slate-900 dark:text-white"
                />
              </div>
              {qaType !== 'Milestone' && (
                <>
                  <div className="w-20">
                    <label className="block text-[10px] font-bold uppercase tracking-wider text-slate-500 dark:text-slate-400 mb-1">Days</label>
                    <input
                      type="number"
                      step="any"
                      min="0"
                      value={qaDuration}
                      onChange={(e) => setQaDuration(e.target.value)}
                      placeholder="1"
                      className="w-full bg-slate-50 dark:bg-slate-900 border border-slate-300 dark:border-slate-700 rounded-lg px-2 py-1.5 text-xs text-slate-900 dark:text-white font-mono"
                    />
                  </div>
                  <div className="w-28">
                    <label className="block text-[10px] font-bold uppercase tracking-wider text-slate-500 dark:text-slate-400 mb-1">Day Basis</label>
                    <select
                      value={qaDurationMode}
                      onChange={(e) => setQaDurationMode(e.target.value as DurationMode)}
                      className="w-full bg-slate-50 dark:bg-slate-900 border border-slate-300 dark:border-slate-700 rounded-lg px-2 py-1.5 text-xs text-brand-emerald font-semibold"
                      title="Working Days exclude weekends and statutory holidays; Calendar Days include all days"
                    >
                      <option value="working">Working Days</option>
                      <option value="calendar">Calendar Days</option>
                    </select>
                  </div>
                </>
              )}
              <div className="min-w-[130px]">
                <label className="block text-[10px] font-bold uppercase tracking-wider text-slate-500 dark:text-slate-400 mb-1">Resource</label>
                <select
                  value={qaResource}
                  onChange={(e) => {
                    const rName = e.target.value;
                    setQaResource(rName);
                    const cap = getResourceCapacity(rName);
                    setQaHoursPerDay(Math.round(cap.dailyHours * (Number(qaAllocation || 100) / 100) * 10) / 10);
                  }}
                  className="w-full bg-slate-50 dark:bg-slate-900 border border-slate-300 dark:border-slate-700 rounded-lg px-2 py-1.5 text-xs text-slate-900 dark:text-white"
                >
                  {(data.resources || []).map(r => (
                    <option key={r.id} value={r.name}>{r.isAgent ? '🤖 ' : ''}{r.name} ({r.dailyHours || 8}h/d)</option>
                  ))}
                </select>
              </div>
              <div className="w-20">
                <label className="block text-[10px] font-bold uppercase tracking-wider text-slate-500 dark:text-slate-400 mb-1">Hours/Day</label>
                <input
                  type="number"
                  step="0.5"
                  min="0"
                  value={qaHoursPerDay}
                  onChange={(e) => {
                    const h = parseFloat(e.target.value) || 0;
                    setQaHoursPerDay(h);
                    const cap = getResourceCapacity(qaResource || (data.resources[0]?.name || 'Lead'));
                    setQaAllocation(Math.min(200, Math.round((h / cap.dailyHours) * 100)));
                  }}
                  className="w-full bg-slate-50 dark:bg-slate-900 border border-slate-300 dark:border-slate-700 rounded-lg px-2 py-1.5 text-xs text-slate-900 dark:text-white font-mono text-center"
                />
              </div>
              <div className="w-20">
                <label className="block text-[10px] font-bold uppercase tracking-wider text-slate-500 dark:text-slate-400 mb-1">Alloc %</label>
                <input
                  type="number"
                  min="10"
                  max="200"
                  step="5"
                  value={qaAllocation}
                  onChange={(e) => {
                    const a = parseFloat(e.target.value) || 0;
                    setQaAllocation(a);
                    const cap = getResourceCapacity(qaResource || (data.resources[0]?.name || 'Lead'));
                    setQaHoursPerDay(Math.round(cap.dailyHours * (a / 100) * 10) / 10);
                  }}
                  className="w-full bg-slate-50 dark:bg-slate-900 border border-slate-300 dark:border-slate-700 rounded-lg px-2 py-1.5 text-xs text-slate-900 dark:text-white font-mono text-center"
                />
              </div>
              <button
                type="submit"
                className="bg-brand-emerald hover:bg-brand-emeraldHover text-brand-navy font-bold text-xs px-4 py-2 rounded-lg transition"
              >
                Add {qaType}
              </button>
            </form>
          )}

          {/* CARD 1: Deliverables Table Grid */}
          {activeTab === 'gantt' && (
            <div className="bg-white dark:bg-[#111827] border border-slate-200 dark:border-slate-800 rounded-2xl overflow-hidden shadow-sm">
              <div className="px-4 py-3 border-b border-slate-200 dark:border-slate-800 flex flex-wrap justify-between items-center gap-3 bg-slate-50/50 dark:bg-slate-900/50">
                <div>
                  <h3 className="font-bold text-xs uppercase tracking-wider text-slate-700 dark:text-slate-300">
                    Deliverables, WBS &amp; Cross-Project Dependencies
                  </h3>
                  <div className="text-[11px] text-slate-500">
                    {taskViewFilter === 'active'
                      ? `Showing ${taskStatusCounts.active} active items (${taskStatusCounts.completed} completed hidden) • Right-click any row (or click +) to insert between tasks`
                      : taskViewFilter === 'completed'
                        ? `Reviewing ${taskStatusCounts.completed} completed deliverables`
                        : `Showing all ${taskStatusCounts.total} deliverables • Right-click any row (or click +) to insert between tasks`}
                  </div>
                </div>

                <div className="flex items-center gap-2 no-print">
                  <div className="flex p-0.5 bg-slate-200 dark:bg-slate-800 rounded-lg text-[11px] font-semibold">
                    {(['active', 'all', 'completed'] as TaskFilterMode[]).map(mode => (
                      <button
                        key={mode}
                        type="button"
                        onClick={() => setTaskViewFilter(mode)}
                        className={`px-3 py-1 rounded-md capitalize transition flex items-center gap-1.5 ${
                          taskViewFilter === mode
                            ? mode === 'active'
                              ? 'bg-brand-emerald text-brand-navy font-bold shadow-sm'
                              : 'bg-white dark:bg-slate-700 text-slate-900 dark:text-white font-bold shadow-sm'
                            : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white'
                        }`}
                      >
                        <span>{mode}</span>
                        <span className="text-[10px] px-1.5 py-0.2 rounded bg-black/10 dark:bg-black/30 font-mono">
                          {mode === 'active' ? taskStatusCounts.active : mode === 'completed' ? taskStatusCounts.completed : taskStatusCounts.total}
                        </span>
                      </button>
                    ))}
                  </div>
                </div>
              </div>

              <div className="overflow-x-auto">
                <table className="w-full border-collapse text-left text-xs">
                  <thead>
                    <tr className="border-b border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-900/90 text-[10px] font-bold uppercase tracking-wider text-slate-500 dark:text-slate-400">
                      <th className="w-20 px-2 py-3 text-center border-r border-slate-200 dark:border-slate-800">MOVE / +</th>
                      <th className="w-10 px-2 py-3 text-center border-r border-slate-200 dark:border-slate-800">DONE</th>
                      <th className="w-26 px-2 py-3 border-r border-slate-200 dark:border-slate-800">PROJECT</th>
                      <th className="w-16 px-2 py-3 border-r border-slate-200 dark:border-slate-800">WBS</th>
                      <th className="w-24 px-2 py-3 border-r border-slate-200 dark:border-slate-800">TYPE</th>
                      <th className="min-w-[230px] px-3 py-3 border-r border-slate-200 dark:border-slate-800">DELIVERABLE (WRAP-AROUND EDIT)</th>
                      <th className="w-14 px-1 py-3 text-center border-r border-slate-200 dark:border-slate-800">SCOPE</th>
                      <th className="min-w-[160px] px-3 py-3 border-r border-slate-200 dark:border-slate-800">PREDECESSORS</th>
                      <th className="min-w-[110px] px-2 py-3 border-r border-slate-200 dark:border-slate-800">START</th>
                      <th className="min-w-[110px] px-2 py-3 border-r border-slate-200 dark:border-slate-800">END</th>
                      <th className="w-28 px-1 py-3 text-center border-r border-slate-200 dark:border-slate-800">DUR &amp; BASIS</th>
                      <th className="min-w-[180px] px-2 py-3 border-r border-slate-200 dark:border-slate-800">RESOURCES, HOURS &amp; EFFORT</th>
                      <th className="w-16 px-1 py-3 text-center border-r border-slate-200 dark:border-slate-800">FLOAT</th>
                      <th className="w-10 px-1 py-3 text-center">DEL</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-200 dark:divide-slate-800">
                    {displayedGroupedTasks.length === 0 ? (
                      <tr>
                        <td colSpan={14} className="text-center py-8 text-slate-400 text-xs">
                          {taskViewFilter === 'active' && taskStatusCounts.completed > 0
                            ? `All ${taskStatusCounts.completed} deliverables in this view are completed! Switch to "Completed" or "All" above to review them.`
                            : taskViewFilter === 'completed'
                              ? 'No completed deliverables yet. Check off items in the DONE column as you finish them.'
                              : 'No deliverables found. Add a deliverable or milestone above!'}
                        </td>
                      </tr>
                    ) : (
                      displayedGroupedTasks.map((group) => {
                        const isProjectDropTarget = dragOverTarget?.type === 'project' && dragOverTarget?.id === group.project.id;
                        const parentPgm = data.programs.find(pg => pg.id === group.project.programId);
                        return (
                          <React.Fragment key={group.project.id}>
                            <tr
                              onDragOver={(e) => {
                                e.preventDefault();
                                if (draggedTaskId) setDragOverTarget({ type: 'project', id: group.project.id });
                              }}
                              onDragLeave={() => {
                                if (isProjectDropTarget) setDragOverTarget(null);
                              }}
                              onDrop={(e) => handleTaskDrop(e, 'project', group.project.id)}
                              className={`border-t-2 border-b transition-colors ${
                                isProjectDropTarget
                                  ? 'bg-emerald-500/20 border-brand-emerald ring-2 ring-inset ring-brand-emerald'
                                  : 'bg-slate-100/90 dark:bg-slate-800/90 border-slate-300 dark:border-slate-700'
                              }`}
                            >
                              <td colSpan={14} className="px-4 py-2">
                                <div className="flex flex-wrap items-center justify-between gap-3">
                                  <div className="flex items-center gap-2">
                                    <span className="w-2.5 h-2.5 rounded-full bg-brand-emerald"></span>
                                    {parentPgm && (
                                      <span className="text-[10px] font-mono px-1.5 py-0.5 rounded bg-slate-200 dark:bg-slate-700 text-slate-600 dark:text-slate-300 font-semibold">
                                        {parentPgm.code}
                                      </span>
                                    )}
                                    <span className="font-bold font-mono text-brand-emerald text-xs">{group.project.code}:</span>
                                    <span className="font-bold text-slate-900 dark:text-white text-xs">{group.project.name}</span>
                                    <span className="text-[10px] text-slate-500 font-mono">
                                      ({group.displayedTasks.length} shown • {group.completedCount}/{group.totalCount} done)
                                    </span>
                                    {isProjectDropTarget && (
                                      <span className="text-[10px] px-2 py-0.5 rounded bg-brand-emerald text-brand-navy font-bold animate-pulse">
                                        Drop here to move to {group.project.code}
                                      </span>
                                    )}
                                  </div>

                                  <div className="flex items-center gap-3">
                                    <button
                                      type="button"
                                      onClick={() => handleResequenceProjectWbs(group.project.id)}
                                      className="text-[10px] px-2 py-0.5 rounded bg-slate-200/80 dark:bg-slate-700/80 hover:bg-brand-emerald hover:text-brand-navy text-slate-600 dark:text-slate-300 font-semibold transition"
                                      title="Re-sequence WBS numbers cleanly in order (e.g. 3.1, 3.2, 3.3...)"
                                    >
                                      🔢 Re-sequence WBS
                                    </button>
                                    <div className="flex items-center gap-2">
                                      <div className="w-24 h-1.5 bg-slate-300 dark:bg-slate-700 rounded-full overflow-hidden">
                                        <div
                                          className="h-full bg-brand-emerald transition-all duration-300"
                                          style={{ width: `${group.pctComplete}%` }}
                                        />
                                      </div>
                                      <span className="text-[10px] font-mono font-bold text-brand-emerald">
                                        {group.pctComplete}%
                                      </span>
                                    </div>
                                    <span className="text-[10px] font-semibold text-slate-400 uppercase tracking-wider hidden sm:inline">
                                      {group.project.methodology || 'Hybrid Agile'}
                                    </span>
                                  </div>
                                </div>
                              </td>
                            </tr>

                            {group.displayedTasks.map((t, idx) => {
                              const isSummary = t.itemType === 'Summary';
                              const taskCpm = cpmSchedule.rawMap[t.id] || t;
                              const renderedStart = taskCpm.esDate || t.startDate || TODAY_ISO;
                              const renderedEnd = taskCpm.efDate || t.endDate || computeTaskEndDate(renderedStart, Number(t.duration || 1), t.durationMode || 'working', activeHolidaySet);
                              const isRowDropTarget = dragOverTarget?.type === 'task' && dragOverTarget?.id === t.id && draggedTaskId !== t.id;
                              const isBeingDragged = draggedTaskId === t.id;

                              return (
                                <tr
                                  key={t.id}
                                  onContextMenu={(e) => {
                                    e.preventDefault();
                                    const menuX = Math.min(e.clientX, window.innerWidth - 230);
                                    const menuY = Math.min(e.clientY, window.innerHeight - 210);
                                    setRowContextMenu({
                                      taskId: t.id,
                                      wbs: t.wbs,
                                      name: t.name,
                                      projectId: t.projectId,
                                      x: menuX,
                                      y: menuY
                                    });
                                  }}
                                  onDragOver={(e) => {
                                    e.preventDefault();
                                    if (draggedTaskId && draggedTaskId !== t.id) {
                                      setDragOverTarget({ type: 'task', id: t.id });
                                    }
                                  }}
                                  onDrop={(e) => handleTaskDrop(e, 'task', t.id)}
                                  className={`group/row hover:bg-slate-50 dark:hover:bg-slate-800/40 transition-all ${
                                    isSummary ? 'bg-slate-100/60 dark:bg-slate-800/60 font-semibold' : ''
                                  } ${t.done && taskViewFilter === 'all' ? 'opacity-60' : ''} ${
                                    isBeingDragged ? 'opacity-40 bg-emerald-500/10' : ''
                                  } ${isRowDropTarget ? 'border-t-2 border-t-brand-emerald bg-emerald-500/5' : ''}`}
                                >
                                  <td className="px-1 py-2 text-center border-r border-slate-200 dark:border-slate-800">
                                    <div className="flex items-center justify-center gap-0.5">
                                      <span
                                        draggable
                                        onDragStart={(e) => {
                                          setDraggedTaskId(t.id);
                                          e.dataTransfer.effectAllowed = 'move';
                                          e.dataTransfer.setData('text/plain', t.id);
                                        }}
                                        onDragEnd={() => {
                                          setDraggedTaskId(null);
                                          setDragOverTarget(null);
                                        }}
                                        className="cursor-grab active:cursor-grabbing px-1 py-0.5 text-slate-400 hover:text-brand-emerald select-none font-bold text-xs"
                                        title="Drag to reorder or drop onto another project banner"
                                      >
                                        ⋮⋮
                                      </span>
                                      <button
                                        onClick={() => moveTaskOrder(t.id, 'up')}
                                        disabled={idx === 0}
                                        className="p-0.5 rounded hover:bg-slate-200 dark:hover:bg-slate-700 disabled:opacity-30 text-[10px]"
                                        title="Move Up"
                                      >
                                        ▲
                                      </button>
                                      <button
                                        onClick={() => moveTaskOrder(t.id, 'down')}
                                        disabled={idx === group.displayedTasks.length - 1}
                                        className="p-0.5 rounded hover:bg-slate-200 dark:hover:bg-slate-700 disabled:opacity-30 text-[10px]"
                                        title="Move Down"
                                      >
                                        ▼
                                      </button>
                                      <button
                                        type="button"
                                        onClick={(e) => {
                                          e.stopPropagation();
                                          const rect = e.currentTarget.getBoundingClientRect();
                                          setRowContextMenu({
                                            taskId: t.id,
                                            wbs: t.wbs,
                                            name: t.name,
                                            projectId: t.projectId,
                                            x: Math.min(rect.left, window.innerWidth - 230),
                                            y: Math.min(rect.bottom + 4, window.innerHeight - 210)
                                          });
                                        }}
                                        className="ml-0.5 px-1 py-0.2 rounded bg-brand-emerald/15 hover:bg-brand-emerald text-brand-emerald hover:text-brand-navy font-bold text-[10px] opacity-60 group-hover/row:opacity-100 transition"
                                        title="Insert task above/below or add subtask (or right-click row)"
                                      >
                                        +
                                      </button>
                                    </div>
                                  </td>

                                  <td className="px-2 py-2 text-center border-r border-slate-200 dark:border-slate-800">
                                    <input
                                      type="checkbox"
                                      checked={!!t.done}
                                      onChange={(e) => updateTaskField(t.id, 'done', e.target.checked)}
                                      className="w-4 h-4 rounded accent-brand-emerald cursor-pointer"
                                    />
                                  </td>

                                  <td className="px-1.5 py-1.5 border-r border-slate-200 dark:border-slate-800">
                                    <select
                                      value={t.projectId}
                                      onChange={(e) => moveTaskToProject(t.id, e.target.value)}
                                      className="w-24 bg-slate-100 dark:bg-slate-900 border border-slate-300 dark:border-slate-700 rounded px-1.5 py-0.5 text-[10px] font-mono font-semibold text-brand-emerald cursor-pointer"
                                      title="Reassign deliverable to another project (grouped by Program)"
                                    >
                                      {data.programs.map((pgm) => {
                                        const pgmProjects = data.projects.filter((p) => p.programId === pgm.id);
                                        if (pgmProjects.length === 0) return null;
                                        return (
                                          <optgroup key={pgm.id} label={`${pgm.code}: ${pgm.name}`}>
                                            {pgmProjects.map((p) => (
                                              <option key={p.id} value={p.id}>
                                                {p.code} — {p.name}
                                              </option>
                                            ))}
                                          </optgroup>
                                        );
                                      })}
                                    </select>
                                  </td>

                                  <td className="px-2 py-2 border-r border-slate-200 dark:border-slate-800 font-mono text-[11px]">
                                    <input
                                      type="text"
                                      value={t.wbs}
                                      onChange={(e) => updateTaskField(t.id, 'wbs', e.target.value)}
                                      className="w-12 bg-transparent border-b border-transparent hover:border-slate-400 focus:border-brand-emerald outline-none font-bold text-slate-800 dark:text-slate-200"
                                    />
                                  </td>

                                  <td className="px-2 py-1.5 border-r border-slate-200 dark:border-slate-800">
                                    <select
                                      value={t.itemType || 'Task'}
                                      onChange={(e) => updateTaskField(t.id, 'itemType', e.target.value)}
                                      className="bg-slate-100 dark:bg-slate-900 border border-slate-300 dark:border-slate-700 rounded px-1.5 py-0.5 text-[10px] font-semibold"
                                    >
                                      <option value="Task">Task</option>
                                      <option value="Summary">Summary</option>
                                      <option value="Milestone">◆ Milestone</option>
                                    </select>
                                  </td>

                                  <td className="px-3 py-2 border-r border-slate-200 dark:border-slate-800 font-medium">
                                    <div className="flex items-start gap-1.5 w-full">
                                      {t.itemType === 'Milestone' && <span className="text-brand-emerald shrink-0 mt-0.5">◆</span>}
                                      {isSummary && <span className="text-indigo-400 shrink-0 font-bold mt-0.5">📂</span>}
                                      <textarea
                                        ref={(el) => { titleInputRefs.current[t.id] = el; }}
                                        rows={t.name && t.name.length > 40 ? 2 : 1}
                                        value={t.name}
                                        onChange={(e) => updateTaskField(t.id, 'name', e.target.value)}
                                        className={`w-full bg-transparent border-b border-transparent hover:border-slate-400 dark:hover:border-slate-600 focus:border-brand-emerald outline-none text-slate-900 dark:text-white font-medium p-0.5 resize-none whitespace-normal break-words leading-relaxed ${
                                          t.done ? 'line-through text-slate-400 dark:text-slate-500' : ''
                                        }`}
                                        placeholder="Enter deliverable title..."
                                      />
                                    </div>
                                  </td>

                                  <td className="px-1 py-1.5 text-center border-r border-slate-200 dark:border-slate-800">
                                    <button
                                      onClick={() => setDescModalTask(t)}
                                      className={`px-1.5 py-0.5 rounded text-[10px] font-medium transition ${t.description ? 'bg-brand-emerald/10 text-brand-emerald border border-brand-emerald/30 font-bold' : 'text-slate-400 hover:text-slate-200'}`}
                                      title="View & Edit Task Description & AI Agent Prompt"
                                    >
                                      {t.description ? '📝 Edit' : '+ Scope'}
                                    </button>
                                  </td>

                                  <td className="px-2 py-1.5 border-r border-slate-200 dark:border-slate-800">
                                    <div className="flex flex-wrap items-center gap-1">
                                      {(t.predecessors || []).map((pRef, pIdx) => {
                                        const pTask = cpmSchedule.rawMap[pRef.id];
                                        return (
                                          <span key={pIdx} className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded bg-slate-100 dark:bg-slate-800 border border-slate-300 dark:border-slate-700 text-[10px] font-mono">
                                            <span>{pTask ? pTask.wbs : '?'}{pRef.type}</span>
                                            <button
                                              onClick={() => removePredecessor(t.id, pRef.id)}
                                              className="text-slate-400 hover:text-rose-500"
                                            >
                                              ×
                                            </button>
                                          </span>
                                        );
                                      })}
                                      <button
                                        onClick={() => openLinkModal(t)}
                                        className="px-1.5 py-0.5 rounded border border-dashed border-slate-300 dark:border-slate-700 text-slate-500 hover:text-brand-emerald text-[10px] font-semibold"
                                      >
                                        + Link
                                      </button>
                                    </div>
                                  </td>

                                  <td className="px-1.5 py-1.5 border-r border-slate-200 dark:border-slate-800">
                                    <input
                                      type="date"
                                      value={renderedStart}
                                      disabled={isSummary}
                                      onChange={(e) => updateTaskField(t.id, 'startDate', e.target.value)}
                                      className="bg-slate-100 dark:bg-slate-900 border border-slate-300 dark:border-slate-700 rounded px-1.5 py-0.5 text-[11px] disabled:opacity-50 text-slate-900 dark:text-white"
                                    />
                                  </td>
                                  <td className="px-1.5 py-1.5 border-r border-slate-200 dark:border-slate-800">
                                    <input
                                      type="date"
                                      value={renderedEnd}
                                      disabled={t.itemType === 'Milestone' || isSummary}
                                      onChange={(e) => updateTaskField(t.id, 'endDate', e.target.value)}
                                      className="bg-slate-100 dark:bg-slate-900 border border-slate-300 dark:border-slate-700 rounded px-1.5 py-0.5 text-[11px] disabled:opacity-50 text-slate-900 dark:text-white"
                                    />
                                  </td>

                                  <td className="px-1.5 py-1.5 text-center border-r border-slate-200 dark:border-slate-800">
                                    <div className="flex items-center justify-center gap-1">
                                      <input
                                        type="number"
                                        step="any"
                                        min="0"
                                        disabled={isSummary}
                                        value={t.itemType === 'Milestone' ? 0 : t.duration}
                                        onChange={(e) => updateTaskField(t.id, 'duration', e.target.value)}
                                        className="w-12 bg-slate-100 dark:bg-slate-900 border border-slate-300 dark:border-slate-700 rounded px-1 py-0.5 text-center font-mono text-xs disabled:opacity-50"
                                      />
                                      {t.itemType !== 'Milestone' && !isSummary && (
                                        <select
                                          value={t.durationMode || 'working'}
                                          onChange={(e) => updateTaskField(t.id, 'durationMode', e.target.value)}
                                          className="bg-slate-100 dark:bg-slate-900 border border-slate-300 dark:border-slate-700 rounded px-1 py-0.5 text-[9px] font-semibold text-brand-emerald cursor-pointer"
                                          title="Work = Working Days (skips weekends & stat holidays); Cal = Calendar Days"
                                        >
                                          <option value="working">Work</option>
                                          <option value="calendar">Cal</option>
                                        </select>
                                      )}
                                    </div>
                                  </td>

                                  <td className="px-2 py-1.5 border-r border-slate-200 dark:border-slate-800">
                                    <div className="flex flex-wrap items-center gap-1">
                                      {(t.assignments || []).map((asgn, aIdx) => {
                                        const isAg = data.resources?.find(r => r.name === asgn.name)?.isAgent;
                                        return (
                                          <span key={aIdx} className={`inline-flex items-center gap-1 px-1.5 py-0.5 rounded text-[10px] font-medium border ${isAg ? 'bg-purple-500/10 text-purple-400 border-purple-500/30' : 'bg-emerald-500/10 text-emerald-600 dark:text-emerald-400 border-emerald-500/20'}`}>
                                            <span>{isAg ? '🤖 ' : ''}{asgn.name.split(' ')[0]} ({asgn.dailyHours || 8}h • {asgn.allocation}%)</span>
                                          </span>
                                        );
                                      })}
                                      <button
                                        onClick={() => setAssignModalTask(t)}
                                        className="px-1.5 py-0.5 rounded border border-dashed border-slate-300 dark:border-slate-700 text-slate-500 hover:text-brand-emerald text-[10px]"
                                        title="Edit Resource Assignments & Hours"
                                      >
                                        ⚙️ Assign
                                      </button>
                                    </div>
                                  </td>

                                  <td className="px-1 py-2 text-center border-r border-slate-200 dark:border-slate-800 font-mono text-[11px]">
                                    {t.done ? <span className="text-slate-400">Done</span> : taskCpm.isCritical ? <span className="text-rose-500 font-bold">0d (CP)</span> : isSummary ? <span className="text-slate-400">—</span> : <span className="text-emerald-500">+{taskCpm.float}d</span>}
                                  </td>

                                  <td className="px-1 py-2 text-center">
                                    <button
                                      onClick={() => deleteTask(t.id)}
                                      className="text-slate-400 hover:text-rose-500 font-bold px-1"
                                    >
                                      ✕
                                    </button>
                                  </td>
                                </tr>
                              );
                            })}
                          </React.Fragment>
                        );
                      })
                    )}
                  </tbody>
                </table>
              </div>
            </div>
          )}

          {/* CARD 2: Dedicated Full-Width Gantt Chart with Dark-Mode High-Contrast Text */}
          {activeTab === 'gantt' && (
            <div className="bg-white dark:bg-[#111827] border border-slate-200 dark:border-slate-800 rounded-2xl overflow-hidden shadow-sm">
              <div className="px-4 py-3 border-b border-slate-200 dark:border-slate-800 flex flex-wrap justify-between items-center gap-3 bg-slate-50/50 dark:bg-slate-900/50">
                <div>
                  <h3 className="font-bold text-xs uppercase tracking-wider text-slate-700 dark:text-slate-300">
                    Interactive Gantt Timeline &amp; Dependency Network
                  </h3>
                  <div className="text-[11px] text-slate-500 dark:text-slate-400">
                    Midpoint Edge Connectors • Solid (FS), Dashed (FF), Dash-Dot (SS), Dotted (SF)
                  </div>
                </div>

                <div className="flex items-center gap-2 flex-wrap">
                  <div className="flex p-0.5 bg-slate-200 dark:bg-slate-800 rounded-lg text-[10px] font-semibold">
                    {(['day', 'week', 'month', 'quarter'] as GanttScale[]).map((s) => (
                      <button
                        key={s}
                        onClick={() => setGanttScale(s)}
                        className={`px-2.5 py-1 rounded-md capitalize transition ${
                          ganttScale === s ? 'bg-brand-emerald text-brand-navy font-bold shadow-sm' : 'text-slate-600 dark:text-slate-400'
                        }`}
                      >
                        {s}
                      </button>
                    ))}
                  </div>

                  <div className="flex items-center gap-3 text-[11px] text-slate-700 dark:text-slate-300 pl-2 border-l border-slate-300 dark:border-slate-700">
                    <span className="flex items-center gap-1.5"><span className="w-2.5 h-2.5 rounded bg-rose-500"></span> Critical</span>
                    <span className="flex items-center gap-1.5"><span className="w-2.5 h-2.5 rounded bg-brand-emerald"></span> Standard</span>
                    <span className="flex items-center gap-1.5"><span className="w-2.5 h-2.5 rounded bg-slate-600 border border-slate-400"></span> Summary</span>
                    <span className="flex items-center gap-1.5"><span className="text-brand-emerald font-bold">◆</span> Milestone</span>
                    {holidayRegion !== 'NONE' && (
                      <span className="flex items-center gap-1.5"><span className="w-2.5 h-2.5 rounded bg-amber-400"></span> Stat Holiday</span>
                    )}
                  </div>
                </div>
              </div>

              <div className="overflow-x-auto relative p-4">
                <div style={{ width: `${Math.max(900, cpmSchedule.totalSpanDays * pxPerDay + 260)}px` }} className="relative select-none">
                  {/* Timeline Header */}
                  <div className="flex border-b border-slate-200 dark:border-slate-800 pb-2 mb-2 pl-[260px] h-[46px]">
                    {timelineUnits.map((u) => (
                      <div
                        key={u.key}
                        style={{ width: `${u.widthPx}px` }}
                        className={`shrink-0 text-center py-1 border-r border-slate-200 dark:border-slate-800/60 ${
                          u.isHoliday
                            ? 'bg-amber-400/20 text-amber-500 dark:text-amber-400 font-bold border-b-2 border-amber-400'
                            : u.isWeekend
                              ? 'bg-slate-200/40 dark:bg-slate-800/40 text-slate-400'
                              : 'text-slate-700 dark:text-slate-300'
                        }`}
                        title={u.holidayName ? `Stat Holiday: ${u.holidayName}` : u.isWeekend ? 'Weekend' : ''}
                      >
                        <div className="text-[10px] font-medium">{u.label}</div>
                        <div className="text-[8px] opacity-70">{u.subLabel}</div>
                      </div>
                    ))}
                  </div>

                  {/* SVG Canvas for Orthogonal Connector Lines */}
                  <svg
                    className="absolute inset-0 pointer-events-none"
                    style={{
                      width: `${cpmSchedule.totalSpanDays * pxPerDay + 260}px`,
                      height: `${displayedGanttTasks.length * 44 + 60}px`
                    }}
                  >
                    <defs>
                      <marker id="arrow-critical" viewBox="0 0 10 10" refX="8" refY="5" markerWidth="6" markerHeight="6" orient="auto">
                        <path d="M 0 1.5 L 8 5 L 0 8.5 z" fill="#f43f5e" />
                      </marker>
                      <marker id="arrow-normal" viewBox="0 0 10 10" refX="8" refY="5" markerWidth="6" markerHeight="6" orient="auto">
                        <path d="M 0 1.5 L 8 5 L 0 8.5 z" fill="#10b981" />
                      </marker>
                    </defs>
                    {displayedGanttTasks.map((succ, sIdx) => {
                      const sY = 54 + sIdx * 44 + 16;
                      const sLeft = 260 + succ.es * pxPerDay;
                      const sSpan = succ.calendarSpan !== undefined ? succ.calendarSpan : succ.itemType === 'Milestone' ? 0 : succ.duration;
                      const sWidth = Math.max(16, sSpan * pxPerDay - 4);
                      const sRight = sLeft + sWidth;

                      const sStartConn = { x: sLeft, y: sY };
                      const sFinishConn = { x: succ.itemType === 'Milestone' ? sLeft : sRight, y: sY };

                      return (succ.predecessors || []).map((pRef, pIdx) => {
                        const pIdxFound = displayedGanttTasks.findIndex(t => t.id === pRef.id);
                        if (pIdxFound < 0) return null;
                        const pred = displayedGanttTasks[pIdxFound];
                        const pY = 54 + pIdxFound * 44 + 16;
                        const pLeft = 260 + pred.es * pxPerDay;
                        const pSpan = pred.calendarSpan !== undefined ? pred.calendarSpan : pred.itemType === 'Milestone' ? 0 : pred.duration;
                        const pWidth = Math.max(16, pSpan * pxPerDay - 4);
                        const pRight = pLeft + pWidth;

                        const pStartConn = { x: pLeft, y: pY };
                        const pFinishConn = { x: pred.itemType === 'Milestone' ? pLeft : pRight, y: pY };

                        const isCritLink = succ.isCritical && pred.isCritical;
                        const dep = pRef.type || 'FS';

                        const minIdx = Math.min(pIdxFound, sIdx);
                        const maxIdx = Math.max(pIdxFound, sIdx);
                        let maxIntermediateRight = Math.max(pRight, sRight);
                        for (let k = minIdx; k <= maxIdx; k++) {
                          const intermediateTask = displayedGanttTasks[k];
                          if (intermediateTask) {
                            const iLeft = 260 + intermediateTask.es * pxPerDay;
                            const iSpan = intermediateTask.calendarSpan !== undefined ? intermediateTask.calendarSpan : intermediateTask.itemType === 'Milestone' ? 0 : intermediateTask.duration;
                            const iWidth = Math.max(16, iSpan * pxPerDay - 4);
                            if (iLeft + iWidth > maxIntermediateRight) {
                              maxIntermediateRight = iLeft + iWidth;
                            }
                          }
                        }

                        let pathD = '';
                        const trunkOffset = 14;

                        if (dep === 'FS') {
                          const exitX = pFinishConn.x;
                          const enterX = sStartConn.x;

                          if (enterX >= exitX + 24) {
                            const midX = Math.round((exitX + enterX) / 2);
                            pathD = `M ${exitX} ${pY} H ${midX} V ${sY} H ${enterX - 2}`;
                          } else {
                            const loopRight = maxIntermediateRight + 16;
                            const loopLeft = Math.min(exitX, enterX) - 16;
                            pathD = `M ${exitX} ${pY} H ${loopRight} V ${sY - 14} H ${loopLeft} V ${sY} H ${enterX - 2}`;
                          }
                        } else if (dep === 'FF') {
                          const exitX = pFinishConn.x;
                          const enterX = sFinishConn.x;
                          const clearRight = maxIntermediateRight + trunkOffset;
                          pathD = `M ${exitX} ${pY} H ${clearRight} V ${sY} H ${enterX + 2}`;
                        } else if (dep === 'SS') {
                          const exitX = pStartConn.x;
                          const enterX = sStartConn.x;
                          const clearLeft = Math.min(exitX, enterX) - 16;
                          pathD = `M ${exitX} ${pY} H ${clearLeft} V ${sY} H ${enterX - 2}`;
                        } else {
                          const exitX = pStartConn.x;
                          const enterX = sFinishConn.x;
                          const clearRight = maxIntermediateRight + trunkOffset;
                          pathD = `M ${exitX} ${pY} H ${clearRight} V ${sY} H ${enterX + 2}`;
                        }

                        let dashPattern = '';
                        if (dep === 'FF') dashPattern = '6,4';
                        else if (dep === 'SS') dashPattern = '8,3,2,3';
                        else if (dep === 'SF') dashPattern = '2,3';

                        return (
                          <path
                            key={`${succ.id}-${pIdx}`}
                            d={pathD}
                            fill="none"
                            stroke={isCritLink ? '#f43f5e' : '#10b981'}
                            strokeWidth={isCritLink ? '2' : '1.5'}
                            strokeDasharray={dashPattern}
                            strokeLinejoin="miter"
                            strokeMiterlimit="10"
                            markerEnd={isCritLink ? 'url(#arrow-critical)' : 'url(#arrow-normal)'}
                            opacity="0.9"
                          />
                        );
                      });
                    })}
                  </svg>

                  {/* Deliverable Gantt Rows */}
                  <div className="space-y-2">
                    {displayedGanttTasks.length === 0 ? (
                      <div className="text-center py-6 text-slate-400 text-xs">
                        No items match the current "{taskViewFilter}" filter.
                      </div>
                    ) : (
                      displayedGanttTasks.map((t) => {
                        const leftPos = 260 + t.es * pxPerDay;
                        const barSpan = t.calendarSpan !== undefined ? t.calendarSpan : t.itemType === 'Milestone' ? 0 : t.duration;
                        const widthPx = Math.max(16, barSpan * pxPerDay - 4);
                        const isMilestone = t.itemType === 'Milestone';
                        const isSummary = t.itemType === 'Summary';
                        const taskPrj = data.projects.find(p => p.id === t.projectId);
                        const isCal = t.durationMode === 'calendar';
                        const totalAlloc = (t.assignments || []).reduce((sum, a) => sum + Number(a.allocation || 0), 0) || t.allocation;
                        const durBadge = isMilestone
                          ? '0d'
                          : isCal
                            ? `${t.duration}cd`
                            : `${t.duration}wd (${Math.round(barSpan)}cd)`;
                        const isCompactBar = widthPx < 130;

                        return (
                          <div key={t.id} className="flex items-center h-[36px] relative hover:bg-slate-50 dark:hover:bg-slate-800/30 rounded">
                            <div className="w-[260px] shrink-0 pr-3 truncate text-xs font-medium text-slate-700 dark:text-slate-200 flex items-center justify-between">
                              <span className={`truncate ${t.done ? 'line-through opacity-60' : ''}`}>
                                <span className="font-mono text-[9px] px-1 py-0.5 rounded bg-slate-200 dark:bg-slate-700 text-slate-700 dark:text-slate-200 mr-1.5 font-bold">
                                  {taskPrj?.code || 'PRJ'}
                                </span>
                                {t.wbs} {t.name}
                              </span>
                              <span className="text-[10px] text-slate-500 dark:text-slate-400 font-mono ml-1 shrink-0">{durBadge}</span>
                            </div>

                            {isMilestone ? (
                              <div
                                style={{ left: `${leftPos - 10}px` }}
                                className={`absolute w-5 h-5 rotate-45 flex items-center justify-center shadow-md transition z-10 ${
                                  t.done ? 'bg-slate-500' : t.isCritical ? 'bg-rose-500' : 'bg-brand-emerald'
                                }`}
                                title={`Milestone: ${t.wbs} ${t.name} (${t.esDate})`}
                              >
                                <div className="w-1.5 h-1.5 bg-white rounded-full -rotate-45" />
                              </div>
                            ) : isSummary ? (
                              <div
                                style={{ left: `${leftPos}px`, width: `${widthPx}px` }}
                                className="absolute h-3 bg-slate-700 border-t-2 border-b-2 border-slate-400 rounded-sm z-10"
                                title={`Summary Task: ${t.wbs} ${t.name}`}
                              >
                                <div className="absolute -left-1 -top-1 w-2 h-5 bg-slate-400" />
                                <div className="absolute -right-1 -top-1 w-2 h-5 bg-slate-400" />
                              </div>
                            ) : (
                              <>
                                <div
                                  style={{ left: `${leftPos}px`, width: `${widthPx}px` }}
                                  className={`absolute h-7 rounded-md px-2 flex items-center justify-between text-[10px] shadow-sm transition-all duration-200 z-10 ${
                                    t.done
                                      ? 'bg-slate-600 text-white opacity-80'
                                      : t.isCritical
                                        ? 'bg-rose-600 text-white font-semibold'
                                        : 'bg-brand-emerald text-slate-950 font-bold'
                                  }`}
                                  title={`${t.wbs} ${t.name}: ${t.duration} ${isCal ? 'Calendar' : 'Working'} Days → ${Math.round(barSpan)} Calendar Days (${t.esDate} → ${t.efDate})`}
                                >
                                  <div className="absolute -left-1 top-1/2 -translate-y-1/2 w-2 h-2 rounded-full bg-white dark:bg-slate-900 border border-brand-emerald shadow-xs" title="Start Anchor (S)" />
                                  {isCompactBar ? (
                                    <span className="truncate font-mono text-[10px] mx-auto">
                                      {isCal ? `${t.duration}cd` : `${t.duration}wd`}
                                    </span>
                                  ) : (
                                    <>
                                      <span className="truncate">{t.name}</span>
                                      <span className="text-[9px] opacity-90 ml-2 shrink-0 font-mono">
                                        {isCal ? `${t.duration}cd` : `${t.duration}wd → ${Math.round(barSpan)}cd`} • {totalAlloc}%
                                      </span>
                                    </>
                                  )}
                                  <div className="absolute -right-1 top-1/2 -translate-y-1/2 w-2 h-2 rounded-full bg-white dark:bg-slate-900 border border-brand-emerald shadow-xs" title="Finish Anchor (F)" />
                                </div>
                                {isCompactBar && (
                                  <span
                                    style={{ left: `${leftPos + widthPx + 8}px` }}
                                    className="absolute text-[10px] font-mono font-medium text-slate-600 dark:text-slate-300 whitespace-nowrap pointer-events-none z-10"
                                  >
                                    {isCal ? `${t.duration}cd` : `${Math.round(barSpan)}cd`} • {totalAlloc}%
                                  </span>
                                )}
                              </>
                            )}
                          </div>
                        );
                      })
                    )}
                  </div>
                </div>
              </div>
            </div>
          )}

          {/* OPERATIONS & RECURRING CADENCE DASHBOARD */}
          {activeTab === 'operations' && (
            <div className="space-y-5">
              <form
                onSubmit={handleAddOperation}
                className="bg-white dark:bg-[#111827] border border-slate-200 dark:border-slate-800 rounded-2xl p-4 shadow-sm flex flex-wrap items-end gap-3 no-print"
              >
                <div className="flex-1 min-w-[200px]">
                  <label className="block text-[10px] font-bold uppercase tracking-wider text-slate-500 mb-1">
                    Recurring Operation Name
                  </label>
                  <input
                    type="text"
                    value={newOpName}
                    onChange={(e) => setNewOpName(e.target.value)}
                    placeholder="e.g. Certification Training, Daily AI Newsletter, MWF Audits..."
                    className="w-full bg-slate-50 dark:bg-slate-900 border border-slate-300 dark:border-slate-700 rounded-lg px-3 py-1.5 text-xs text-slate-900 dark:text-white"
                  />
                </div>
                <div className="min-w-[210px]">
                  <label className="block text-[10px] font-bold uppercase tracking-wider text-slate-500 mb-1">
                    Cadence Schedule
                  </label>
                  <div className="flex items-center gap-1.5">
                    <select
                      value={newOpCadence}
                      onChange={(e) => {
                        const val = e.target.value;
                        if (val === 'custom') {
                          setRecurrenceModal({
                            target: 'new',
                            opName: newOpName || 'New Operational Cadence',
                            rule: { ...newOpRecurrence }
                          });
                        } else {
                          setNewOpCadence(val);
                          setNewOpRecurrence(getPresetRecurrence(val, newOpRecurrence.startDate || ''));
                        }
                      }}
                      className="w-full bg-slate-50 dark:bg-slate-900 border border-slate-300 dark:border-slate-700 rounded-lg px-2.5 py-1.5 text-xs text-slate-900 dark:text-white font-medium"
                    >
                      <option value="daily_weekdays">Daily (Mon – Fri)</option>
                      <option value="daily_7days">Daily (Every Day / 7 Days)</option>
                      <option value="twice_daily">2x Daily (Mon – Fri)</option>
                      <option value="weekly_mwf">Weekly on Mon, Wed, Fri</option>
                      <option value="weekly_mon">Weekly on Monday</option>
                      {newOpCadence === 'custom' && (
                        <option value="custom">
                          {formatRecurrenceLabel({ active: true, cadence: 'custom', recurrence: newOpRecurrence })}
                        </option>
                      )}
                      <option value="custom">Custom...</option>
                    </select>
                    <button
                      type="button"
                      onClick={() => setRecurrenceModal({
                        target: 'new',
                        opName: newOpName || 'New Operational Cadence',
                        rule: { ...newOpRecurrence }
                      })}
                      className="px-2 py-1.5 rounded-lg bg-slate-100 dark:bg-slate-800 hover:bg-slate-200 dark:hover:bg-slate-700 border border-slate-300 dark:border-slate-700 text-xs text-brand-emerald font-bold shrink-0"
                      title="Configure custom recurrence days, interval & end date"
                    >
                      🔁
                    </button>
                  </div>
                </div>
                <div className="min-w-[140px]">
                  <label className="block text-[10px] font-bold uppercase tracking-wider text-slate-500 mb-1">
                    Assigned Worker / Agent
                  </label>
                  <select
                    value={newOpResource}
                    onChange={(e) => {
                      const rName = e.target.value;
                      setNewOpResource(rName);
                      const cap = getResourceCapacity(rName);
                      setNewOpHours(Math.round(cap.dailyHours * (Number(newOpAlloc || 25) / 100) * 10) / 10);
                    }}
                    className="w-full bg-slate-50 dark:bg-slate-900 border border-slate-300 dark:border-slate-700 rounded-lg px-2.5 py-1.5 text-xs text-slate-900 dark:text-white"
                  >
                    {(data.resources || []).map(r => (
                      <option key={r.id} value={r.name}>{r.isAgent ? '🤖 ' : ''}{r.name} ({r.dailyHours || 8}h/d)</option>
                    ))}
                  </select>
                </div>
                <div className="w-20">
                  <label className="block text-[10px] font-bold uppercase tracking-wider text-slate-500 mb-1">
                    Hours/Day
                  </label>
                  <input
                    type="number"
                    step="0.5"
                    min="0"
                    value={newOpHours}
                    onChange={(e) => {
                      const h = parseFloat(e.target.value) || 0;
                      setNewOpHours(h);
                      const cap = getResourceCapacity(newOpResource || (data.resources[0]?.name || 'Lead'));
                      setNewOpAlloc(Math.round((h / cap.dailyHours) * 100));
                    }}
                    className="w-full bg-slate-50 dark:bg-slate-900 border border-slate-300 dark:border-slate-700 rounded-lg px-2 py-1.5 text-xs font-mono text-center text-slate-900 dark:text-white"
                  />
                </div>
                <div className="w-20">
                  <label className="block text-[10px] font-bold uppercase tracking-wider text-slate-500 mb-1">
                    Effort %
                  </label>
                  <input
                    type="number"
                    min="5"
                    max="100"
                    step="5"
                    value={newOpAlloc}
                    onChange={(e) => {
                      const a = parseFloat(e.target.value) || 0;
                      setNewOpAlloc(a);
                      const cap = getResourceCapacity(newOpResource || (data.resources[0]?.name || 'Lead'));
                      setNewOpHours(Math.round(cap.dailyHours * (a / 100) * 10) / 10);
                    }}
                    className="w-full bg-slate-50 dark:bg-slate-900 border border-slate-300 dark:border-slate-700 rounded-lg px-2 py-1.5 text-xs font-mono text-center text-slate-900 dark:text-white"
                  />
                </div>
                <button
                  type="submit"
                  className="bg-brand-emerald hover:bg-brand-emeraldHover text-brand-navy font-bold text-xs px-4 py-2 rounded-lg transition shadow-sm"
                >
                  + Add Cadence
                </button>
              </form>

              <div className="bg-white dark:bg-[#111827] border border-slate-200 dark:border-slate-800 rounded-2xl overflow-hidden shadow-sm">
                <div className="px-4 py-3 border-b border-slate-200 dark:border-slate-800 flex justify-between items-center bg-slate-50/50 dark:bg-slate-900/50">
                  <div>
                    <h3 className="font-bold text-xs uppercase tracking-wider text-slate-700 dark:text-slate-300">
                      Active Operational Cadences (Runtime Cadence)
                    </h3>
                    <p className="text-[11px] text-slate-500">
                      Click any operation name, select Custom Recurrence (Sun–Sat, interval, end date), or adjust worker hours.
                    </p>
                  </div>
                  <span className="text-[10px] px-2.5 py-1 rounded-full bg-emerald-500/10 text-emerald-500 font-semibold border border-emerald-500/20">
                    ● Direct Resource Overlay Active
                  </span>
                </div>

                <div className="overflow-x-auto">
                  <table className="w-full border-collapse text-left text-xs">
                    <thead>
                      <tr className="border-b border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-900 text-[10px] font-bold uppercase tracking-wider text-slate-500">
                        <th className="px-4 py-3">STATUS</th>
                        <th className="px-4 py-3 min-w-[220px]">RECURRING OPERATION (CLICK TO EDIT)</th>
                        <th className="px-4 py-3 min-w-[230px]">CADENCE SCHEDULE</th>
                        <th className="px-4 py-3 min-w-[240px]">ASSIGNED WORKERS &amp; HOURS</th>
                        <th className="px-3 py-3 text-center">TOGGLE</th>
                        <th className="px-3 py-3 text-center">DEL</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-200 dark:divide-slate-800">
                      {(data.operations || []).length === 0 ? (
                        <tr>
                          <td colSpan={6} className="text-center py-8 text-slate-400 text-xs">
                            No operational cadences configured. Add your routine operations above!
                          </td>
                        </tr>
                      ) : (
                        (data.operations || []).map(op => {
                          const normalizedRule = normalizeOpRecurrence(op);
                          const scheduleSummary = formatRecurrenceLabel(op);
                          const isKnownPreset = ['daily_weekdays', 'daily_7days', 'twice_daily', 'weekly_mwf', 'weekly_mon'].includes(op.cadence);

                          return (
                            <tr key={op.id} className="hover:bg-slate-50 dark:hover:bg-slate-800/40">
                              <td className="px-4 py-3">
                                <span className={`px-2 py-0.5 rounded-full text-[10px] font-semibold ${op.active ? 'bg-emerald-500/10 text-emerald-500' : 'bg-slate-500/10 text-slate-400'}`}>
                                  {op.active ? '● Running' : '○ Paused'}
                                </span>
                              </td>

                              <td className="px-4 py-2 font-semibold">
                                <input
                                  type="text"
                                  value={op.name}
                                  onChange={(e) => updateOperationField(op.id, 'name', e.target.value)}
                                  className="w-full bg-transparent border-b border-transparent hover:border-slate-400 dark:hover:border-slate-600 focus:border-brand-emerald outline-none text-slate-900 dark:text-white font-semibold py-1 px-1 rounded"
                                />
                              </td>

                              <td className="px-4 py-2">
                                <div className="flex items-center gap-1.5">
                                  <select
                                    value={isKnownPreset ? op.cadence : 'custom_active'}
                                    onChange={(e) => {
                                      const val = e.target.value;
                                      if (val === 'custom_open') {
                                        setRecurrenceModal({
                                          target: op.id,
                                          opName: op.name,
                                          rule: { ...normalizedRule }
                                        });
                                      } else if (val !== 'custom_active') {
                                        applyOperationRecurrence(op.id, val);
                                      }
                                    }}
                                    className="bg-slate-100 dark:bg-slate-900 border border-slate-300 dark:border-slate-700 rounded-lg px-2 py-1 text-xs text-brand-emerald font-semibold max-w-[210px]"
                                  >
                                    {!isKnownPreset && (
                                      <option value="custom_active">{scheduleSummary}</option>
                                    )}
                                    <option value="daily_weekdays">Daily (Mon – Fri)</option>
                                    <option value="daily_7days">Daily (7 Days/Wk)</option>
                                    <option value="twice_daily">2x Daily (Mon – Fri)</option>
                                    <option value="weekly_mwf">Weekly on Mon, Wed, Fri</option>
                                    <option value="weekly_mon">Weekly on Monday</option>
                                    <option value="custom_open">Custom...</option>
                                  </select>
                                  <button
                                    type="button"
                                    onClick={() => setRecurrenceModal({
                                      target: op.id,
                                      opName: op.name,
                                      rule: { ...normalizedRule }
                                    })}
                                    className="px-2 py-1 rounded-lg bg-slate-100 dark:bg-slate-800 hover:bg-slate-200 dark:hover:bg-slate-700 border border-slate-300 dark:border-slate-700 text-[10px] text-slate-600 dark:text-slate-300 font-semibold shrink-0"
                                  >
                                    Edit Rule
                                  </button>
                                </div>
                              </td>

                              <td className="px-4 py-2">
                                <div className="flex flex-wrap items-center gap-1.5">
                                  {(op.assignments || []).map((asgn, aIdx) => {
                                    const isAg = data.resources?.find(r => r.name === asgn.name)?.isAgent;
                                    return (
                                      <span key={aIdx} className={`px-2 py-0.5 rounded text-[10px] font-medium border ${isAg ? 'bg-purple-500/10 text-purple-400 border-purple-500/30' : 'bg-emerald-500/10 text-emerald-500 border-emerald-500/20'}`}>
                                        {isAg ? '🤖 ' : ''}{asgn.name} ({asgn.dailyHours || 2.5}h • {asgn.allocation}%)
                                      </span>
                                    );
                                  })}
                                  <button
                                    onClick={() => setEditingOpWorkers(op)}
                                    className="px-2 py-0.5 rounded border border-dashed border-slate-300 dark:border-slate-700 text-slate-500 hover:text-brand-emerald text-[10px] font-semibold"
                                  >
                                    ⚙️ Edit Workers
                                  </button>
                                </div>
                              </td>

                              <td className="px-3 py-3 text-center">
                                <button
                                  onClick={() => toggleOperationActive(op.id)}
                                  className="text-[11px] px-2 py-1 rounded bg-slate-100 dark:bg-slate-800 hover:bg-slate-200 dark:hover:bg-slate-700 text-slate-700 dark:text-slate-300 font-semibold transition"
                                >
                                  {op.active ? 'Pause' : 'Resume'}
                                </button>
                              </td>
                              <td className="px-3 py-3 text-center">
                                <button onClick={() => deleteOperation(op.id)} className="text-slate-400 hover:text-rose-500 font-bold">✕</button>
                              </td>
                            </tr>
                          );
                        })
                      )}
                    </tbody>
                  </table>
                </div>
              </div>

              <div className="bg-white dark:bg-[#111827] border border-slate-200 dark:border-slate-800 rounded-2xl p-4 shadow-sm space-y-3">
                <div className="flex justify-between items-center">
                  <h4 className="font-bold text-xs uppercase tracking-wider text-slate-700 dark:text-slate-300">
                    Rolling 30-Day Cadence Runway Strip
                  </h4>
                  <div className="text-[10px] text-slate-400 font-mono">
                    Pips reflect custom days-of-week, intervals &amp; end limits
                  </div>
                </div>

                <div className="overflow-x-auto">
                  <div style={{ width: `${30 * 42 + 240}px` }} className="select-none">
                    <div className="flex border-b border-slate-200 dark:border-slate-800 pb-2 mb-2 pl-[240px]">
                      {timelineUnits.slice(0, 30).map(u => (
                        <div key={u.key} style={{ width: '42px' }} className="shrink-0 text-center py-1 border-r border-slate-200 dark:border-slate-800/60">
                          <div className="text-[10px] font-medium">{u.label}</div>
                          <div className="text-[8px] opacity-70">{u.subLabel}</div>
                        </div>
                      ))}
                    </div>

                    <div className="space-y-2">
                      {(data.operations || []).map(op => {
                        const r = normalizeOpRecurrence(op);
                        return (
                          <div key={op.id} className="flex items-center h-8 hover:bg-slate-50 dark:hover:bg-slate-800/30 rounded">
                            <div className="w-[240px] shrink-0 pr-3 truncate text-xs font-medium text-slate-700 dark:text-slate-300 flex items-center justify-between">
                              <span className="truncate" title={formatRecurrenceLabel(op)}>{op.name}</span>
                              <span className={`text-[9px] px-1.5 py-0.2 rounded font-mono ${op.active ? 'text-brand-emerald font-bold' : 'text-slate-500'}`}>
                                {op.active ? 'ON' : 'OFF'}
                              </span>
                            </div>
                            <div className="flex">
                              {timelineUnits.slice(0, 30).map(u => {
                                const runsCount = getOperationRunsOnDate(op, u.iso, cpmSchedule.anchorDate);

                                return (
                                  <div key={u.key} style={{ width: '42px' }} className="shrink-0 h-6 flex items-center justify-center border-r border-slate-200 dark:border-slate-800/40">
                                    {runsCount > 0 && (
                                      <div
                                        className={`w-3.5 h-3.5 rounded-full flex items-center justify-center shadow-sm transition ${
                                          runsCount > 1
                                            ? 'bg-purple-500 text-[8px] text-white font-bold ring-2 ring-purple-500/20'
                                            : r.unit === 'week' && r.daysOfWeek.length < 5
                                              ? 'bg-amber-400 text-brand-navy font-bold'
                                              : 'bg-brand-emerald'
                                        }`}
                                        title={`${op.name} on ${u.iso}\nSchedule: ${formatRecurrenceLabel(op)}`}
                                      >
                                        {runsCount > 1 && runsCount}
                                      </div>
                                    )}
                                  </div>
                                );
                              })}
                            </div>
                          </div>
                        );
                      })}
                    </div>
                  </div>
                </div>
              </div>
            </div>
          )}

          {/* RESOURCE LOADING HEATMAP */}
          {activeTab === 'loading' && (
            <div className="space-y-4">
              <div className="bg-white dark:bg-[#111827] border border-slate-200 dark:border-slate-800 rounded-2xl p-4 shadow-sm">
                <div className="flex flex-wrap items-center justify-between gap-3 mb-4">
                  <div>
                    <h3 className="font-bold text-xs uppercase tracking-wider text-slate-700 dark:text-slate-300">
                      Cross-Project &amp; Operations Resource Allocation Heatmap
                    </h3>
                    <p className="text-[11px] text-slate-500">
                      Total daily commitments calibrated to each resource's custom workday (Mustafa: 10h/day, 7d/week).
                    </p>
                  </div>

                  <div className="flex items-center gap-3">
                    <div className="flex p-0.5 bg-slate-200 dark:bg-slate-800 rounded-lg text-[10px] font-semibold">
                      <button
                        onClick={() => setHeatmapMetric('hours')}
                        className={`px-3 py-1 rounded-md transition ${heatmapMetric === 'hours' ? 'bg-brand-emerald text-brand-navy font-bold shadow-sm' : 'text-slate-600 dark:text-slate-400'}`}
                      >
                        Hours (h)
                      </button>
                      <button
                        onClick={() => setHeatmapMetric('percentage')}
                        className={`px-3 py-1 rounded-md transition ${heatmapMetric === 'percentage' ? 'bg-brand-emerald text-brand-navy font-bold shadow-sm' : 'text-slate-600 dark:text-slate-400'}`}
                      >
                        Allocation (%)
                      </button>
                    </div>

                    <div className="flex items-center gap-2 text-[11px] border-l border-slate-300 dark:border-slate-700 pl-3">
                      <span className="flex items-center gap-1.5"><span className="w-3 h-3 rounded bg-emerald-500/20 border border-emerald-500 text-emerald-600 text-[9px] flex items-center justify-center font-bold">ok</span> Balanced</span>
                      <span className="flex items-center gap-1.5"><span className="w-3 h-3 rounded bg-rose-500 text-white text-[9px] flex items-center justify-center font-bold">!</span> Over-allocated</span>
                    </div>
                  </div>
                </div>

                <div className="overflow-x-auto">
                  <table className="w-full border-collapse text-xs text-left">
                    <thead>
                      <tr className="border-b border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-900 text-[10px] font-bold uppercase text-slate-500">
                        <th className="px-4 py-3 min-w-[200px] sticky left-0 bg-slate-50 dark:bg-slate-900 border-r border-slate-200 dark:border-slate-800">RESOURCE &amp; CAPACITY</th>
                        <th className="px-3 py-3 w-28 text-center border-r border-slate-200 dark:border-slate-800">STATUS</th>
                        {timelineUnits.slice(0, 30).map(u => (
                          <th key={u.key} className="px-1 py-3 text-center border-r border-slate-200 dark:border-slate-800/60 min-w-[46px]">
                            <div>{u.label}</div>
                            <div className="text-[8px] opacity-60">{u.subLabel}</div>
                          </th>
                        ))}
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-200 dark:divide-slate-800">
                      {(data.resources || []).map(res => {
                        const load = resourceLoadingMap[res.name] || { totalOverAllocDays: 0, capacity: { dailyHours: 8, daysPerWeek: 5 }, days: {} };
                        const isOver = load.totalOverAllocDays > 0;
                        const maxDailyH = load.capacity.dailyHours;

                        return (
                          <tr key={res.id} className="hover:bg-slate-50 dark:hover:bg-slate-800/40">
                            <td className="px-4 py-3 sticky left-0 bg-white dark:bg-[#111827] border-r border-slate-200 dark:border-slate-800">
                              <div className="font-bold text-slate-900 dark:text-white flex items-center gap-1.5">
                                {res.isAgent && <span title="AI Autonomous Agent">🤖</span>}
                                {res.name}
                              </div>
                              <div className="text-[10px] text-brand-emerald font-mono">
                                Base: {maxDailyH}h/d • {res.daysPerWeek || 5}d/w ({maxDailyH * (res.daysPerWeek || 5)}h total)
                              </div>
                            </td>
                            <td className="px-3 py-3 text-center border-r border-slate-200 dark:border-slate-800">
                              {isOver ? (
                                <span className="px-2 py-0.5 rounded-full bg-rose-500/10 text-rose-500 font-bold text-[10px]">
                                  {load.totalOverAllocDays}d Over
                                </span>
                              ) : (
                                <span className="px-2 py-0.5 rounded-full bg-emerald-500/10 text-emerald-500 font-semibold text-[10px]">
                                  Balanced
                                </span>
                              )}
                            </td>
                            {timelineUnits.slice(0, 30).map(u => {
                              const dayData = load.days[u.iso];
                              const totalH = dayData ? dayData.totalHours : 0;
                              const allocPct = Math.round((totalH / maxDailyH) * 100);
                              const dayOver = totalH > maxDailyH;
                              const prjH = dayData ? dayData.projectHours : 0;
                              const opsH = dayData ? dayData.opsHours : 0;

                              const cellDisplayText = totalH === 0
                                ? '—'
                                : heatmapMetric === 'hours'
                                  ? `${totalH}h`
                                  : `${allocPct}%`;

                              return (
                                <td
                                  key={u.key}
                                  className={`px-1 py-2 text-center border-r border-slate-200 dark:border-slate-800/60 font-mono text-[10px] ${
                                    totalH === 0
                                      ? 'text-slate-400 opacity-40'
                                      : dayOver
                                        ? 'bg-rose-500 text-white font-bold'
                                        : 'bg-emerald-500/10 text-emerald-600 dark:text-emerald-400 font-semibold'
                                  }`}
                                  title={dayData ? `${res.name} on ${u.iso}:\nTotal Load: ${totalH}h / ${maxDailyH}h (${allocPct}%)\n• Project Demand: ${prjH}h\n• Operations Demand: ${opsH}h\n\nBreakdown:\n` + dayData.items.map(i => `[${i.type}] ${i.name} (${i.hours}h • ${i.alloc}%)`).join('\n') : 'Available'}
                                >
                                  {cellDisplayText}
                                </td>
                              );
                            })}
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>
              </div>
            </div>
          )}

          {/* Risk Register (RAID Module) */}
          {activeTab === 'risks' && (
            <div className="space-y-4">
              <form
                onSubmit={handleAddRisk}
                className="bg-white dark:bg-[#111827] border border-slate-200 dark:border-slate-800 rounded-2xl p-4 shadow-sm flex flex-wrap items-end gap-3 no-print"
              >
                <div className="w-20">
                  <label className="block text-[10px] font-bold uppercase text-slate-500 mb-1">Risk ID</label>
                  <input
                    type="text"
                    value={newRisk.code}
                    onChange={(e) => setNewRisk({ ...newRisk, code: e.target.value })}
                    className="w-full bg-slate-50 dark:bg-slate-900 border border-slate-300 dark:border-slate-700 rounded-lg px-2.5 py-1.5 text-xs font-mono"
                  />
                </div>
                <div className="flex-1 min-w-[200px]">
                  <label className="block text-[10px] font-bold uppercase text-slate-500 mb-1">Risk Description</label>
                  <input
                    type="text"
                    value={newRisk.title}
                    onChange={(e) => setNewRisk({ ...newRisk, title: e.target.value })}
                    placeholder="e.g. Schedule delay due to infrastructure dependency"
                    className="w-full bg-slate-50 dark:bg-slate-900 border border-slate-300 dark:border-slate-700 rounded-lg px-3 py-1.5 text-xs"
                  />
                </div>
                <div>
                  <label className="block text-[10px] font-bold uppercase text-slate-500 mb-1">Category</label>
                  <select
                    value={newRisk.category}
                    onChange={(e) => setNewRisk({ ...newRisk, category: e.target.value })}
                    className="bg-slate-50 dark:bg-slate-900 border border-slate-300 dark:border-slate-700 rounded-lg px-2.5 py-1.5 text-xs"
                  >
                    <option value="Technical">Technical</option>
                    <option value="Schedule">Schedule</option>
                    <option value="Cost / Financial">Cost / Financial</option>
                    <option value="Governance">Governance</option>
                  </select>
                </div>
                <div className="w-16">
                  <label className="block text-[10px] font-bold uppercase text-slate-500 mb-1">Prob (1-5)</label>
                  <input
                    type="number"
                    min="1"
                    max="5"
                    value={newRisk.probability}
                    onChange={(e) => setNewRisk({ ...newRisk, probability: Number(e.target.value) })}
                    className="w-full bg-slate-50 dark:bg-slate-900 border border-slate-300 dark:border-slate-700 rounded-lg px-2 py-1.5 text-xs text-center font-mono"
                  />
                </div>
                <div className="w-16">
                  <label className="block text-[10px] font-bold uppercase text-slate-500 mb-1">Impact (1-5)</label>
                  <input
                    type="number"
                    min="1"
                    max="5"
                    value={newRisk.impact}
                    onChange={(e) => setNewRisk({ ...newRisk, impact: Number(e.target.value) })}
                    className="w-full bg-slate-50 dark:bg-slate-900 border border-slate-300 dark:border-slate-700 rounded-lg px-2 py-1.5 text-xs text-center font-mono"
                  />
                </div>
                <div>
                  <label className="block text-[10px] font-bold uppercase text-slate-500 mb-1">Strategy</label>
                  <select
                    value={newRisk.strategy}
                    onChange={(e) => setNewRisk({ ...newRisk, strategy: e.target.value })}
                    className="bg-slate-50 dark:bg-slate-900 border border-slate-300 dark:border-slate-700 rounded-lg px-2.5 py-1.5 text-xs"
                  >
                    <option value="Mitigate">Mitigate</option>
                    <option value="Avoid">Avoid</option>
                    <option value="Transfer">Transfer</option>
                    <option value="Accept">Accept</option>
                  </select>
                </div>
                <button
                  type="submit"
                  className="bg-brand-emerald hover:bg-brand-emeraldHover text-brand-navy font-bold text-xs px-4 py-2 rounded-lg transition"
                >
                  + Add Risk
                </button>
              </form>

              <div className="bg-white dark:bg-[#111827] border border-slate-200 dark:border-slate-800 rounded-2xl overflow-hidden shadow-sm">
                <table className="w-full border-collapse text-left text-xs">
                  <thead>
                    <tr className="border-b border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-900 text-[10px] font-bold uppercase tracking-wider text-slate-500">
                      <th className="px-4 py-3">ID</th>
                      <th className="px-4 py-3">RISK TITLE</th>
                      <th className="px-3 py-3">CATEGORY</th>
                      <th className="px-2 py-3 text-center">P</th>
                      <th className="px-2 py-3 text-center">I</th>
                      <th className="px-3 py-3 text-center">SCORE</th>
                      <th className="px-3 py-3">STRATEGY</th>
                      <th className="px-3 py-3">OWNER</th>
                      <th className="px-3 py-3 text-center">STATUS</th>
                      <th className="px-3 py-3 text-center">DEL</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-200 dark:divide-slate-800">
                    {(data.risks || []).map((r) => {
                      const score = r.probability * r.impact;
                      const scoreColor = score >= 15 ? 'text-rose-500 font-bold' : score >= 8 ? 'text-amber-500 font-bold' : 'text-emerald-500';
                      return (
                        <tr key={r.id} className="hover:bg-slate-50 dark:hover:bg-slate-800/40">
                          <td className="px-4 py-3 font-mono font-bold text-brand-emerald">{r.code}</td>
                          <td className="px-4 py-3 font-medium text-slate-900 dark:text-white">{r.title}</td>
                          <td className="px-3 py-3 text-slate-500">{r.category}</td>
                          <td className="px-2 py-3 text-center font-mono">{r.probability}</td>
                          <td className="px-2 py-3 text-center font-mono">{r.impact}</td>
                          <td className={`px-3 py-3 text-center font-mono ${scoreColor}`}>{score}</td>
                          <td className="px-3 py-3 font-medium">{r.strategy}</td>
                          <td className="px-3 py-3 text-slate-500">{r.owner}</td>
                          <td className="px-3 py-3 text-center">
                            <span className={`px-2 py-0.5 rounded text-[10px] font-semibold ${r.status === 'Open' ? 'bg-rose-500/10 text-rose-500' : 'bg-emerald-500/10 text-emerald-500'}`}>
                              {r.status}
                            </span>
                          </td>
                          <td className="px-3 py-3 text-center">
                            <button onClick={() => deleteRisk(r.id)} className="text-slate-400 hover:text-rose-500 font-bold">✕</button>
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            </div>
          )}

          {/* Procurement Module */}
          {activeTab === 'procurement' && (
            <div className="space-y-4">
              <form
                onSubmit={handleAddPO}
                className="bg-white dark:bg-[#111827] border border-slate-200 dark:border-slate-800 rounded-2xl p-4 shadow-sm flex flex-wrap items-end gap-3 no-print"
              >
                <div>
                  <label className="block text-[10px] font-bold uppercase text-slate-500 mb-1">PO #</label>
                  <input
                    type="text"
                    value={newPO.poNumber}
                    onChange={(e) => setNewPO({ ...newPO, poNumber: e.target.value })}
                    className="bg-slate-50 dark:bg-slate-900 border border-slate-300 dark:border-slate-700 rounded-lg px-2.5 py-1.5 text-xs font-mono"
                  />
                </div>
                <div className="flex-1 min-w-[160px]">
                  <label className="block text-[10px] font-bold uppercase text-slate-500 mb-1">Vendor Name</label>
                  <input
                    type="text"
                    value={newPO.vendor}
                    onChange={(e) => setNewPO({ ...newPO, vendor: e.target.value })}
                    placeholder="e.g. Vendor Corp"
                    className="w-full bg-slate-50 dark:bg-slate-900 border border-slate-300 dark:border-slate-700 rounded-lg px-3 py-1.5 text-xs"
                  />
                </div>
                <div>
                  <label className="block text-[10px] font-bold uppercase text-slate-500 mb-1">Category</label>
                  <select
                    value={newPO.category}
                    onChange={(e) => setNewPO({ ...newPO, category: e.target.value })}
                    className="bg-slate-50 dark:bg-slate-900 border border-slate-300 dark:border-slate-700 rounded-lg px-2.5 py-1.5 text-xs"
                  >
                    <option value="Hardware / GPU">Hardware / GPU</option>
                    <option value="Software License">Software License</option>
                    <option value="Consulting / Professional Services">Consulting / SOW</option>
                    <option value="Cloud Infrastructure">Cloud Infrastructure</option>
                  </select>
                </div>
                <div className="w-20">
                  <label className="block text-[10px] font-bold uppercase text-slate-500 mb-1">Contract</label>
                  <select
                    value={newPO.contractType}
                    onChange={(e) => setNewPO({ ...newPO, contractType: e.target.value as ProcurementOrder['contractType'] })}
                    className="w-full bg-slate-50 dark:bg-slate-900 border border-slate-300 dark:border-slate-700 rounded-lg px-1.5 py-1.5 text-xs font-mono"
                  >
                    <option value="FFP">FFP</option>
                    <option value="T&M">T&amp;M</option>
                    <option value="CP">CP</option>
                  </select>
                </div>
                <div className="w-24">
                  <label className="block text-[10px] font-bold uppercase text-slate-500 mb-1">Committed ($)</label>
                  <input
                    type="number"
                    value={newPO.committed}
                    onChange={(e) => setNewPO({ ...newPO, committed: Number(e.target.value) })}
                    className="w-full bg-slate-50 dark:bg-slate-900 border border-slate-300 dark:border-slate-700 rounded-lg px-2 py-1.5 text-xs font-mono"
                  />
                </div>
                <button
                  type="submit"
                  className="bg-brand-emerald hover:bg-brand-emeraldHover text-brand-navy font-bold text-xs px-4 py-2 rounded-lg transition"
                >
                  + Create PO
                </button>
              </form>

              <div className="bg-white dark:bg-[#111827] border border-slate-200 dark:border-slate-800 rounded-2xl overflow-hidden shadow-sm">
                <table className="w-full border-collapse text-left text-xs">
                  <thead>
                    <tr className="border-b border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-900 text-[10px] font-bold uppercase tracking-wider text-slate-500">
                      <th className="px-4 py-3">PO NUMBER</th>
                      <th className="px-4 py-3">VENDOR</th>
                      <th className="px-3 py-3">CATEGORY</th>
                      <th className="px-3 py-3">TYPE</th>
                      <th className="px-3 py-3 text-right">COMMITTED</th>
                      <th className="px-3 py-3 text-right">ACTUAL SPEND</th>
                      <th className="px-3 py-3 text-right">VARIANCE</th>
                      <th className="px-4 py-3 text-center">STATUS</th>
                      <th className="px-3 py-3 text-center">DEL</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-200 dark:divide-slate-800">
                    {data.procurements.map((po) => {
                      const variance = po.committed - (po.actual || 0);
                      return (
                        <tr key={po.id} className="hover:bg-slate-50 dark:hover:bg-slate-800/40">
                          <td className="px-4 py-3 font-mono font-medium text-brand-emerald">{po.poNumber}</td>
                          <td className="px-4 py-3 font-semibold text-slate-900 dark:text-white">{po.vendor}</td>
                          <td className="px-3 py-3 text-slate-600 dark:text-slate-300">{po.category}</td>
                          <td className="px-3 py-3 font-mono text-[11px]">{po.contractType}</td>
                          <td className="px-3 py-3 text-right font-mono">${po.committed.toLocaleString()}</td>
                          <td className="px-3 py-3 text-right font-mono">${(po.actual || 0).toLocaleString()}</td>
                          <td className={`px-3 py-3 text-right font-mono font-medium ${variance >= 0 ? 'text-emerald-500' : 'text-rose-500'}`}>
                            ${variance.toLocaleString()}
                          </td>
                          <td className="px-4 py-3 text-center">
                            <select
                              value={po.status}
                              onChange={(e) => updatePOStatus(po.id, e.target.value as ProcurementOrder['status'])}
                              className="bg-slate-100 dark:bg-slate-900 border border-slate-300 dark:border-slate-700 rounded-md px-2 py-1 text-[11px] font-medium"
                            >
                              <option value="Draft">Draft</option>
                              <option value="Sourced">Sourced</option>
                              <option value="In Review">In Review</option>
                              <option value="Awarded">Awarded</option>
                              <option value="Closed">Closed</option>
                            </select>
                          </td>
                          <td className="px-3 py-3 text-center">
                            <button onClick={() => deletePO(po.id)} className="text-slate-400 hover:text-rose-500 font-bold">✕</button>
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            </div>
          )}

          {/* Tasks Kanban Board */}
          {activeTab === 'tasks' && (
            <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
              {(['To Do', 'In Progress', 'Done'] as const).map((col) => (
                <div key={col} className="bg-white dark:bg-[#111827] border border-slate-200 dark:border-slate-800 rounded-2xl p-4 space-y-3 shadow-sm">
                  <div className="flex items-center justify-between border-b border-slate-200 dark:border-slate-800 pb-2.5">
                    <span className="font-bold text-xs uppercase tracking-wider text-slate-700 dark:text-slate-300">{col}</span>
                    <span className="text-[10px] px-2 py-0.5 rounded-full bg-slate-100 dark:bg-slate-800 font-mono">
                      {cpmSchedule.tasks.filter(t => t.status === col).length}
                    </span>
                  </div>
                  {cpmSchedule.tasks.filter((t) => t.status === col).map((t) => (
                    <div key={t.id} className="p-3.5 rounded-xl bg-slate-50 dark:bg-slate-900 border border-slate-200 dark:border-slate-800 space-y-1.5 shadow-sm">
                      <div className="flex justify-between items-center text-[11px] font-mono text-brand-emerald">
                        <span>{t.wbs} {t.itemType === 'Milestone' && '◆'}{t.itemType === 'Summary' && '📂'}</span>
                        <span className="text-slate-400">{t.duration}{t.durationMode === 'calendar' ? 'cd' : 'wd'} • {t.allocation}% effort</span>
                      </div>
                      <div className="text-xs font-semibold text-slate-900 dark:text-white">{t.name}</div>
                      <div className="text-[10px] text-slate-500">Resource: {t.resource}</div>
                    </div>
                  ))}
                </div>
              ))}
            </div>
          )}
        </main>
      </div>

      {/* FLOATING RIGHT-CLICK / ROW-INSERT CONTEXT MENU */}
      {rowContextMenu && (
        <div
          onMouseDown={(e) => e.stopPropagation()}
          style={{ left: `${rowContextMenu.x}px`, top: `${rowContextMenu.y}px` }}
          className="fixed z-50 w-56 bg-white dark:bg-[#111827] border border-slate-200 dark:border-slate-700 rounded-2xl shadow-2xl py-1.5 text-xs"
        >
          <div className="px-3.5 py-1.5 border-b border-slate-200 dark:border-slate-800 text-[10px] font-mono text-slate-400 truncate">
            WBS {rowContextMenu.wbs}: {rowContextMenu.name || 'Untitled'}
          </div>
          <button
            type="button"
            onClick={() => handleInsertTaskRelative(rowContextMenu.taskId, 'above')}
            className="w-full text-left px-3.5 py-2 hover:bg-emerald-500/10 text-slate-800 dark:text-slate-200 hover:text-brand-emerald font-medium flex items-center gap-2"
          >
            <span>⬆️</span>
            <span>Insert Task Above</span>
          </button>
          <button
            type="button"
            onClick={() => handleInsertTaskRelative(rowContextMenu.taskId, 'below')}
            className="w-full text-left px-3.5 py-2 hover:bg-emerald-500/10 text-slate-800 dark:text-slate-200 hover:text-brand-emerald font-medium flex items-center gap-2"
          >
            <span>⬇️</span>
            <span>Insert Task Below (Splice FS)</span>
          </button>
          <button
            type="button"
            onClick={() => handleInsertTaskRelative(rowContextMenu.taskId, 'subtask')}
            className="w-full text-left px-3.5 py-2 hover:bg-emerald-500/10 text-slate-800 dark:text-slate-200 hover:text-brand-emerald font-medium flex items-center gap-2"
          >
            <span>↳</span>
            <span>Insert Subtask ({rowContextMenu.wbs}.x)</span>
          </button>
          <div className="border-t border-slate-200 dark:border-slate-800 my-1" />
          <button
            type="button"
            onClick={() => handleResequenceProjectWbs(rowContextMenu.projectId)}
            className="w-full text-left px-3.5 py-2 hover:bg-slate-100 dark:hover:bg-slate-800 text-slate-600 dark:text-slate-300 font-medium flex items-center gap-2"
          >
            <span>🔢</span>
            <span>Re-sequence Project WBS</span>
          </button>
        </div>
      )}

      {/* SMART PROGRAM-SCOPED & SEARCHABLE PREDECESSOR LINKING MODAL */}
      {multiDepModalTask && (() => {
        const candidateProjects = data.projects.filter(prj =>
          depModalProgramFilter === 'ALL' || prj.programId === depModalProgramFilter
        );
        const searchLower = depModalSearch.trim().toLowerCase();
        const activeLinkedList = multiDepModalTask.predecessors || [];

        return (
          <div className="fixed inset-0 bg-black/60 backdrop-blur-sm flex items-center justify-center z-50 p-4">
            <div className="bg-white dark:bg-[#111827] border border-slate-200 dark:border-slate-800 rounded-3xl p-6 w-full max-w-xl space-y-4 shadow-2xl">
              <div className="flex items-center justify-between border-b border-slate-200 dark:border-slate-800 pb-3">
                <div>
                  <h3 className="font-bold text-base text-slate-900 dark:text-white">
                    Link Predecessors to {multiDepModalTask.wbs} {multiDepModalTask.name}
                  </h3>
                  <p className="text-xs text-slate-500 mt-0.5">
                    Filtered by Program to prevent clutter • Switch Program dropdown for cross-program links
                  </p>
                </div>
                <button type="button" onClick={() => setMultiDepModalTask(null)} className="text-slate-400 hover:text-white">✕</button>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                <div>
                  <label className="block text-[10px] font-bold uppercase tracking-wider text-slate-400 mb-1">Program Scope</label>
                  <select
                    value={depModalProgramFilter}
                    onChange={(e) => setDepModalProgramFilter(e.target.value)}
                    className="w-full bg-slate-50 dark:bg-slate-900 border border-slate-300 dark:border-slate-700 rounded-xl px-3 py-2 text-xs font-semibold text-slate-900 dark:text-white"
                  >
                    <option value="ALL">All Programs ({data.programs.length})</option>
                    {data.programs.map(pgm => (
                      <option key={pgm.id} value={pgm.id}>{pgm.code}: {pgm.name}</option>
                    ))}
                  </select>
                </div>
                <div>
                  <label className="block text-[10px] font-bold uppercase tracking-wider text-slate-400 mb-1">Filter by WBS or Title</label>
                  <input
                    type="text"
                    value={depModalSearch}
                    onChange={(e) => setDepModalSearch(e.target.value)}
                    placeholder="e.g. 3.4, Kickoff, Policy..."
                    className="w-full bg-slate-50 dark:bg-slate-900 border border-slate-300 dark:border-slate-700 rounded-xl px-3 py-2 text-xs text-slate-900 dark:text-white"
                  />
                </div>
              </div>

              {activeLinkedList.length > 0 && (
                <div className="p-2.5 rounded-xl bg-emerald-500/10 border border-emerald-500/20 space-y-1.5">
                  <div className="text-[10px] font-bold uppercase tracking-wider text-brand-emerald">
                    Currently Linked ({activeLinkedList.length})
                  </div>
                  <div className="flex flex-wrap gap-1.5">
                    {activeLinkedList.map((pRef, idx) => {
                      const linkedObj = cpmSchedule.rawMap[pRef.id] || data.tasks.find(x => x.id === pRef.id);
                      return (
                        <span key={idx} className="inline-flex items-center gap-1.5 px-2 py-1 rounded-lg bg-white dark:bg-slate-900 border border-emerald-500/30 text-[11px] font-mono">
                          <span className="font-bold text-brand-emerald">{linkedObj ? `${linkedObj.wbs} ${linkedObj.name}` : pRef.id}</span>
                          <span className="text-slate-400">({pRef.type})</span>
                          <button
                            onClick={() => {
                              removePredecessor(multiDepModalTask.id, pRef.id);
                              setMultiDepModalTask(prev => prev ? { ...prev, predecessors: prev.predecessors.filter(p => p.id !== pRef.id) } : null);
                            }}
                            className="text-rose-500 hover:text-rose-400 font-bold ml-1"
                          >
                            ×
                          </button>
                        </span>
                      );
                    })}
                  </div>
                </div>
              )}

              <div className="space-y-3 max-h-72 overflow-y-auto pr-1">
                {candidateProjects.map(prj => {
                  const prjTasks = data.tasks.filter(t => {
                    if (t.id === multiDepModalTask.id) return false;
                    if (t.projectId !== prj.id && t.projectId !== prj.code) return false;
                    if (!searchLower) return true;
                    return `${t.wbs} ${t.name}`.toLowerCase().includes(searchLower);
                  });
                  if (prjTasks.length === 0) return null;
                  const pgm = data.programs.find(pg => pg.id === prj.programId);

                  return (
                    <div key={prj.id} className="space-y-1.5">
                      <div className="text-[10px] font-bold uppercase tracking-wider text-brand-emerald flex items-center gap-1.5">
                        {pgm && <span className="px-1.5 py-0.2 rounded bg-slate-200 dark:bg-slate-800 text-slate-500">{pgm.code}</span>}
                        <span>{prj.code}: {prj.name}</span>
                      </div>
                      {prjTasks.map(other => {
                        const isLinked = activeLinkedList.some(p => p.id === other.id);
                        const currentRef = activeLinkedList.find(p => p.id === other.id);
                        return (
                          <div key={other.id} className="flex items-center justify-between p-2.5 rounded-xl bg-slate-50 dark:bg-slate-900 border border-slate-200 dark:border-slate-800 text-xs">
                            <span className="font-medium truncate mr-2">
                              <span className="font-mono font-bold text-slate-500 mr-1.5">{other.wbs}</span>
                              {other.name}
                            </span>
                            {isLinked && currentRef ? (
                              <div className="flex items-center gap-1.5 shrink-0">
                                <span className="font-mono text-brand-emerald font-bold">{currentRef.type}</span>
                                <button
                                  onClick={() => {
                                    removePredecessor(multiDepModalTask.id, other.id);
                                    setMultiDepModalTask(prev => prev ? { ...prev, predecessors: prev.predecessors.filter(p => p.id !== other.id) } : null);
                                  }}
                                  className="px-2 py-1 rounded bg-rose-500/10 text-rose-500 text-[10px] font-bold"
                                >
                                  Unlink
                                </button>
                              </div>
                            ) : (
                              <div className="flex items-center gap-1 shrink-0">
                                {(['FS', 'SS', 'FF', 'SF'] as DependencyType[]).map(type => (
                                  <button
                                    key={type}
                                    onClick={() => {
                                      addPredecessor(multiDepModalTask.id, other.id, type, 0);
                                      setMultiDepModalTask(prev => prev ? {
                                        ...prev,
                                        predecessors: [...(prev.predecessors || []), { id: other.id, type, lag: 0 }]
                                      } : null);
                                    }}
                                    className="px-2 py-1 rounded bg-brand-emerald/10 text-brand-emerald hover:bg-brand-emerald hover:text-brand-navy font-bold text-[10px] transition"
                                  >
                                    + {type}
                                  </button>
                                ))}
                              </div>
                            )}
                          </div>
                        );
                      })}
                    </div>
                  );
                })}
              </div>

              <button
                type="button"
                onClick={() => setMultiDepModalTask(null)}
                className="w-full py-2.5 rounded-xl bg-brand-emerald hover:bg-brand-emeraldHover text-brand-navy font-bold text-xs"
              >
                Done
              </button>
            </div>
          </div>
        );
      })()}

      {/* CUSTOM RECURRENCE MODAL */}
      {recurrenceModal && (
        <div className="fixed inset-0 bg-black/60 backdrop-blur-sm flex items-center justify-center z-50 p-4">
          <div className="bg-white dark:bg-[#111827] border border-slate-200 dark:border-slate-800 rounded-3xl p-6 w-full max-w-md space-y-5 shadow-2xl">
            <div className="flex items-center justify-between border-b border-slate-200 dark:border-slate-800 pb-3">
              <div>
                <h3 className="font-bold text-base text-slate-900 dark:text-white">Custom recurrence</h3>
                <p className="text-xs text-slate-500 truncate">{recurrenceModal.opName}</p>
              </div>
              <button type="button" onClick={() => setRecurrenceModal(null)} className="text-slate-400 hover:text-white">✕</button>
            </div>

            <div className="flex items-center justify-between gap-3 text-xs">
              <span className="font-semibold text-slate-700 dark:text-slate-300">Starts on</span>
              <input
                type="date"
                value={recurrenceModal.rule.startDate || cpmSchedule.anchorDate || TODAY_ISO}
                onChange={(e) => setRecurrenceModal({
                  ...recurrenceModal,
                  rule: { ...recurrenceModal.rule, startDate: e.target.value }
                })}
                className="bg-slate-100 dark:bg-slate-900 border border-slate-300 dark:border-slate-700 rounded-xl px-3 py-1.5 text-xs text-slate-900 dark:text-white"
              />
            </div>

            <div className="flex items-center justify-between gap-3 text-xs">
              <span className="font-semibold text-slate-700 dark:text-slate-300">Repeat every</span>
              <div className="flex items-center gap-2">
                <input
                  type="number"
                  min="1"
                  max="52"
                  value={recurrenceModal.rule.interval}
                  onChange={(e) => setRecurrenceModal({
                    ...recurrenceModal,
                    rule: { ...recurrenceModal.rule, interval: Math.max(1, Number(e.target.value) || 1) }
                  })}
                  className="w-16 bg-slate-100 dark:bg-slate-900 border border-slate-300 dark:border-slate-700 rounded-xl px-2.5 py-1.5 text-center font-mono text-xs text-slate-900 dark:text-white"
                />
                <select
                  value={recurrenceModal.rule.unit}
                  onChange={(e) => setRecurrenceModal({
                    ...recurrenceModal,
                    rule: { ...recurrenceModal.rule, unit: e.target.value as RecurrenceRule['unit'] }
                  })}
                  className="bg-slate-100 dark:bg-slate-900 border border-slate-300 dark:border-slate-700 rounded-xl px-3 py-1.5 text-xs text-slate-900 dark:text-white font-medium"
                >
                  <option value="day">{recurrenceModal.rule.interval > 1 ? 'days' : 'day'}</option>
                  <option value="week">{recurrenceModal.rule.interval > 1 ? 'weeks' : 'week'}</option>
                  <option value="month">{recurrenceModal.rule.interval > 1 ? 'months' : 'month'}</option>
                </select>
              </div>
            </div>

            <div className="flex items-center justify-between gap-3 text-xs">
              <span className="font-semibold text-slate-700 dark:text-slate-300">Runs per scheduled day</span>
              <select
                value={recurrenceModal.rule.runsPerDay}
                onChange={(e) => setRecurrenceModal({
                  ...recurrenceModal,
                  rule: { ...recurrenceModal.rule, runsPerDay: Number(e.target.value) }
                })}
                className="bg-slate-100 dark:bg-slate-900 border border-slate-300 dark:border-slate-700 rounded-xl px-3 py-1.5 text-xs text-slate-900 dark:text-white font-medium"
              >
                <option value="1">1x per day</option>
                <option value="2">2x per day (AM &amp; PM)</option>
                <option value="3">3x per day</option>
                <option value="4">4x per day</option>
              </select>
            </div>

            {(recurrenceModal.rule.unit === 'week' || recurrenceModal.rule.unit === 'day') && (
              <div className="space-y-2">
                <div className="flex items-center justify-between">
                  <span className="text-xs font-semibold text-slate-700 dark:text-slate-300">Repeat on</span>
                  <div className="flex gap-1.5 text-[10px]">
                    <button
                      type="button"
                      onClick={() => setRecurrenceModal({
                        ...recurrenceModal,
                        rule: { ...recurrenceModal.rule, unit: 'week', daysOfWeek: [1, 3, 5] }
                      })}
                      className="text-brand-emerald hover:underline font-semibold"
                    >
                      M/W/F
                    </button>
                    <span className="text-slate-500">•</span>
                    <button
                      type="button"
                      onClick={() => setRecurrenceModal({
                        ...recurrenceModal,
                        rule: { ...recurrenceModal.rule, unit: 'week', daysOfWeek: [1, 2, 3, 4, 5] }
                      })}
                      className="text-brand-emerald hover:underline font-semibold"
                    >
                      Weekdays
                    </button>
                    <span className="text-slate-500">•</span>
                    <button
                      type="button"
                      onClick={() => setRecurrenceModal({
                        ...recurrenceModal,
                        rule: { ...recurrenceModal.rule, unit: 'week', daysOfWeek: [0, 1, 2, 3, 4, 5, 6] }
                      })}
                      className="text-brand-emerald hover:underline font-semibold"
                    >
                      All 7
                    </button>
                  </div>
                </div>

                <div className="grid grid-cols-7 gap-1.5 pt-1">
                  {DAY_LABELS.map((d) => {
                    const activeDays = recurrenceModal.rule.unit === 'day'
                      ? [0, 1, 2, 3, 4, 5, 6]
                      : recurrenceModal.rule.daysOfWeek;
                    const isSelected = activeDays.includes(d.idx);
                    return (
                      <button
                        key={d.idx}
                        type="button"
                        onClick={() => {
                          let next: number[];
                          if (isSelected) {
                            next = activeDays.length > 1 ? activeDays.filter(x => x !== d.idx) : activeDays;
                          } else {
                            next = [...activeDays, d.idx].sort((a, b) => a - b);
                          }
                          setRecurrenceModal({
                            ...recurrenceModal,
                            rule: { ...recurrenceModal.rule, unit: 'week', daysOfWeek: next }
                          });
                        }}
                        className={`py-2 rounded-xl text-[11px] font-bold transition flex flex-col items-center justify-center ${
                          isSelected
                            ? 'bg-brand-emerald text-brand-navy shadow-md shadow-emerald-500/20'
                            : 'bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-400 hover:bg-slate-200 dark:hover:bg-slate-700'
                        }`}
                      >
                        <span>{d.name}</span>
                      </button>
                    );
                  })}
                </div>
              </div>
            )}

            <div className="space-y-2.5 pt-1 border-t border-slate-200 dark:border-slate-800">
              <div className="text-xs font-semibold text-slate-700 dark:text-slate-300">Ends</div>

              <label className="flex items-center gap-3 text-xs cursor-pointer">
                <input
                  type="radio"
                  name="recEndType"
                  checked={recurrenceModal.rule.endType === 'never'}
                  onChange={() => setRecurrenceModal({
                    ...recurrenceModal,
                    rule: { ...recurrenceModal.rule, endType: 'never' }
                  })}
                  className="accent-brand-emerald w-4 h-4"
                />
                <span className="text-slate-800 dark:text-slate-200">Never</span>
              </label>

              <label className="flex items-center justify-between gap-3 text-xs cursor-pointer">
                <div className="flex items-center gap-3">
                  <input
                    type="radio"
                    name="recEndType"
                    checked={recurrenceModal.rule.endType === 'on'}
                    onChange={() => setRecurrenceModal({
                      ...recurrenceModal,
                      rule: {
                        ...recurrenceModal.rule,
                        endType: 'on',
                        endDate: recurrenceModal.rule.endDate || addDaysISO(TODAY_ISO, 90)
                      }
                    })}
                    className="accent-brand-emerald w-4 h-4"
                  />
                  <span className="text-slate-800 dark:text-slate-200">On</span>
                </div>
                <input
                  type="date"
                  disabled={recurrenceModal.rule.endType !== 'on'}
                  value={recurrenceModal.rule.endDate || addDaysISO(TODAY_ISO, 90)}
                  onChange={(e) => setRecurrenceModal({
                    ...recurrenceModal,
                    rule: { ...recurrenceModal.rule, endType: 'on', endDate: e.target.value }
                  })}
                  className="bg-slate-100 dark:bg-slate-900 border border-slate-300 dark:border-slate-700 rounded-xl px-3 py-1.5 text-xs text-slate-900 dark:text-white disabled:opacity-40"
                />
              </label>

              <label className="flex items-center justify-between gap-3 text-xs cursor-pointer">
                <div className="flex items-center gap-3">
                  <input
                    type="radio"
                    name="recEndType"
                    checked={recurrenceModal.rule.endType === 'after'}
                    onChange={() => setRecurrenceModal({
                      ...recurrenceModal,
                      rule: { ...recurrenceModal.rule, endType: 'after' }
                    })}
                    className="accent-brand-emerald w-4 h-4"
                  />
                  <span className="text-slate-800 dark:text-slate-200">After</span>
                </div>
                <div className="flex items-center gap-2">
                  <input
                    type="number"
                    min="1"
                    max="365"
                    disabled={recurrenceModal.rule.endType !== 'after'}
                    value={recurrenceModal.rule.occurrences}
                    onChange={(e) => setRecurrenceModal({
                      ...recurrenceModal,
                      rule: { ...recurrenceModal.rule, endType: 'after', occurrences: Math.max(1, Number(e.target.value) || 1) }
                    })}
                    className="w-16 bg-slate-100 dark:bg-slate-900 border border-slate-300 dark:border-slate-700 rounded-xl px-2 py-1.5 text-center font-mono text-xs text-slate-900 dark:text-white disabled:opacity-40"
                  />
                  <span className="text-slate-500">occurrences</span>
                </div>
              </label>
            </div>

            <div className="p-2.5 rounded-xl bg-emerald-500/10 border border-emerald-500/20 text-[11px] text-brand-emerald font-medium">
              Summary: {formatRecurrenceLabel({ active: true, cadence: 'custom', recurrence: recurrenceModal.rule })}
            </div>

            <div className="flex justify-end gap-2 pt-1">
              <button
                type="button"
                onClick={() => setRecurrenceModal(null)}
                className="px-4 py-2 rounded-xl bg-slate-200 dark:bg-slate-800 text-xs font-semibold text-slate-700 dark:text-slate-300"
              >
                Cancel
              </button>
              <button
                type="button"
                onClick={() => {
                  if (recurrenceModal.target === 'new') {
                    setNewOpCadence('custom');
                    setNewOpRecurrence(recurrenceModal.rule);
                  } else {
                    applyOperationRecurrence(recurrenceModal.target, recurrenceModal.rule);
                  }
                  setRecurrenceModal(null);
                }}
                className="px-5 py-2 rounded-xl bg-brand-emerald hover:bg-brand-emeraldHover text-brand-navy font-bold text-xs shadow-sm"
              >
                Done
              </button>
            </div>
          </div>
        </div>
      )}

      {/* EDIT WORKERS FOR RECURRING OPERATION MODAL */}
      {editingOpWorkers && (
        <div className="fixed inset-0 bg-black/60 backdrop-blur-sm flex items-center justify-center z-50 p-4">
          <div className="bg-white dark:bg-[#111827] border border-slate-200 dark:border-slate-800 rounded-3xl p-6 w-full max-w-lg space-y-4 shadow-2xl">
            <div className="flex items-center justify-between">
              <div>
                <h3 className="font-bold text-base text-slate-900 dark:text-white">
                  Edit Assigned Workers for Cadence
                </h3>
                <p className="text-xs text-slate-500 truncate">{editingOpWorkers.name}</p>
              </div>
              <button type="button" onClick={() => setEditingOpWorkers(null)} className="text-slate-400 hover:text-white">✕</button>
            </div>

            <div className="space-y-2.5 max-h-64 overflow-y-auto pr-1">
              {(editingOpWorkers.assignments || []).map((asgn, idx) => {
                const cap = getResourceCapacity(asgn.name);
                const currentH = asgn.dailyHours !== undefined
                  ? Number(asgn.dailyHours)
                  : Math.round(cap.dailyHours * (Number(asgn.allocation || 25) / 100) * 10) / 10;

                return (
                  <div key={idx} className="flex items-center gap-2 p-2.5 rounded-xl bg-slate-50 dark:bg-slate-900 border border-slate-200 dark:border-slate-800">
                    <div className="flex-1 min-w-[130px]">
                      <select
                        value={asgn.name}
                        onChange={(e) => {
                          const newName = e.target.value;
                          const newCap = getResourceCapacity(newName);
                          const updated = [...editingOpWorkers.assignments];
                          const alloc = Number(updated[idx].allocation || 25);
                          updated[idx].name = newName;
                          updated[idx].dailyHours = Math.round(newCap.dailyHours * (alloc / 100) * 10) / 10;
                          setEditingOpWorkers({ ...editingOpWorkers, assignments: updated });
                        }}
                        className="w-full bg-white dark:bg-slate-800 border border-slate-300 dark:border-slate-700 rounded-lg px-2 py-1 text-xs text-slate-900 dark:text-white"
                      >
                        {(data.resources || []).map(r => (
                          <option key={r.id} value={r.name}>{r.isAgent ? '🤖 ' : ''}{r.name} (Base: {r.dailyHours || 8}h/d)</option>
                        ))}
                      </select>
                    </div>

                    <div className="w-24">
                      <label className="block text-[8px] uppercase tracking-wider text-slate-400 font-bold">Hours/Day</label>
                      <input
                        type="number"
                        step="0.5"
                        min="0"
                        value={currentH}
                        onChange={(e) => {
                          const h = parseFloat(e.target.value) || 0;
                          const updated = [...editingOpWorkers.assignments];
                          updated[idx].dailyHours = h;
                          updated[idx].allocation = Math.round((h / cap.dailyHours) * 100);
                          setEditingOpWorkers({ ...editingOpWorkers, assignments: updated });
                        }}
                        className="w-full bg-white dark:bg-slate-800 border border-slate-300 dark:border-slate-700 rounded px-1.5 py-0.5 text-xs font-mono text-center text-slate-900 dark:text-white"
                      />
                    </div>

                    <div className="w-20">
                      <label className="block text-[8px] uppercase tracking-wider text-slate-400 font-bold">Alloc %</label>
                      <input
                        type="number"
                        min="5"
                        max="100"
                        step="5"
                        value={asgn.allocation}
                        onChange={(e) => {
                          const a = parseFloat(e.target.value) || 0;
                          const updated = [...editingOpWorkers.assignments];
                          updated[idx].allocation = a;
                          updated[idx].dailyHours = Math.round(cap.dailyHours * (a / 100) * 10) / 10;
                          setEditingOpWorkers({ ...editingOpWorkers, assignments: updated });
                        }}
                        className="w-full bg-white dark:bg-slate-800 border border-slate-300 dark:border-slate-700 rounded px-1.5 py-0.5 text-xs font-mono text-center text-slate-900 dark:text-white"
                      />
                    </div>

                    <button
                      onClick={() => {
                        const updated = editingOpWorkers.assignments.filter((_, i) => i !== idx);
                        setEditingOpWorkers({ ...editingOpWorkers, assignments: updated });
                      }}
                      className="text-slate-400 hover:text-rose-500 font-bold px-1 mt-3"
                    >
                      ✕
                    </button>
                  </div>
                );
              })}
            </div>

            <button
              type="button"
              onClick={() => {
                const existing = editingOpWorkers.assignments || [];
                const available = (data.resources || []).find(r => !existing.some(e => e.name === r.name)) || data.resources[0];
                const cap = getResourceCapacity(available ? available.name : 'Lead');
                setEditingOpWorkers({
                  ...editingOpWorkers,
                  assignments: [...existing, {
                    name: available ? available.name : 'Team Member',
                    allocation: 25,
                    dailyHours: Math.round(cap.dailyHours * 0.25 * 10) / 10
                  }]
                });
              }}
              className="w-full py-1.5 rounded-xl border border-dashed border-slate-300 dark:border-slate-700 text-slate-600 dark:text-slate-300 hover:text-brand-emerald text-xs font-semibold"
            >
              + Add Another Worker / AI Agent
            </button>

            <div className="flex gap-2 pt-2">
              <button
                type="button"
                onClick={() => {
                  updateOperationAssignments(editingOpWorkers.id, editingOpWorkers.assignments);
                  setEditingOpWorkers(null);
                }}
                className="flex-1 py-2 rounded-xl bg-brand-emerald hover:bg-brand-emeraldHover text-brand-navy font-bold text-xs"
              >
                Save Operational Workers
              </button>
              <button
                type="button"
                onClick={() => setEditingOpWorkers(null)}
                className="px-4 py-2 rounded-xl bg-slate-200 dark:bg-slate-800 text-xs font-semibold"
              >
                Cancel
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Task Scope & Description Modal */}
      {descModalTask && (
        <div className="fixed inset-0 bg-black/60 backdrop-blur-sm flex items-center justify-center z-50 p-4">
          <div className="bg-white dark:bg-[#111827] border border-slate-200 dark:border-slate-800 rounded-3xl p-6 w-full max-w-lg space-y-4 shadow-2xl">
            <div className="flex items-center justify-between border-b border-slate-200 dark:border-slate-800 pb-3">
              <div>
                <h3 className="font-bold text-base text-slate-900 dark:text-white">
                  Task Scope &amp; AI Agent Instructions
                </h3>
                <p className="text-xs text-slate-500">{descModalTask.wbs} {descModalTask.name}</p>
              </div>
              <button type="button" onClick={() => setDescModalTask(null)} className="text-slate-400 hover:text-white">✕</button>
            </div>

            <div>
              <label className="block text-[10px] font-bold uppercase text-slate-400 mb-1">
                Scope Description / Acceptance Criteria / Agent Prompt
              </label>
              <textarea
                rows={6}
                value={descModalTask.description || ''}
                onChange={(e) => setDescModalTask({ ...descModalTask, description: e.target.value })}
                placeholder="Document deliverable scope, technical requirements, acceptance criteria, or automated instructions for assigned AI agents..."
                className="w-full bg-slate-50 dark:bg-slate-900 border border-slate-300 dark:border-slate-700 rounded-xl p-3 text-xs text-slate-900 dark:text-white focus:outline-none focus:border-brand-emerald"
              />
            </div>

            <div className="flex gap-2 pt-2">
              <button
                type="button"
                onClick={() => {
                  updateTaskField(descModalTask.id, 'description', descModalTask.description);
                  setDescModalTask(null);
                }}
                className="flex-1 py-2 rounded-xl bg-brand-emerald hover:bg-brand-emeraldHover text-brand-navy font-bold text-xs"
              >
                Save Scope Details
              </button>
              <button
                type="button"
                onClick={() => setDescModalTask(null)}
                className="px-4 py-2 rounded-xl bg-slate-200 dark:bg-slate-800 text-xs font-semibold"
              >
                Cancel
              </button>
            </div>
          </div>
        </div>
      )}

      {/* DUAL-INPUT RESOURCE ASSIGNMENT MODAL */}
      {assignModalTask && (
        <div className="fixed inset-0 bg-black/60 backdrop-blur-sm flex items-center justify-center z-50 p-4">
          <div className="bg-white dark:bg-[#111827] border border-slate-200 dark:border-slate-800 rounded-3xl p-6 w-full max-w-lg space-y-4 shadow-2xl">
            <div className="flex items-center justify-between">
              <div>
                <h3 className="font-bold text-base text-slate-900 dark:text-white">
                  Assign Resources &amp; Work Hours to {assignModalTask.wbs}
                </h3>
                <p className="text-xs text-slate-500 truncate">{assignModalTask.name}</p>
              </div>
              <button type="button" onClick={() => setAssignModalTask(null)} className="text-slate-400 hover:text-white">✕</button>
            </div>

            <div className="space-y-2.5 max-h-64 overflow-y-auto pr-1">
              {(assignModalTask.assignments || []).map((asgn, idx) => {
                const cap = getResourceCapacity(asgn.name);
                const currentH = asgn.dailyHours !== undefined
                  ? Number(asgn.dailyHours)
                  : Math.round(cap.dailyHours * (Number(asgn.allocation || 100) / 100) * 10) / 10;

                return (
                  <div key={idx} className="flex items-center gap-2 p-2.5 rounded-xl bg-slate-50 dark:bg-slate-900 border border-slate-200 dark:border-slate-800">
                    <div className="flex-1 min-w-[130px]">
                      <select
                        value={asgn.name}
                        onChange={(e) => {
                          const newName = e.target.value;
                          const newCap = getResourceCapacity(newName);
                          const updated = [...assignModalTask.assignments];
                          const alloc = Number(updated[idx].allocation || 100);
                          updated[idx].name = newName;
                          updated[idx].dailyHours = Math.round(newCap.dailyHours * (alloc / 100) * 10) / 10;
                          setAssignModalTask({ ...assignModalTask, assignments: updated });
                        }}
                        className="w-full bg-white dark:bg-slate-800 border border-slate-300 dark:border-slate-700 rounded-lg px-2 py-1 text-xs text-slate-900 dark:text-white"
                      >
                        {(data.resources || []).map(r => (
                          <option key={r.id} value={r.name}>{r.isAgent ? '🤖 ' : ''}{r.name} (Base: {r.dailyHours || 8}h/d)</option>
                        ))}
                      </select>
                    </div>

                    <div className="w-24">
                      <label className="block text-[8px] uppercase tracking-wider text-slate-400 font-bold">Hours/Day</label>
                      <input
                        type="number"
                        step="0.5"
                        min="0"
                        max={cap.dailyHours * 2}
                        value={currentH}
                        onChange={(e) => {
                          const h = parseFloat(e.target.value) || 0;
                          const updated = [...assignModalTask.assignments];
                          updated[idx].dailyHours = h;
                          updated[idx].allocation = Math.min(200, Math.round((h / cap.dailyHours) * 100));
                          setAssignModalTask({ ...assignModalTask, assignments: updated });
                        }}
                        className="w-full bg-white dark:bg-slate-800 border border-slate-300 dark:border-slate-700 rounded px-1.5 py-0.5 text-xs font-mono text-center text-slate-900 dark:text-white"
                      />
                    </div>

                    <div className="w-20">
                      <label className="block text-[8px] uppercase tracking-wider text-slate-400 font-bold">Alloc %</label>
                      <input
                        type="number"
                        min="5"
                        max="200"
                        step="5"
                        value={asgn.allocation}
                        onChange={(e) => {
                          const a = parseFloat(e.target.value) || 0;
                          const updated = [...assignModalTask.assignments];
                          updated[idx].allocation = a;
                          updated[idx].dailyHours = Math.round(cap.dailyHours * (a / 100) * 10) / 10;
                          setAssignModalTask({ ...assignModalTask, assignments: updated });
                        }}
                        className="w-full bg-white dark:bg-slate-800 border border-slate-300 dark:border-slate-700 rounded px-1.5 py-0.5 text-xs font-mono text-center text-slate-900 dark:text-white"
                      />
                    </div>

                    <button
                      onClick={() => {
                        const updated = assignModalTask.assignments.filter((_, i) => i !== idx);
                        setAssignModalTask({ ...assignModalTask, assignments: updated });
                      }}
                      className="text-slate-400 hover:text-rose-500 font-bold px-1 mt-3"
                    >
                      ✕
                    </button>
                  </div>
                );
              })}
            </div>

            <button
              type="button"
              onClick={() => {
                const existing = assignModalTask.assignments || [];
                const available = (data.resources || []).find(r => !existing.some(e => e.name === r.name)) || data.resources[0];
                const cap = getResourceCapacity(available ? available.name : 'Lead');
                setAssignModalTask({
                  ...assignModalTask,
                  assignments: [...existing, {
                    name: available ? available.name : 'Team Member',
                    allocation: 50,
                    dailyHours: Math.round(cap.dailyHours * 0.5 * 10) / 10
                  }]
                });
              }}
              className="w-full py-1.5 rounded-xl border border-dashed border-slate-300 dark:border-slate-700 text-slate-600 dark:text-slate-300 hover:text-brand-emerald text-xs font-semibold"
            >
              + Add Another Resource / AI Agent
            </button>

            <div className="flex gap-2 pt-2">
              <button
                type="button"
                onClick={() => {
                  updateTaskAssignments(assignModalTask.id, assignModalTask.assignments);
                  setAssignModalTask(null);
                }}
                className="flex-1 py-2 rounded-xl bg-brand-emerald hover:bg-brand-emeraldHover text-brand-navy font-bold text-xs"
              >
                Save Assignments
              </button>
              <button
                type="button"
                onClick={() => setAssignModalTask(null)}
                className="px-4 py-2 rounded-xl bg-slate-200 dark:bg-slate-800 text-xs font-semibold"
              >
                Cancel
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Manage Modal */}
      {showManageModal && (
        <div className="fixed inset-0 bg-black/60 backdrop-blur-sm flex items-center justify-center z-50 p-4">
          <div className="bg-white dark:bg-[#111827] border border-slate-200 dark:border-slate-800 rounded-3xl p-6 w-full max-w-xl space-y-4 shadow-2xl">
            <div className="flex items-center justify-between">
              <h3 className="font-bold text-base text-slate-900 dark:text-white">
                Portfolio, Access &amp; Resource Capacity Manager
              </h3>
              <button type="button" onClick={() => setShowManageModal(false)} className="text-slate-400 hover:text-white">✕</button>
            </div>

            <div className="grid grid-cols-3 gap-2 p-1 bg-slate-100 dark:bg-slate-800/80 rounded-2xl text-xs font-bold">
              <button
                type="button"
                onClick={() => {
                  setManageAction('create');
                  setEditCode(manageType === 'program' ? `PGM-0${data.programs.length + 1}` : `PRJ-0${data.projects.length + 1}`);
                  setEditName('');
                }}
                className={`py-1.5 rounded-xl transition ${manageAction === 'create' ? 'bg-brand-emerald text-brand-navy shadow-sm' : 'text-slate-500'}`}
              >
                + Create / Invite
              </button>
              <button
                type="button"
                onClick={() => {
                  setManageAction('edit');
                  if (manageType === 'project') loadProjectForEdit(selectedEditProjectId || data.projects[0]?.id);
                  else if (manageType === 'program') loadProgramForEdit(selectedEditProgramId || data.programs[0]?.id);
                  else if (manageType === 'resource') loadResourceForEdit(selectedEditResourceId || data.resources[0]?.id);
                }}
                className={`py-1.5 rounded-xl transition ${manageAction === 'edit' ? 'bg-white dark:bg-slate-700 text-slate-900 dark:text-white shadow-sm' : 'text-slate-500'}`}
              >
                ✏️ Edit Active
              </button>
              <button
                type="button"
                onClick={() => setManageAction('list')}
                className={`py-1.5 rounded-xl transition ${manageAction === 'list' ? 'bg-white dark:bg-slate-700 text-slate-900 dark:text-white shadow-sm' : 'text-slate-500'}`}
              >
                📋 View All &amp; Access
              </button>
            </div>

            {manageAction !== 'list' && (
              <div className="flex gap-2">
                <button
                  type="button"
                  onClick={() => {
                    setManageType('project');
                    if (manageAction === 'edit') loadProjectForEdit(selectedEditProjectId || data.projects[0]?.id);
                    else setEditCode(`PRJ-0${data.projects.length + 1}`);
                  }}
                  className={`flex-1 py-1.5 rounded-xl text-xs font-bold transition ${manageType === 'project' ? 'bg-slate-200 dark:bg-slate-700 text-slate-900 dark:text-white' : 'text-slate-400'}`}
                >
                  Project
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setManageType('program');
                    if (manageAction === 'edit') loadProgramForEdit(selectedEditProgramId || data.programs[0]?.id);
                    else setEditCode(`PGM-0${data.programs.length + 1}`);
                  }}
                  className={`flex-1 py-1.5 rounded-xl text-xs font-bold transition ${manageType === 'program' ? 'bg-slate-200 dark:bg-slate-700 text-slate-900 dark:text-white' : 'text-slate-400'}`}
                >
                  Program
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setManageType('resource');
                    if (manageAction === 'edit' && data.resources.length > 0) loadResourceForEdit(selectedEditResourceId || data.resources[0].id);
                  }}
                  className={`flex-1 py-1.5 rounded-xl text-xs font-bold transition ${manageType === 'resource' ? 'bg-slate-200 dark:bg-slate-700 text-slate-900 dark:text-white' : 'text-slate-400'}`}
                >
                  Resource / AI Agent
                </button>
                <button
                  type="button"
                  onClick={() => setManageType('team')}
                  className={`flex-1 py-1.5 rounded-xl text-xs font-bold transition ${manageType === 'team' ? 'bg-slate-200 dark:bg-slate-700 text-slate-900 dark:text-white' : 'text-slate-400'}`}
                >
                  {manageAction === 'edit' ? 'Team Access' : '✉️ Team Invite'}
                </button>
              </div>
            )}

            {manageAction !== 'list' ? (
              <form onSubmit={handleProgramProjectSubmit} className="space-y-3 pt-1">
                {manageAction === 'edit' && manageType === 'project' && (
                  <div>
                    <label className="block text-[10px] font-bold uppercase text-brand-emerald mb-1">Select Project to Edit</label>
                    <select
                      value={selectedEditProjectId}
                      onChange={(e) => loadProjectForEdit(e.target.value)}
                      className="w-full bg-slate-50 dark:bg-slate-900 border border-slate-300 dark:border-slate-700 rounded-xl px-3 py-2 text-xs font-semibold text-slate-900 dark:text-white"
                    >
                      {data.projects.map(p => (
                        <option key={p.id} value={p.id}>{p.code}: {p.name}</option>
                      ))}
                    </select>
                  </div>
                )}

                {manageAction === 'edit' && manageType === 'program' && (
                  <div>
                    <label className="block text-[10px] font-bold uppercase text-brand-emerald mb-1">Select Program to Edit</label>
                    <select
                      value={selectedEditProgramId}
                      onChange={(e) => loadProgramForEdit(e.target.value)}
                      className="w-full bg-slate-50 dark:bg-slate-900 border border-slate-300 dark:border-slate-700 rounded-xl px-3 py-2 text-xs font-semibold text-slate-900 dark:text-white"
                    >
                      {data.programs.map(p => (
                        <option key={p.id} value={p.id}>{p.code}: {p.name}</option>
                      ))}
                    </select>
                  </div>
                )}

                {manageAction === 'edit' && manageType === 'resource' && (
                  <div>
                    <label className="block text-[10px] font-bold uppercase text-brand-emerald mb-1">Select Resource / AI Agent to Edit</label>
                    <select
                      value={selectedEditResourceId}
                      onChange={(e) => loadResourceForEdit(e.target.value)}
                      className="w-full bg-slate-50 dark:bg-slate-900 border border-slate-300 dark:border-slate-700 rounded-xl px-3 py-2 text-xs font-semibold text-slate-900 dark:text-white"
                    >
                      {data.resources.map(r => (
                        <option key={r.id} value={r.id}>{r.isAgent ? '🤖 ' : ''}{r.name} ({r.role}) — {r.dailyHours || 8}h/d, {r.daysPerWeek || 5}d/w</option>
                      ))}
                    </select>
                  </div>
                )}

                {manageType === 'team' && manageAction === 'edit' ? (
                  <div className="space-y-3">
                    <label className="block text-[10px] font-bold uppercase text-brand-emerald">
                      Workspace Team Members &amp; Role Permissions
                    </label>
                    <div className="space-y-1.5 max-h-56 overflow-y-auto">
                      {(data.teamMembers || []).map(member => (
                        <div key={member.id} className="flex items-center justify-between p-2.5 bg-slate-50 dark:bg-slate-900 rounded-xl border border-slate-200 dark:border-slate-800 text-xs">
                          <div>
                            <div className="font-bold text-slate-900 dark:text-white">{member.email}</div>
                            <div className="text-[10px] text-slate-500">Joined: {member.addedAt}</div>
                          </div>
                          <div className="flex items-center gap-2">
                            <select
                              value={member.permission}
                              onChange={(e) => updateTeamPermission(member.id, e.target.value as 'Read-Write' | 'Read-Only')}
                              className="bg-slate-200 dark:bg-slate-800 border border-slate-300 dark:border-slate-700 rounded px-2 py-0.5 text-[10px] font-semibold"
                            >
                              <option value="Read-Write">Read-Write</option>
                              <option value="Read-Only">Read-Only</option>
                            </select>
                            <button type="button" onClick={() => deleteTeamMember(member.id)} className="text-slate-400 hover:text-rose-500 font-bold px-1.5">✕</button>
                          </div>
                        </div>
                      ))}
                    </div>
                  </div>
                ) : manageType === 'team' && manageAction === 'create' ? (
                  <div className="space-y-3">
                    <div>
                      <label className="block text-[10px] font-bold uppercase text-slate-400 mb-1">Team Member Email Address</label>
                      <input
                        type="email"
                        required
                        value={newMemberEmail}
                        onChange={(e) => setNewMemberEmail(e.target.value)}
                        placeholder="colleague@company.com"
                        className="w-full bg-slate-50 dark:bg-slate-900 border border-slate-300 dark:border-slate-700 rounded-xl px-3 py-2 text-xs"
                      />
                    </div>
                    <div>
                      <label className="block text-[10px] font-bold uppercase text-slate-400 mb-1">Access Role &amp; Permission</label>
                      <select
                        value={newMemberRole}
                        onChange={(e) => setNewMemberRole(e.target.value)}
                        className="w-full bg-slate-50 dark:bg-slate-900 border border-slate-300 dark:border-slate-700 rounded-xl px-3 py-2 text-xs"
                      >
                        <option value="Editor">Editor (Read-Write Access)</option>
                        <option value="Viewer">Viewer (Read-Only Access)</option>
                      </select>
                    </div>
                  </div>
                ) : manageType === 'resource' ? (
                  <div className="space-y-3">
                    <div>
                      <label className="block text-[10px] font-bold uppercase text-slate-400 mb-1">Resource / Agent Name</label>
                      <input
                        type="text"
                        value={newResourceName}
                        onChange={(e) => setNewResourceName(e.target.value)}
                        placeholder="e.g. Mustafa Nisar, Gemini, Lovable"
                        className="w-full bg-slate-50 dark:bg-slate-900 border border-slate-300 dark:border-slate-700 rounded-xl px-3 py-2 text-xs"
                      />
                    </div>
                    <div>
                      <label className="block text-[10px] font-bold uppercase text-slate-400 mb-1">Role Title</label>
                      <input
                        type="text"
                        value={newResourceRole}
                        onChange={(e) => setNewResourceRole(e.target.value)}
                        placeholder="e.g. Lead Architect or Autonomous Automation Agent"
                        className="w-full bg-slate-50 dark:bg-slate-900 border border-slate-300 dark:border-slate-700 rounded-xl px-3 py-2 text-xs"
                      />
                    </div>

                    <div className="grid grid-cols-2 gap-3 p-3 bg-slate-50 dark:bg-slate-900 rounded-xl border border-slate-200 dark:border-slate-800">
                      <div>
                        <label className="block text-[10px] font-bold uppercase text-brand-emerald mb-1">Daily Work Hours</label>
                        <input
                          type="number"
                          min="1"
                          max="24"
                          value={newResourceHours}
                          onChange={(e) => setNewResourceHours(Number(e.target.value))}
                          className="w-full bg-white dark:bg-slate-800 border border-slate-300 dark:border-slate-700 rounded-lg px-2 py-1.5 text-xs font-mono"
                        />
                      </div>
                      <div>
                        <label className="block text-[10px] font-bold uppercase text-brand-emerald mb-1">Days Per Week</label>
                        <select
                          value={newResourceDaysWeek}
                          onChange={(e) => setNewResourceDaysWeek(Number(e.target.value))}
                          className="w-full bg-white dark:bg-slate-800 border border-slate-300 dark:border-slate-700 rounded-lg px-2 py-1.5 text-xs font-mono"
                        >
                          <option value="5">5 Days (Mon - Fri)</option>
                          <option value="6">6 Days (Mon - Sat)</option>
                          <option value="7">7 Days (Mon - Sun / Full Week)</option>
                        </select>
                      </div>
                    </div>

                    <div className="flex items-center gap-2 pt-1">
                      <input
                        type="checkbox"
                        id="isAgentCheck"
                        checked={newResourceIsAgent}
                        onChange={(e) => setNewResourceIsAgent(e.target.checked)}
                        className="accent-brand-emerald"
                      />
                      <label htmlFor="isAgentCheck" className="text-xs text-slate-300 font-medium">
                        Register as an <strong>Autonomous AI Agent</strong>
                      </label>
                    </div>
                  </div>
                ) : (
                  <>
                    {manageType === 'project' && manageAction === 'create' && (
                      <div>
                        <label className="block text-[10px] font-bold uppercase text-slate-400 mb-1">Parent Program</label>
                        <select
                          value={editParentPgmId || data.programs[0]?.id}
                          onChange={(e) => setEditParentPgmId(e.target.value)}
                          className="w-full bg-slate-50 dark:bg-slate-900 border border-slate-300 dark:border-slate-700 rounded-xl px-3 py-2 text-xs"
                        >
                          {data.programs.map(pgm => (
                            <option key={pgm.id} value={pgm.id}>{pgm.code}: {pgm.name}</option>
                          ))}
                        </select>
                      </div>
                    )}

                    <div>
                      <label className="block text-[10px] font-bold uppercase text-slate-400 mb-1">Code</label>
                      <input
                        type="text"
                        value={editCode}
                        onChange={(e) => setEditCode(e.target.value)}
                        className="w-full bg-slate-50 dark:bg-slate-900 border border-slate-300 dark:border-slate-700 rounded-xl px-3 py-2 text-xs font-mono"
                      />
                    </div>

                    <div>
                      <label className="block text-[10px] font-bold uppercase text-slate-400 mb-1">Name / Title</label>
                      <input
                        type="text"
                        value={editName}
                        onChange={(e) => setEditName(e.target.value)}
                        className="w-full bg-slate-50 dark:bg-slate-900 border border-slate-300 dark:border-slate-700 rounded-xl px-3 py-2 text-xs"
                      />
                    </div>

                    {manageType === 'program' ? (
                      <div className="grid grid-cols-2 gap-3">
                        <div>
                          <label className="block text-[10px] font-bold uppercase text-slate-400 mb-1">Manager</label>
                          <input
                            type="text"
                            value={editManager}
                            onChange={(e) => setEditManager(e.target.value)}
                            className="w-full bg-slate-50 dark:bg-slate-900 border border-slate-300 dark:border-slate-700 rounded-xl px-3 py-2 text-xs"
                          />
                        </div>
                        <div>
                          <label className="block text-[10px] font-bold uppercase text-slate-400 mb-1">Budget ($)</label>
                          <input
                            type="number"
                            value={editBudget}
                            onChange={(e) => setEditBudget(Number(e.target.value))}
                            className="w-full bg-slate-50 dark:bg-slate-900 border border-slate-300 dark:border-slate-700 rounded-xl px-3 py-2 text-xs font-mono"
                          />
                        </div>
                      </div>
                    ) : (
                      <div>
                        <label className="block text-[10px] font-bold uppercase text-slate-400 mb-1">Methodology</label>
                        <input
                          type="text"
                          value={editMethodology}
                          onChange={(e) => setEditMethodology(e.target.value)}
                          placeholder="Hybrid Agile, Critical Path, Waterfall"
                          className="w-full bg-slate-50 dark:bg-slate-900 border border-slate-300 dark:border-slate-700 rounded-xl px-3 py-2 text-xs"
                        />
                      </div>
                    )}
                  </>
                )}

                <div className="flex gap-2 pt-2">
                  <button type="submit" className="flex-1 py-2.5 rounded-xl bg-brand-emerald hover:bg-brand-emeraldHover text-brand-navy font-bold text-xs transition">
                    {manageAction === 'create' ? (manageType === 'team' ? 'Send Invitation Email' : `Add ${manageType}`) : 'Save Changes'}
                  </button>
                  <button type="button" onClick={() => setShowManageModal(false)} className="px-4 py-2.5 rounded-xl bg-slate-200 dark:bg-slate-800 text-xs font-semibold">
                    Cancel
                  </button>
                </div>
              </form>
            ) : (
              <div className="space-y-4 max-h-[60vh] overflow-y-auto pr-1">
                <div>
                  <h4 className="text-xs font-bold uppercase tracking-wider text-slate-400 mb-2">Projects</h4>
                  <div className="space-y-1.5">
                    {data.projects.map(prj => (
                      <div key={prj.id} className="flex items-center justify-between p-2.5 bg-slate-50 dark:bg-slate-900 rounded-xl border border-slate-200 dark:border-slate-800 text-xs">
                        <div>
                          <span className="font-mono font-bold text-indigo-400">{prj.code}: </span>
                          <span className="font-semibold">{prj.name}</span>
                        </div>
                        <div className="flex items-center gap-2">
                          <button
                            onClick={() => {
                              setManageAction('edit');
                              setManageType('project');
                              loadProjectForEdit(prj.id);
                            }}
                            className="text-brand-emerald font-semibold hover:underline"
                          >
                            Edit
                          </button>
                          <button onClick={() => deleteProject(prj.id)} className="text-slate-400 hover:text-rose-500 font-bold px-2 py-1">✕</button>
                        </div>
                      </div>
                    ))}
                  </div>
                </div>

                <div>
                  <h4 className="text-xs font-bold uppercase tracking-wider text-slate-400 mb-2">Programs</h4>
                  <div className="space-y-1.5">
                    {data.programs.map(pgm => (
                      <div key={pgm.id} className="flex items-center justify-between p-2.5 bg-slate-50 dark:bg-slate-900 rounded-xl border border-slate-200 dark:border-slate-800 text-xs">
                        <div>
                          <span className="font-mono font-bold text-brand-emerald">{pgm.code}: </span>
                          <span className="font-semibold">{pgm.name}</span>
                        </div>
                        <div className="flex items-center gap-2">
                          <button
                            onClick={() => {
                              setManageAction('edit');
                              setManageType('program');
                              loadProgramForEdit(pgm.id);
                            }}
                            className="text-brand-emerald font-semibold hover:underline"
                          >
                            Edit
                          </button>
                          <button onClick={() => deleteProgram(pgm.id)} className="text-slate-400 hover:text-rose-500 font-bold px-2 py-1">✕</button>
                        </div>
                      </div>
                    ))}
                  </div>
                </div>

                <div>
                  <h4 className="text-xs font-bold uppercase tracking-wider text-slate-400 mb-2">Team Resources &amp; AI Agents</h4>
                  <div className="space-y-1.5">
                    {(data.resources || []).map(res => (
                      <div key={res.id} className="flex items-center justify-between p-2.5 bg-slate-50 dark:bg-slate-900 rounded-xl border border-slate-200 dark:border-slate-800 text-xs">
                        <div>
                          <span className="font-bold text-slate-900 dark:text-white">{res.isAgent ? '🤖 ' : ''}{res.name}</span>
                          <span className="text-[10px] text-slate-500 ml-2">({res.role}) • {res.dailyHours || 8}h/d, {res.daysPerWeek || 5}d/w</span>
                        </div>
                        <div className="flex items-center gap-2">
                          <button
                            onClick={() => {
                              setManageAction('edit');
                              setManageType('resource');
                              loadResourceForEdit(res.id);
                            }}
                            className="text-brand-emerald font-semibold hover:underline"
                          >
                            Edit
                          </button>
                          <button onClick={() => deleteResource(res.id)} className="text-slate-400 hover:text-rose-500 font-bold px-2 py-1">✕</button>
                        </div>
                      </div>
                    ))}
                  </div>
                </div>
              </div>
            )}
          </div>
        </div>
      )}

      {/* Executive Report Export Modal */}
      {showReportModal && (
        <div className="fixed inset-0 bg-black/60 backdrop-blur-sm flex items-center justify-center z-50 p-4">
          <div className="bg-white dark:bg-[#111827] border border-slate-200 dark:border-slate-800 rounded-3xl p-6 w-full max-w-3xl space-y-4 shadow-2xl max-h-[90vh] flex flex-col">
            <div className="flex items-center justify-between border-b border-slate-200 dark:border-slate-800 pb-3">
              <h3 className="font-bold text-base text-slate-900 dark:text-white">Executive PPM Status Report</h3>
              <div className="flex gap-2">
                <button
                  onClick={copyReportToClipboard}
                  className="bg-brand-emerald hover:bg-brand-emeraldHover text-brand-navy font-bold text-xs px-3 py-1.5 rounded-lg transition"
                >
                  📋 Copy for Google Docs
                </button>
                <button
                  onClick={() => window.print()}
                  className="bg-slate-200 dark:bg-slate-800 hover:bg-slate-300 text-xs font-semibold px-3 py-1.5 rounded-lg transition"
                >
                  🖨️ Print / PDF
                </button>
                <button onClick={() => setShowReportModal(false)} className="text-slate-400 hover:text-white px-2">✕</button>
              </div>
            </div>

            <div id="executive-report-content" className="flex-1 overflow-y-auto p-4 bg-slate-50 dark:bg-slate-900/50 rounded-2xl border border-slate-200 dark:border-slate-800 text-xs space-y-4 text-slate-800 dark:text-slate-200">
              <div className="border-b border-slate-300 dark:border-slate-700 pb-3">
                <h2 className="text-base font-bold text-brand-emerald">Apex PPM — Executive Project &amp; Program Report</h2>
                <p className="text-[11px] text-slate-500">Date: {new Date().toLocaleDateString('en-US', { dateStyle: 'full' })}</p>
              </div>

              <div className="grid grid-cols-4 gap-3">
                <div className="p-3 bg-white dark:bg-slate-800 rounded-xl border border-slate-200 dark:border-slate-700">
                  <div className="text-[10px] text-slate-400 font-bold uppercase">Total Deliverables</div>
                  <div className="text-lg font-bold">{cpmSchedule.tasks.length}</div>
                </div>
                <div className="p-3 bg-white dark:bg-slate-800 rounded-xl border border-slate-200 dark:border-slate-700">
                  <div className="text-[10px] text-slate-400 font-bold uppercase">Completed</div>
                  <div className="text-lg font-bold text-brand-emerald">{taskStatusCounts.completed} / {taskStatusCounts.total}</div>
                </div>
                <div className="p-3 bg-white dark:bg-slate-800 rounded-xl border border-slate-200 dark:border-slate-700">
                  <div className="text-[10px] text-slate-400 font-bold uppercase">Critical Path Count</div>
                  <div className="text-lg font-bold text-rose-500">{cpmSchedule.criticalCount}</div>
                </div>
                <div className="p-3 bg-white dark:bg-slate-800 rounded-xl border border-slate-200 dark:border-slate-700">
                  <div className="text-[10px] text-slate-400 font-bold uppercase">Open Risks</div>
                  <div className="text-lg font-bold text-amber-500">{(data.risks || []).filter(r => r.status === 'Open').length}</div>
                </div>
              </div>

              <h3 className="font-bold text-xs uppercase tracking-wider text-slate-700 dark:text-slate-300 pt-2">Schedule Deliverables &amp; Milestones</h3>
              <table className="w-full border-collapse text-left border border-slate-300 dark:border-slate-700">
                <thead>
                  <tr className="bg-slate-200 dark:bg-slate-800 text-[10px]">
                    <th className="p-2 border border-slate-300 dark:border-slate-700">WBS</th>
                    <th className="p-2 border border-slate-300 dark:border-slate-700">Status</th>
                    <th className="p-2 border border-slate-300 dark:border-slate-700">Deliverable Name</th>
                    <th className="p-2 border border-slate-300 dark:border-slate-700">Start Date</th>
                    <th className="p-2 border border-slate-300 dark:border-slate-700">End Date</th>
                    <th className="p-2 border border-slate-300 dark:border-slate-700">Dur</th>
                    <th className="p-2 border border-slate-300 dark:border-slate-700">Float</th>
                    <th className="p-2 border border-slate-300 dark:border-slate-700">Resources &amp; Hours</th>
                  </tr>
                </thead>
                <tbody>
                  {cpmSchedule.tasks.map(t => (
                    <tr key={t.id} className={t.isCritical ? 'font-bold text-rose-500' : ''}>
                      <td className="p-2 border border-slate-300 dark:border-slate-700 font-mono">{t.wbs}</td>
                      <td className="p-2 border border-slate-300 dark:border-slate-700">{t.done ? 'Done' : t.itemType || 'Task'}</td>
                      <td className="p-2 border border-slate-300 dark:border-slate-700">{t.name}</td>
                      <td className="p-2 border border-slate-300 dark:border-slate-700">{t.esDate}</td>
                      <td className="p-2 border border-slate-300 dark:border-slate-700">{t.efDate}</td>
                      <td className="p-2 border border-slate-300 dark:border-slate-700">{t.duration}{t.durationMode === 'calendar' ? 'cd' : 'wd'}</td>
                      <td className="p-2 border border-slate-300 dark:border-slate-700">{t.float}d</td>
                      <td className="p-2 border border-slate-300 dark:border-slate-700">
                        {(t.assignments || []).map(a => `${a.name} (${a.dailyHours || 8}h • ${a.allocation}%)`).join(', ') || t.resource}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
