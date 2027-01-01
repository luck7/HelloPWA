import {
  DB_NAME,
  DEVICE_STATUSES,
  DEVICE_TASK_STATUS_LABELS,
  NAV_ITEMS,
  SCHEMA_VERSION,
  type Device,
  type DeviceStatus,
  type DeviceTask,
  type DeviceTemplate,
  type GroundStation,
  type Overpass,
  type RouteId,
  type Satellite,
  type StoreStat,
} from "../domain/models";
import { routeHref } from "./router";
import {
  deviceStatusBadge,
  escapeHtml,
  formatDateTime,
  renderEmpty,
  renderMilestoneNotice,
} from "./ui";

export interface AppData {
  satellites: Satellite[];
  stations: GroundStation[];
  devices: Device[];
  overpasses: Overpass[];
  tasks: DeviceTask[];
  templates: DeviceTemplate[];
  stats: StoreStat[];
}

function pageHeader(route: RouteId, eyebrow = "星枢 · ORBITHUB"): string {
  const item = NAV_ITEMS.find((nav) => nav.id === route);
  const title = item?.label ?? "总览";
  const description = item?.description ?? "";
  return `
    <header class="page-header">
      <div>
        <p class="eyebrow">${escapeHtml(eyebrow)}</p>
        <h1 id="page-title">${escapeHtml(title)}</h1>
        <p class="page-desc">${escapeHtml(description)}</p>
      </div>
    </header>
  `;
}

function dataTable(headers: string[], rows: string[], emptyText: string): string {
  if (rows.length === 0) return renderEmpty("暂无数据", emptyText);
  return `
    <div class="table-wrap">
      <table class="data-table">
        <thead><tr>${headers.map((h) => `<th scope="col">${escapeHtml(h)}</th>`).join("")}</tr></thead>
        <tbody>${rows.join("")}</tbody>
      </table>
    </div>
  `;
}

function countByDeviceStatus(devices: Device[]): Record<DeviceStatus, number> {
  const counts: Record<DeviceStatus, number> = {
    in_use: 0,
    fault: 0,
    rebooting: 0,
    maintenance: 0,
  };
  for (const device of devices) counts[device.status] += 1;
  return counts;
}

function nameOf<T extends { id: string; name: string }>(items: T[], id: string): string {
  return items.find((item) => item.id === id)?.name ?? "（未知）";
}

function renderOverview(data: AppData, now: number): string {
  const metrics = [
    { label: "卫星", value: data.satellites.length, route: "satellites" as RouteId },
    { label: "地面站", value: data.stations.length, route: "stations" as RouteId },
    { label: "站内设备", value: data.devices.length, route: "devices" as RouteId },
    { label: "过顶记录", value: data.overpasses.length, route: "overpasses" as RouteId },
    { label: "设备任务", value: data.tasks.length, route: "tasks" as RouteId },
    { label: "设备模板", value: data.templates.length, route: "templates" as RouteId },
  ];

  const statusCounts = countByDeviceStatus(data.devices);
  const upcoming = data.overpasses
    .filter((overpass) => overpass.endTime >= now)
    .sort((a, b) => a.startTime - b.startTime)
    .slice(0, 3);

  return `
    ${pageHeader("overview", "本地优先 · 离线可用")}
    ${renderMilestoneNotice("M0 骨架", "品牌与数据层已就绪；业务维护功能将按 docs/ROADMAP.md 分阶段开放。")}
    <section class="metric-grid" aria-label="主数据概览">
      ${metrics
        .map(
          (metric) => `
        <a class="metric-card" href="${routeHref(metric.route)}">
          <span class="metric-label">${escapeHtml(metric.label)}</span>
          <strong class="metric-value">${metric.value}</strong>
          <span class="metric-link">查看详情 →</span>
        </a>`,
        )
        .join("")}
    </section>
    <div class="overview-grid">
      <section class="panel" aria-labelledby="status-title">
        <h2 id="status-title">设备状态分布</h2>
        <ul class="status-list">
          ${DEVICE_STATUSES.map(
            (status) => `
          <li class="status-row">
            <span>${deviceStatusBadge(status)}</span>
            <strong>${statusCounts[status]}</strong>
          </li>`,
          ).join("")}
        </ul>
      </section>
      <section class="panel" aria-labelledby="upcoming-title">
        <h2 id="upcoming-title">近期过顶</h2>
        ${
          upcoming.length === 0
            ? `<p class="muted-text">暂无未来过顶记录</p>`
            : `<ul class="timeline-list">
              ${upcoming
                .map(
                  (overpass) => `
                <li>
                  <div class="timeline-main">
                    <strong>${escapeHtml(nameOf(data.satellites, overpass.satelliteId))}</strong>
                    <span>↔ ${escapeHtml(nameOf(data.stations, overpass.stationId))}</span>
                  </div>
                  <time>${escapeHtml(formatDateTime(overpass.startTime))} — ${escapeHtml(formatDateTime(overpass.endTime))}</time>
                </li>`,
                )
                .join("")}
            </ul>`
        }
      </section>
    </div>
  `;
}

function renderSatellites(data: AppData): string {
  return `
    ${pageHeader("satellites")}
    ${renderMilestoneNotice("M1 待实现", "卫星新增、编辑、删除与搜索筛选将在 M1 开放；当前展示本地演示数据。")}
    <section class="panel" aria-labelledby="list-title">
      <h2 id="list-title">卫星列表（${data.satellites.length}）</h2>
      ${dataTable(
        ["名称", "编号", "轨道类型", "备注"],
        data.satellites.map(
          (satellite) => `<tr>
            <td><strong>${escapeHtml(satellite.name)}</strong></td>
            <td><code>${escapeHtml(satellite.code)}</code></td>
            <td>${escapeHtml(satellite.orbitType)}</td>
            <td class="muted-text">${escapeHtml(satellite.notes || "—")}</td>
          </tr>`,
        ),
        "本地尚无卫星记录",
      )}
    </section>
  `;
}

function renderStations(data: AppData): string {
  return `
    ${pageHeader("stations")}
    ${renderMilestoneNotice("M1 待实现", "地面站维护与站—设备关联管理将在 M1 开放；当前展示本地演示数据。")}
    <section class="panel" aria-labelledby="list-title">
      <h2 id="list-title">地面站列表（${data.stations.length}）</h2>
      ${dataTable(
        ["名称", "编号", "纬度 / 经度", "海拔", "时区"],
        data.stations.map(
          (station) => `<tr>
            <td><strong>${escapeHtml(station.name)}</strong></td>
            <td><code>${escapeHtml(station.code)}</code></td>
            <td>${station.latitude}°, ${station.longitude}°</td>
            <td>${station.altitude} m</td>
            <td>${escapeHtml(station.timezone)}</td>
          </tr>`,
        ),
        "本地尚无地面站记录",
      )}
    </section>
  `;
}

function renderDevices(data: AppData): string {
  return `
    ${pageHeader("devices")}
    ${renderMilestoneNotice("M1 待实现", "设备增删改查、状态变更与归属站调整将在 M1 开放；当前展示四种设备状态与本地演示数据。")}
    <section class="panel" aria-labelledby="list-title">
      <h2 id="list-title">站内设备列表（${data.devices.length}）</h2>
      ${dataTable(
        ["名称", "编号", "所属地面站", "类型", "状态", "备注"],
        data.devices.map(
          (device) => `<tr>
            <td><strong>${escapeHtml(device.name)}</strong></td>
            <td><code>${escapeHtml(device.code)}</code></td>
            <td>${escapeHtml(nameOf(data.stations, device.stationId))}</td>
            <td>${escapeHtml(device.deviceType)}</td>
            <td>${deviceStatusBadge(device.status)}</td>
            <td class="muted-text">${escapeHtml(device.notes || "—")}</td>
          </tr>`,
        ),
        "本地尚无设备记录",
      )}
    </section>
  `;
}

function renderOverpasses(data: AppData): string {
  return `
    ${pageHeader("overpasses")}
    ${renderMilestoneNotice("M2 待实现", "过顶录入、时间线展示与「过顶关系前置校验」约束引擎将在 M2 开放。")}
    <section class="panel" aria-labelledby="list-title">
      <h2 id="list-title">过顶记录（${data.overpasses.length}）</h2>
      ${dataTable(
        ["卫星", "地面站", "开始时间", "结束时间", "来源"],
        data.overpasses
          .slice()
          .sort((a, b) => a.startTime - b.startTime)
          .map(
            (overpass) => `<tr>
              <td><strong>${escapeHtml(nameOf(data.satellites, overpass.satelliteId))}</strong></td>
              <td>${escapeHtml(nameOf(data.stations, overpass.stationId))}</td>
              <td>${escapeHtml(formatDateTime(overpass.startTime))}</td>
              <td>${escapeHtml(formatDateTime(overpass.endTime))}</td>
              <td>${overpass.source === "import" ? "导入" : "手工"}</td>
            </tr>`,
          ),
        "本地尚无过顶记录",
      )}
    </section>
  `;
}

function renderTasks(data: AppData): string {
  return `
    ${pageHeader("tasks")}
    ${renderMilestoneNotice("M3 待实现", "设备任务编排、批量关联设备与冲突校验将在 M3 开放。")}
    <section class="panel" aria-labelledby="list-title">
      <h2 id="list-title">设备任务（${data.tasks.length}）</h2>
      ${dataTable(
        ["卫星", "地面站", "关联设备数", "任务时间", "状态"],
        data.tasks.map(
          (task) => `<tr>
            <td><strong>${escapeHtml(nameOf(data.satellites, task.satelliteId))}</strong></td>
            <td>${escapeHtml(nameOf(data.stations, task.stationId))}</td>
            <td>${task.deviceIds.length}</td>
            <td>${escapeHtml(formatDateTime(task.startAt))} — ${escapeHtml(formatDateTime(task.endAt))}</td>
            <td><span class="status-pill" data-task-status="${task.status}">${escapeHtml(DEVICE_TASK_STATUS_LABELS[task.status])}</span></td>
          </tr>`,
        ),
        "本地尚无设备任务",
      )}
    </section>
  `;
}

function renderTemplates(data: AppData): string {
  return `
    ${pageHeader("templates")}
    ${renderMilestoneNotice("M3 待实现", "常用设备组合模板的保存、套用与管理将在 M3 开放。")}
    <section class="panel" aria-labelledby="list-title">
      <h2 id="list-title">设备模板（${data.templates.length}）</h2>
      ${dataTable(
        ["名称", "适用地面站", "设备数", "使用次数", "说明"],
        data.templates.map(
          (template) => `<tr>
            <td><strong>${escapeHtml(template.name)}</strong></td>
            <td>${template.stationId ? escapeHtml(nameOf(data.stations, template.stationId)) : "不限站"}</td>
            <td>${template.deviceIds.length}</td>
            <td>${template.useCount}</td>
            <td class="muted-text">${escapeHtml(template.description || "—")}</td>
          </tr>`,
        ),
        "本地尚无设备模板",
      )}
    </section>
  `;
}

function renderDataManagement(data: AppData): string {
  return `
    ${pageHeader("data")}
    ${renderMilestoneNotice("M4 待实现", "留存策略、历史清理、清空本地数据与 JSON 备份导入导出将在 M4 开放。")}
    <div class="overview-grid">
      <section class="panel" aria-labelledby="db-title">
        <h2 id="db-title">本地数据库</h2>
        <dl class="kv-list">
          <div><dt>数据库名称</dt><dd><code>${escapeHtml(DB_NAME)}</code></dd></div>
          <div><dt>Schema 版本</dt><dd>v${SCHEMA_VERSION}</dd></div>
          <div><dt>存储引擎</dt><dd>IndexedDB</dd></div>
          <div><dt>离线缓存</dt><dd>Service Worker（与业务数据隔离）</dd></div>
        </dl>
      </section>
      <section class="panel" aria-labelledby="stores-title">
        <h2 id="stores-title">数据表记录数</h2>
        ${dataTable(
          ["对象仓库", "记录数"],
          data.stats.map(
            (stat) =>
              `<tr><td>${escapeHtml(stat.label)} <code>${escapeHtml(stat.store)}</code></td><td>${stat.count}</td></tr>`,
          ),
          "暂无统计信息",
        )}
      </section>
    </div>
  `;
}

export function renderPage(route: RouteId, data: AppData, now = Date.now()): string {
  switch (route) {
    case "overview":
      return renderOverview(data, now);
    case "satellites":
      return renderSatellites(data);
    case "stations":
      return renderStations(data);
    case "devices":
      return renderDevices(data);
    case "overpasses":
      return renderOverpasses(data);
    case "tasks":
      return renderTasks(data);
    case "templates":
      return renderTemplates(data);
    case "data":
      return renderDataManagement(data);
  }
}

export function renderNav(active: RouteId): string {
  return NAV_ITEMS.map(
    (item) => `
      <a class="nav-item${item.id === active ? " is-active" : ""}"
         href="${routeHref(item.id)}"
         ${item.id === active ? 'aria-current="page"' : ""}>
        <span class="nav-icon" aria-hidden="true">${escapeHtml(item.icon)}</span>
        <span class="nav-label">${escapeHtml(item.label)}</span>
      </a>`,
  ).join("");
}
