## v0.6.1 — 点击接管可靠性修复

- 修复设置异步初始化导致的点击放行，以及陈旧设置结果覆盖新状态。
- 使用点击序号防止旧失败回执覆盖新的作品点击。
- 添加有界的后台点击接管诊断，复用原诊断开关、导出与清空操作。未识别或未送达后台的点击不计入。
- 保持原生面板 0.4.1、独立媒体引擎、权限、资源预算与链接识别边界不变。
- 新增 20 项专项模拟测试通过；未重跑 v0.6.0 全部 69 项历史测试，真实 Chromium/Pixiv 验收未完成。

## v0.6.0 — 极简主义重构

- 仅保留点击触发的独立媒体引擎；彻底移除悬停预加载、原网页后台预加载/图片探测、展开/滚动、旧清单预加载调度器、双路径并行、原调度及随机对照模式。旧策略设置不再影响新任务。
- 独立成功直接进入阅读器（来源页仍为前台时），不生成额外原网页标签。切换标签后只保留可手动操作的通知。失败时在来源页仍处于前台的情况下回退普通原网页；否则等待手动打开。主动提前打开原网页会终止独立下载。原网页不再进行全图就绪验证。
- 菜单简化为启用独立阅读、面板连接/退出和任务控制；诊断移入折叠区。精简面板和阅读器状态文字。不变更已安装的原生面板 0.4.1、通信协议及安装/卸载脚本。
- 保留完整身份、页序、清单数量验证、下载和解码验证、有限重试、取消、超时、原生通信、缓存生命周期、会话内持久通知和前台保护。独立下载引擎本身逐字节不变；权限、图标、资源预算不变。
- 运行时 JavaScript 从 73,903 字节减少至 43,850 字节（约 40.7%），从 674 行减少至 473 行。此为代码规模而非实测性能。
- 基准 v0.5.3 128/128 测试通过；本版 69/69 通过（54 项保留/适配，15 项新增；74 项旧测试退役或替代），JS 语法检查通过。两项真实 Chromium 集成测试等待服务工作线程超时，未完成真实浏览器验收。

## v0.5.3 — 精简通知与仅独立阅读

- 默认独立策略不创建 Pixiv 原网页后台标签页，悬停也不创建网页；用户点击后直接启动独立媒体任务，成功后只打开阅读器（来源页仍在前台时）。切换至其他标签页后只保留原生面板提示，由用户打开阅读器。
- 独立路径失败时才创建原网页作为回退；加载中主动点击“立即打开”也可打开原网页，阅读器保留原网页入口。保留旧双路径并行、旧清单和原调度作为可选策略。
- 删除 Chrome 系统通知创建、点击及清理逻辑，并移除 notifications 权限。原生置顶面板继续持久显示，断线时使用扩展图标及菜单，不再弹出系统通知。
- 原生面板及安装脚本未改动；沿用 0.4.1 面板。既有验证规则、下载并发及缓存预算保持不变。
- 128/128 Node 逻辑测试通过（121 项回归及 7 项新增），JavaScript 语法检查通过。真实 Chromium 页面测试被环境策略阻止，服务工作线程测试超时；未完成实际浏览器验收。

## v0.5.2 — 图片文件名兼容修复

- 根据用户提供的真实 51 页资源清单，支持作品 ID 与页码之间可选的 32 位十六进制标识。
- 统一常规图及原图身份解析，保留域名、作品 ID、页序及缩略图限制。
- 不将用户浏览记录或真实资源地址加入发布包；回归测试使用合成数据。
- 未改变权限、原生程序、并发或缓存策略。

# Pixiv Ready v0.5.1

- Report distinct independent-path failure codes, affected page (if known), metadata request phase, HTTP status and retry count; the user-facing message contains only fixed labels/numeric values. Numeric diagnostics stay local.
- Resolve static display manifests independently of unavailable original-image fields; verify artwork ID, page index, exact server-provided `regular` URL, trusted HTTPS host/path, count and any recognizable contradictory original identity. A singleton row missing `regular` can use the detail response's exact regular URL. No fallback on a denied/empty/mismatching list or contradictory supplied regular URL.
- Retry transient 502/503/504 without Retry-After or request timeout at most once per request, with 300 ms abortable backoff and three retries total per task. No retry for 401/403/404/429, malformed resources, decoding or caching failures. Same two lanes, request and task budgets, no new permissions.
- Keep original-page fallback and preserve the independent failure explanation through task timeout; do not change the media-first completion contract or native protocol.
- Animation frame playback remains outside this version; the original page remains the animation fallback. Real-world cause of the reported generic failure is not yet identified.
- 117/117 Node logic tests passed (100 baseline, 17 added). Real Chromium page test blocked by administrator; service-worker integration timed out. No new live-site verification.

# Pixiv Ready v0.5.0

- Independent media readiness is a first-class terminal result (`media-ready`), distinct from original-page readiness (`ready`). The first valid result wins; no false original-page completion.
- Automatic reader opening is conditional on the original source still being active and focused; native OPEN and notification OPEN route to the reader for independent completions.
- Session-scoped preview ownership is separate from the active job; explicit ACK removes notifications, while an open reader retains its cache. Four retained previews maximum; no automatic eviction of unacknowledged previews.
- Original Pixiv page remains reachable from the reader and extension menu. Native 0.4.1 protocol, installer and extension permissions unchanged.
- 100 automated logic tests passed, including the 51-image synthetic reproduction. Actual Chromium integration was attempted but blocked by the environment. No real-world speed claim for this version.
