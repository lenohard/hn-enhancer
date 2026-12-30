# HN Enhancer 浏览器扩展架构文档

## 项目概述

HN Enhancer 是一个浏览器扩展，为 Hacker News 和 Substack 等网站提供智能导航、AI 驱动的摘要和增强的用户交互功能。该扩展支持 Chrome 和 Firefox 浏览器，集成了多种 AI 提供商。

## 开发环境

### 构建命令

- 开发构建: `pnpm run dev-build`
- 监视模式: `pnpm run dev`
- 发布构建: `pnpm run release-build`
- 构建 Tailwind: `pnpm run build:tailwind`
- 构建 Tailwind (监视): `pnpm run build:tailwind:watch`

**构建注意（2026-08-14 血泪教训）**: `build.js` 中 `copySrcDirectory` 必须在 `buildForBrowser`（打包 zip）**之前**执行，否则 `src/` 目录不进 zip，内容脚本全部 404（Chrome 加载目录正常、Firefox 加载 zip 完全失效）。改完构建后务必抽查 zip 内容：`unzip -l dist/hn-companion-*-v*.zip | grep -c 'src/'` 应 > 0。

### 测试命令

- 运行所有测试: `pnpm run test`
- 运行特定测试: `NODE_OPTIONS=--experimental-vm-modules jest scripts/example.test.js`

### 脚本命令

- 下载帖子 ID: `pnpm run download-post-ids`
- 下载帖子: `pnpm run download-posts`
- 生成 LLM 摘要: `pnpm run generate-llm-summary`

### 开发注意事项

- 在开发过程中无需构建和测试 - 用户会处理测试

## 代码风格指南

- **模块系统**: ES Modules (import/export)
- **命名规范**: 变量/函数使用 camelCase，类使用 PascalCase
- **错误处理**: 使用 try/catch 块，提供具体的错误消息
- **测试**: Jest 与 expect 断言，描述性测试名称
- **格式化**: 4 空格缩进，必须使用分号
- **注释**: 记录复杂逻辑，避免显而易见的注释
- **文件结构**: 模块化设计，分离关注点 (options, background, content)
- **Promise**: 优先使用 async/await 而非原始 promises
- **浏览器扩展**: 遵循 Chrome/Firefox 扩展最佳实践

## 核心功能

### 1. 智能键盘导航

- Vim 风格的快捷键 (`h`, `j`, `k`, `l`) 用于直观的移动
- 在同一作者的评论之间快速跳转
- 可折叠的评论线程
- 按 `?` 查看所有快捷键
- **新增**: 手动聚焦评论按钮 (`focus`)，方便快速定位

### 2. AI 驱动的线程摘要

- 支持多种 AI 提供商
- 摘要整个线程或特定评论分支
- 支持多种语言
- 可配置的 token 限制和温度参数

### 3. 增强的评论导航

- 在同一作者的评论之间快速跳转
- 帖子作者和评论数量的视觉指示器
- 评论数量显示

### 4. 丰富的用户交互

- 悬停时显示用户资料预览
- 可调整大小的摘要面板
- 评论路径跟踪和导航
- 聊天功能，可与 AI 讨论评论和帖子

## 技术架构

### 扩展结构

```
hn-enhancer/
├── manifest.chrome.json          # Chrome 扩展清单
├── manifest.firefox.json         # Firefox 扩展清单
├── background.js                 # 后台脚本，处理 API 请求
├── content.js                    # 内容脚本入口点
├── options.html                  # 设置页面 HTML
├── src/
│   ├── hn-enhancer.js           # 主控制器类
│   ├── api-client.js            # API 通信客户端
│   ├── summarization.js         # AI 摘要功能
│   ├── chat-modal.js            # 聊天模态框
│   ├── summary-panel.js         # 摘要面板
│   ├── navigation.js            # 导航功能
│   ├── dom-utils.js             # DOM 操作工具（委托给 adapter）
│   ├── hn-state.js              # 状态持久化（支持多 siteKey）
│   ├── author-tracking.js       # 作者跟踪功能
│   ├── ui-components.js         # UI 组件
│   ├── hub-panel.js             # Hub 面板
│   ├── markdown-utils.js        # Markdown 处理工具
│   ├── adapters/
│   │   ├── site-adapter.js      # 抽象基类
│   │   ├── hn-adapter.js        # HN 适配器
│   │   ├── substack-adapter.js  # Substack 适配器
│   │   ├── youtube-adapter.js   # YouTube 适配器（innertube API 拉评论）
│   │   └── adapter-registry.js  # URL → adapter 注册表
│   └── options/
│       ├── options.html         # 设置页面
│       ├── options.js           # 设置页面逻辑
│       └── options-styles.css   # 设置页面样式
└── images/                      # 扩展图标
```

## 核心模块详解

### 1. HNEnhancer (src/hn-enhancer.js)
**作用**: 主控制器类，协调所有功能并初始化组件

**关键功能**:
- 检测页面类型（首页 vs 评论页）
- 初始化所有子组件
- 设置键盘快捷键
- 管理评论导航和交互
- **近期更新**: 添加 `injectFocusButton` 方法，允许用户手动设置评论焦点

**关键方法**:
- `constructor()`: 初始化所有组件
- `setupKeyBoardShortcuts()`: 设置键盘事件监听
- `initCommentsPageNavigation()`: 初始化评论页导航
- `initHomePageNavigation()`: 初始化首页导航
- `injectFocusButton(comment)`: 注入聚焦按钮

**依赖关系**:

- 依赖所有其他模块
- 作为中央协调器

### 2. ApiClient (src/api-client.js)

**作用**: 处理与后台脚本的通信

**关键功能**:

- 发送消息到后台脚本
- 获取用户信息
- 获取 HN 评论数据

**关键方法**:

- `sendBackgroundMessage(type, data)`: 发送后台消息
- `fetchUserInfo(username)`: 获取用户信息
- `fetchHNCommentsFromAPI(itemId)`: 获取评论数据

### 3. Summarization (src/summarization.js)

**作用**: 处理 AI 摘要功能

**关键功能**:

- 支持多种 AI 提供商（OpenAI、Anthropic、Gemini、DeepSeek、OpenAI Router）
- 摘要评论线程
- 摘要整个帖子
- 可配置的参数（max_tokens、temperature）

**关键方法**:

- `summarizeThread(commentElement)`: 摘要评论线程
- `summarizeAllComments()`: 摘要所有评论
- `getAIProviderModel()`: 获取 AI 提供商配置
- `summarizeUsingOpenAI()`, `summarizeUsingAnthropic()` 等: 特定提供商的摘要方法

**配置参数**:

- `maxTokens`: 最大 token 数量（默认 100000）
- `temperature`: 温度参数（默认 0.7）

### 4. ChatModal (src/chat-modal.js)

**作用**: 提供与 AI 的聊天功能

**关键功能**:

- 评论级聊天
- 帖子级聊天
- 上下文切换（父评论、后代评论、子评论）
- 聊天历史持久化
- 评论引用和跳转

**关键方法**:

- `open(commentElement, postId)`: 打开评论聊天
- `openForPost(postId)`: 打开帖子聊天
- `_gatherContextAndInitiateChat()`: 收集上下文并初始化聊天
- `_sendMessageToAI()`: 发送消息到 AI

### 5. SummaryPanel (src/summary-panel.js)

**作用**: 可调整大小的摘要显示面板

**关键功能**:

- 显示摘要内容
- 可调整大小
- 响应式设计

**关键方法**:

- `toggle()`: 切换面板显示
- `updateContent()`: 更新面板内容
- `setupResizeHandlers()`: 设置调整大小处理器

### 6. Navigation (src/navigation.js)

**作用**: 处理导航功能

**关键功能**:

- 帖子导航（首页）
- 评论导航（评论页）
- 当前项目高亮
- 处理 `focus` 按钮点击事件

**关键方法**:

- `navigateToPost(direction)`: 导航到帖子
- `navigateToFirstComment()`: 导航到第一个评论
- `setCurrentComment()`: 设置当前评论

### 7. DomUtils (src/dom-utils.js)

**作用**: DOM 操作和数据提取工具

**关键功能**:

- 提取评论数据（ID、作者、文本）
- 计算评论统计
- 获取评论上下文和后代
- 格式化评论供 LLM 使用

**关键方法**:

- `getCommentId()`, `getCommentAuthor()`, `getCommentText()`: 提取评论信息
- `getCommentContext()`: 获取评论上下文
- `getDescendantComments()`: 获取后代评论
- `calculateCommentStatistics()`: 计算评论统计
- `formatCommentForLLM()`: 格式化评论供 LLM 使用

### 8. HNState (src/hn-state.js)

**作用**: 状态持久化管理

**关键功能**:

- 保存/获取最后查看的帖子
- 保存/获取聊天历史

**关键方法**:

- `saveLastSeenPostId()`, `getLastSeenPostId()`: 帖子状态管理
- `saveChatHistory()`, `getChatHistory()`: 聊天历史管理

### 9. AuthorTracking (src/author-tracking.js)

**作用**: 作者跟踪和导航

**关键功能**:

- 创建作者评论映射
- 在同一作者的评论之间导航
- 缓存手动查询得到的作者资料

**关键方法**:

- `createAuthorCommentsMap()`: 创建作者评论映射
- `navigateAuthorComments()`: 导航作者评论

### 10. UIComponents (src/ui-components.js)

**作用**: UI 组件创建和管理

**关键功能**:

- 创建帮助模态框
- 创建统计面板
- 注入摘要和聊天链接

**关键方法**:

- `createHelpModal()`: 创建帮助模态框
- `createStatisticsPanel()`: 创建统计面板
- `injectSummarizePostLink()`, `injectChatPostLink()`: 注入链接

### 11. MarkdownUtils (src/markdown-utils.js)

**作用**: Markdown 处理工具

**关键功能**:

- 将 Markdown 转换为 HTML
- 处理评论路径引用
- 清理锚标签

**关键方法**:

- `convertMarkdownToHTML()`: Markdown 到 HTML 转换
- `replacePathsWithCommentLinks()`: 替换路径为评论链接

### 12. HN 请求边界

- HN 限流页保持原样；扩展不挂载增强界面，不定时或跨标签重试。
- HN 的 `hn.js` 在登录后每次原生 `.togg` 点击都发送 `GET /collapse`。扩展的批量折叠、键盘 `c`（评论页）和跳转自动展开统一调用 `HnAdapter.setBlocksCollapsed()`，只修改当前页面；用户手动点击原生折叠按钮不受拦截。不要对 `.togg` 调用 `.click()`，也不要尝试覆盖隔离世界里的 `window.collapse`。
- HN 帖子页默认打开摘要侧栏并查询 hncompanion Server 摘要；`settings.autoSummary === true` 时改选 Local，有本地缓存直接展示、无缓存才自动生成，且自动流程不预取 Server。手动 Summary/切换会使待完成的自动打开失效；作者悬停不请求资料，手动 Fetch Karma 继续使用 Algolia（非 HN 主站）。
- 自动打开只对 HN 生效（2026-12-12）：YouTube / Substack 不自动打开、不自动生成，摘要只能由用户手动触发（`s` 键或 Hub 面板的 Summary 按钮）。
- 摘要面板的开关：`s` 键与 Hub 面板的 Summary 按钮行为一致——面板已开则关闭。用户主动关闭后（`SummaryPanel.userClosed`），后续流式/缓存渲染不再把面板顶开；任何显式打开都会清除该标记。
- `dispose()` 会移除 keydown 监听并释放 `window.__HNEnhancerKeydownBound`，否则 SPA 跨 adapter 导航（如 YouTube 首页 → watch 页）后新建的 enhancer 拿不到任何快捷键，`s` 失效、面板无法开关。
- 历史测试只比较过静态资源和文档请求，不能用来排除 `/collapse` 或推断首次 503 来自共享出口。

## 多站点架构 (2025-07-24)

### SiteAdapter 抽象层

扩展现在通过 `SiteAdapter` 抽象类支持多个网站。每个站点只需实现一个 adapter，无需修改核心代码。

**核心理念**:
- 每个站点有一个 `SiteAdapter` 子类，封装所有 DOM 查询和页面结构差异
- `AdapterRegistry` 根据 URL 自动选择正确的 adapter
- 核心模块（`DomUtils`、`Summarization`、`ChatModal`、`SummaryPanel`）通过 adapter 获取站点特定数据

**Adapter 关键方法**:
| 方法 | 用途 |
|------|------|
| `getSiteKey()` | 唯一站点标识符 (e.g. `news.ycombinator.com`) |
| `matches(url)` | 判断 URL 是否匹配 |
| `getPostId()` | 提取帖子 ID |
| `getCommentBlocks()` | 获取所有评论块 DOM 元素 |
| `getCommentId(block)` | 从评论块提取 ID |
| `getCommentAuthor(block)` | 从评论块提取作者名 |
| `getCommentText(block)` | 从评论块提取文本内容 |
| `getBlockPermalink(block)` | 获取评论的永久链接 |
| `getInjectTarget(block)` | 返回注入 "summarize" / "chat" 链接的目标元素 |
| `getPageActionAnchor()` | 返回注入页面级操作链接的目标元素 |
| `resolveBlockByRef(ref)` | 将引用字符串解析为 DOM 元素（用于锚点跳转） |
| `getSystemMessage()` | LLM 系统提示词 |
| `getPromptContext()` | 页面上下文描述（用于聊天） |

**已支持的站点**:
- ✅ Hacker News (`news.ycombinator.com`) — `HnAdapter`
- 🧪 Substack (`*.substack.com`) — `SubstackAdapter`（**选择器未经实际 Substack 页面测试**）
- ✅ YouTube (`*.youtube.com/watch`) — `YouTubeAdapter`（评论经 innertube API 按需拉取，非 DOM）

**添加新站点的步骤**:
1. 创建 `src/adapters/new-site-adapter.js`，继承 `SiteAdapter`
2. 实现所有抽象方法
3. 在 `adapter-registry.js` 末尾注册：`window.AdapterRegistry.register(new NewSiteAdapter());`
4. 在 `manifest.*.json` 中添加匹配 URL 和 host_permissions
5. 更新 `build.js` 的 `copySrcDirectory`（已自动处理 `src/adapters/*.js`）

**文件加载顺序**（关键 — 无 bundler，靠 manifest `js` 数组顺序）:
1. `hn-state.js` → `api-client.js` → ... → 所有核心模块
2. `site-adapter.js` → 各站点 adapter → `adapter-registry.js`
3. `hn-enhancer.js`（最后，因为构造函数需要 `AdapterRegistry`）

**HN 专属功能隔离**:
- `initCommentsPageNavigation()` 通过 `isHN = this.adapter?.getSiteKey() === 'news.ycombinator.com'` 判断
- 作者跟踪、导航快捷键、统计面板、书签等仅在 HN 上激活
- `[#N]` 评论引用格式在所有站点通用

## 后台脚本 (background.js)

**作用**: 处理跨域 API 请求和权限管理

**关键功能**:

- 处理各种 AI 提供商的 API 请求
- 管理 API 密钥和配置
- 处理 CORS 限制

**支持的 AI 提供商**:

- OpenAI (GPT-3.5, GPT-4)
- Anthropic (Claude 系列)
- Google Gemini
- DeepSeek
- OpenAI Router（OpenAI 兼容代理）
- Chrome 内置 AI
- Ollama (本地模型)

**关键处理器**:

- `handleOpenAIRequest()`: 处理 OpenAI 请求
- `handleAnthropicRequest()`: 处理 Anthropic 请求
- `handleGeminiRequest()`: 处理 Gemini 请求
- 等等...

## AI 提供商管理经验

### 提供商架构理解

每个 AI 提供商集成都遵循一致的模式：

1. 后台脚本中的 API 请求处理器
2. summarization.js 中的摘要方法
3. options.html 中的 UI 配置部分
4. options.js 中的设置管理
5. 清单文件中的 API 端点权限
6. 测试配置支持

### AI 提供商移除经验 (2025-01-11)
**任务**: 从代码库中移除 Ollama、Chrome 内置 AI 和 OpenRouter 提供商
**修改的关键文件**:
- [`background.js`](background.js) - 移除消息处理器和 API 请求函数
- [`src/summarization.js`](src/summarization.js) - 移除特定提供商的摘要方法和 switch cases
- [`src/options/options.html`](src/options/options.html) - 移除已移除提供商的 UI 部分
- [`src/options/options.js`](src/options/options.js) - 移除设置处理和测试配置
- [`manifest.chrome.json`](manifest.chrome.json) & [`manifest.firefox.json`](manifest.firefox.json) - 移除主机权限
- [`src/chat-modal.js`](src/chat-modal.js) - 移除 Chrome AI 会话管理

**系统化移除流程**:

1. 从 [`background.js`](background.js) 移除消息处理器
2. 移除 API 请求处理器函数
3. 从聊天请求路由器移除 switch cases
4. 移除特定提供商的摘要方法
5. 从选项页面移除 UI 部分
6. 从 [`options.js`](src/options/options.js) 移除设置处理
7. 移除测试配置
8. 移除清单权限
9. 清理任何特定提供商的会话管理 (Chrome AI 案例)

**重要注意事项**:

- 移除之前的默认提供商时应更新默认提供商回退
- 错误消息和帮助文本应更新以移除对已移除提供商的引用
- 需要清理速率限制和特定提供商的逻辑
- 会话管理是特定于提供商的 (Chrome AI 有特殊的会话处理)

### 流式实现 (2025-01-11)

**任务**: 为 LLM 响应添加流式支持
**添加的关键功能**:
- 设置 UI 中的流式配置切换
- OpenAI 和 Anthropic 提供商的流式支持
- 流式期间的实时 UI 更新
- 禁用时回退到非流式模式

**实现细节**:

**1. 设置集成**:

- 在 [`src/options/options.html`](src/options/options.html) 中添加流式切换 (复选框控件)
- 更新 [`src/options/options.js`](src/options/options.js) 以保存/加载流式偏好
- 设置存储为 chrome.storage 中的 `streamingEnabled` 布尔值

**2. 后台脚本更新**:

- 修改 [`background.js`](background.js) 以处理流式 API 请求
- 添加 `handleStreamingMessage()` 函数处理流式响应
- 更新 OpenAI 和 Anthropic API 处理器以支持流式模式
- 向 API 负载添加流式参数 (设置 `stream: true`)

**3. 摘要模块**:

- 更新 [`src/summarization.js`](src/summarization.js) 以将流式设置传递给 API 调用
- 添加 `handleStreamingResponse()` 方法处理流式数据
- 修改 `summarizeUsingOpenAI()` 和 `summarizeUsingAnthropic()` 以支持流式
- 流式期间的实时 UI 更新，渐进式文本显示

**4. 流式流程**:

- 启用时: API 请求包含 `streaming: true` 参数
- 后台脚本返回流式响应对象
- UI 随着块的到达逐步更新
- 流完成时显示最终摘要

**提供商支持**:

- ✅ OpenAI: 完整的流式支持，带有增量内容
- ✅ Anthropic: 完整的流式支持，带有内容块
- ✅ OpenAI Router: 完整的流式支持，带有增量内容 (兼容 OpenAI 格式)
- ❌ Gemini: 未实现 (未来增强)
- ❌ DeepSeek: 未实现 (未来增强)

### 流式实现修复 (2025-07-14)

**问题**: 流式卡住或失败，出现 "Receiving end does not exist" 错误
**问题描述**: 启用流式时，摘要要么不出现，要么进程失败，后台控制台出现 `Could not establish connection` 错误。这是由扩展消息传递系统中的竞争条件引起的。

**根本原因分析**:

1. **错误的消息处理**: [`background.js`](background.js) 中的初始实现试图多次使用单个 `sendResponse` 回调发送每个流块，这是 Chrome 扩展 API 不允许的。
2. **竞争条件**: 内容脚本 ([`src/summarization.js`](src/summarization.js)) 一旦后台脚本发出流 "完成" 信号就拆除其消息监听器。然而，后台脚本同时发送最终数据块，这会失败，因为接收端的监听器不再存在。

**应用的修复**:

- **[`background.js`](background.js)**:
  - 修改 `handleStreamingMessage` 函数，使用 `chrome.tabs.sendMessage(tabId, ...)` 直接向发起请求的特定标签页发送流块。这需要将 `sender` 对象传递到函数中以获取 `tab.id`。
  - 这种更改通过针对特定接收器使通信更加健壮，防止在通用 `chrome.runtime.onMessage` 监听器过早关闭时消息丢失。
- **[`src/summarization.js`](src/summarization.js)**:
  - 完全重构 `handleStreamingResponse` 函数以使用 `Promise`。
  - 这种新方法确保消息监听器在整个流式过程中保持活跃。
  - `Promise` 只在后台脚本确认流完全完成 (`done: true`) 后解析，防止监听器过早移除。

**关键学习**:

- **Chrome 扩展消息传递**: 对于流式或多响应场景，单个 `onMessage` -> `sendResponse` 流程是不够的。后台脚本必须向内容脚本中的持久监听器发送多个消息。
- **目标消息传递**: 使用带有特定 `tabId` 的 `chrome.tabs.sendMessage` 比通用 `chrome.runtime.sendMessage` 更可靠用于后台到内容脚本通信。
- **异步控制流**: 管理像流式这样的异步操作需要仔细的控制流。在客户端使用 Promise 包装整个流式生命周期确保清理 (如移除监听器) 只在所有操作完全完成后发生。

### AI 提供商集成指南
HN Enhancer 扩展遵循模块化架构进行 AI 提供商集成：

**核心组件**:

1. **Background Script** (`background.js`)
   - 处理所有外部 API 调用（CORS 限制）
   - 包含提供商特定的请求处理器
   - 路由聊天请求到适当的提供商
   - 管理模型获取功能

2. **Summarization Module** (`src/summarization.js`)
   - 包含提供商特定的摘要方法
   - 处理 token 限制和文本处理
   - 管理 UI 更新和错误处理

3. **Options Page** (`src/options/options.html` + `src/options/options.js`)
   - 提供商配置的用户界面
   - API 密钥管理
   - 模型选择和测试

4. **Chat Modal** (`src/chat-modal.js`)
   - 处理对话式 AI 交互
   - 发送通用聊天请求，由后台脚本路由

## Cross-device config sync (WebDAV)

`src/config-sync.js` 把用户配置镜像到 WebDAV 服务器上的单个 JSON 文件，用于 Chrome / Arc / Orion / 未来 Firefox 之间互通（`chrome.storage.sync` 只在同一 Google 账号的 Chromium 内生效，换浏览器就断）。

- **同步区段只有 4 个**：`settings`、`substackCustomDomains`（sync 区）、`bookmarkedAuthors`、`savedComments`（local 区）。摘要缓存、聊天历史、karma 统计永不同步。
- **合并**：用 `chrome.storage.local.configSyncState.base`（上次同步快照）做三方合并——只有「本地自上次同步后未改动」的字段才接受远端值，所以陈旧设备不会覆盖别人的新改动；真正冲突的字段保留本地值，并记录到 `state.conflicts`（选项页可见）。删除靠同一规则传播（对方未改动则接受删除）。
- **远端文件** `hn-enhancer-sync.json`：`{schema, rev, updatedAt, device, sections:{settings,domains,authors,comments}}`，纯 JSON，可手工查看/修改。
- **网络只在 background 做**：manifest 的 `<all_urls>` host permission 让 service worker 的 fetch 不受 CORS 限制（content script 里 fetch 会被页面 CORS 挡）。触发点：4 个区段的 `storage.onChanged`（4s 防抖）、`chrome.alarms` 周期同步（默认 10 分钟，需 `alarms` 权限）、浏览器启动、选项页「Sync Now」。
- **凭据**存 `chrome.storage.local.configSyncConfig`，不参与同步（否则新设备没有凭据可拉）。选项页留空密码表示保持原值。
- **AList WebDAV 没有条件写**：实测 `If-Match: "bogus"` 仍返回 201，所以不能用 ETag 做乐观锁；并发窗口靠「本地未改动才接受远端」抵消。
- **AList 的 WebDAV 根是只读的**：`MKCOL /dav/<x>/` 返回 405、`PUT /dav/<x>/f.json` 返回 404，只有挂载点（`/dav/magpie-sync`、`/dav/Documents`、`/dav/Downloads`）里面才能建目录/写文件。所以 `baseUrl` 要写到挂载点为止，`directory` 再往下分一层：本机专用的挂载点是 `/sync`（AList Local 存储 id 7 → 宿主机 `~/projects/alist/data/sync`，2026-11-07 建，专门放扩展/工具同步文件），即 `baseUrl=https://mathemac-mini.tailb0587a.ts.net/dav/sync` + `directory=hn-enhancer`（写成 `baseUrl=…/dav` + `directory=hn-enhancer` 会 404；`…/dav` + `directory=sync/hn-enhancer` 也等效）。
- **目录 URL 不能走 `_url()`**：`_url()` 会把 `config.directory` 再拼到前面，只适合文件等「目录内相对路径」；`ensureDirectory()` 用 `_baseUrl()`（相对 `baseUrl` 直接拼），否则会建出 `…/hn-enhancer/hn-enhancer` 这种重复层级。
- **405 不等于「目录已存在」**：AList 对只读根也回 405。`ensureDirectory()` 收到 404/405/409 一律先用 `PROPFIND Depth: 0` 确认是否真的存在，不存在就抛带提示的错误，不能静默放过（否则最后只在 PUT 里看到一个没头没脑的 404）。
- **测试**：`scripts/config-sync-merge.test.js`（合并语义单元测试 + 两设备端到端，chrome.storage 与 WebDAV 均为内存 mock；mock 用 `dirs` 集合模拟目录，`mkcolStatus` 选项模拟「拒绝 MKCOL 的只读根」）。跑法：`NODE_OPTIONS=--experimental-vm-modules npx jest scripts/config-sync-merge.test.js`。

## Caching Lessons Learned

### 1. Storage Mechanism
- **`chrome.storage.local`**: Ideal for larger amounts of data (like cached summaries or chat history) that need to persist across browser sessions. It's asynchronous and provides good performance for extensions.
- **`chrome.storage.sync`**: Useful for user settings that need to synchronize across different instances of the browser (e.g., across multiple devices). It has stricter size limits than `local` storage.

### 2. Context and Permissions
- **Content Scripts vs. Background Scripts**: Content scripts (which interact with web pages) do NOT have direct access to `chrome.storage` APIs. Only background scripts (service workers) have direct access.
- **Communication**: To store or retrieve data from content scripts, messages must be sent to the background script using `chrome.runtime.sendMessage`.

### 3. Designing Caching Keys
- **Specificity**: Keys must be unique enough to differentiate distinct pieces of cached data. For example, a summary of a full post should have a different key than a summary of a specific comment thread, even if they share the same `postId`.
- **Parameters in Keys**: Include relevant parameters in the key to ensure uniqueness (e.g., `postId`, `commentId`, `AIProvider`, `model`, `language`). This ensures that if any of these parameters change, a new summary is generated or retrieved from a different cache entry.

### 4. Cache Invalidation and Management
- **Expiration**: Implement a mechanism to expire old cache entries (e.g., based on timestamp) to prevent stale data and manage storage space.
- **Manual Clearing**: Provide UI options for users to manually clear the cache, giving them control over their stored data.
- **Cache Statistics**: Offer statistics (e.g., total entries, size, expired entries) to give users visibility into the cache's state.

### 5. Error Handling
- **Graceful Degradation**: If caching fails (e.g., storage error), the core functionality (summarization in this case) should still work. Don't let caching errors block the main user experience.

### 6. Performance Considerations
- **Asynchronous Operations**: All `chrome.storage` operations are asynchronous, so use `async/await` to handle them properly.
- **Minimize Reads/Writes**: While `chrome.storage` is optimized, frequent or large reads/writes can still impact performance. Cache data in memory for short-term use if appropriate.

### Example Keying Strategy for Summaries
- **Full Post Summary**: `summary_${postId}_post_${provider}_${model}_${language}`
- **Comment Thread Summary**: `summary_${postId}_${commentId}_${provider}_${model}_${language}`

This ensures that summaries for the entire post and for specific comments are stored and retrieved independently, even if they belong to the same post.

## Summarization Caching - Current Issue and Progress
### Issue Description
The current summarization caching implementation mixes summaries for entire posts with summaries for individual comment threads. This occurs because the `summarizeThread` function, intended for individual comment threads, was still using `getHNThread` which retrieves the entire post's content. As a result, the caching key generated (`postId` with a `null` `commentId` because `getCurrentCommentId` incorrectly determined it was a full post summary) was not unique for sub-thread summaries, leading to overwriting or incorrect retrieval.

### Problematic Code Location
- `src/summarization.js`: `summarizeThread` and `summarizeTextWithAI`
- `src/hn-state.js`: `getSummary` and `saveSummary` were functioning correctly but were provided with an ambiguous `commentId`.

### OpenAI Router Protocol Selection (2026-08-03)
**Feature**: The OpenAI Router provider can now choose the wire protocol: `chat-completions` (OpenAI compatible) / `messages` (Anthropic) / `responses` (OpenAI Responses).
- `src/options/options.html` + `src/options/options.js`: "API Protocol" dropdown in the OpenAI Router section; URL preview follows the selected protocol; saved as `settings["openai-router"].protocol`.
- `background.js`: `handleOpenAIRouterRequest` dispatches on `data.protocol`. Payload builders (`buildRouterPayload`) convert the shared OpenAI-style `messages` into Anthropic (`system` + `messages` + `max_tokens`, `x-api-key` header) or Responses (`instructions` + `input` + `max_output_tokens`, Bearer) shapes. Responses are normalized back to `{choices:[{message:{content}}]}`; streaming is wrapped via `wrapStreamForProtocol` (TransformStream) to emit chat-shape `choices[0].delta.content` chunks + `data: [DONE]` — **content scripts stay protocol-agnostic**.
- `src/summarization.js` / `src/chat-modal.js`: pass `protocol` + `maxTokens` through requestData (protocol comes from FETCH_AI_SETTINGS).
- **Gotchas (opencode-go)**: messages endpoint requires `x-api-key` header (Bearer → "Missing API key"); Responses `input` items need content as `input_text` array (bare string → upstream 500/403); `include: ["usage"]` breaks responses requests (use default usage in `response.completed`); non-streaming responses may omit top-level `output_text` — fall back to walking `output[]` message items.

### OpenAI Router Protocol Resolution & Save Fix (2026-09-20)
**Bug 1 — streaming summary 404**: `src/router-model-config.js` maps model IDs to wire protocols, but the mapping was applied to *any* configured base URL. With a DashScope endpoint (`https://dashscope.aliyuncs.com/compatible-mode`) and a model such as `qwen3.8-flash` (mapped to `messages`), requests went to `/v1/messages`, which DashScope answers with a 404 and an empty body — the exact `OpenAI Router API Error: HTTP error code: 404` symptom. The table only describes the OpenCode Go router (`opencode.ai`), the only gateway known to publish all three surfaces.
**Bug 2 — Save did nothing**: `saveSettings()` read `#max-youtube-comments`, an input that commit c48cd5b documented in AGENTS.md but never added to `options.html`, so `null.value` threw *before* the `try` block. Nothing was written and no error surfaced (the read path was guarded by `if (settings.maxYouTubeComments !== undefined)`, and the URL field falls back to its HTML default), which is why a refresh kept showing the old values.
**Fix / rule**: `getHNOpenAIRouterProtocol(model, override, baseUrl)` in `src/router-model-config.js` is now the single source of truth for the wire protocol — explicit pin > model metadata (only on `opencode.ai`) > `/v1/chat/completions`. A pin that merely repeats the model metadata on a gateway that does not publish that surface is treated as a legacy auto-derived leftover and ignored. `normalizeHNOpenAIRouterBaseUrl()` strips trailing slashes and a pasted API path (`/v1`, `/v1/chat/completions`, `/v1/models`, …) so appending `/v1/...` cannot duplicate a path. `background.js` resolves protocol + base URL through those helpers; `options.js` reads form fields via `fieldValue`/`fieldChecked` and surfaces save failures with `alert`; the API Protocol dropdown gained an `auto` option and is enabled again as an escape hatch.
- **Don't** re-couple the model table to arbitrary gateways, and never read save-path form fields with a bare `getElementById(id).value`.

### Protocol Choice Honoured + Silent Save Block Fix (2026-10-05)
**Bug 1 — a picked protocol was ignored**: `getHNOpenAIRouterProtocol()` dropped a pin whenever it merely repeated the model table entry on a gateway that is not `opencode.ai` (e.g. `qwen3.8-flash` + `messages` on DashScope), so the select silently reverted to `auto` after reload and the request went to `/v1/chat/completions` (`src/options/options.js` `resolveStoredProtocol` → `auto`; `background.js` `FETCH_AI_SETTINGS` → chat-completions).
**Fix**: the settings object now carries `"openai-router".protocolVersion = HN_OPENAI_ROUTER_PROTOCOL_VERSION` (2), written by `saveSettings()`. `getHNOpenAIRouterProtocol(model, override, baseUrl, legacyAutoProtocol)` honours any valid pin when `legacyAutoProtocol === false`; the old "auto-derived leftover" heuristic only applies to settings without the marker (`isHNLegacyRouterProtocolSettings`). Legacy settings therefore load as `auto` once, and every save after that pins exactly what the user picked. Only the *source* call sites pass `legacy` (`FETCH_AI_SETTINGS`, `resolveStoredProtocol`, the `handleChatRequest` fallback); `handleOpenAIRouterRequest` treats an incoming `data.protocol` as already resolved.
**Bug 2 — Save did nothing with no message**: `<input type="number">` constraint validation (`min`/`max`/`step`, e.g. common Max Tokens values such as `8192`, or Temperature `0.75`) blocked form submission. Invalid inputs loaded from storage blocked *every* later save, so a model change looked unsaved (button stayed `Save`, nothing written).
**Fix**: the options `<form>` is `novalidate`; `saveSettings()` reads numbers through `numberField(id, {min, max, fallback, integer})`, which clamps out-of-range values in place and lists any clamped field in an `alert` after a successful save. In-range values (including `8192`, `0.75`) are stored verbatim.

## Recent Updates (2025-12-05)

### Manual Focus for Comment Navigation
**Feature**: Added a "focus" button to each comment header.
**Purpose**: Allows users to manually set the current focus point for keyboard navigation (`j`/`k` keys) by clicking a button, rather than having to navigate sequentially or use the mouse to find the author element.
**Changes**:
- `src/hn-enhancer.js`: Added `injectFocusButton()` method and called it during comment initialization.
- `src/styles.css`: Added styles for the `.focus-node-link` class.
- `src/navigation.js`: `setCurrentComment` accepts a second parameter `scrollIntoView` (default `true`). The focus button calls this with `false` to avoid unnecessary scrolling when the user is already looking at the comment.

### Root-Level Toggle Behaviour & Karma Fetch Throttling (2025-12-11)
**Root toggle update**: The "Toggle GC" control now flips only the immediate child comments beneath each root. It inspects the first child to decide between collapse/expand and never touches deeper descendants, so root-level toggles no longer cascade unexpectedly.
- `src/hn-enhancer.js`: `toggleGrandchildrenForAllRoots()` now flattens root comments into their direct children and passes the direct children as one local batch to `HnAdapter.setBlocksCollapsed()`.

**Karma fetch throttling**: Manual karma lookup checks up to 20 authors per run against Algolia and caches their profiles.
- `src/hn-enhancer.js`: `buildKarmaStatistics()` scans at most `KARMA_FETCH_SCAN_LIMIT = 20` root authors and pauses `KARMA_FETCH_DELAY_MS = 2000` between uncached fetches (≈40 seconds worst case).
- `src/author-tracking.js`: `AuthorTracking.USER_INFO_CACHE_TTL_MS` is 30 days, while `HNEnhancer.KARMA_ERROR_CACHE_TTL_MS = 30000` ms softens retries after failures.

### OpenAI Router Configuration & Streaming Test Fix (2025-12-19)
**OpenAI Router naming**: Renamed "Local Router" to "OpenAI Router" in the UI to clarify its purpose as an OpenAI-compatible proxy.
- `src/options/options.html`: Updated all labels, tooltips, and help text to use "OpenAI Router"
- `AGENTS.md`: Updated documentation to reflect the new naming convention

**Configurable base URL**: Added URL configuration field for the OpenAI Router.
- `src/options/options.html`: Added input field with ID `router-url` for custom router URL (default: `https://opencode.ai/zen/go`)
- `src/options/options.js`: Added URL to settings save/load and test connection
- `background.js`: Updated `handleOpenAIRouterRequest` to use configurable URL with fallback to default

**Streaming test connection fix**: Fixed UI not showing success for streaming responses.
- `src/options/options.js`: Added check for `response?.streaming || response?.success` to properly display success for streaming responses
- `background.js`: Updated `handleOpenAIRequest` to always use streaming handler when `streaming: true`

**Temperature removal**: Stopped sending temperature parameter for OpenAI Router requests.
- `src/summarization.js`: Removed temperature from request building for OpenAI Router
- `background.js`: Removed temperature from `handleOpenAIRouterRequest` and `handleOpenAIRequest`
- `src/options/options.js`: Temperature is still saved in settings but not sent in test requests

**Include usage flag**: Added `include_usage: true` to all requests for token usage tracking.
- `src/options/options.js`: Added `include_usage: true` to all provider test data
- `src/summarization.js`: Added `include_usage: true` to request building
- `background.js`: Added logic to include usage flag in payload when present

**Important note**: The codebase has been fully renamed from "litellm" to "openai-router" in variable names, message types, and internal references. The provider ID is now `openai-router` (previously `litellm`), message types are `OPENAI_ROUTER_API_REQUEST` / `FETCH_OPENAI_ROUTER_MODELS`, and handler functions are `handleOpenAIRouterRequest` / `handleFetchOpenAIRouterModels`.

### HubPanel Adapter Pattern & Substack Selector Fix (2025-12-24)
**HubPanel refactored**: Removed hardcoded HTML buttons from HubPanel. Now uses `setupHubButtons()` to create universal buttons (Summary, Options), then appends site-specific buttons via `adapter.getHubButtons(enhancer)`.
- `src/hub-panel.js`: `setupHubButtons()` replaces inline HTML; buttons are built programmatically.
- `src/adapters/site-adapter.js`: Added `getHubButtons(_enhancer)` base method returning `[]`.
- `src/adapters/hn-adapter.js`: Returns Authors, Saved, Favorite HN buttons.
- `src/adapters/substack-adapter.js`: Returns Save button (TODO: implement bookmarking).

**Substack selectors rewritten**: Based on real DOM dumps from `https://*.substack.com/p/*` pages.
- `getCommentBlocks()`: `.comment` (top-level only; never `[data-hn-block-hash]` — that attr is extension-set)
- `getInjectTarget()`: `.comment-anchor`
- `getBlockAuthor()`: `.comment-author-name a`
- `getBlockText()`: `.comment-body`
- `getPageActionAnchor()`: `.post-header .meta-EgzBVA`

**HN-specific feature gating**: `injectSummarizePostLink()`, `injectChatPostLink()`, `injectToggleGrandchildrenRootLink()`, and `addCacheIndicators()` are now gated behind `isHN` check in `initCommentsPageNavigation()`.

**Dedup check added**: `injectSummarizeThreadLinks()` now checks for existing `.summarize-thread-link` before injecting, preventing duplicate links per comment.

**Injection pattern rule**: All `inject*` methods must include a dedup check (query for existing class/data attribute) before creating and appending elements.

**Selector gotcha — dataset attributes in initial selectors**: A `[data-x="y"]` attribute that the extension sets via `el.dataset.x = ...` does NOT exist in the original DOM on page load. Using such a selector in `getCommentBlocks()` / `getChildBlocks()` etc. will return 0 elements until the extension touches them — making the whole adapter appear broken on first load. Always use class/tag selectors for initial detection; use the dataset attribute only as an internal dedup/marker key.

### Substack Summary & Adapter Hooks (2025-07-24)
**Two page modes**: Article (`/p/slug`) summarizes post + inline comments; dedicated comments page (`/p/slug/comments`) summarizes comment thread only.
- `SubstackAdapter.isDedicatedCommentsPage()` vs `isCommentsPage()` (both init comment navigation).
- `shouldIncludePostInSummary()` — false on dedicated comments page.
- `shouldAutoGeneratePostSummary()` — article needs `getPostText()`; comments page needs visible comment blocks.

**Comment IDs**: Use Substack's native `.comment-anchor` id (`comment-298895672`), not content hash. `resolveBlockByRef()` supports `post`, dotted paths (`1.2.3`), and `comment-*` ids.

**Server tab gating**: `adapter.supportsServerSummary()` — true only for HN (`hncompanion.com` cache). Other sites hide Local/Server tabs and skip server fetch.

**Summary panel mount**: Non-HN sites mount on `document.body` with `.summary-panel-fixed` (400px right side); HN keeps flex layout inside `.main-content-wrapper`.

**SiteAdapter hooks for summary behavior**: `getPostText()`, `shouldIncludePostInSummary()`, `shouldAutoGeneratePostSummary()`, `supportsServerSummary()`, `getPostSummaryCacheId()`, site-specific `getSystemMessage()` / `getUserMessageTemplate()`.

**Separate cache keys (Substack)**: `getPostSummaryCacheId()` returns `'article'` on post pages and `'comments'` on `/comments` pages (HN uses `null` → `_post`). Cached summaries show provider/model/duration/timestamp via `_metaFromLocalCache()` in the LOCAL badge row.

**Summary link jumps**: `_scrollAndFlashSummaryTarget()` highlights `.comment-content` / `.comment-body` (not empty `.comment-anchor` divs).

### Prompt Templates (`src/prompts.js`, 2025-07-24)

All LLM summarization prompts live in `src/prompts.js` as `window.HNPrompts`. Loaded in manifest **before** adapters; adapters delegate via `getSystemMessage()` / `getUserMessageTemplate()` / `getPostSummary*()`.

**Sets**: `HNPrompts.hn` (thread), `HNPrompts.substack.article` (structured article extraction), `HNPrompts.substack.comments` (comment thread).

**Content injection**: User templates are instructions only; `summarization.js` appends title/body or comments via `getUserMessage()` / `_getPostSummaryUserMessage()`.

### SPA URL Change Detection (2025-07-24)

Substack uses client-side routing (`pushState` / `replaceState`). When navigating between article and comments pages on the same post, the content script doesn't re-run and the old summary panel persists with stale content.

**Fix**: `initCommentsPageNavigation()` adds a `MutationObserver` on `document.body` for non-HN sites. When `location.href` changes, it:
1. Closes the summary panel (`.toggle()`)
2. Clears the summarization view state (`_clearViewState()`) after a 300ms delay to let Substack re-render

This ensures the summary panel doesn't show stale content from the previous page. Users can then click Summary again to load the cached summary for the new page.

### Multi-Turn Post-Body Chat (2026-07-24)

Extended the chat modal so sites that summarize an *article body* (not a comment thread) get a multi-turn Q&A experience: Post / Summary / Post+Summary contexts, with cached summary as an option that appears only when one exists.

**Three new abstract hooks on `SiteAdapter`:**
| Method | Purpose |
|---|---|
| `getChatContextOptions(enhancer)` | Async. Return `[{id, label, group, requiresSummary?}]`. `group: 'comment'` for per-comment flows, `'post'` for whole-post flows. |
| `getCachedPostSummary(enhancer)` | Async. Return the most recent cached summary for the current post, or null. ChatModal uses this to filter options with `requiresSummary: true`. |
| `getChatSystemMessage()` | Return a site-specific chat system prompt (e.g. Substack's reading-companion prompt with `[P#]` citation guidance). |

**ChatModal refactor — dynamic, adapter-driven radios:**
- `_rebuildContextOptions(options)` — wipes and re-creates the radio group from an options array. Each option's `group` becomes the radio's `data-group`.
- `_setVisibleContextGroup(group)` — generic show/hide filter; returns the first visible value (used as the open-time default).
- `_dispatchGather(contextType)` — routes to one of three gather methods based on the option's `group` (NOT a hardcoded type list):
  - `group: 'comment'` → `_gatherContextAndInitiateChat()` (per-comment thread)
  - `group: 'post'` (no HN post) → `_gatherPostBodyContextAndInitiateChat()` (new, article body)
  - `group: 'post'` (HN legacy) → `_gatherPostContextAndInitiateChat()` (all comments)
- `_isPostBodyContext()` was **removed** — dispatch is now data-driven off `option.group`, so adding a new post-body context type ("highlights", "article-only", etc.) requires zero changes in chat-modal.

**New flow: `_gatherPostBodyContextAndInitiateChat(contextType)`**
- Loads history for `chatHistory_${siteKey}_${postId}_post_${contextType}` (new contextTypes `post` / `summary` / `post-summary` don't collide with legacy `parents/descendants/children`).
- Builds the article body as `[P#]`-numbered paragraphs and prepends a labelled section block.
- **Puts context in the initial user message**, not the system message — works uniformly across all providers and supports multi-turn Q&A.
- `getChatSystemMessage()` is the per-site system prompt; falls back to a generic "reading companion" message if the adapter doesn't override.

**Sync/async split pattern:** `open()` / `openForPost()` are now thin sync wrappers that delegate to `_openAsync()` / `_openForPostAsync()`. Internal `await adapter.getChatContextOptions()` works without forcing all callers to become async.

**Adapter changes:**
- `HnAdapter.getChatContextOptions()` → returns parents/descendants/children, all `group: 'comment'`.
- `SubstackAdapter.getChatContextOptions()` → returns `[{id: 'post', group: 'post'}]` initially, appends `summary` and `post-summary` (both `group: 'post'`) once a cached summary exists. **Storage key prefix is now siteKey-based** (`getSiteKey()` instead of hardcoded `news.ycombinator.com`).
- `SubstackAdapter.getChatSystemMessage()` → `HNPrompts.substack.chat.system`.
- `SubstackAdapter.getHubButtons()` → added a "Chat" button (universal; previously the post-level Chat link was HN-only via `injectChatPostLink`).

**Prompt addition:** `HNPrompts.substack.chat.system` — Q&A reading companion prompt with `[P#]` citation guidance. (Removed dead `user: ''` field — the user message is built dynamically in chat-modal.)

**Fix in `_openForPostAsync`:** legacy HN case (no 'post' group options) previously left all radios hidden while dispatching `descendants` as default. Now falls back through `_setVisibleContextGroup('comment')` so the user still sees Parents/Descendants/Children radios.

**Other small fixes from this pass:**
- `src/hn-enhancer.js`: `openPostChatModal()` now uses `this.adapter?.getPostId?.()` instead of `domUtils.getCurrentHNItemId()` (so it works on Substack too).
- `src/hn-enhancer.js`: `injectChatPostLink()` is no longer gated behind `isHN` — universal.

### Chat History siteKey Fix (2026-07-25)

**Problem**: `HNState.getChatHistory` / `saveChatHistory` require `siteKey` as the first argument, but several `chat-modal.js` call sites still used the legacy 3-arg form. Backward-compat in `hn-state.js` only shifts params when the first arg looks like a numeric HN post ID — Substack slugs (e.g. `"my-article"`) were misread as `siteKey`, corrupting storage keys and breaking chat history on non-HN sites.

**Fix**: Added `ChatModal._getChatSiteKey()` (`adapter.getSiteKey()` with HN fallback). All `getChatHistory` / `saveChatHistory` call sites now pass `siteKey` explicitly:
- `_gatherContextAndInitiateChat` (comment chat load)
- `_gatherPostContextAndInitiateChat` (HN post chat load)
- `_gatherPostBodyContextAndInitiateChat` (Substack post-body load — was partially correct, now uses shared helper)
- `_sendMessageToAI` (save after AI response, both Chrome AI and background paths)

**Storage key shape**: `chatHistory_${siteKey}_${postId}_${commentId}_${contextType}` — consistent across HN, Substack, and future adapters.

**Note**: History is saved only after the first successful AI response; failed calls leave nothing persisted. `hide()` preserves in-memory session; reopen via chat link re-runs `_dispatchGather` and reloads from storage.

### Universal Pages and Selection Tools (2026-11-05)

- `SelectionAdapter` remains the fallback adapter for page-level Summary/Chat/Preview, registered last; `isUniversal` selects the lightweight initialization path.
- Selection actions are independent: `src/selection-tools.js` owns a shadow-root toolbar with exactly **翻译 / 解读** and **保存**, plus a compact fixed-height lookup popup. `HNEnhancer._setupSelectionListener()` mounts it on every site's adapter (HN, Substack, universal); only image saving (`_setupImageSaveListener`, shift+click) is gated behind `supportsSelectionFab()`.
- `HNEnhancer.lookupSelectedText(snapshot)` uses the configured model via `FETCH_AI_SETTINGS` / non-streaming `HN_CHAT_REQUEST`, with `HNPrompts.selectionLookup.system`. It never sets adapter selection scope or writes summary/chat history. Stream messages currently lack per-request IDs, so separate lookup requests deliberately avoid the shared chat stream.
- Capture `{text, context, pageUrl, postTitle, siteKey, postId, rect}` before focus changes; nearby context is bounded to 1,600 characters. Lookup accepts 1–12,000 characters, uses Chinese explanations independently of the Summary language, and renders plain text safely. Longer selections can be saved in full.
- `saveSelectedText(text, snapshot)` preserves original provenance, uses the full text in its upsert ID, and returns a success boolean. `HNState.saveItem()` serializes writes within the instance and propagates storage errors; text items retain their complete contents during save/read/export, and Saved lists in the hub and Options offer expandable originals with page title/link context.
- `SelectionTools.reset()` handles same-adapter SPA navigation; `dispose()` removes listeners/timers/UI and invalidates pending results. Hide both `.hn-selection-fab` and `.hn-selection-lookup` during screenshot capture.
- New content-script files must be added to **both** content-script entries in **both** manifests and to `src/build.js`'s explicit source-file whitelist.

### YouTube Adapter & SPA Re-init (2026-08-26)
**YouTube comment support**: `YouTubeAdapter` fetches comments via YouTube's internal innertube API (`youtubei/v1/next`) — YouTube lazy-loads comments, so the DOM never contains the full thread. Comments are exposed as plain block objects (`{id, author, text, publishedTime, permalink, children}`), not DOM nodes.

**Key mechanics** (verified live, anonymous — no login/cookies required):
- Innertube config (`INNERTUBE_API_KEY` + `INNERTUBE_CONTEXT`) is parsed from inline `ytcfg.set({...})` scripts — content scripts cannot read `window.ytcfg` (isolated world).
- Flow: POST `{context, videoId}` → comments-section continuation token in `twoColumnWatchNextResults` → POST `{context, continuation}` pages → `commentThreadRenderer` items + trailing `continuationItemRenderer` (next page). Comment text/author live in `frameworkUpdates.entityBatchUpdate.mutations[].payload.commentEntityPayload`, matched by `commentViewModel.commentKey` (new viewModel format; legacy `commentRenderer` fallback included). Replies via `replies.commentRepliesRenderer.subThreads[0]` continuation token.
- Caps: `MAX_TOP_PAGES = 30`, `MAX_REPLY_PAGES = 2` per thread. Permalink: `watch?v=<id>&lc=<commentId>`.
- No per-comment link injection / anchor jumping (blocks have no DOM element); page-level links anchor to `ytd-comments-header-renderer` or `ytd-watch-metadata #top-row`.

**New adapter hooks**:
- `prepareCommentBlocks()` (async, cached per video, concurrent-safe) — `Summarization._getThreadFromDOM()` awaits it before walking blocks, **before** reading `getCommentBlocks()` (the fetch replaces the block array).
- `supportsSummarizePostLink()` — gates the page-level "summarize all comments" link (HN + YouTube true, base false).
- `onSpaNavigate()` — invalidates comment cache when the video changed.

**SPA re-init in `content.js`**: `watchForSpaNavigation()` now always runs (not just on failed init). On href change it re-resolves the adapter: if the resolved adapter is a different instance, `HNEnhancer.dispose()` runs (removes UI nodes + tracked document listeners via `_trackDocListener`) and a fresh enhancer initializes; if the same adapter still matches, `hnEnhancer.handleSpaNavigation()` re-injects page-level links (with retry while the SPA renders the anchor; injection deduped by `.hn-summarize-post-link` / `.hn-chat-post-link` classes).

**Files changed**:
| File | What |
|---|---|
| `src/adapters/youtube-adapter.js` | New — YouTube adapter |
| `src/adapters/adapter-registry.js` | Register before SelectionAdapter |
| `src/adapters/site-adapter.js` | `supportsSummarizePostLink()` base |
| `src/summarization.js` | `prepareCommentBlocks()` hook in `_getThreadFromDOM()` |
| `src/hn-enhancer.js` | `_injectPageActionLinks()`, `handleSpaNavigation()`, `dispose()`, `_trackDocListener()` |
| `src/ui-components.js` | Idempotent page-link injection |
| `content.js` | Always-on SPA watcher + adapter-identity re-init |
| `manifest.chrome.json` / `manifest.firefox.json` | Load `youtube-adapter.js` in both content_scripts entries |

## 发布到 ShareHub

浏览器扩展 zip 要同步到 ShareHub 资源 tab：构建/发版完成后在本机运行 `~/projects/share-hub/scripts/publish-hn-enhancer.sh`（脚本内会跑 `pnpm run release-build`；已构建过用 `--no-build`）。脚本自动拷贝 chrome/firefox zip 到 `files/extensions/hn-enhancer/`（文件名含时间与 git 版本），每个浏览器只保留最新版本（旧版自动删除）。只构建不发布的话资源 tab 不会更新。
