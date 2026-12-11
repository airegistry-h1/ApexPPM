export type DependencyType = 'FS' | 'SS' | 'FF' | 'SF';
export type TaskItemType = 'Task' | 'Summary' | 'Milestone';
export type DurationMode = 'working' | 'calendar';
export type HolidayRegion = 'BOTH' | 'CA_AB' | 'US' | 'NONE';
export type TaskFilterMode = 'active' | 'all' | 'completed';
export type GanttScale = 'day' | 'week' | 'month' | 'quarter';

export interface PredecessorRef {
  id: string;
  type: DependencyType;
  lag: number;
}

export interface ResourceAssignment {
  name: string;
  allocation: number;
  dailyHours?: number;
}

export interface ResourceProfile {
  id: string;
  name: string;
  role: string;
  dailyHours: number;
  daysPerWeek: number;
  isAgent: boolean;
}

export interface Program {
  id: string;
  code: string;
  name: string;
  manager: string;
  budget: number;
}

export interface Project {
  id: string;
  programId: string;
  code: string;
  name: string;
  methodology: string;
  baselineStart: string;
}

export interface TaskItem {
  id: string;
  projectId: string;
  itemType: TaskItemType;
  wbs: string;
  name: string;
  description: string;
  startDate: string;
  endDate: string;
  duration: number;
  durationMode: DurationMode;
  predecessors: PredecessorRef[];
  assignments: ResourceAssignment[];
  resource: string;
  allocation: number;
  status: 'To Do' | 'In Progress' | 'Done';
  done: boolean;
  pv?: number;
  ac?: number;
}

export interface ComputedTask extends TaskItem {
  esDate: string;
  efDate: string;
  es: number;
  ef: number;
  ls: number;
  lf: number;
  calendarSpan: number;
  float: number;
  isCritical: boolean;
}

export interface RecurrenceRule {
  interval: number;
  unit: 'day' | 'week' | 'month';
  daysOfWeek: number[];
  runsPerDay: number;
  startDate: string;
  endType: 'never' | 'on' | 'after';
  endDate: string;
  occurrences: number;
}

export interface OperationalCadence {
  id: string;
  name: string;
  cadence: string;
  recurrence: RecurrenceRule;
  active: boolean;
  assignments: ResourceAssignment[];
}

export interface RiskItem {
  id: string;
  code: string;
  title: string;
  category: string;
  probability: number;
  impact: number;
  score: number;
  strategy: string;
  owner: string;
  status: 'Open' | 'Mitigated' | 'Closed';
}

export interface ProcurementOrder {
  id: string;
  poNumber: string;
  vendor: string;
  category: string;
  contractType: 'FFP' | 'T&M' | 'CP';
  committed: number;
  actual: number;
  status: 'Draft' | 'Sourced' | 'In Review' | 'Awarded' | 'Closed';
  terms: string;
  deliveryDate: string;
}

export interface TeamMember {
  id: string;
  email: string;
  role: string;
  permission: 'Read-Write' | 'Read-Only';
  addedAt: string;
}

export interface WorkspaceState {
  programs: Program[];
  projects: Project[];
  teamMembers: TeamMember[];
  resources: ResourceProfile[];
  tasks: TaskItem[];
  operations: OperationalCadence[];
  risks: RiskItem[];
  procurements: ProcurementOrder[];
}
