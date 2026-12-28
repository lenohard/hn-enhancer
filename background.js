importScripts("src/router-model-config.js");
importScripts("src/config-sync.js");

async function onInstalled() {
  console.log("[BACKGROUND] 扩展已安装/启动");
  await registerSubstackCustomDomainScripts();
  await refreshConfigSyncAlarm();
  const data = await chrome.storage.sync.get("settings");
  const settings = data.settings;

  // Set default provider to openai-router if not configured
  if (!settings?.providerSelection) {
    try {
      const updatedSettings = {
        ...settings,
        providerSelection: "openai-router",
      };
      await chrome.storage.sync.set({ settings: updatedSettings });
      chrome.runtime.openOptionsPage();
    } catch (e) {
      console.log("Error opening options page:", e);
    }
  }
}

// Keep in sync with manifest content_scripts js/css arrays
const HN_CONTENT_SCRIPT_JS = [
  "src/hn-state.js",
  "src/router-model-config.js",
  "src/api-client.js",
  "src/screenshot-capture.js",
  "src/markdown-utils.js",
  "src/dom-utils.js",
  "src/summary-panel.js",
  "src/navigation.js",
  "src/summarization.js",
  "src/author-tracking.js",
  "src/ui-components.js",
  "src/lib/temml.js",
  "src/chat-modal.js",
  "src/hub-panel.js",
  "src/extract-panel.js",
  "src/prompts.js",
  "src/substack-domains.js",
  "src/adapters/site-adapter.js",
  "src/adapters/hn-adapter.js",
  "src/adapters/substack-adapter.js",
  "src/adapters/adapter-registry.js",
  "src/hn-enhancer.js",
  "content.js",
];

const HN_CONTENT_SCRIPT_CSS = ["styles.css"];

function normalizeHostname(hostname) {
  return (hostname || "").replace(/^www\./i, "").toLowerCase();
}

async function getSubstackCustomDomains() {
  const data = await chrome.storage.sync.get("substackCustomDomains");
  const domains = data.substackCustomDomains;
  if (!Array.isArray(domains)) {
    return [];
  }
  return [...new Set(domains.map(normalizeHostname).filter(Boolean))];
}

async function saveSubstackCustomDomains(domains) {
  const normalized = [...new Set(domains.map(normalizeHostname).filter(Boolean))];
  await chrome.storage.sync.set({ substackCustomDomains: normalized });
  return normalized;
}

function contentScriptIdForDomain(hostname) {
  return `hn-substack-${normalizeHostname(hostname).replace(/\./g, "-")}`;
}

/** Match both apex and www — users often visit www.* while we store the bare hostname. */
function contentScriptMatchesForHostname(hostname) {
  const host = normalizeHostname(hostname);
  const hosts = new Set([host]);
  if (host.startsWith("www.")) {
    hosts.add(host.slice(4));
  } else {
    hosts.add(`www.${host}`);
  }

  const patterns = [];
  for (const h of hosts) {
    patterns.push(`https://${h}/*`, `http://${h}/*`);
  }
  return patterns;
}

/** Serialize concurrent registration calls (onInstalled + on load + enable). */
let substackRegistrationPromise = null;

async function unregisterHnSubstackContentScripts() {
  const existing = await chrome.scripting.getRegisteredContentScripts();
  const staleIds = existing
    .filter((entry) => entry.id?.startsWith("hn-substack-"))
    .map((entry) => entry.id);

  if (!staleIds.length) {
    return;
  }

  try {
    await chrome.scripting.unregisterContentScripts({ ids: staleIds });
  } catch (error) {
    console.warn("[BACKGROUND] unregisterContentScripts:", error);
  }
}

async function registerSubstackCustomDomainScriptsImpl() {
  if (!chrome.scripting?.registerContentScripts) {
    return;
  }

  const domains = await getSubstackCustomDomains();
  await unregisterHnSubstackContentScripts();

  if (!domains.length) {
    return;
  }

  const scripts = domains.map((hostname) => ({
    id: contentScriptIdForDomain(hostname),
    matches: contentScriptMatchesForHostname(hostname),
    js: HN_CONTENT_SCRIPT_JS,
    css: HN_CONTENT_SCRIPT_CSS,
    runAt: "document_end",
  }));

  try {
    await chrome.scripting.registerContentScripts(scripts);
    console.log("[BACKGROUND] Registered Substack custom domain scripts:", domains);
  } catch (error) {
    console.warn("[BACKGROUND] Bulk register failed, retrying one-by-one:", error);
    for (const script of scripts) {
      try {
        await chrome.scripting.unregisterContentScripts({ ids: [script.id] }).catch(() => {});
        await chrome.scripting.registerContentScripts([script]);
      } catch (innerError) {
        console.error("[BACKGROUND] Failed to register script", script.id, innerError);
        throw innerError;
      }
    }
  }
}

function registerSubstackCustomDomainScripts() {
  if (!chrome.scripting?.registerContentScripts) {
    return Promise.resolve();
  }

  if (!substackRegistrationPromise) {
    substackRegistrationPromise = registerSubstackCustomDomainScriptsImpl()
      .finally(() => {
        substackRegistrationPromise = null;
      });
  }

  return substackRegistrationPromise;
}

async function injectEnhancerIntoTab(tabId) {
  if (!tabId || !chrome.scripting?.executeScript) {
    return;
  }

  try {
    const domains = await getSubstackCustomDomains();
    await chrome.scripting.executeScript({
      target: { tabId },
      func: (customDomains) => {
        window.__HN_SUBSTACK_CUSTOM_DOMAINS = customDomains;
      },
      args: [domains],
    });
    await chrome.scripting.insertCSS({
      target: { tabId },
      files: HN_CONTENT_SCRIPT_CSS,
    });
    await chrome.scripting.executeScript({
      target: { tabId },
      files: HN_CONTENT_SCRIPT_JS,
    });
    console.log("[BACKGROUND] Injected enhancer into tab", tabId);
  } catch (error) {
    console.error("[BACKGROUND] Failed to inject enhancer into tab:", error);
    throw error;
  }
}

async function enableSubstackCustomDomain(hostname) {
  const host = normalizeHostname(hostname);
  if (!host || /\.substack\.com$/i.test(host)) {
    return { success: true, domains: await getSubstackCustomDomains(), alreadyNative: true };
  }

  const domains = await getSubstackCustomDomains();
  if (!domains.includes(host)) {
    domains.push(host);
  }
  const saved = await saveSubstackCustomDomains(domains);
  await registerSubstackCustomDomainScripts();
  return { success: true, domains: saved };
}

async function removeSubstackCustomDomain(hostname) {
  const host = normalizeHostname(hostname);
  const domains = (await getSubstackCustomDomains()).filter((entry) => entry !== host);
  const saved = await saveSubstackCustomDomains(domains);
  await registerSubstackCustomDomainScripts();
  return { success: true, domains: saved };
}



// Only local unpacked builds have a build fingerprint. Never poll a remote URL.
const BUILD_CHECK_ALARM = "hn-local-build";
const loadedBuild = chrome.runtime.getManifest?.().version_name;

async function checkLocalBuild() {
  const response = await fetch(chrome.runtime.getURL("manifest.json"), { cache: "no-store" });
  if (!response.ok) return;
  const { version_name: nextBuild } = await response.json();
  if (!nextBuild) return;
  // Avoid a reload loop if the browser still serves the previous worker.
  const { pendingBuild } = await chrome.storage.local.get("pendingBuild");
  if (nextBuild === loadedBuild) {
    if (pendingBuild) await chrome.storage.local.remove("pendingBuild");
    return;
  }
  if (pendingBuild === nextBuild) return;
  await chrome.storage.local.set({ pendingBuild: nextBuild });
  chrome.runtime.reload();
}

if (loadedBuild && chrome.alarms) {
  chrome.alarms.get(BUILD_CHECK_ALARM).then((alarm) => {
    if (!alarm) return chrome.alarms.create(BUILD_CHECK_ALARM, { periodInMinutes: 1 });
  }).catch(console.warn);
}

// 启用安装处理程序
chrome.runtime.onInstalled.addListener(onInstalled);
chrome.runtime.onStartup.addListener(() => {
  registerSubstackCustomDomainScripts().catch((error) => {
    console.error("[BACKGROUND] Failed to register Substack custom domains:", error);
  });
  refreshConfigSyncAlarm()
    .then(() => scheduleConfigSync("startup", 1500))
    .catch((error) => console.error("[CONFIG-SYNC] startup failed:", error));
});

registerSubstackCustomDomainScripts().catch((error) => {
  console.error("[BACKGROUND] Failed to register Substack custom domains on load:", error);
});

// 添加启动日志
console.log("[BACKGROUND] Background script 已加载");

// ---------------------------------------------------------------------------
// Cross-device config sync (WebDAV) — see src/config-sync.js
// ---------------------------------------------------------------------------
const CONFIG_SYNC_ALARM = "hn-config-sync";
const CONFIG_SYNC_DEBOUNCE_MS = 4000;
const CONFIG_SYNC_TRIGGER_KEYS = [
  "settings",
  "substackCustomDomains",
  "bookmarkedAuthors",
  "savedComments",
];
let configSyncTimer = null;

async function refreshConfigSyncAlarm() {
  if (typeof HNConfigSync === "undefined" || !chrome.alarms) return;
  const config = await HNConfigSync.getConfig();
  if (config.enabled && config.autoSync && config.baseUrl) {
    const existing = await chrome.alarms.get(CONFIG_SYNC_ALARM);
    if (!existing || existing.periodInMinutes !== config.periodMinutes) {
      await chrome.alarms.create(CONFIG_SYNC_ALARM, { periodInMinutes: config.periodMinutes });
    }
  } else {
    await chrome.alarms.clear(CONFIG_SYNC_ALARM);
  }
}

async function runConfigSync(reason) {
  if (typeof HNConfigSync === "undefined") return null;
  try {
    const result = await HNConfigSync.sync({ reason });
    if (result && result.ok) {
      console.log(
        `[CONFIG-SYNC] ${reason}: rev ${result.rev}, pushed=${result.pushed}, pulled=${
          (result.appliedToLocal || []).join(",") || "none"
        }, conflicts=${result.conflictCount || 0}`
      );
    } else if (result && !result.skipped) {
      console.warn(`[CONFIG-SYNC] ${reason} failed:`, result.error);
    }
    return result;
  } catch (error) {
    console.error(`[CONFIG-SYNC] ${reason} threw:`, error);
    return { ok: false, error: error && error.message ? error.message : String(error) };
  }
}

function scheduleConfigSync(reason, delayMs = CONFIG_SYNC_DEBOUNCE_MS) {
  if (configSyncTimer) clearTimeout(configSyncTimer);
  configSyncTimer = setTimeout(() => {
    configSyncTimer = null;
    runConfigSync(reason).catch((error) => console.error("[CONFIG-SYNC] scheduled run failed:", error));
  }, delayMs);
}

if (typeof chrome !== "undefined" && chrome.storage && chrome.storage.onChanged) {
  chrome.storage.onChanged.addListener((changes, areaName) => {
    if (typeof HNConfigSync === "undefined") return;
    // Ignore the writes this module itself performs while applying remote values.
    if (HNConfigSync.isApplyingRemote()) return;
    const touched = CONFIG_SYNC_TRIGGER_KEYS.some((key) => Object.prototype.hasOwnProperty.call(changes, key));
    if (!touched) return;
    HNConfigSync.getConfig()
      .then((config) => {
        if (config.enabled && config.autoSync && config.baseUrl) {
          scheduleConfigSync(`change:${areaName}`);
        }
      })
      .catch((error) => console.error("[CONFIG-SYNC] cannot read config:", error));
  });
}

if (typeof chrome !== "undefined" && chrome.alarms && chrome.alarms.onAlarm) {
  chrome.alarms.onAlarm.addListener((alarm) => {
    if (alarm.name === BUILD_CHECK_ALARM) {
      checkLocalBuild().catch(console.warn);
      return;
    }
    if (alarm.name !== CONFIG_SYNC_ALARM) return;
    runConfigSync("alarm").catch((error) => console.error("[CONFIG-SYNC] alarm run failed:", error));
  });
}

chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
  console.log("[BACKGROUND] 收到消息, 类型:", message.type);
  console.log(
    "[BACKGROUND] 消息数据:",
    message.type === "CAPTURE_VISIBLE_TAB"
      ? "[visible-tab capture requested]"
      : ["HN_CHAT_REQUEST", "OPENAI_ROUTER_API_REQUEST"].includes(message.type)
        ? {
            ...message.data,
            messages: `[${message.data?.messages?.length || 0} messages; visual data omitted]`,
          }
        : message.data
  );
  console.log("[BACKGROUND] 发送者:", sender);

  // Handle the message
  switch (message.type) {
    case "HN_SHOW_OPTIONS":
      chrome.tabs.create({ url: chrome.runtime.getURL("options.html") });
      break;

    case "HN_CONFIG_SYNC_NOW":
      return handleAsyncMessage(
        message,
        async () => {
          if (configSyncTimer) {
            clearTimeout(configSyncTimer);
            configSyncTimer = null;
          }
          const result = await HNConfigSync.sync({ reason: "manual" });
          if (!result.ok && !result.skipped) {
            throw new Error(result.error || "Sync failed");
          }
          return result;
        },
        sendResponse
      );

    case "HN_CONFIG_SYNC_TEST":
      return handleAsyncMessage(
        message,
        async () => await HNConfigSync.testConnection(),
        sendResponse
      );

    case "HN_CONFIG_SYNC_CONFIG_SAVED":
      return handleAsyncMessage(
        message,
        async () => {
          await refreshConfigSyncAlarm();
          const config = await HNConfigSync.getConfig();
          if (config.enabled && config.autoSync && config.baseUrl) {
            scheduleConfigSync("config-saved", 500);
          }
          return { enabled: config.enabled, periodMinutes: config.periodMinutes };
        },
        sendResponse
      );

    case "CAPTURE_VISIBLE_TAB":
      return handleAsyncMessage(
        message,
        async () => {
          if (!sender.tab) {
            throw new Error("Visible-tab capture requires a webpage tab");
          }
          const dataUrl = await new Promise((resolve, reject) => {
            chrome.tabs.captureVisibleTab(
              sender.tab.windowId,
              { format: "jpeg", quality: 75 },
              (capturedUrl) => {
                const error = chrome.runtime.lastError;
                if (error) {
                  reject(new Error(error.message));
                } else if (!capturedUrl) {
                  reject(new Error("The browser returned an empty screenshot"));
                } else {
                  resolve(capturedUrl);
                }
              }
            );
          });
          return { dataUrl };
        },
        sendResponse
      );

    case "FETCH_API_REQUEST":
      return handleAsyncMessage(
        message,
        async () => await fetchWithTimeout(message.data.url, message.data),
        sendResponse
      );

    case "FETCH_AI_SETTINGS":
      return handleAsyncMessage(
        message,
        async () => {
          const settingsData = await chrome.storage.sync.get("settings");
          const aiProvider = settingsData.settings?.providerSelection;
          const model = settingsData.settings?.[aiProvider]?.model;
          const language = settingsData.settings?.language || "en";
          const maxTokens = settingsData.settings?.maxTokens || 100000;
          const temperature = settingsData.settings?.temperature || 0.7;
          const routerSettings = settingsData.settings?.["openai-router"] || {};
          const routerUrl = routerSettings.url || "http://127.0.0.1:3425";
          const legacyProtocol = isHNLegacyRouterProtocolSettings(routerSettings);
          const protocol = getHNOpenAIRouterProtocol(
            model,
            routerSettings.protocol,
            routerUrl,
            legacyProtocol
          );
          const supportsImages =
            settingsData.settings?.[aiProvider]?.supportsImages === true;
          const screenshotEnabled =
            settingsData.settings?.screenshotEnabled === true;
          return {
            aiProvider,
            model,
            language,
            maxTokens,
            temperature,
            routerUrl,
            protocol,
            supportsImages,
            screenshotEnabled,
          };
        },
        sendResponse
      );

    case "OPENAI_ROUTER_API_REQUEST":
      if (message.data.streaming) {
        return handleStreamingMessage(
          message,
          sender,
          async () => await handleOpenAIRouterRequest(message.data),
          sendResponse
        );
      } else {
        return handleAsyncMessage(
          message,
          async () => await handleOpenAIRouterRequest(message.data),
          sendResponse
        );
      }
    case "HN_CHAT_REQUEST":
      if (message.data?.streaming) {
        return handleStreamingMessage(
          message,
          sender,
          async () => await handleChatRequest(message.data),
          sendResponse
        );
      }
      return handleAsyncMessage(
        message,
        async () => await handleChatRequest(message.data),
        sendResponse
      );

    case "FETCH_OPENAI_ROUTER_MODELS":
      return handleAsyncMessage(
        message,
        async () => await handleFetchOpenAIRouterModels(message.data),
        sendResponse
      );

    case "GET_SUBSTACK_DOMAIN_STATUS":
      return handleAsyncMessage(
        message,
        async () => {
          const hostname = normalizeHostname(message.data?.hostname);
          const domains = await getSubstackCustomDomains();
          return {
            hostname,
            domains,
            enabled: domains.includes(hostname),
          };
        },
        sendResponse
      );

    case "ENABLE_SUBSTACK_DOMAIN":
      return handleAsyncMessage(
        message,
        async () => await enableSubstackCustomDomain(message.data?.hostname),
        sendResponse
      );

    case "INJECT_ENHANCER_TAB":
      return handleAsyncMessage(
        message,
        async () => {
          await injectEnhancerIntoTab(message.data?.tabId);
          return { injected: true };
        },
        sendResponse
      );

    case "REMOVE_SUBSTACK_DOMAIN":
      return handleAsyncMessage(
        message,
        async () => await removeSubstackCustomDomain(message.data?.hostname),
        sendResponse
      );

    case "LIST_SUBSTACK_DOMAINS":
      return handleAsyncMessage(
        message,
        async () => ({ domains: await getSubstackCustomDomains() }),
        sendResponse
      );

    default:
      console.log("Unknown message type:", message.type);
  }
});

// Handle streaming message and send response
function handleStreamingMessage(
  message,
  sender,
  streamingOperation,
  sendResponse
) {
  (async () => {
    try {
      console.log(`开始处理流式消息: ${message.type}`);
      const response = await streamingOperation();

      if (response instanceof Response) {
        const reader = response.body.getReader();
        const decoder = new TextDecoder();
        let buffer = "";
        let hasResponded = false;

        const processStream = async () => {
          try {
            while (true) {
              try {
                const { done, value } = await reader.read();
                if (done) {
                  console.log("流处理完成");
                  if (!hasResponded) {
                    hasResponded = true;
                    sendResponse({
                      success: true,
                      data: { streaming: true, done: true },
                    });
                  }
                  break;
                }

                buffer += decoder.decode(value, { stream: true });
                const lines = buffer.split("\n");
                buffer = lines.pop() || "";

                for (const line of lines) {
                  if (line.startsWith("data:")) {
                    const data = line.substring(5).trim();
                    if (data === "[DONE]") {
                      console.log("收到 [DONE] 信号");
                      if (!hasResponded) {
                        hasResponded = true;
                        sendResponse({
                          success: true,
                          data: { streaming: true, done: true },
                        });
                      }
                      return;
                    }
                    try {
                      const parsed = JSON.parse(data);
                      console.log(
                        "Parsed stream chunk:",
                        JSON.stringify(parsed, null, 2)
                      );
                      if (sender.tab?.id) {
                        chrome.tabs.sendMessage(sender.tab.id, {
                          type: `${message.type}_STREAM_CHUNK`,
                          data: parsed,
                        });
                      }
                    } catch (e) {
                      console.error(
                        "Error parsing streaming data chunk:",
                        data,
                        e
                      );
                    }
                  }
                }
              } catch (error) {
                console.error("读取流时出错:", error);
                if (!hasResponded) {
                  hasResponded = true;
                  sendResponse({ success: false, error: error.toString() });
                }
                break;
              }
            }
          } catch (error) {
            console.error("流处理出错:", error);
            if (!hasResponded) {
              hasResponded = true;
              sendResponse({ success: false, error: error.toString() });
            }
          }
        };

        processStream();
      } else {
        console.log(`流式消息处理成功 (非流式响应): ${message.type}`);
        sendResponse({ success: true, streaming: false, data: response });
      }
    } catch (error) {
      console.error(`流式消息处理失败: ${message.type}. 错误:`, error);
      console.error(`错误详情:`, error.stack);
      sendResponse({ success: false, error: error.toString() });
    }
  })();

  return true; // Indicate that sendResponse will be called asynchronously
}

// Handle async message and send response
function handleAsyncMessage(message, asyncOperation, sendResponse) {
  (async () => {
    try {
      console.log(`开始处理异步消息: ${message.type}`);
      const response = await asyncOperation();
      console.log(`异步消息处理成功: ${message.type}`);
      sendResponse({ success: true, data: response });
    } catch (error) {
      console.error(`异步消息处理失败: ${message.type}. 错误:`, error);
      console.error(`错误详情:`, error.stack);
      sendResponse({ success: false, error: error.toString() });
    }
  })();

  // indicate that sendResponse will be called later and hence keep the message channel open
  return true;
}

// Handle Chat Request (routes to OpenAI Router)
async function handleChatRequest(data) {
  const { messages, streaming = false, url } = data;
  console.log("处理聊天请求，提供者: openai-router");

  if (!messages || messages.length === 0) {
    console.error("聊天请求缺少必要参数或消息历史为空");
    throw new Error(
      "Missing required parameters or empty message history for chat request"
    );
  }

  const settingsData = await chrome.storage.sync.get("settings");
  const model = settingsData.settings?.["openai-router"]?.model;
  const apiKey = settingsData.settings?.["openai-router"]?.apiKey;
  const routerUrl = url || settingsData.settings?.["openai-router"]?.url || "http://127.0.0.1:3425";
  const routerSettings = settingsData.settings?.["openai-router"] || {};
  const protocol = getHNOpenAIRouterProtocol(
    model,
    data.protocol || routerSettings.protocol,
    routerUrl,
    data.protocol ? false : isHNLegacyRouterProtocolSettings(routerSettings)
  );
  const maxTokens = data.maxTokens || settingsData.settings?.maxTokens || 100000;

  const shouldStream = streaming;

  try {
    const routerResponse = await handleOpenAIRouterRequest({
      apiKey,
      model,
      messages,
      streaming: shouldStream,
      url: routerUrl,
      protocol,
      maxTokens,
      sessionId: data.sessionId,
    });
    if (shouldStream) {
      return routerResponse;
    }
    return (
      routerResponse.choices[0]?.message?.content || "No response content"
    );
  } catch (error) {
    console.error("处理聊天请求时出错:", error);
    throw error;
  }
}

/** Convert an OpenAI-style content value (string | blocks) to plain text. */
function contentToText(content) {
  if (typeof content === "string") return content;
  if (Array.isArray(content)) {
    return content
      .filter((block) => typeof block === "string" || block?.type === "text")
      .map((block) => (typeof block === "string" ? block : block.text || ""))
      .join("\n");
  }
  return "";
}

/** OpenAI image blocks -> Anthropic base64 image blocks. */
function toAnthropicContent(content) {
  if (typeof content !== "object" || !Array.isArray(content)) return content;
  return content.map((block) => {
    if (typeof block === "string") return { type: "text", text: block };
    if (block.type === "image_url") {
      const url = block.image_url?.url || block.image_url || "";
      const match = url.match(/^data:([^;,]+);base64,(.+)$/s);
      return match
        ? {
            type: "image",
            source: { type: "base64", media_type: match[1], data: match[2] },
          }
        : { type: "text", text: "[image omitted]" };
    }
    return { type: "text", text: block.text ?? "" };
  });
}

/** Assistant messages in Responses API must use output_text, not input_text. */
function toAssistantResponsesContent(content) {
  if (typeof content === "string") {
    return [{ type: "output_text", text: content }];
  }
  if (typeof content !== "object" || !Array.isArray(content)) return content;
  return content.map((block) => {
    if (typeof block === "string") return { type: "output_text", text: block };
    return { type: "output_text", text: block.text ?? "" };
  });
}

/** OpenAI image blocks -> Responses input_image blocks. */
function toResponsesContent(content) {
  // The Responses API requires each input item's content to be an array of
  // content blocks (input_text / input_image) — a bare string is rejected.
  if (typeof content === "string") {
    return [{ type: "input_text", text: content }];
  }
  if (typeof content !== "object" || !Array.isArray(content)) return content;
  return content.map((block) => {
    if (typeof block === "string") return { type: "input_text", text: block };
    if (block.type === "image_url") {
      return {
        type: "input_image",
        image_url: block.image_url?.url || block.image_url || "",
      };
    }
    return { type: "input_text", text: block.text ?? "" };
  });
}

/** Build the protocol-specific request payload from the shared OpenAI-style messages. */
function buildRouterPayload(protocol, data) {
  const { model, messages, streaming, maxTokens } = data;

  if (protocol === "messages") {
    const system = messages.find((m) => m.role === "system");
    const payload = {
      model,
      messages: messages
        .filter((m) => m.role !== "system")
        .map((m) => ({ role: m.role, content: toAnthropicContent(m.content) })),
      stream: streaming,
      max_tokens: maxTokens || 100000,
    };
    if (system) payload.system = contentToText(system.content);
    return payload;
  }

  if (protocol === "responses") {
    const system = messages.find((m) => m.role === "system");
    const payload = {
      model,
      input: messages
        .filter((m) => m.role !== "system")
        .map((m) => ({
          role: m.role,
          content: m.role === "assistant"
            ? toAssistantResponsesContent(m.content)
            : toResponsesContent(m.content),
        })),
      stream: streaming,
      max_output_tokens: maxTokens || 100000,
    };
    if (system) payload.instructions = contentToText(system.content);
    return payload;
  }

  const payload = { model, messages, stream: streaming };
  if (data.include_usage) payload.include_usage = true;
  return payload;
}

/** Normalize non-streaming responses back to the OpenAI chat shape the content script expects. */
function normalizeRouterResponse(protocol, data) {
  if (protocol === "messages") {
    const text = Array.isArray(data.content)
      ? data.content
          .filter((b) => b.type === "text")
          .map((b) => b.text)
          .join("\n")
      : contentToText(data.content);
    return { choices: [{ message: { content: text } }], usage: data.usage };
  }
  if (protocol === "responses") {
    // output_text is a convenience field some gateways omit; fall back to
    // walking the output array for message items.
    let text = data.output_text || "";
    if (!text) {
      text = (data.output || [])
        .filter((item) => item.type === "message")
        .flatMap((item) => item.content || [])
        .filter((b) => b.type === "output_text")
        .map((b) => b.text)
        .join("\n");
    }
    return {
      choices: [{ message: { content: text } }],
      usage: data.usage,
    };
  }
  return data;
}

/**
 * Wrap a non-chat stream so it emits OpenAI chat-completions chunk shape
 * (choices[0].delta.content / finish_reason + data: [DONE]) — the content
 * script keeps parsing it without knowing the wire protocol.
 */
function wrapStreamForProtocol(protocol, response) {
  if (protocol === "chat-completions") return response;

  let buffer = "";
  let sentDone = false;
  const encoder = new TextEncoder();
  const decoder = new TextDecoder();

  const stream = new TransformStream({
    transform(chunk, controller) {
      if (sentDone) return;
      buffer += decoder.decode(chunk, { stream: true });

      let sep;
      while ((sep = buffer.indexOf("\n\n")) !== -1) {
        const rawEvent = buffer.slice(0, sep);
        buffer = buffer.slice(sep + 2);
        const dataLine = rawEvent
          .split("\n")
          .find((line) => line.startsWith("data:"));
        if (!dataLine) continue; // keep-alive comments

        let parsed;
        try {
          parsed = JSON.parse(dataLine.slice(5).trim());
        } catch {
          continue;
        }

        let out = null;
        let done = false;
        if (protocol === "messages") {
          if (parsed.type === "content_block_delta" && parsed.delta?.type === "text_delta") {
            out = { choices: [{ delta: { content: parsed.delta.text } }] };
          } else if (parsed.type === "message_delta" && parsed.delta?.stop_reason) {
            out = { choices: [{ delta: {}, finish_reason: "stop" }] };
          } else if (parsed.type === "message_stop") {
            done = true;
          }
        } else if (protocol === "responses") {
          if (parsed.type === "response.output_text.delta") {
            out = { choices: [{ delta: { content: parsed.delta } }] };
          } else if (
            parsed.type === "response.completed" ||
            parsed.type === "response.incomplete"
          ) {
            out = { choices: [{ delta: {}, finish_reason: "stop" }] };
            done = true;
          }
        }

        if (out) controller.enqueue(encoder.encode(`data: ${JSON.stringify(out)}\n\n`));
        if (done) {
          controller.enqueue(encoder.encode("data: [DONE]\n\n"));
          sentDone = true;
          return;
        }
      }
    },
    flush(controller) {
      if (!sentDone) controller.enqueue(encoder.encode("data: [DONE]\n\n"));
    },
  });

  return new Response(response.body.pipeThrough(stream), {
    status: response.status,
    headers: response.headers,
  });
}

// Handle OpenAI Router API requests
async function handleOpenAIRouterRequest(data) {
  const {
    apiKey,
    model,
    messages,
    streaming = false,
    url = "http://127.0.0.1:3425",
  } = data;
  const protocol = getHNOpenAIRouterProtocol(model, data.protocol, url);

  console.log("Processing OpenAI Router API request，模型:", model, "流式:", streaming, "协议:", protocol);

  if (!model || !messages) {
    console.error("OpenAI Router API request missing required parameters");
    throw new Error("Missing required parameters for OpenAI Router API request");
  }

  const baseUrl = normalizeHNOpenAIRouterBaseUrl(url);
  const endpoint = `${baseUrl}${
    HN_OPENAI_ROUTER_PROTOCOL_PATHS[protocol] ||
    HN_OPENAI_ROUTER_PROTOCOL_PATHS["chat-completions"]
  }`;

  console.log("OpenAI Router API endpoint:", endpoint);

  const payload = buildRouterPayload(protocol, data);
  const sessionId =
    typeof data.sessionId === "string" && data.sessionId.trim()
      ? data.sessionId.trim()
      : crypto.randomUUID();
  const headers = {
    "Content-Type": "application/json",
    "x-opencode-client": "hn-enhancer/1.2.0",
    "x-opencode-session": sessionId,
  };
  if (protocol === "messages") {
    // Anthropic-compatible endpoints expect x-api-key, not Authorization: Bearer
    if (apiKey) headers["x-api-key"] = apiKey;
    headers["anthropic-version"] = "2023-06-01";
  } else if (apiKey) {
    headers.Authorization = `Bearer ${apiKey}`;
  }

  try {
    const response = await fetch(endpoint, {
      method: "POST",
      headers,
      body: JSON.stringify(payload),
    });

    console.log("Received OpenAI Router API response, 状态码:", response.status);

    if (!response.ok) {
      const errorText = await response.text();
      console.error("OpenAI Router API error:", {
        status: response.status,
        statusText: response.statusText,
        errorBody: errorText,
      });

      throw new Error(
        `OpenAI Router API Error: HTTP error code: ${response.status} \nBody: ${errorText}`
      );
    }

    if (streaming) {
      // Return the stream normalized to chat-completions chunk shape
      return wrapStreamForProtocol(protocol, response);
    }

    const responseData = await response.json();
    return normalizeRouterResponse(protocol, responseData);
  } catch (error) {
    console.error("OpenAI Router API request failed:", error);
    console.error("错误详情:", error.stack);
    throw error;
  }
}

// Handle fetching OpenAI Router models
async function handleFetchOpenAIRouterModels(data) {
  const { apiKey, url = "http://127.0.0.1:3425" } = data;

  console.log("Processing fetch OpenAI Router models request");

  // Normalize URL by removing trailing slash and appending /v1/models
  const baseUrl = normalizeHNOpenAIRouterBaseUrl(url);
  const endpoint = `${baseUrl}/v1/models`;

  console.log("OpenAI Router models API endpoint:", endpoint);

  try {
    console.log("Sending OpenAI Router models API request...");
    console.log("请求配置:", {
      method: "GET",
      headers: {
        "Content-Type": "application/json",
        ...(apiKey && { Authorization: `Bearer ${apiKey}` }),
      },
    });

    const response = await fetch(endpoint, {
      method: "GET",
      headers: {
        "Content-Type": "application/json",
        ...(apiKey && { Authorization: `Bearer ${apiKey}` }),
      },
    });

    console.log("Received OpenAI Router models API response, 状态码:", response.status);

    if (!response.ok) {
      const errorText = await response.text();
      console.error("OpenAI Router models API error:", {
        status: response.status,
        statusText: response.statusText,
        errorBody: errorText,
      });
      throw new Error(
        `OpenAI Router Models API Error: HTTP error code: ${response.status} \nBody: ${errorText}`
      );
    }

    const responseData = await response.json();
    console.log("OpenAI Router models API response data:", responseData);

    // Transform the response to match expected format
    // OpenAI Router returns OpenAI-compatible format: { data: [{ id: "model-name", object: "model", ... }] }
    const models = responseData.data || [];

    return {
      models: models.map((model) => {
        const modelId = model.id || model.name;
        const config = getHNOpenAIRouterModelConfig(modelId);
        const isKnownModel = config !== HN_OPENAI_ROUTER_DEFAULT_CONFIG;
        return {
          name: modelId,
          displayName: modelId,
          description: isKnownModel
            ? `${config.provider} · ${config.endpoint}`
            : "OpenAI-compatible · /v1/chat/completions (default)",
          provider: config.provider,
          protocol: config.protocol,
          endpoint: config.endpoint,
          inputTokenLimit: 0,
          outputTokenLimit: 0,
        };
      }),
    };
  } catch (error) {
    console.error("OpenAI Router models API request failed:", error);
    throw error;
  }
}

// Utility function for API calls with timeout
async function fetchWithTimeout(url, options = {}) {
  const {
    method = "GET",
    headers = {},
    body = null,
    timeout = 60_000,
  } = options;

  const controller = new AbortController();
  const id = setTimeout(() => controller.abort(), timeout);

  try {
    console.log(`Making ${method} request to: ${url.split("?")[0]}`);

    const response = await fetch(url, {
      method,
      headers,
      body,
      signal: controller.signal,
    });
    clearTimeout(id);

    if (!response.ok) {
      const responseText = await response.text();
      const errorText = `API Error: HTTP error code: ${response.status}, URL: ${
        url.split("?")[0]
      } \nBody: ${responseText}`;
      console.error(errorText);
      throw new Error(errorText);
    }

    return await response.json();
  } catch (error) {
    clearTimeout(id);
    if (error.name === "AbortError") {
      throw new Error(
        `Request timeout after ${timeout}ms: ${url.split("?")[0]}`
      );
    }
    throw error;
  }
}

// chrome.runtime.onInstalled.addListener(onInstalled);

// Open options page when extension icon is clicked
chrome.action.onClicked.addListener(() => {
  chrome.runtime.openOptionsPage();
});
