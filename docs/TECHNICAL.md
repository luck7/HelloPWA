# 技术架构与缓存说明

## 1. 技术选型

| 层级     | 技术                      | 责任                               |
| -------- | ------------------------- | ---------------------------------- |
| 构建工具 | Vite                      | 开发服务器、模块打包和生产产物生成 |
| 语言     | TypeScript                | 提供静态类型和更好的编辑器支持     |
| PWA      | vite-plugin-pwa + Workbox | 生成 Manifest 和 Service Worker    |
| 测试     | Vitest                    | 运行轻量单元测试                   |
| 代码质量 | ESLint + Prettier         | 统一静态检查和代码格式             |

当前项目不引入 React、Vue 等框架，使用原生 TypeScript 模块实现 hash 路由、页面渲染与 IndexedDB 数据层，便于理解 PWA 本身的入口、Manifest 和 Service Worker 流程。功能演进规划见 [ROADMAP.md](ROADMAP.md)。

## 2. 请求与构建流程

```text
index.html
    │
    ├── /src/main.ts        应用逻辑入口
    │       ├── ./style.css                 响应式应用外壳样式
    │       ├── ./app/                      hash 路由、页面与通用 UI
    │       ├── ./domain/                   实体类型与演示数据生成器
    │       ├── ./storage/                  IndexedDB 封装与各实体仓储
    │       ├── ./utils/network.ts          网络状态工具
    │       └── virtual:pwa-register
    │
    └── /public/*           静态资源原样复制到构建目录

npm run build
    ├── TypeScript 类型检查
    ├── Vite 打包
    └── vite-plugin-pwa 生成：
            dist/manifest.webmanifest
            dist/sw.js
            dist/workbox-*.js
```

`virtual:pwa-register` 是 `vite-plugin-pwa` 提供的虚拟模块，不能直接在普通浏览器中 import 它；它会在 Vite 构建时转换为 Service Worker 注册代码。

## 3. Manifest

Manifest 在 `vite.config.ts` 中配置，构建后位于 `/manifest.webmanifest`。当前配置包括：

- `name` / `short_name`：应用完整名称和桌面简称
- `start_url` / `scope`：启动地址和 Service Worker 控制范围
- `display: standalone`：以独立窗口方式打开
- `theme_color` / `background_color`：主题与启动背景
- `icons`：192、512 和 Maskable 图标

修改应用名称或颜色时，优先修改 `.env.local`；修改图标时，需要同步更新 `public/icons/` 下的资源和 Manifest 配置。

## 4. Service Worker 与离线缓存

Workbox 在构建时生成预缓存清单（precache manifest），将 HTML、JS、CSS、图片等构建资源加入缓存。导航请求使用 `index.html` 作为回退，因此已缓存的单页应用可以在离线时继续打开。

开发服务器默认不启用生产 Service Worker，避免开发期间的缓存干扰热更新。验证 PWA 时请使用：

```bash
npm run build
npm run preview
```

### 业务数据持久化（IndexedDB）

业务数据存储在独立的 `orbithub-db`（Schema v1）中，包含 `satellites`、`stations`、`devices`、`overpasses`、`tasks`、`templates`、`activityLogs` 和 `settings` 八个 object store。首次启动在空库时写入一组自洽的演示数据，之后启动不会覆盖用户数据。业务数据与 Service Worker 静态资源缓存完全隔离，后续的历史清理不会破坏离线打开能力。Schema 升级在 `src/storage/db.ts` 的 `upgradeSchema` 中按版本号追加迁移步骤。

首次成功加载后，应用才算完成基础离线缓存。offline 指示器基于 `navigator.onLine`，它只能反映浏览器感知到的网络状态，不能保证网络一定可用。

## 5. 安装与更新

- `beforeinstallprompt`：浏览器触发安装提示事件时保存事件，并显示自定义按钮。
- `appinstalled`：应用安装完成后隐藏安装按钮。
- `onOfflineReady`：首次缓存完成后给出提示。
- `onNeedRefresh`：发现等待中的新版本后显示“更新应用”按钮。
- 点击更新按钮调用 `updateServiceWorker(true)`，激活新版本并刷新页面。

不要在生产环境直接删除旧缓存或手动修改生成的 `sw.js`；应通过重新构建并部署新版本来更新应用。

## 6. 部署注意事项

1. **必须使用 HTTPS**：除了本地开发地址，公网访问需要安全上下文。
2. **检查 Manifest 和图标路径**：当前 `base`、`start_url`、`scope` 均为根路径 `/`。
3. **部署子路径时同步修改**：如果应用部署在 `/hello/`，需要同时调整 Vite `base`、Manifest 的 `start_url` / `scope` 和相关静态资源引用。
4. **不要缓存 API 的敏感响应**：当前模板只预缓存静态资源；后续接入 API 时应单独设计运行时缓存策略。
5. **保留更新入口**：新版本发布后，让用户明确触发更新，避免突然刷新正在填写的数据。

## 7. 扩展建议

- 接入路由时，为每个路由设计离线回退和数据加载状态。
- 接入 API 时，区分网络优先、缓存优先和仅网络请求，避免敏感数据进入持久化缓存。
- 为关键业务流程添加浏览器或端到端测试。
- 使用 Lighthouse 或浏览器开发者工具检查安装条件、Manifest 和 Service Worker。
