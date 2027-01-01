/** 星枢（OrbitHub）领域模型与持久化常量。 */

export const DB_NAME = "orbithub-db";
export const SCHEMA_VERSION = 1;

export type DeviceStatus = "in_use" | "fault" | "rebooting" | "maintenance";

export const DEVICE_STATUSES: readonly DeviceStatus[] = [
  "in_use",
  "fault",
  "rebooting",
  "maintenance",
];

export const DEVICE_STATUS_LABELS: Record<DeviceStatus, string> = {
  in_use: "在用",
  fault: "故障",
  rebooting: "重启",
  maintenance: "维护",
};

export type DeviceTaskStatus = "planned" | "running" | "completed" | "cancelled";

export const DEVICE_TASK_STATUS_LABELS: Record<DeviceTaskStatus, string> = {
  planned: "计划",
  running: "执行中",
  completed: "完成",
  cancelled: "取消",
};

export type OverpassSource = "manual" | "import";

export interface EntityBase {
  id: string;
  createdAt: number;
  updatedAt: number;
}

/** 卫星 */
export interface Satellite extends EntityBase {
  name: string;
  code: string;
  orbitType: string;
  notes: string;
}

/** 地面站 */
export interface GroundStation extends EntityBase {
  name: string;
  code: string;
  latitude: number;
  longitude: number;
  altitude: number;
  timezone: string;
  notes: string;
}

/** 站内设备 */
export interface Device extends EntityBase {
  stationId: string;
  name: string;
  code: string;
  deviceType: string;
  status: DeviceStatus;
  notes: string;
}

/** 卫星过顶关系：某卫星与某地面站在一段连续时间内的可见关系 */
export interface Overpass extends EntityBase {
  satelliteId: string;
  stationId: string;
  startTime: number;
  endTime: number;
  source: OverpassSource;
  notes: string;
}

/** 设备任务：在过顶窗口内把一台或多台同站设备关联到卫星 */
export interface DeviceTask extends EntityBase {
  satelliteId: string;
  stationId: string;
  overpassId: string;
  deviceIds: string[];
  status: DeviceTaskStatus;
  startAt: number;
  endAt: number;
  templateId?: string;
  notes: string;
}

/** 常用设备组合模板，用于批量任务时快速勾选 */
export interface DeviceTemplate extends EntityBase {
  name: string;
  stationId: string | null;
  description: string;
  deviceIds: string[];
  useCount: number;
}

export type ActivityAction = "create" | "update" | "delete" | "status" | "cleanup" | "seed";

/** 关键操作日志，支持按时间与模块清理 */
export interface ActivityLog extends EntityBase {
  action: ActivityAction;
  entityType: StoreName;
  entityId: string | null;
  summary: string;
}

export interface SettingRecord {
  key: string;
  value: string;
  updatedAt: number;
}

export type StoreName =
  | "satellites"
  | "stations"
  | "devices"
  | "overpasses"
  | "tasks"
  | "templates"
  | "activityLogs"
  | "settings";

export const STORE_NAMES: readonly StoreName[] = [
  "satellites",
  "stations",
  "devices",
  "overpasses",
  "tasks",
  "templates",
  "activityLogs",
  "settings",
];

export const STORE_LABELS: Record<StoreName, string> = {
  satellites: "卫星",
  stations: "地面站",
  devices: "设备",
  overpasses: "过顶记录",
  tasks: "设备任务",
  templates: "设备模板",
  activityLogs: "操作日志",
  settings: "应用设置",
};

export interface StoreStat {
  store: StoreName;
  label: string;
  count: number;
}

/** 种子数据集合，供初始化与恢复演示数据使用 */
export interface SeedData {
  satellites: Satellite[];
  stations: GroundStation[];
  devices: Device[];
  overpasses: Overpass[];
  tasks: DeviceTask[];
  templates: DeviceTemplate[];
  activityLogs: ActivityLog[];
  settings: SettingRecord[];
}

export type RouteId =
  | "overview"
  | "satellites"
  | "stations"
  | "devices"
  | "overpasses"
  | "tasks"
  | "templates"
  | "data";

export interface NavItem {
  id: RouteId;
  label: string;
  icon: string;
  description: string;
}

export const NAV_ITEMS: readonly NavItem[] = [
  { id: "overview", label: "总览", icon: "◎", description: "全局状态与关键数据摘要" },
  { id: "satellites", label: "卫星", icon: "✦", description: "卫星主数据维护（M1）" },
  { id: "stations", label: "地面站", icon: "▣", description: "地面站主数据维护（M1）" },
  { id: "devices", label: "设备", icon: "▤", description: "站内设备与状态（M1）" },
  { id: "overpasses", label: "过顶", icon: "◷", description: "卫星与地面站过顶关系（M2）" },
  { id: "tasks", label: "任务", icon: "➤", description: "设备任务与批量关联（M3）" },
  { id: "templates", label: "模板", icon: "❖", description: "常用设备组合模板（M3）" },
  { id: "data", label: "数据管理", icon: "◫", description: "本地数据概览、维护与清理（M4）" },
];

export const DEFAULT_ROUTE: RouteId = "overview";
