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
