# PWA 手动验证清单

以下清单用于验证脚手架是否正常工作。服务端离线能力需要先完成生产构建，不能只用开发服务器判断。

## 1. 自动化检查

```bash
npm run typecheck
npm run lint
npm run format:check
npm test
npm run build
```

所有命令应成功退出，且 `dist/` 中应出现 `index.html`、`manifest.webmanifest` 和 `sw.js`。

## 2. 生产预览

```bash
npm run preview
```

使用本地地址打开生产预览。若使用远程预览地址，请确保该地址可以通过 HTTPS 访问。

## 3. Manifest 与安装

- [ ] 浏览器开发者工具的 Application / 应用 面板能读取 Manifest。
- [ ] 应用名称、简称、主题色和描述符合 `.env.local` 配置。
- [ ] 192x192、512x512 和 Maskable 图标均能正常显示。
- [ ] 支持的浏览器中，页面显示“安装应用”按钮或浏览器菜单提供安装入口。
- [ ] 安装后可从应用列表或桌面启动，并以独立窗口打开。
- [ ] iOS设备上通过 Safari 的“添加到主屏幕”完成安装（浏览器安装提示可能不可用）。

## 4. 离线打开

- [ ] 首次加载生产预览并等待缓存完成。
- [ ] 开发者工具 → Network / 网络 → Offline / 离线。
- [ ] 刷新页面，应用仍能展示已缓存的界面。
- [ ] 恢复网络，Online / Offline 状态指示器能随事件更新。
- [ ] 清除站点数据后，离线刷新应无法再保证打开，这是预期行为。

## 5. Service Worker 与更新

- [ ] Application / 应用 → Service Workers / Service Worker 中能看到已注册的 Worker。
- [ ] 首次加载后看到离线就绪提示。
- [ ] 重新构建并部署一个新版本后，等待新 Worker 进入 waiting 状态。
- [ ] 页面显示“更新应用”按钮，点击后新版本激活并刷新。
- [ ] 更新过程中不手动删除 `dist/` 或浏览器缓存，以模拟真实发布流程。

## 6. 兼容性与安全

- [ ] 在 Chrome / Edge 等 Chromium 浏览器中测试安装和更新。
- [ ] 在 Safari / iOS 中测试“添加到主屏幕”和离线打开。
- [ ] 公网部署使用 HTTPS，且 Manifest、Service Worker 和图标均可正常请求。
- [ ] 后续接入 API 时，复查运行时缓存策略，不把Token、密码或其他敏感数据写入缓存。
