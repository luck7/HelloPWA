# 星枢（OrbitHub）

一个用于管理**卫星、地面站、站内设备**及其过顶关系与设备任务的 **Progressive Web App（PWA）**，数据保存在本地，可离线使用。项目使用 Vite、TypeScript 和 `vite-plugin-pwa`，不依赖前端框架。

当前进度为路线图中的 **M0（品牌切换与应用骨架）**，完整规划见 [docs/ROADMAP.md](docs/ROADMAP.md)。

## 已包含的基础能力

- Vite + TypeScript 开发环境，支持类型检查
- 星枢品牌 Manifest、图标、顶部栏与 8 个页面的响应式导航骨架（hash 路由、加载/空态/错误态与 Toast）
- IndexedDB 本地数据层：8 个对象仓库、schema 版本迁移、仓储接口与自洽的演示数据
- Web App Manifest：应用名称、主题色、启动页与图标
- Service Worker：构建产物预缓存、导航回退和离线打开
- PWA 安装提示（支持的浏览器）与应用更新提示
- Online / Offline 网络状态显示
- ESLint、Prettier 和 Vitest 基础配置
- 中文路线图、技术架构和 PWA 验证文档

## 技术要求

- Node.js **22.13 或更高版本**（当前脚手架使用 Vite 8）
- npm 10 或更高版本

## 快速开始

```bash
npm install
cp .env.example .env.local
npm run dev
```

默认开发地址为 `http://localhost:5173`。也可以直接使用 `npm run dev`，不复制环境变量文件；此时使用配置中的默认值。

> Service Worker 默认只在生产构建中注册。离线测试前请先执行 `npm run build && npm run preview`，并在页面提示“应用已缓存，可以离线使用”后再切换离线模式。

## 常用命令

| 命令                   | 说明                                  |
| ---------------------- | ------------------------------------- |
| `npm run dev`          | 启动 Vite 开发服务器                  |
| `npm run build`        | 类型检查并生成生产构建到 `dist/`      |
| `npm run preview`      | 预览生产构建，用于验证 Service Worker |
| `npm run typecheck`    | 单独运行 TypeScript 类型检查          |
| `npm run lint`         | 检查 JavaScript / TypeScript 代码     |
| `npm run format`       | 使用 Prettier 格式化项目文件          |
| `npm run format:check` | 检查格式是否符合 Prettier 规则        |
| `npm test`             | 运行 Vitest 单元测试                  |
| `npm run test:watch`   | 启动测试监视模式                      |

## 目录结构

```text
.
├── index.html                 # HTML 入口
├── src/
│   ├── main.ts                # 应用入口、PWA 安装/更新、网络状态与数据加载
│   ├── style.css              # 响应式应用外壳样式
│   ├── app/
│   │   ├── router.ts          # hash 路由解析与监听
│   │   ├── pages.ts           # 8 个页面骨架与导航渲染
│   │   └── ui.ts              # 空态/加载态/错误态、徽标与 Toast
│   ├── domain/
│   │   ├── models.ts          # 实体类型、状态枚举与导航定义
│   │   └── seed.ts            # 自洽的演示数据生成器
│   ├── storage/
│   │   ├── db.ts              # IndexedDB 连接、schema 迁移与通用读写
│   │   └── repositories.ts    # 各实体仓储、初始化与演示数据重置
│   ├── utils/
│   │   ├── network.ts         # 网络状态工具函数
│   │   └── network.test.ts    # 工具函数测试
│   └── vite-env.d.ts          # Vite 和 PWA 类型声明
├── public/
│   ├── favicon.svg
│   ├── icons/                 # 普通、Maskable 和 Apple 图标
│   └── robots.txt
├── docs/
│   ├── ROADMAP.md             # 产品与研发路线图
│   ├── TECHNICAL.md           # 架构、缓存和更新流程
│   └── PWA_CHECKLIST.md       # 离线、安装和更新验证清单
├── .env.example               # 可公开的配置示例
├── vite.config.ts             # Vite 与 PWA 配置
├── vitest.config.ts           # 测试配置
├── eslint.config.js           # ESLint flat config
└── package.json
```

## 应用配置

复制 `.env.example` 为 `.env.local`，可以修改生成 Manifest 时使用的值：

```dotenv
VITE_APP_NAME=星枢 OrbitHub
VITE_APP_SHORT_NAME=星枢
VITE_APP_DESCRIPTION=卫星、地面站与站内设备运维管理应用，支持离线使用
VITE_APP_THEME_COLOR=#1e3a8a
VITE_APP_BACKGROUND_COLOR=#f8fafc
```

修改后重新执行 `npm run build`。真实项目如需修改 `start_url`、`scope` 或部署子路径，请同时检查 `vite.config.ts` 和静态资源路径。

## PWA 使用说明

1. 先执行 `npm run build && npm run preview`。
2. 在支持的浏览器中打开应用，首次加载完成后会缓存应用资源。
3. 浏览器支持安装时，页面会显示“安装应用”按钮；也可以使用浏览器菜单中的“安装应用”选项。
4. 在开发者工具中将网络切换为 Offline，刷新页面应仍能打开已缓存的应用。
5. 新版本 Service Worker 等待激活时，页面会显示“更新应用”按钮。

PWA 需要安全上下文。本地 `localhost` 通常可以直接测试；部署到公网时必须使用 **HTTPS**。iOS Safari 等浏览器的安装入口和后台能力与 Chromium 不同，请参照 [PWA_CHECKLIST.md](docs/PWA_CHECKLIST.md) 进行兼容性验证。

### 离线无法打开时的检查

1. 确认打开的是 `npm run preview` 的生产预览，而不是 `npm run dev` 的开发服务器。
2. 等待页面提示“应用已缓存，可以离线使用”，再切换为 Offline；首次加载尚未完成缓存时离线刷新不保证可用。
3. 在浏览器开发者工具的 Application → Service Workers / Cache Storage 中确认 `sw.js` 已激活，且缓存包含 `index.html`、JS 和 CSS。
4. 如果提示“离线缓存初始化失败”，请检查浏览器控制台，并确认访问地址使用 HTTPS（本地 `localhost` 例外）。

## 更多文档

- [星枢（OrbitHub）路线图](docs/ROADMAP.md)
- [技术架构与缓存说明](docs/TECHNICAL.md)
- [PWA 手动验证清单](docs/PWA_CHECKLIST.md)
