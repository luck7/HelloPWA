import type {
  ActivityLog,
  Device,
  DeviceTask,
  DeviceTemplate,
  GroundStation,
  Overpass,
  Satellite,
  SeedData,
  SettingRecord,
} from "./models";
import { SCHEMA_VERSION } from "./models";

const MINUTE = 60_000;
const HOUR = 60 * MINUTE;

function base(now: number): number {
  return Math.floor(now / HOUR) * HOUR;
}

/** 生成一组自洽的演示数据，所有关联关系满足路线图中的业务规则。 */
export function createSeedData(now: number = Date.now()): SeedData {
  const t0 = base(now);
  const createdAt = t0 - 7 * 24 * HOUR;
  const updatedAt = createdAt;

  const satellites: Satellite[] = [
    {
      id: "sat-tl1",
      name: "天链一号",
      code: "TL-01",
      orbitType: "地球同步轨道",
      notes: "演示卫星，用于中继测控",
      createdAt,
      updatedAt,
    },
    {
      id: "sat-yg3",
      name: "遥感三号",
      code: "YG-03",
      orbitType: "太阳同步轨道",
      notes: "演示卫星，用于对地观测数据下传",
      createdAt,
      updatedAt,
    },
    {
      id: "sat-bdt1",
      name: "北斗试验星",
      code: "BD-T1",
      orbitType: "中圆地球轨道",
      notes: "演示卫星，当前无过顶记录",
      createdAt,
      updatedAt,
    },
  ];

  const stations: GroundStation[] = [
    {
      id: "st-bjmy",
      name: "北京密云站",
      code: "BJ-MY",
      latitude: 40.38,
      longitude: 116.84,
      altitude: 120,
      timezone: "Asia/Shanghai",
      notes: "演示地面站，主测控站",
      createdAt,
      updatedAt,
    },
    {
      id: "st-ks",
      name: "喀什站",
      code: "KS-01",
      latitude: 39.47,
      longitude: 75.99,
      altitude: 1290,
      timezone: "Asia/Shanghai",
      notes: "演示地面站，西部接收站",
      createdAt,
      updatedAt,
    },
  ];

  const devices: Device[] = [
    {
      id: "dev-my-ant-a",
      stationId: "st-bjmy",
      name: "高增益天线 A",
      code: "MY-ANT-01",
      deviceType: "天线",
      status: "in_use",
      notes: "",
      createdAt,
      updatedAt,
    },
    {
      id: "dev-my-bb-01",
      stationId: "st-bjmy",
      name: "基带处理机 01",
      code: "MY-BB-01",
      deviceType: "基带",
      status: "in_use",
      notes: "",
      createdAt,
      updatedAt,
    },
    {
      id: "dev-my-srv-a",
      stationId: "st-bjmy",
      name: "伺服控制器 A",
      code: "MY-SRV-01",
      deviceType: "伺服",
      status: "in_use",
      notes: "",
      createdAt,
      updatedAt,
    },
    {
      id: "dev-my-pa-b",
      stationId: "st-bjmy",
      name: "上行功放 B",
      code: "MY-PA-02",
      deviceType: "功放",
      status: "maintenance",
      notes: "定期维护中",
      createdAt,
      updatedAt,
    },
    {
      id: "dev-my-mon-01",
      stationId: "st-bjmy",
      name: "监测终端 01",
      code: "MY-MON-01",
      deviceType: "终端",
      status: "fault",
      notes: "待更换板卡",
      createdAt,
      updatedAt,
    },
    {
      id: "dev-ks-ant-k",
      stationId: "st-ks",
      name: "高增益天线 K",
      code: "KS-ANT-01",
      deviceType: "天线",
      status: "in_use",
      notes: "",
      createdAt,
      updatedAt,
    },
    {
      id: "dev-ks-bb-01",
      stationId: "st-ks",
      name: "基带处理机 K1",
      code: "KS-BB-01",
      deviceType: "基带",
      status: "rebooting",
      notes: "重启中",
      createdAt,
      updatedAt,
    },
    {
      id: "dev-ks-lna-02",
      stationId: "st-ks",
      name: "低温接收机 K2",
      code: "KS-LNA-02",
      deviceType: "接收机",
      status: "in_use",
      notes: "",
      createdAt,
      updatedAt,
    },
  ];

  const overpasses: Overpass[] = [
    {
      id: "op-yg3-bjmy-past",
      satelliteId: "sat-yg3",
      stationId: "st-bjmy",
      startTime: t0 - 2 * HOUR,
      endTime: t0 - 2 * HOUR + 7 * MINUTE,
      source: "manual",
      notes: "历史过顶（用于演示历史任务）",
      createdAt,
      updatedAt,
    },
    {
      id: "op-tl1-bjmy-next",
      satelliteId: "sat-tl1",
      stationId: "st-bjmy",
      startTime: t0 + HOUR,
      endTime: t0 + HOUR + 10 * MINUTE,
      source: "manual",
      notes: "即将到来的过顶窗口",
      createdAt,
      updatedAt,
    },
    {
      id: "op-yg3-ks-next",
      satelliteId: "sat-yg3",
      stationId: "st-ks",
      startTime: t0 + 3 * HOUR,
      endTime: t0 + 3 * HOUR + 8 * MINUTE,
      source: "manual",
      notes: "",
      createdAt,
      updatedAt,
    },
    {
      id: "op-tl1-ks-next",
      satelliteId: "sat-tl1",
      stationId: "st-ks",
      startTime: t0 + 6 * HOUR,
      endTime: t0 + 6 * HOUR + 6 * MINUTE,
      source: "manual",
      notes: "",
      createdAt,
      updatedAt,
    },
  ];

  const templates: DeviceTemplate[] = [
    {
      id: "tpl-bjmy-std",
      name: "密云站标准测控组",
      stationId: "st-bjmy",
      description: "天线 + 基带 + 伺服常用组合",
      deviceIds: ["dev-my-ant-a", "dev-my-bb-01", "dev-my-srv-a"],
      useCount: 6,
      createdAt,
      updatedAt,
    },
    {
      id: "tpl-ks-recv",
      name: "喀什站接收组",
      stationId: "st-ks",
      description: "天线 + 低温接收机常用组合",
      deviceIds: ["dev-ks-ant-k", "dev-ks-lna-02"],
      useCount: 3,
      createdAt,
      updatedAt,
    },
  ];

  const tasks: DeviceTask[] = [
    {
      id: "task-demo-completed",
      satelliteId: "sat-yg3",
      stationId: "st-bjmy",
      overpassId: "op-yg3-bjmy-past",
      deviceIds: ["dev-my-ant-a", "dev-my-bb-01"],
      status: "completed",
      startAt: t0 - 2 * HOUR + MINUTE,
      endAt: t0 - 2 * HOUR + 6 * MINUTE,
      templateId: "tpl-bjmy-std",
      notes: "历史任务示例",
      createdAt,
      updatedAt,
    },
    {
      id: "task-demo-planned",
      satelliteId: "sat-tl1",
      stationId: "st-bjmy",
      overpassId: "op-tl1-bjmy-next",
      deviceIds: ["dev-my-ant-a", "dev-my-bb-01", "dev-my-srv-a"],
      status: "planned",
      startAt: t0 + HOUR + MINUTE,
      endAt: t0 + HOUR + 9 * MINUTE,
      templateId: "tpl-bjmy-std",
      notes: "计划任务示例",
      createdAt,
      updatedAt,
    },
  ];

  const activityLogs: ActivityLog[] = [
    {
      id: "log-seed",
      action: "seed",
      entityType: "settings",
      entityId: null,
      summary: "载入演示数据",
      createdAt,
      updatedAt,
    },
  ];

  const settings: SettingRecord[] = [
    { key: "seeded", value: "true", updatedAt: createdAt },
    { key: "schemaVersion", value: String(SCHEMA_VERSION), updatedAt: createdAt },
    { key: "retentionOverpassDays", value: "180", updatedAt: createdAt },
    { key: "retentionTaskDays", value: "180", updatedAt: createdAt },
    { key: "retentionLogDays", value: "180", updatedAt: createdAt },
  ];

  return {
    satellites,
    stations,
    devices,
    overpasses,
    tasks,
    templates,
    activityLogs,
    settings,
  };
}

export function toBulkEntries(data: SeedData): { store: keyof SeedData; value: unknown }[] {
  return (Object.entries(data) as [keyof SeedData, unknown[]][]).flatMap(([store, values]) =>
    values.map((value) => ({ store, value })),
  );
}
