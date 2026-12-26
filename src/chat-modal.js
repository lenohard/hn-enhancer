/**
 * Represents the Chat Modal UI and logic.
 */
class ChatModal {
  /**
   * Creates a new ChatModal instance.
   * @param {HNEnhancer} enhancerInstance - Reference to the main HNEnhancer instance.
   */
  constructor(enhancerInstance) {
    this.enhancer = enhancerInstance;
    this.modalElement = null;
    this.conversationArea = null;
    this.readerPage = 0;
    this.readerPages = 1;
    this.inputElement = null;
    this.sendButton = null;
    this.closeButton = null;
    this.targetCommentElement = null; // The comment the chat was initiated from
    this.currentPostId = null; // The ID of the post the comment belongs to
    this.currentLlmMessageElement = null; // To hold the element for the currently streaming LLM response
    this.conversationHistory = []; // To store the full chat history { role, content }
    this.currentContextType = "parents"; // Default context type: 'parents', 'descendants', 'children'
    this.contextSelectorContainer = null; // Container for context radio buttons
    this.commentPathToIdMap = new Map(); // 存储评论路径到ID的映射，用于点击跳转
    this.isPostChat = false; // Flag to indicate if this is a post-level chat
    this.isVisible = false; // 跟踪模态框是否可见
    this.modelIndicatorElement = null; // Displays current/history model info
    this.historyProvider = null; // Provider used for the last saved response
    this.historyModel = null; // Model used for the last saved response
    this.routerSessionId = null; // Stable OpenCode Go session ID for this chat
    this.currentModelSupportsImages = false;
    this.activeScreenshot = null; // In-memory only; never persisted in chat history.

    this._createModalElement();
    this._addEventListeners();
  }

  /**
   * Creates the DOM structure for the modal and appends it to the body.
   * @private
   */
  _createModalElement() {
    if (document.getElementById("hn-enhancer-chat-modal")) {
      this.modalElement = document.getElementById("hn-enhancer-chat-modal");
      // Ensure references to internal elements are updated if modal already exists
      this.conversationArea = this.modalElement.querySelector(
        ".chat-conversation-area"
      );
      this.inputElement = this.modalElement.querySelector(".chat-input");
      this.sendButton = this.modalElement.querySelector(".chat-send-button");
      this.closeButton = this.modalElement.querySelector(".chat-close-button");
      this.contextSelectorContainer = this.modalElement.querySelector(
        ".chat-context-selector"
      ); // Get reference if exists
      this.modelIndicatorElement = this.modalElement.querySelector(
        ".chat-model-indicator"
      );
      this._ensureClearButton(
        this.modalElement.querySelector(".chat-session-meta")
      );
      return; // Avoid creating duplicates
    }

    this.modalElement = document.createElement("div");
    this.modalElement.id = "hn-enhancer-chat-modal";
    this.modalElement.className = "hn-enhancer-modal"; // Re-use some styling
    this.modalElement.style.display = "none"; // Hidden by default

    const modalContent = document.createElement("div");
    modalContent.className = "modal-content chat-modal-content";

    // Header
    const header = document.createElement("div");
    header.className = "modal-header";
    const title = document.createElement("h2");
    title.textContent = "Chat about Comment";
    this.closeButton = document.createElement("button");
    this.closeButton.textContent = "×";
    this.closeButton.className = "modal-close-button chat-close-button";
    const resizeButton = document.createElement("button");
    resizeButton.type = "button";
    resizeButton.className = "chat-resize-button";
    resizeButton.textContent = "Expand";
    resizeButton.setAttribute("aria-pressed", "false");
    resizeButton.addEventListener("click", () => {
      const area = this.conversationArea;
      const position = area.scrollTop / Math.max(1, area.scrollHeight);
      const atEnd = area.scrollHeight - area.scrollTop - area.clientHeight < 40;
      const expanded = modalContent.classList.toggle("is-expanded");
      if (expanded) {
        area.scrollTop = 0;
        // When caught up, start at the latest answer rather than its final lines.
        if (atEnd && area.lastElementChild) {
          this._showReaderElement(area.lastElementChild);
        } else {
          this._setReaderPage(0);
          this._setReaderPage(Math.floor(position * this.readerPages));
        }
      } else {
        area.style.transform = "";
        area.scrollTop = area.scrollHeight * this.readerPage / this.readerPages;
      }
      area.focus({ preventScroll: true });
      resizeButton.setAttribute("aria-pressed", String(expanded));
      resizeButton.textContent = expanded ? "Restore" : "Expand";
    });
    this.closeButton.type = "button";
    this.closeButton.setAttribute("aria-label", "Close chat");
    header.append(title, resizeButton, this.closeButton);

    // Context Selector Area — radios are populated dynamically per-site/per-mode
    // by _rebuildContextOptions() whenever open() / openForPost() is called.
    this.contextSelectorContainer = document.createElement("div");
    this.contextSelectorContainer.className = "chat-context-selector";
    this.contextSelectorContainer.innerHTML = `<label>Context:</label>`;
    this._allContextOptions = []; // populated on each open

    // Conversation Area
    const sessionMeta = document.createElement("div");
    sessionMeta.className = "chat-session-meta";
    this.modelIndicatorElement = document.createElement("span");
    this.modelIndicatorElement.className = "chat-model-indicator";
    this.modelIndicatorElement.textContent = "Model: —";
    sessionMeta.appendChild(this.modelIndicatorElement);
    this._ensureClearButton(sessionMeta);

    this.conversationArea = document.createElement("div");
    this.conversationArea.className = "chat-conversation-area";
    this.conversationArea.setAttribute("role", "log");
    this.conversationArea.setAttribute("aria-live", "off");
    this.conversationArea.tabIndex = 0;
    this.conversationArea.textContent = "Loading context...";

    // Input Area
    const inputArea = document.createElement("div");
    inputArea.className = "chat-input-area";
    this.inputElement = document.createElement("textarea");
    this.inputElement.className = "chat-input";
    this.inputElement.placeholder = "Type your message...";
    this.sendButton = document.createElement("button");
    this.sendButton.textContent = "Send";
    this.sendButton.className = "chat-send-button";
    inputArea.appendChild(this.inputElement);
    inputArea.appendChild(this.sendButton);

    // Assemble
    modalContent.appendChild(header);
    modalContent.appendChild(this.contextSelectorContainer); // Add context selector
    modalContent.appendChild(sessionMeta);
    const viewport = document.createElement("div");
    viewport.className = "chat-reader-viewport";
    viewport.append(this.conversationArea);
    const pager = document.createElement("nav");
    pager.className = "chat-reader-pager";
    pager.setAttribute("aria-label", "Chat pages");
    pager.innerHTML = `<button type="button" aria-label="Previous page" aria-keyshortcuts="ArrowLeft PageUp" title="Previous (← / Page Up)">←</button>
      <span aria-live="polite"></span>
      <button type="button" aria-label="Next page" aria-keyshortcuts="ArrowRight PageDown" title="Next (→ / Page Down)">→</button>`;
    modalContent.append(viewport, pager);
    modalContent.appendChild(inputArea);
    this.modalElement.appendChild(modalContent);

    document.body.appendChild(this.modalElement);
    this.enhancer.logDebug("Chat modal element created and appended.");
  }

  // One turn advances a full row of columns, even when the last row is partial.
  _setReaderPage(page) {
    const area = this.conversationArea;
    if (!this.isVisible || !area.closest(".chat-modal-content.is-expanded")) return;
    const style = getComputedStyle(area);
    const gap = parseFloat(style.columnGap);
    const stride = area.getBoundingClientRect().width + gap;
    // Round to whole columns first, since scrollWidth rounds fractional CSS pixels.
    const columns = Number(style.columnCount);
    const total = Math.round((area.scrollWidth + gap) * columns / stride);
    this.readerPages = Math.max(1, Math.ceil(total / columns));
    this.readerPage = Math.max(0, Math.min(page, this.readerPages - 1));
    area.style.transform = `translateX(${-this.readerPage * stride}px)`;
    const pager = this.modalElement.querySelector(".chat-reader-pager");
    const label = `${this.readerPage + 1} / ${this.readerPages}`;
    if (pager.children[1].textContent !== label) pager.children[1].textContent = label;
    pager.firstElementChild.disabled = this.readerPage === 0;
    pager.lastElementChild.disabled = this.readerPage === this.readerPages - 1;
  }

  _showReaderElement(element) {
    const area = this.conversationArea;
    const bounds = area.getBoundingClientRect();
    const x = element.getBoundingClientRect().left - bounds.left;
    const stride = bounds.width + parseFloat(getComputedStyle(area).columnGap);
    this._setReaderPage(Math.floor((x + 1) / stride));
  }

  _setupReader() {
    const area = this.conversationArea;
    const pager = this.modalElement.querySelector(".chat-reader-pager");
    const refresh = () => this._setReaderPage(this.readerPage);
    new ResizeObserver(refresh).observe(area.parentElement);
    area.addEventListener("toggle", refresh, true);
    area.addEventListener("load", refresh, true);
    pager.addEventListener("click", (event) => {
      if (!event.target.matches("button")) return;
      this._setReaderPage(this.readerPage + (event.target === pager.firstElementChild ? -1 : 1));
      area.focus({ preventScroll: true });
    });
    area.addEventListener("focusin", (event) => {
      if (event.target === area || !area.closest(".chat-modal-content.is-expanded")) return;
      this._showReaderElement(event.target);
    });
    this.modalElement.addEventListener("keydown", (event) => {
      if (!area.closest(".chat-modal-content.is-expanded") || event.isComposing ||
          event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return;
      const keys = { PageUp: -1, PageDown: 1 };
      if (!event.target.closest("textarea, input, select, [contenteditable]")) {
        Object.assign(keys, { ArrowLeft: -1, ArrowRight: 1, h: -1, l: 1, Home: -Infinity, End: Infinity });
        if (event.target === area) keys[" "] = 1;
      }
      if (!Object.hasOwn(keys, event.key)) return;
      event.preventDefault();
      this._setReaderPage(this.readerPage + keys[event.key]);
    });
    let lastTurn = -Infinity;
    area.parentElement.addEventListener("wheel", (event) => {
      if (!area.closest(".chat-modal-content.is-expanded") || event.ctrlKey) return;
      const nested = event.target.closest("pre, .hn-markdown-table-wrap, .chat-math");
      if (nested && (nested.scrollHeight > nested.clientHeight || nested.scrollWidth > nested.clientWidth)) return;
      event.preventDefault();
      const delta = Math.abs(event.deltaX) > Math.abs(event.deltaY) ? event.deltaX : event.deltaY;
      if (Math.abs(delta) < 1 || event.timeStamp - lastTurn < 200) return;
      lastTurn = event.timeStamp;
      this._setReaderPage(this.readerPage + Math.sign(delta));
    }, { passive: false });
  }

  _ensureClearButton(sessionMeta) {
    if (!sessionMeta) return;
    this.clearButton = sessionMeta.querySelector(".chat-clear-button");
    if (!this.clearButton) {
      this.clearButton = document.createElement("button");
      this.clearButton.type = "button";
      this.clearButton.className = "chat-clear-button";
      this.clearButton.textContent = "Clear chat";
      this.clearButton.title = "Clear chat history for the current context";
      sessionMeta.appendChild(this.clearButton);
    }
    if (this.clearButton.dataset.listenerAdded !== "true") {
      this.clearButton.addEventListener("click", () =>
        this._clearCurrentChatHistory()
      );
      this.clearButton.dataset.listenerAdded = "true";
    }
  }

  async _clearCurrentChatHistory() {
    if (!this.currentPostId) return;
    if (this.currentLlmMessageElement) {
      this._displayMessage(
        "Wait for the current response to finish before clearing this chat.",
        "system"
      );
      return;
    }

    const confirmed = window.confirm(
      `Clear this chat history for the “${this.currentContextType}” context?`
    );
    if (!confirmed) return;

    const commentId = this.isPostChat
      ? "post"
      : this.enhancer.domUtils.getCommentId(this.targetCommentElement);
    if (!commentId) return;

    this.clearButton.disabled = true;
    this.inputElement.disabled = true;
    this.sendButton.disabled = true;
    try {
      await this.enhancer.hnState.clearChatHistory(
        this._getChatSiteKey(),
        this.currentPostId,
        commentId,
        this.currentContextType
      );
      this.conversationHistory = [];
      this.commentPathToIdMap = new Map();
      this.routerSessionId = crypto.randomUUID();
      this.currentLlmMessageElement = null;
      this.historyProvider = null;
      this.historyModel = null;
      this.activeScreenshot = null;
      this.conversationArea.replaceChildren();
      this._updateModelIndicator(this.currentAiProvider, this.currentModel);

      if (this.isPostChat) {
        const indicators = document.querySelector(
          ".subtext .subline .cache-indicators"
        );
        indicators?.querySelector(".chat-indicator")?.remove();
        if (indicators && indicators.children.length === 0) {
          const separator = indicators.previousSibling;
          indicators.remove();
          if (separator?.nodeType === Node.TEXT_NODE && separator.textContent === " | ") {
            separator.remove();
          }
        }
      } else {
        await this.updateCacheIndicatorsForComment(commentId);
      }

      await this._dispatchGather(this.currentContextType);
    } catch (error) {
      console.error("Could not clear current chat history:", error);
      this._displayMessage(
        `Could not clear chat history: ${error.message}`,
        "system"
      );
      this.inputElement.disabled = false;
      this.sendButton.disabled = false;
    } finally {
      this.clearButton.disabled = false;
    }
  }

  /**
   * Adds event listeners for modal interactions (close, send, etc.).
   * @private
   */
  _addEventListeners() {
    if (
      !this.modalElement ||
      this.modalElement.dataset.listenersAdded === "true"
    )
      return; // Prevent adding listeners multiple times

    this._setupReader();

    // Close button
    this.closeButton.addEventListener("click", () => this.hide());

    // Close on Escape key
    this.modalElement.addEventListener("keydown", (e) => {
      e.stopPropagation();
      if (e.key === "Escape" && !e.isComposing) {
        this.hide();
      }
    });

    // Close on clicking outside the modal content (optional)
    this.modalElement.addEventListener("click", (e) => {
      if (e.target === this.modalElement) {
        this.hide();
      }
    });

    // Send button
    this.sendButton.addEventListener("click", () => this._handleSendMessage());

    // Enter to send, Shift+Enter for newline; ignore Enter during IME composition
    let isComposing = false;
    this.inputElement.addEventListener("compositionstart", () => {
      isComposing = true;
    });
    this.inputElement.addEventListener("compositionend", () => {
      isComposing = false;
    });
    this.inputElement.addEventListener("keydown", (e) => {
      if (e.key !== "Enter" || e.shiftKey) {
        return;
      }
      if (isComposing || e.isComposing || e.keyCode === 229) {
        return;
      }
      e.preventDefault();
      this._handleSendMessage();
    });

    // Context selector — delegated so dynamically-added radios also work.
    this.contextSelectorContainer.addEventListener("change", (e) => {
      const target = e.target;
      if (
        target instanceof HTMLInputElement &&
        target.name === "chatContext" &&
        target.checked
      ) {
        this._switchContext(target.value);
      }
    });

    // Mark listeners as added
    this.modalElement.dataset.listenersAdded = "true";
  }

  /**
   * Rebuild the context-selector radios from the supplied options list.
   * Stores the rendered options on this._allContextOptions so the
   * open() / openForPost() callers can pick a default and _setVisibleContextGroup
   * can filter by group.
   * @param {Array<{id: string, label: string, group: string}>} options
   * @private
   */
  _rebuildContextOptions(options) {
    this._allContextOptions = Array.isArray(options) ? options : [];

    // Reset the container, keeping a leading "Context:" label
    this.contextSelectorContainer.innerHTML = "";
    const leadingLabel = document.createElement("label");
    leadingLabel.textContent = "Context:";
    this.contextSelectorContainer.appendChild(leadingLabel);

    this._allContextOptions.forEach((opt) => {
      const id = `context-${opt.id}`;
      const input = document.createElement("input");
      input.type = "radio";
      input.id = id;
      input.name = "chatContext";
      input.value = opt.id;
      input.dataset.group = opt.group;

      const inputLabel = document.createElement("label");
      inputLabel.htmlFor = id;
      inputLabel.textContent = opt.label;

      this.contextSelectorContainer.appendChild(input);
      this.contextSelectorContainer.appendChild(inputLabel);
    });
  }

  /**
   * Show only the radios belonging to the given group. Selects the first
   * visible radio as the default and returns its value.
   * @param {'comment'|'post'} group
   * @returns {string|null}
   * @private
   */
  _setVisibleContextGroup(group) {
    const radios = this.contextSelectorContainer.querySelectorAll(
      'input[name="chatContext"]'
    );
    let firstVisible = null;

    radios.forEach((radio) => {
      const matches = radio.dataset.group === group;
      radio.style.display = matches ? "" : "none";
      const labelEl = this.contextSelectorContainer.querySelector(
        `label[for="${radio.id}"]`
      );
      if (labelEl) labelEl.style.display = matches ? "" : "none";
      if (matches && !firstVisible) firstVisible = radio;
    });

    if (firstVisible) {
      firstVisible.checked = true;
      return firstVisible.value;
    }
    return null;
  }

  /**
   * Dispatch to the right gather method based on the chat mode and
   * the selected context option's group. Adding a new post-body context
   * type only requires registering a new option in the adapter — no
   * changes here. Used by openForPost and _switchContext so we keep the
   * comment-level / post-comments / post-body flows separated.
   * @param {string} contextType
   * @private
   */
  _dispatchGather(contextType) {
    if (!this.isPostChat) {
      return this._gatherContextAndInitiateChat(contextType);
    }
    const option = (this._allContextOptions || []).find(
      (o) => o.id === contextType
    );
    return option?.group === "post"
      ? this._gatherPostBodyContextAndInitiateChat(contextType)
      : this._gatherPostContextAndInitiateChat(contextType);
  }

  /**
   * Opens the chat modal for a specific comment.
   * @param {HTMLElement} commentElement - The specific comment element (.athing.comtr) to chat about.
   * @param {string} postId - The ID of the parent post.
   */
  open(commentElement, postId) {
    if (!this.modalElement) {
      this.enhancer.logDebug("Modal element not found, cannot open.");
      return;
    }
    if (!postId) {
      console.error("ChatModal.open called without a postId.");
      // Optionally display an error to the user
      return;
    }
    return this._openAsync(commentElement, postId);
  }

  /**
   * Async core of open() — split out so the public entry point stays
   * synchronous-looking and existing callers don't need to await it.
   * @private
   */
  async _openAsync(commentElement, postId) {

    // 如果模态框已经可见且是相同的评论，则直接返回
    if (this.isVisible && this.targetCommentElement === commentElement) {
      this.enhancer.logDebug("Chat modal already open for this comment.");
      return;
    }

    this.isPostChat = false; // This is a comment-level chat
    this.routerSessionId = crypto.randomUUID();
    this.targetCommentElement = commentElement;
    this.currentPostId = postId; // Store the post ID
    const commentId = this.enhancer.domUtils.getCommentId(commentElement);
    this.enhancer.logInfo(
      `Opening chat for post ${postId}, comment ID: ${commentId}`
    );

    // Reset state (partially, history might be loaded)
    this.inputElement.value = "";
    this.inputElement.disabled = true; // Disable input until context/history is loaded
    this.sendButton.disabled = true;

    // Build context options from the adapter (per-site, possibly async)
    const adapter = this.enhancer.adapter;
    const options = adapter?.getChatContextOptions
      ? await adapter.getChatContextOptions(this.enhancer)
      : [];
    this._rebuildContextOptions(options);
    const defaultType = this._setVisibleContextGroup("comment") || "parents";

    this.show(); // 显示模态框
    // Don't focus input yet, wait for load

    // Trigger context/history loading and potential chat initiation
    this._dispatchGather(defaultType);
  }

  /**
   * Opens the chat modal for the entire post.
   * @param {string} postId - The ID of the post to chat about.
   */
  openForPost(postId) {
    if (!this.modalElement) {
      this.enhancer.logDebug("Modal element not found, cannot open.");
      return;
    }
    if (!postId) {
      console.error("ChatModal.openForPost called without a postId.");
      return;
    }

    // 如果模态框已经可见且是帖子级聊天，则直接返回或隐藏
    if (this.isVisible && this.isPostChat) {
      this.enhancer.logDebug(
        "Post chat modal already open, toggling visibility."
      );
      this.hide();
      return;
    }

    return this._openForPostAsync(postId);
  }

  /**
   * Async core of openForPost(). See _openAsync.
   * @private
   */
  async _openForPostAsync(postId) {
    this.routerSessionId = crypto.randomUUID();
    this.isPostChat = true; // This is a post-level chat
    this.targetCommentElement = null; // No specific comment
    this.currentPostId = postId;
    this.enhancer.logInfo(`Opening chat for entire post ${postId}`);

    // Update modal title
    const titleElement = this.modalElement.querySelector(".modal-header h2");
    if (titleElement) {
      titleElement.textContent = "Chat about Post";
    }

    this.inputElement.value = "";
    this.inputElement.disabled = true;
    this.sendButton.disabled = true;

    // Build context options from the adapter (per-site, possibly async)
    const adapter = this.enhancer.adapter;
    const options = adapter?.getChatContextOptions
      ? await adapter.getChatContextOptions(this.enhancer)
      : [];
    this._rebuildContextOptions(options);
    // Show the 'post' group radios (Substack: Post / Summary / Post+Summary).
    // If the adapter registered no 'post' group options (HN legacy), fall
    // back to showing the 'comment' group so the user still sees the
    // Parents/Descendants/Children radios.
    const defaultType =
      this._setVisibleContextGroup("post") ||
      this._setVisibleContextGroup("comment") ||
      "descendants";

    this.show(); // 显示模态框

    // Dispatch to the right gather method based on the default context type.
    // (post/summary/post-summary -> new post-body flow;
    //  descendants/children -> legacy all-comments flow.)
    await this._dispatchGather(defaultType);
  }

  /**
   * 完全关闭聊天模态框，重置所有状态
   */
  close() {
    if (!this.modalElement) return;
    this.hide(); // 隐藏模态框
    this.targetCommentElement = null; // Clear target comment

    // Reset modal title if it was changed
    const titleElement = this.modalElement.querySelector(".modal-header h2");
    if (titleElement) {
      titleElement.textContent = "Chat about Comment";
    }

    this.isPostChat = false; // Reset post chat flag
    this.enhancer.logDebug("Chat modal closed.");
  }

  /**
   * 隐藏聊天模态框，但保留状态
   */
  hide() {
    if (!this.modalElement) return;
    this.modalElement.style.display = "none";
    this.isVisible = false;
    this.enhancer.logDebug("Chat modal hidden.");
  }

  /**
   * 显示聊天模态框
   */
  show() {
    if (!this.modalElement) return;
    this.modalElement.style.display = "flex";
    this.isVisible = true;
    this.conversationArea.focus({ preventScroll: true });
    this.enhancer.logDebug("Chat modal shown.");
  }

  /**
   * Handles sending a message (placeholder).
   * @private
   */
  async _handleSendMessage() {
    const message = this.inputElement.value.trim();
    this.enhancer.logDebug("Send button clicked. Message:", message); // <-- 添加日志

    // Don't send if message is empty. Check for AI session later based on provider.
    if (!message) {
      this.enhancer.logDebug("Empty message, not sending.");
      return;
    }

    this.enhancer.logDebug(`User message to send: ${message}`);
    this._displayMessage(message, "user"); // Display user message immediately
    this.inputElement.value = ""; // Clear input
    this.inputElement.disabled = true; // Disable input while LLM responds
    this.sendButton.disabled = true;
    this.currentLlmMessageElement = null; // Reset streaming element holder

    // Add user message to history
    this.conversationHistory.push({ role: "user", content: message });
    this.enhancer.logDebug(
      "Added user message to history:",
      this.conversationHistory
    );

    // Send the entire history to the AI
    await this._sendMessageToAI(this.conversationHistory);
  }

  /**
   * Displays a message in the conversation area.
   * @param {string} text - The message text.
   * @param {'user' | 'llm' | 'system'} sender - Who sent the message.
   * @private
   */
  _displayMessage(text, sender, isStreaming = false, replaceStreaming = false) {
    this._clearContextPlaceholders();
    const area = this.conversationArea;
    const follow =
      sender === "user" || area.scrollHeight - area.clientHeight - area.scrollTop < 40;
    const scrollTop = area.scrollTop;
    const streaming = sender === "llm" && isStreaming;
    let body = streaming ? this.currentLlmMessageElement : null;
    if (!body) {
      const message = document.createElement("div");
      message.classList.add("chat-message", `chat-message-${sender}`);
      body = document.createElement("div");
      body.className = "chat-message-body";
      if (sender === "system") {
        if (text === "Gathering context...") message.classList.add("chat-gathering");
        const status = text.match(/\[(?:已加载|包含) [^\]]+\]$/)?.[0];
        const long = text.length > 240 || text.split("\n").length > 4;
        const caption = status || (long ? text.slice(0, 70) + "…" : "");
        this._appendSystemDetails(message, body, caption, !long && !status);
      } else {
        const label = document.createElement("strong");
        label.textContent = sender === "user" ? "You" : "LLM";
        message.append(label, body);
      }
      area.appendChild(message);
    }
    this.currentLlmMessageElement = streaming ? body : null;

    const markdown = this.enhancer.markdownUtils;
    if (sender === "llm") {
      text = MarkdownUtils.stripThinkingContent(text);
      if (streaming) {
        text = replaceStreaming ? text : (body.dataset.rawMarkdown || "") + text;
        body.dataset.rawMarkdown = text;
      }
      const protectedText = MarkdownUtils.tokenizeChatLiterals(text);
      const { text: tokenized, tokens } = MarkdownUtils.tokenizeParagraphRefs(protectedText.text);
      const html = markdown.replacePathsWithCommentLinks(
        markdown.convertMarkdownToHTML(tokenized), this.commentPathToIdMap
      );
      body.innerHTML = MarkdownUtils.restoreParagraphRefTokens(html, tokens);
      MarkdownUtils.restoreChatLiterals(body, protectedText.literals);
      this._addParagraphRefHandlers(body);
    } else {
      const targetId = sender === "system" && this.targetCommentElement?.id;
      if (targetId) {
        text = text.replace(/(目标评论|当前评论)/, "[$1](hn-enhancer://target-comment)");
      }
      body.innerHTML = markdown.convertMarkdownToHTML(text);
      const target = body.querySelector('a[href="hn-enhancer://target-comment"]');
      if (targetId && target) {
        target.href = "#";
        target.dataset.commentLink = "true";
        target.dataset.commentId = targetId;
      }
    }
    this._addCommentLinkHandlers(body);
    if (area.closest(".chat-modal-content.is-expanded")) {
      this._setReaderPage(sender === "user" ? Infinity : this.readerPage);
    } else {
      area.scrollTop = follow ? area.scrollHeight : scrollTop;
    }
  }

  _appendSystemDetails(message, body, caption, open) {
    const details = document.createElement("details");
    details.className = "chat-system-details";
    details.open = open;
    const summary = document.createElement("summary");
    const label = document.createElement("strong");
    label.textContent = "System";
    summary.append(label, caption);
    details.append(summary, body);
    message.appendChild(details);
  }

  _clearContextPlaceholders() {
    const area = this.conversationArea;
    if (area.textContent === "Loading context...") area.replaceChildren();
    area.querySelector(":scope > .chat-gathering")?.remove();
  }

  /**
   * Return the textual portion of either a legacy string message or an
   * OpenAI-compatible multimodal content array.
   * @param {string|Array<object>|object|null} content
   * @returns {string}
   * @private
   */
  _getMessageTextContent(content) {
    if (typeof content === "string") return content;
    if (Array.isArray(content)) {
      return content
        .filter((part) => part?.type === "text" && typeof part.text === "string")
        .map((part) => part.text)
        .join("\n\n");
    }
    return typeof content?.text === "string" ? content.text : "";
  }

  /**
   * Count image attachments in an OpenAI-compatible message.
   * @param {string|Array<object>|object|null} content
   * @returns {number}
   * @private
   */
  _getMessageImageCount(content) {
    return this._getMessageImageUrls(content).length;
  }

  /**
   * Extract image URLs from an OpenAI-compatible message.
   * @param {string|Array<object>|object|null} content
   * @returns {string[]}
   * @private
   */
  _getMessageImageUrls(content) {
    if (!Array.isArray(content)) return [];
    return content
      .filter(
        (part) =>
          part?.type === "image_url" &&
          typeof part.image_url?.url === "string"
      )
      .map((part) => part.image_url.url);
  }

  /**
   * Convert multimodal history to plain text for a model without image input.
   * This also makes resumed chats safe after switching to a text-only model.
   * @param {Array<object>} messages
   * @returns {Array<object>}
   * @private
   */
  _withoutImageContent(messages) {
    if (!Array.isArray(messages)) return [];
    return messages.map((message) => {
      if (!Array.isArray(message?.content)) return message;

      const content = message.content
        .filter(
          (part) =>
            part?.type === "text" &&
            typeof part.text === "string" &&
            !/^(?:Image \[I\d+\]|Screenshot \[S\d+\])/.test(part.text.trim())
        )
        .map((part) => part.text)
        .join("\n\n")
        .replace(
          /\n\n---\n\n# (?:Image|Visual) citation instructions\n[\s\S]*$/,
          ""
        )
        .trim();

      return { ...message, content };
    });
  }

  /**
   * Attach screenshot bytes to a request copy without mutating/persisting the
   * conversation history. The first user message owns the page context.
   */
  _withScreenshotContent(messages, screenshot) {
    if (!Array.isArray(messages) || !screenshot?.dataUrl) return messages;
    const requestMessages = messages.map((message) => ({ ...message }));
    const contextIndex = requestMessages.findIndex(
      (message) => message?.role === "user"
    );
    if (contextIndex < 0) return requestMessages;

    const message = requestMessages[contextIndex];
    if (Array.isArray(message.content)) {
      message.content = [
        ...message.content,
        {
          type: "text",
          text:
            "Screenshot [S1] — current visible webpage area. Use it when extracted text is incomplete, and cite it as [S1] when relevant.",
        },
        { type: "image_url", image_url: { url: screenshot.dataUrl } },
      ];
    } else {
      message.content = this.enhancer.adapter?.buildVisionMessageContent
        ? this.enhancer.adapter.buildVisionMessageContent(
            String(message.content || ""),
            [],
            [screenshot]
          )
        : message.content;
    }
    return requestMessages;
  }

  _parsePostBodyContextStats(contextContent) {
    const textContent = this._getMessageTextContent(contextContent);
    const postMatch = textContent.match(
      /# Article Body\n([\s\S]*?)(?:\n\n---|\n# Cached Summary|$)/
    );
    const summaryMatch = textContent.match(
      /# Cached Summary\n([\s\S]*?)(?:\n\n---|\n# Instructions|$)/
    );

    const postText = postMatch ? postMatch[1].trim() : "";
    const summaryText = summaryMatch ? summaryMatch[1].trim() : "";
    const postParagraphs = postText
      ? postText
          .split(/\n\s*\n/)
          .map((p) => p.trim())
          .filter((paragraph) =>
            paragraph && !/^\[I\d+\]$/.test(paragraph)
          )
      : [];

    return {
      paraCount: postParagraphs.length,
      postChars: postText.length,
      summaryLines: summaryText ? summaryText.split("\n").length : 0,
      summaryChars: summaryText.length,
      totalChars: postText.length + summaryText.length,
      imageCount: this._getMessageImageCount(contextContent),
    };
  }

  _buildPostBodyContextSummary(contextType, stats, summaryEntry, resumed = false) {
    const parts = [];
    const prefix = resumed ? "Resumed" : "Loaded";
    const typeLabel =
      contextType === "post-summary" ? "post + summary" : contextType;

    if (contextType !== "summary" && stats.paraCount > 0) {
      parts.push(
        `${stats.paraCount} paragraph${stats.paraCount === 1 ? "" : "s"}, ${stats.postChars.toLocaleString()} chars`
      );
    } else if (contextType === "post" && stats.postChars > 0) {
      parts.push(`${stats.postChars.toLocaleString()} chars`);
    }

    if (contextType === "summary" || contextType === "post-summary") {
      const provider = summaryEntry?.provider
        ? ` from ${summaryEntry.provider}`
        : "";
      parts.push(
        `summary ${stats.summaryLines.toLocaleString()} lines, ${stats.summaryChars.toLocaleString()} chars${provider}`
      );
    }

    if (stats.imageCount > 0) {
      parts.push(
        `${stats.imageCount} image${stats.imageCount === 1 ? "" : "s"}`
      );
    }

    const statsText = parts.length ? `: ${parts.join("; ")}` : "";
    return `${prefix} ${typeLabel} context${statsText}.\nAsk a question to start the conversation.`;
  }

  /**
   * Display a context-loaded system message with stats and collapsible preview.
   * @private
   */
  _displayContextLoadedMessage({
    contextType,
    paraCount = 0,
    postChars = 0,
    summaryLines = 0,
    summaryChars = 0,
    totalChars = 0,
    imageCount = 0,
    summaryEntry = null,
    contextContent = "",
    resumed = false,
  }) {
    this._clearContextPlaceholders();

    const messageElement = document.createElement("div");
    messageElement.classList.add(
      "chat-message",
      "chat-message-system",
      "chat-context-loaded"
    );

    const caption = this._buildPostBodyContextSummary(
      contextType,
      {
        paraCount,
        postChars,
        summaryLines,
        summaryChars,
        totalChars,
        imageCount,
      },
      summaryEntry,
      resumed
    );
    const preview = document.createElement("pre");
    preview.className = "chat-context-preview";
    preview.textContent = contextContent;
    this._appendSystemDetails(messageElement, preview, caption, false);
    this.conversationArea.appendChild(messageElement);
    this._setReaderPage(0);
    this.conversationArea.scrollTop = this.conversationArea.scrollHeight;
  }

  /**
   * 为段落引用按钮添加点击事件处理器
   * @param {HTMLElement} container - 包含段落引用的容器元素
   * @private
   */
  _addParagraphRefHandlers(container) {
    container.querySelectorAll(".hn-summary-ref").forEach((btn) => {
      if (btn.dataset.chatRefBound) return;
      btn.dataset.chatRefBound = "true";
      btn.addEventListener("click", (e) => {
        e.preventDefault();
        const ref = btn.dataset.ref;
        if (ref && this.enhancer.summarization) {
          this.enhancer.summarization._resolveAndScrollToRef(ref);
        }
      });
    });
  }

  /**
   * 为评论链接添加点击事件处理器
   * @param {HTMLElement} container - 包含评论链接的容器元素
   * @private
   */
  _addCommentLinkHandlers(container) {
    const commentLinks = container.querySelectorAll(
      '[data-comment-link="true"]'
    );
    commentLinks.forEach((link) => {
      // 移除现有的事件监听器（如果有）
      const newLink = link.cloneNode(true);
      link.parentNode.replaceChild(newLink, link);

      newLink.addEventListener("click", (e) => {
        e.preventDefault();
        const path = newLink.dataset.commentPath || "";
        let comment =
          this._resolveCommentElementByPath(path) || null;

        if (!comment) {
          const mappedId =
            this.commentPathToIdMap instanceof Map && path
              ? this.commentPathToIdMap.get(path)
              : null;
          const fallbackId = mappedId || newLink.dataset.commentId;
          if (fallbackId) {
            comment = document.getElementById(fallbackId);
          }
        }

        if (!comment) {
          console.error(
            "Failed to resolve comment element for path/id:",
            path,
            newLink.dataset.commentId
          );
          return;
        }

        const resolvedId = this.enhancer.domUtils.getCommentId(comment);
        if (resolvedId) {
          newLink.dataset.commentId = resolvedId;
          if (path) {
            if (!(this.commentPathToIdMap instanceof Map)) {
              this.commentPathToIdMap = new Map();
            }
            this.commentPathToIdMap.set(path, resolvedId);
          }
        }

        // 使用navigation模块跳转到评论
        this.enhancer.navigation.setCurrentComment(comment);
        // 可选：关闭聊天模态框
        // this.close();
      });
    });
  }

  /**
   * Attempts to resolve a comment element based on a hierarchical path string.
   * @param {string} path - The structured path (e.g. "1.2.3").
   * @returns {HTMLElement|null}
   * @private
   */
  _resolveCommentElementByPath(path) {
    if (!path) {
      return null;
    }

    const segments = path
      .split(".")
      .map((segment) => parseInt(segment, 10))
      .filter((value) => !Number.isNaN(value) && value > 0);

    if (segments.length === 0) {
      return null;
    }

    if (this.isPostChat) {
      return this._resolvePostCommentBySegments(segments);
    }

    if (!this.targetCommentElement) {
      return null;
    }

    if (this.currentContextType === "parents") {
      return this._resolveParentCommentByPath(path);
    }

    if (segments[0] !== 1) {
      return null;
    }

    let currentElement = this.targetCommentElement;
    if (segments.length === 1) {
      return currentElement;
    }

    for (let i = 1; i < segments.length; i += 1) {
      const childIndex = segments[i] - 1;
      if (childIndex < 0) {
        return null;
      }
      const directChildren =
        this.enhancer.domUtils.getDirectChildComments(currentElement);
      if (!directChildren || childIndex >= directChildren.length) {
        return null;
      }
      currentElement = directChildren[childIndex];
    }

    return currentElement;
  }

  /**
   * Resolves a comment element when viewing a comment-level parents context.
   * @param {string} path
   * @returns {HTMLElement|null}
   * @private
   */
  _resolveParentCommentByPath(path) {
    if (!this.targetCommentElement) {
      return null;
    }

    const context =
      this.enhancer.domUtils.getCommentContext(this.targetCommentElement) || [];
    if (!Array.isArray(context) || context.length === 0) {
      return null;
    }

    const entry = context.find((comment) => comment.path === path);
    if (!entry?.id) {
      return null;
    }

    return this.enhancer.domUtils.findCommentElementById(entry.id);
  }

  /**
   * Resolves a comment element by traversing the DOM from the post root.
   * @param {number[]} segments
   * @returns {HTMLElement|null}
   * @private
   */
  _resolvePostCommentBySegments(segments) {
    if (segments.length === 0) {
      return null;
    }

    // Non-HN adapters (e.g. YouTube): resolve via adapter's
    // resolveBlockByRef + path-to-id mapping.
    if (this.enhancer.adapter?.getSiteKey?.() !== "news.ycombinator.com") {
      const path = segments.join(".");
      const id =
        this.commentPathToIdMap instanceof Map
          ? this.commentPathToIdMap.get(path)
          : null;
      if (id && typeof this.enhancer.adapter.resolveBlockByRef === "function") {
        return this.enhancer.adapter.resolveBlockByRef(id);
      }
      return null;
    }

    const topLevelComments = Array.from(
      document.querySelectorAll("tr.athing.comtr")
    ).filter(
      (comment) =>
        this.enhancer.domUtils.getCommentIndentLevel(comment) === 0
    );

    const rootIndex = segments[0] - 1;
    if (rootIndex < 0 || rootIndex >= topLevelComments.length) {
      return null;
    }

    let currentElement = topLevelComments[rootIndex];
    if (segments.length === 1) {
      return currentElement;
    }

    for (let i = 1; i < segments.length; i += 1) {
      const childIndex = segments[i] - 1;
      if (childIndex < 0) {
        return null;
      }
      const directChildren =
        this.enhancer.domUtils.getDirectChildComments(currentElement);
      if (!directChildren || childIndex >= directChildren.length) {
        return null;
      }
      currentElement = directChildren[childIndex];
    }

    return currentElement;
  }

  /**
   * Site key for chat history storage (adapter-driven, HN fallback).
   * @returns {string}
   * @private
   */
  _getChatSiteKey() {
    return this.enhancer.adapter?.getSiteKey?.() || "news.ycombinator.com";
  }

  /**
   * Refreshes provider/model from synced settings and updates indicator state.
   * @private
   * @returns {Promise<{aiProvider: string|null, model: string|null, providerChanged: boolean, modelChanged: boolean}|null>}
   */
  async _refreshProviderAndModel() {
    try {
      const settings =
        await this.enhancer.summarization.getAIProviderModel();
      const aiProvider = settings?.aiProvider || null;
      const model = settings?.model || null;
      const supportsImages = settings?.supportsImages === true;

      const providerChanged = this.currentAiProvider !== aiProvider;
      const modelChanged = this.currentModel !== model;

      if (providerChanged && this.currentAiProvider === "chrome-ai") {
        // Drop Chrome AI session if switching away to avoid using stale session
        this.aiSession = null;
      }

      this.currentAiProvider = aiProvider;
      this.currentModel = model;
      this.currentModelSupportsImages = supportsImages;
      this._updateModelIndicator(aiProvider, model);

      return {
        aiProvider,
        model,
        supportsImages,
        providerChanged,
        modelChanged,
      };
    } catch (error) {
      console.error("Error refreshing AI provider/model:", error);
      this.currentAiProvider = null;
      this.currentModel = null;
      this.currentModelSupportsImages = false;
      this._updateModelIndicator(null, null);
      return null;
    }
  }

  /**
   * Updates the chat header indicator with current and historical model info.
   * @param {string|null} currentProvider
   * @param {string|null} currentModel
   * @private
   */
  _updateModelIndicator(currentProvider, currentModel) {
    if (!this.modelIndicatorElement) {
      return;
    }

    const formatLabel = (provider, model) => {
      if (!provider && !model) {
        return "Not configured";
      }
      if (provider && model) {
        return `${provider} / ${model}`;
      }
      return provider || model || "Not configured";
    };

    const currentLabel = formatLabel(currentProvider, currentModel);
    let indicatorText = `Model: ${currentLabel}`;

    if (
      this.historyProvider &&
      (this.historyProvider !== currentProvider ||
        this.historyModel !== currentModel)
    ) {
      const historyLabel = formatLabel(
        this.historyProvider,
        this.historyModel
      );
      indicatorText += ` • History: ${historyLabel}`;
    }

    this.modelIndicatorElement.textContent = indicatorText;
  }

  /**
   * Checks whether streaming responses are enabled in settings
   * @private
   * @returns {Promise<boolean>}
   */
  async _isChatStreamingEnabled() {
    try {
      const data = await chrome.storage.sync.get("settings");
      return Boolean(data.settings?.streamingEnabled);
    } catch (error) {
      console.error("Error reading streaming setting:", error);
      return false;
    }
  }

  /**
   * Determines if the selected provider supports streaming chat responses
   * @param {string} provider - AI provider identifier
   * @private
   * @returns {boolean}
   */
  _providerSupportsStreaming(provider) {
    return provider === "openai-router";
  }

  /**
   * Handles streaming chat responses from the background script
   * @param {string} messageType - Message type sent to background (e.g., 'HN_CHAT_REQUEST')
   * @param {object} requestData - Payload sent to background
   * @param {string} provider - Current AI provider
   * @private
   * @returns {Promise<string>} - The accumulated response text
   */
  async _handleStreamingChatResponse(messageType, requestData, provider) {
    const chunkEventType = `${messageType}_STREAM_CHUNK`;
    let accumulatedText = "";
    let visibleText = "";

    return new Promise((resolve, reject) => {
      const messageListener = (message) => {
        if (message.type !== chunkEventType) {
          return;
        }

        const chunk = message.data;
        let content = "";

        content = chunk.choices?.[0]?.delta?.content || "";

        if (content) {
          accumulatedText += content;
          const nextVisibleText = MarkdownUtils.stripThinkingContent(
            accumulatedText
          );
          if (nextVisibleText && nextVisibleText !== visibleText) {
            visibleText = nextVisibleText;
            this._displayMessage(visibleText, "llm", true, true);
          }
        }
      };

      chrome.runtime.onMessage.addListener(messageListener);

      this.enhancer.apiClient
        .sendBackgroundMessage(messageType, requestData)
        .then(() => {
          chrome.runtime.onMessage.removeListener(messageListener);

          const finalText = MarkdownUtils.stripThinkingContent(accumulatedText);
          if (!finalText.trim()) {
            const fallbackText = "No response content";
            this._displayMessage(fallbackText, "llm", false);
            resolve(fallbackText);
          } else {
            resolve(finalText);
          }
        })
        .catch((error) => {
          chrome.runtime.onMessage.removeListener(messageListener);
          reject(error);
        });
    });
  }

  /**
   * Gathers context based on the selected type and initiates the chat.
   * @param {string} [contextType=this.currentContextType] - The type of context to gather ('parents', 'descendants', 'children'). Defaults to the current selection.
   * @private
   */
  async _gatherContextAndInitiateChat(contextType = this.currentContextType) {
    if (!this.targetCommentElement) return;
    this.aiSession = null; // Reset session on open/switch
    this.currentLlmMessageElement = null;
    this.currentContextType = contextType; // Update current context type state
    this.currentAiProvider = null; // Reset provider for this session/context
    this.currentModel = null; // Reset model for this session/context
    this.conversationHistory = []; // Clear history before loading/gathering
    this.commentPathToIdMap = new Map(); // 重置评论路径到ID的映射
    this.conversationArea.innerHTML = ""; // Clear display area FIRST
    this.historyProvider = null;
    this.historyModel = null;
    this._updateModelIndicator(null, null);
    this.historyProvider = null;
    this.historyModel = null;
    this._updateModelIndicator(null, null);

    const commentId = this.enhancer.domUtils.getCommentId(
      this.targetCommentElement
    );
    const postId = this.currentPostId; // Use stored postId

    if (!postId || !commentId) {
      console.error(
        "Missing postId or commentId in _gatherContextAndInitiateChat"
      );
      this._displayMessage(
        "Error: Cannot initiate chat due to missing identifiers.",
        "system"
      );
      return;
    }

    this.enhancer.logDebug(
      `Initiating chat for post ${postId}, comment ${commentId}, context: ${contextType}`
    );

    try {
      // --- Try Loading History First ---
      const storedHistoryEntry = await this.enhancer.hnState.getChatHistory(
        this._getChatSiteKey(),
        postId,
        commentId,
        contextType
      );

      const loadedHistory = Array.isArray(storedHistoryEntry)
        ? storedHistoryEntry
        : Array.isArray(storedHistoryEntry?.history)
        ? storedHistoryEntry.history
        : null;
      const storedPathPairs = Array.isArray(
        storedHistoryEntry?.commentPathToIdMap
      )
        ? storedHistoryEntry.commentPathToIdMap
        : null;

      if (loadedHistory && loadedHistory.length > 0) {
        this.enhancer.logInfo(
          `Loaded existing chat history for ${postId}/${commentId}/${contextType}`
        );
        this.conversationHistory = loadedHistory;
        this.routerSessionId =
          storedHistoryEntry?.routerSessionId || this.routerSessionId || crypto.randomUUID();
        this.historyProvider = storedHistoryEntry?.provider || null;
        this.historyModel = storedHistoryEntry?.model || null;

        if (storedPathPairs && storedPathPairs.length > 0) {
          this.commentPathToIdMap = new Map(storedPathPairs);
        }

        // 从系统消息中提取评论路径到ID的映射
        const systemMessage = this.conversationHistory.find(
          (msg) => msg.role === "system"
        );
        if (
          (!this.commentPathToIdMap ||
            (this.commentPathToIdMap instanceof Map &&
              this.commentPathToIdMap.size === 0)) &&
          systemMessage
        ) {
          // 尝试从 DOM 重建映射
          this.commentPathToIdMap = this._rebuildCommentPathToIdMap(
            contextType
          );
          if (
            (!this.commentPathToIdMap ||
              (this.commentPathToIdMap instanceof Map &&
                this.commentPathToIdMap.size === 0)) &&
            systemMessage
          ) {
            this._extractCommentPathsFromSystemMessage(systemMessage.content);
          }
        }

        // Render loaded history with simplified system message
        this.conversationHistory.forEach((message) => {
          if (message.role === "system") {
            // Extract and display simplified system message
            const contextInfo = this._extractContextInfoFromSystemMessage(
              message.content
            );
            // 显示指令部分和评论统计信息
            const displayText = contextInfo.promptText
              ? `${contextInfo.promptText}\n\n[包含 ${contextInfo.commentCount} 条评论，共 ${contextInfo.charCount} 字符]`
              : `Loaded previous chat with ${contextInfo.contextType} context: ${contextInfo.commentCount} comments (${contextInfo.charCount} chars).`;

            this._displayMessage(displayText, "system");
          } else {
            // Display user and assistant messages normally
            this._displayMessage(
              message.content,
              message.role === "assistant" ? "llm" : message.role
            );
          }
        });

        // Determine AI provider from settings (needed for sending new messages)
        await this._refreshProviderAndModel();
        const aiProvider = this.currentAiProvider;
        const model = this.currentModel;

        if (!aiProvider) {
          this.enhancer.logInfo(
            "Chat: AI provider not configured (history loaded)."
          );
          this.enhancer.summarization.showConfigureAIMessage(
            this.conversationArea
          );
          this._updateModelIndicator(aiProvider, model);
          // Don't disable input, user might want to see history anyway
        } else {
          this.enhancer.logInfo(
            `Chat: Using AI Provider: ${aiProvider}, Model: ${
              model || "default"
            } (history loaded)`
          );
          // If Chrome AI, try to create session (needed for sending new messages)
          if (aiProvider === "chrome-ai") {
            await this._initializeChromeAISessionIfNeeded(); // Separate helper
          }
          // Enable input
          this.inputElement.disabled = false;
          this.sendButton.disabled = false;
          this.inputElement.focus();
        }
        this._updateModelIndicator(aiProvider, model);
        return; // History loaded, skip context gathering
      }

      // --- No History Found - Gather Context ---
      this.enhancer.logDebug(
        `No history found for ${postId}/${commentId}/${contextType}. Gathering context...`
      );
      // this._displayMessage(`Gathering ${contextType} context...`, "system"); // Show gathering status

      let contextArray = [];
      const targetCommentId = this.enhancer.domUtils.getCommentId(
        this.targetCommentElement
      );
      const targetAuthor = this.enhancer.domUtils.getCommentAuthor(
        this.targetCommentElement
      );
      const targetText = this.enhancer.domUtils.getCommentText(
        this.targetCommentElement
      );
      const targetCommentData = {
        id: targetCommentId,
        author: targetAuthor,
        text: targetText,
      };

      // Call the appropriate function based on contextType to get enhanced context data
      switch (contextType) {
        case "parents":
          // getCommentContext now returns enhanced objects with path, score, etc.
          contextArray = this.enhancer.domUtils.getCommentContext(
            this.targetCommentElement
          );
          this.commentPathToIdMap = new Map();
          contextArray.forEach((comment) => {
            if (comment.path && comment.id) {
              this.commentPathToIdMap.set(comment.path, comment.id);
            }
          });
          break;
        case "descendants":
          // Get target comment with metadata
          const targetPath = "1"; // Root of descendants tree
          const targetScore = 1000; // Highest score for the target
          const targetReplies = this.enhancer.domUtils.getDirectChildComments(
            this.targetCommentElement
          ).length;
          const targetDownvotes =
            this.enhancer.domUtils.getDownvoteCount(
              this.targetCommentElement.querySelector(".commtext")
            ) || 0;

          // Create enhanced target comment object
          const enhancedTarget = {
            id: targetCommentId,
            author: targetAuthor,
            text: targetText,
            path: targetPath,
            score: targetScore,
            replies: targetReplies,
            downvotes: targetDownvotes,
            isTarget: true,
          };

          // Get enhanced descendants
          const descendants = this.enhancer.domUtils.getDescendantComments(
            this.targetCommentElement
          );

          // Combine target with descendants
          if (targetCommentId && targetAuthor !== null) {
            contextArray = [enhancedTarget, ...descendants];
          } else {
            contextArray = descendants;
          }

          // 构建路径到ID的映射
          this.commentPathToIdMap = new Map();
          contextArray.forEach((comment) => {
            this.commentPathToIdMap.set(comment.path, comment.id);
          });
          break;
        case "children":
          // Get target comment with metadata (similar to descendants case)
          const targetPathForChildren = "1"; // Root of children tree
          const targetScoreForChildren = 1000; // Highest score for the target
          const targetRepliesForChildren =
            this.enhancer.domUtils.getDirectChildComments(
              this.targetCommentElement
            ).length;
          const targetDownvotesForChildren =
            this.enhancer.domUtils.getDownvoteCount(
              this.targetCommentElement.querySelector(".commtext")
            ) || 0;

          // Create enhanced target comment object
          const enhancedTargetForChildren = {
            id: targetCommentId,
            author: targetAuthor,
            text: targetText,
            path: targetPathForChildren,
            score: targetScoreForChildren,
            replies: targetRepliesForChildren,
            downvotes: targetDownvotesForChildren,
            isTarget: true,
          };

          // Get enhanced direct children
          const childrenData =
            this.enhancer.domUtils.getDirectChildCommentsWithMetadata(
              this.targetCommentElement
            );

          // Combine target with children
          if (targetCommentId && targetAuthor !== null) {
            contextArray = [enhancedTargetForChildren, ...childrenData];
          } else {
            contextArray = childrenData;
          }

          // 构建路径到ID的映射
          this.commentPathToIdMap = new Map();
          contextArray.forEach((comment) => {
            this.commentPathToIdMap.set(comment.path, comment.id);
          });
          break;
        default:
          console.error("Invalid context type:", contextType);
          this._displayMessage(
            `Error: Invalid context type selected: ${contextType}.`,
            "system"
          );
          return;
      }

      if (!contextArray || contextArray.length === 0) {
        this._displayMessage(
          `Error: Could not gather ${contextType} context.`,
          "system"
        );
        return;
      }
      this.enhancer.logDebug(
        `Context gathered for ${commentId}:`,
        contextArray
      );

      // --- Determine AI Provider ---
      await this._refreshProviderAndModel(); // Reuse summarization's method
      const aiProvider = this.currentAiProvider;
      const model = this.currentModel;

      if (!aiProvider) {
        this.enhancer.logInfo("Chat: AI provider not configured.");
        this.enhancer.summarization.showConfigureAIMessage(
          this.conversationArea
        ); // Reuse message display, passing target element
        return;
      }

      this.enhancer.logInfo(
        `Chat: Using AI Provider: ${aiProvider}, Model: ${model || "default"}`
      );

      // --- Prepare Initial System Prompt based on Context Type ---
      let systemPromptIntro = "";

      switch (contextType) {
        case "parents":
          systemPromptIntro = `下面提供了一系列 ${this.enhancer?.adapter?.getPromptContext() || 'HN'} 评论，这些评论来自同一个帖子下的一个讨论分支，按时间顺序从最顶层的父评论到用户发起聊天的目标评论排列。`;
          break;
        case "descendants":
          systemPromptIntro = `下面提供了用户发起聊天的目标评论以及它的所有后代评论（回复）。`;
          break;
        case "children":
          systemPromptIntro = `下面提供了用户发起聊天的目标评论以及它的所有直接子评论（直接回复）。`;
          break;
      }

      // 获取帖子标题
      const postTitle = this.enhancer.domUtils.getHNPostTitle() || "未知标题";

      const systemPrompt = `你是一个 ${this.enhancer?.adapter?.getPromptContext() || 'Hacker News'} 助手。正在讨论的帖子标题是: "${postTitle}"

${systemPromptIntro}
每个评论都使用以下格式呈现，包含了评论的层级结构和元数据：

[层级路径] (score: 分数) <replies: 回复数> {downvotes: 踩数} 作者名: 评论内容

其中：
- 层级路径：如 [1], [1.2], [1.2.3] 表示评论在树中的位置
- 分数：表示评论的重要性分数（1000为最高）
- 回复数：表示该评论的直接回复数量
- 踩数：表示评论收到的负面评价数量

当你需要引用特定评论时，请使用其层级路径，格式为 [1.2.3]。这样用户就可以点击这些引用直接跳转到对应的评论。例如：
- "正如 [1.2] 中提到的..."
- "我同意 [2.1] 的观点，但是..."
- "根据 [1] 和 [3.2] 的讨论..."

请确保在你的回复中使用这种格式引用评论，这样用户就可以轻松地查看原始评论内容。
`;
      // Format context using the enhanced metadata from our context gathering functions
      const contextString = contextArray
        .map((comment) => {
          return this.enhancer.domUtils.formatCommentForLLM(
            comment,
            comment.path,
            comment.replies,
            comment.score,
            comment.downvotes,
            comment.isTarget
          );
        })
        .join("\n\n");

      // 构建路径到ID的映射（如果之前没有构建）
      if (this.commentPathToIdMap.size === 0) {
        this.commentPathToIdMap = new Map();
        contextArray.forEach((comment) => {
          this.commentPathToIdMap.set(comment.path, comment.id);
        });
      }

      // Add the system prompt and context as the first message(s) in the history
      // Option 1: Single system message (preferred if APIs handle it well)
      // this.conversationHistory.push({ role: "system", content: `${systemPrompt}\n\n评论上下文:\n${contextString}` });
      // Option 2: System prompt + context as first user message (more compatible?)
      // Let's stick to sending a 'system' message and let background adapt if needed.
      // IMPORTANT: Use 'system' role for the initial prompt/context.
      const initialSystemMessage = {
        role: "system",
        content: `${systemPrompt}\n\n评论上下文:\n${contextString}`,
      };
      this.conversationHistory.push(initialSystemMessage);
      this.enhancer.logDebug(
        "Initialized conversation history with system prompt and context."
      );

      // Do NOT save initial history here - only save after first AI response
      // Just store it in memory until then

      // Display context loaded message with prompt text and context statistics
      const totalChars = contextArray.reduce(
        (sum, c) => sum + (c.text?.length || 0),
        0
      );
      // 从系统消息中提取指令部分
      const promptText = initialSystemMessage.content
        .substring(0, initialSystemMessage.content.indexOf("评论上下文:"))
        .trim();
      this._displayMessage(
        `${promptText}\n\n[已加载 ${contextType} 上下文: ${contextArray.length} 条评论 (${totalChars} 字符)。请输入您的消息。]`,
        "system"
      );

      // --- Prepare Chat based on Provider (but don't send initial message) ---
      if (aiProvider === "chrome-ai") {
        // Check availability specifically for chrome-ai
        if (
          this.enhancer.isChomeAiAvailable !==
          HNEnhancer.CHROME_AI_AVAILABLE.YES
        ) {
          try {
            const availability = await window.ai.canCreateTextSession();
            this.enhancer.isChomeAiAvailable = availability;
            this.enhancer.logDebug(
              `Chrome AI availability check: ${availability}`
            );
          } catch (err) {
            console.error("Error checking AI availability:", err);
            this.enhancer.isChomeAiAvailable =
              HNEnhancer.CHROME_AI_AVAILABLE.NO;
          }
        }

        if (
          this.enhancer.isChomeAiAvailable ===
          HNEnhancer.CHROME_AI_AVAILABLE.YES
        ) {
          await this._initializeChromeAISessionIfNeeded(); // Use helper
        } else {
          this.enhancer.logDebug("Chrome AI selected but not available/ready.");
          this._displayMessage(
            "Chrome Built-in AI is selected but not available or ready. Cannot start chat.",
            "system"
          );
          // Optionally suggest changing settings
        }
      } else {
        // Handle other providers (OpenAI, Ollama, Anthropic, etc.) via background script
        this.enhancer.logDebug(
          `Ready for user input for provider: ${aiProvider}`
        );
        // Do NOT send initial prompt automatically
        // await this._sendMessageToAI(initialPrompt);
      }

      // Enable input now that context is loaded and AI provider is determined (or session created for Chrome AI)
      this.inputElement.disabled = false;
      this.sendButton.disabled = false;
      this.inputElement.focus();
      this._updateModelIndicator(aiProvider, model);
    } catch (error) {
      console.error("Error gathering context or initializing chat:", error);
      // Still enable input even if context loading failed, user might want to ask general questions
      this.inputElement.disabled = false;
      this.sendButton.disabled = false;
      this._displayMessage(
        "Error preparing chat. Please check console.",
        "system"
      );
    }
  }

  /**
   * Sends the conversation history to the AI and handles the response.
   * @param {Array<object>} conversationHistory - The full conversation history.
   * @private
   */
  async _sendMessageToAI(conversationHistory) {
    // Refresh provider/model before each exchange so changes take effect immediately
    await this._refreshProviderAndModel();
    const aiProvider = this.currentAiProvider;
    const model = this.currentModel;

    conversationHistory.forEach((message) => {
      if (message?.role === "assistant" && typeof message.content === "string") {
        message.content = MarkdownUtils.stripThinkingContent(message.content);
      }
    });

    if (!aiProvider) {
      this._displayMessage(
        "Error: AI provider not determined for this session.",
        "system"
      );
      return;
    }

    // --- Chrome Built-in AI ---
    if (aiProvider === "chrome-ai") {
      if (!this.aiSession) {
        await this._initializeChromeAISessionIfNeeded();
      }

      if (!this.aiSession) {
        this._displayMessage(
          "Error: Chrome AI session not available.",
          "system"
        );
        // Attempt to recreate session? For now, just error out.
        this.inputElement.disabled = true;
        this.sendButton.disabled = true;
        return;
      }
      this.enhancer.logDebug("Sending message to Chrome AI...");
      this.currentLlmMessageElement = null; // Reset stream target
      let fullResponse = ""; // Accumulate response for history
      let visibleResponse = "";
      try {
        // Chrome AI's promptStreaming expects the latest user message.
        // We need to adapt the history for it if we want multi-turn,
        // but its API is designed for single prompts or requires manual history management.
        // For simplicity, let's send only the *last* user message from the history.
        // This means Chrome AI won't have multi-turn context via this method.
        const lastUserMessage =
          conversationHistory.filter((m) => m.role === "user").pop()?.content ||
          "";
        if (!lastUserMessage) {
          throw new Error(
            "No user message found in history to send to Chrome AI."
          );
        }

        this.enhancer.logDebug(
          "Sending last user message to Chrome AI:",
          lastUserMessage
        );
        const stream = this.aiSession.promptStreaming(lastUserMessage);
        for await (const chunk of stream) {
          fullResponse += chunk; // Accumulate the response
          const nextVisibleResponse = MarkdownUtils.stripThinkingContent(
            fullResponse
          );
          if (nextVisibleResponse && nextVisibleResponse !== visibleResponse) {
            visibleResponse = nextVisibleResponse;
            this._displayMessage(visibleResponse, "llm", true, true);
          }
        }
        fullResponse = MarkdownUtils.stripThinkingContent(fullResponse);
        this.enhancer.logDebug("Chrome AI response stream finished.");
        // Add accumulated response to history
        this.conversationHistory.push({
          role: "assistant",
          content: fullResponse,
        });
        this.enhancer.logDebug("Added Chrome AI response to history.");

        // --- Save History (Chrome AI) - Only save after getting a response ---
        const commentId = this.isPostChat 
        ? "post" 
        : this.enhancer.domUtils.getCommentId(this.targetCommentElement);
        await this.enhancer.hnState.saveChatHistory(
          this._getChatSiteKey(),
          this.currentPostId,
          commentId,
          this.currentContextType,
          this.conversationHistory,
          this.commentPathToIdMap,
          {
            provider: this.currentAiProvider,
            model: this.currentModel,
            routerSessionId: this.routerSessionId,
          }
        );
        this.enhancer.logDebug("Saved history after Chrome AI response.");
        this.historyProvider = this.currentAiProvider;
        this.historyModel = this.currentModel;
        this._updateModelIndicator(this.currentAiProvider, this.currentModel);

        // Update cache indicators
        if (this.isPostChat) {
          // Update post-level cache indicators
          await this.enhancer.addCacheIndicators(null);
        } else if (commentId && this.targetCommentElement) {
          this.updateCacheIndicatorsForComment(commentId);
        }

        // Re-enable input after successful stream completion for Chrome AI
        this.inputElement.disabled = false;
        this.sendButton.disabled = false;
        this.inputElement.focus();
      } catch (error) {
        console.error("Error during Chrome AI interaction:", error);
        this._displayMessage(
          `Error communicating with Chrome AI: ${error.message}`,
          "system"
        );
        this.aiSession = null; // Invalidate session on error
        this.inputElement.disabled = true;
        this.sendButton.disabled = true;
      } finally {
        this.currentLlmMessageElement = null;
      }
      return; // Handled Chrome AI case
    }

    // --- Other AI Providers (via Background Script) ---
    this.enhancer.logDebug(
      `Sending message via background for ${aiProvider}...`
    );
    this.currentLlmMessageElement = null; // Reset stream target

    // Disable input while waiting
    this.inputElement.disabled = true;
    this.sendButton.disabled = true;

    this.enhancer.logDebug(
      `Sending conversation history to background for ${aiProvider}...`
    );
    this.currentLlmMessageElement = null; // Reset stream target before sending

    try {
      const messageType = "HN_CHAT_REQUEST";
      // Always get current Router settings before building the request.
      const settings = await this.enhancer.apiClient.sendBackgroundMessage(
        "FETCH_AI_SETTINGS"
      );

      this.activeScreenshot = null;
      if (
        this.isPostChat &&
        settings.screenshotEnabled &&
        this.currentModelSupportsImages &&
        this.enhancer.adapter?.supportsScreenshot?.() !== false
      ) {
        try {
          this.activeScreenshot =
            await this.enhancer.screenshotCapture?.captureFullPage();
        } catch (error) {
          console.warn("Could not attach visible webpage screenshot to chat:", error);
        }
      }

      let messagesForRequest = this.currentModelSupportsImages
        ? conversationHistory
        : this._withoutImageContent(conversationHistory);
      if (this.activeScreenshot) {
        messagesForRequest = this._withScreenshotContent(
          messagesForRequest,
          this.activeScreenshot
        );
      }
      const requestData = {
        messages: messagesForRequest,
        sessionId: this.routerSessionId || (this.routerSessionId = crypto.randomUUID()),
      };

      requestData.url = settings.routerUrl || "http://127.0.0.1:4000";
      requestData.model = model;
      requestData.protocol = settings.protocol || "chat-completions";
      requestData.maxTokens = settings.maxTokens || 100000;

      // Log the exact messages being sent
      this.enhancer.logDebug(
        "Sending conversation history to background:",
        JSON.stringify(this._withoutImageContent(messagesForRequest), null, 2),
        `(visual attachments: ${messagesForRequest.reduce(
          (count, message) => count + this._getMessageImageCount(message.content),
          0
        )})`
      );
      this.enhancer.logDebug(
        "Preparing HN_CHAT_REQUEST payload:",
        { ...requestData, messages: `[${messagesForRequest.length} messages]` }
      );

      const streamingEnabled = await this._isChatStreamingEnabled();
      const supportsStreaming = this._providerSupportsStreaming(aiProvider);
      let responseText = "";

      if (streamingEnabled && supportsStreaming) {
        this.enhancer.logDebug(
          `Chat streaming enabled for provider ${aiProvider}.`
        );
        requestData.streaming = true;
        responseText = await this._handleStreamingChatResponse(
          messageType,
          requestData,
          aiProvider
        );
      } else {
        requestData.streaming = false;
        // Assume a single response object like { success: true, data: "..." } or { success: false, error: "..." }
        // Note: sendBackgroundMessage now returns response.data directly if successful
        responseText = await this.enhancer.apiClient.sendBackgroundMessage(
          messageType,
          requestData
        );
        responseText = MarkdownUtils.stripThinkingContent(responseText);
        this._displayMessage(responseText, "llm", false); // Display full response
      }

      // Add LLM response to history
      this.conversationHistory.push({
        role: "assistant",
        content: responseText,
      });
      this.enhancer.logDebug(
        `Added ${aiProvider} response to history:`,
        this.conversationHistory
      );

      // --- Save History (Background Provider) - Only save after getting a response ---
      const commentId = this.isPostChat 
        ? "post" 
        : this.enhancer.domUtils.getCommentId(this.targetCommentElement);
      await this.enhancer.hnState.saveChatHistory(
        this._getChatSiteKey(),
        this.currentPostId,
        commentId,
        this.currentContextType,
        this.conversationHistory,
        this.commentPathToIdMap,
        {
          provider: this.currentAiProvider,
          model: this.currentModel,
          routerSessionId: this.routerSessionId,
        }
      );
      this.enhancer.logDebug(`Saved history after ${aiProvider} response.`);
      this.historyProvider = this.currentAiProvider;
      this.historyModel = this.currentModel;
      this._updateModelIndicator(this.currentAiProvider, this.currentModel);

      // Update cache indicators
      if (this.isPostChat) {
        // Update post-level cache indicators
        await this.enhancer.addCacheIndicators(null);
      } else if (commentId && this.targetCommentElement) {
        this.updateCacheIndicatorsForComment(commentId);
      }

      // Re-enable input
      this.inputElement.disabled = false;
      this.sendButton.disabled = false;
      this.inputElement.focus();
    } catch (error) {
      // Error handling is mostly within sendBackgroundMessage, but keep this catch
      console.error(
        `Error sending message via background for ${aiProvider}:`,
        error
      );
      // Display the error message from the caught error
      this._displayMessage(
        `Error communicating with ${aiProvider}: ${error.message}`,
        "system"
      );
      // Keep input disabled on error (already handled by the flow)
    } finally {
      this.currentLlmMessageElement = null; // Ensure reset
      this.activeScreenshot = null;
      this.enhancer.screenshotCapture?.releaseActiveData();
      // Re-enable input only if no error occurred (handled in the try block)
      // If an error occurred, input remains disabled.
    }
  }

  /**
   * Switches the chat context type, clears the conversation, and re-initiates the chat.
   * @param {string} newContextType - The new context type.
   * @private
   */
  async _switchContext(newContextType) {
    if (newContextType === this.currentContextType) {
      this.enhancer.logDebug(
        `Context type already set to ${newContextType}, no change needed.`
      );
      return; // No change needed
    }

    this.enhancer.logInfo(`Switching chat context to: ${newContextType}`);

    // 1. Update state (will be updated again in the gather method, but good practice)
    this.currentContextType = newContextType;

    // 2. Clear conversation area and history
    this.conversationArea.innerHTML = ""; // Clear visually
    this.conversationHistory = []; // Clear internal history
    this.routerSessionId = crypto.randomUUID();
    this.currentLlmMessageElement = null; // Reset stream element

    // 3. Disable input while loading new context
    this.inputElement.disabled = true;
    this.sendButton.disabled = true;

    // 4. Re-gather context via the dispatch helper (handles all chat modes)
    await this._dispatchGather(newContextType);
  }

  /**
   * Extracts context information from a system message.
   * @param {string} systemMessage - The system message content.
   * @returns {object} Object containing contextType, commentCount, charCount, and promptText.
   * @private
   */
  _extractContextInfoFromSystemMessage(systemMessage) {
    // Default values
    const result = {
      contextType: "unknown",
      commentCount: 0,
      charCount: 0,
      promptText: "", // 存储指令部分文本
    };

    try {
      // 提取指令部分（从开头到"评论上下文:"或"帖子上下文:"之前）
      let promptEndIndex = systemMessage.indexOf("评论上下文:");
      if (promptEndIndex < 0) {
        promptEndIndex = systemMessage.indexOf("帖子上下文:");
      }

      if (promptEndIndex > 0) {
        result.promptText = systemMessage.substring(0, promptEndIndex).trim();
      }

      // 确定上下文类型
      if (systemMessage.includes("父评论")) {
        result.contextType = "parents";
      } else if (systemMessage.includes("后代评论")) {
        result.contextType = "descendants";
      } else if (systemMessage.includes("直接子评论")) {
        result.contextType = "children";
      } else if (systemMessage.includes("帖子上下文")) {
        result.contextType = "post";
      }

      // 计算评论数量
      const commentPattern = /\[\d+(?:\.\d+)*\] \(score:/g;
      const matches = systemMessage.match(commentPattern);
      result.commentCount = matches ? matches.length : 0;

      // 计算评论部分的字符数
      if (promptEndIndex > 0) {
        const contextPart = systemMessage.substring(promptEndIndex);
        result.charCount = contextPart.length;
      } else {
        result.charCount = systemMessage.length;
      }
    } catch (error) {
      console.error(
        "Error extracting context info from system message:",
        error
      );
    }

    return result;
  }

  /**
   * Gathers post comment context from adapter comment blocks (non-HN
   * adapters). Walks top-level blocks and their children with hierarchical
   * path numbering ("1", "1.1", ...), mirroring Summarization's numbering.
   * @param {boolean} childrenOnly - only top-level blocks
   * @private
   */
  async _gatherPostContextFromBlocks(childrenOnly) {
    const adapter = this.enhancer.adapter;
    if (typeof adapter.prepareCommentBlocks === "function") {
      await adapter.prepareCommentBlocks();
    }
    const contextArray = [];
    const walk = (blocks, prefix) => {
      (blocks || []).forEach((block, i) => {
        const path = prefix ? `${prefix}.${i + 1}` : `${i + 1}`;
        const id = adapter.getBlockId(block);
        const author = adapter.getBlockAuthor(block);
        if (id == null || author == null) return;
        const children = childrenOnly
          ? []
          : adapter.getChildBlocks(block) || [];
        contextArray.push({
          id: String(id),
          author,
          text: adapter.getBlockText(block),
          path,
          score: 0,
          replies: children.length,
          downvotes: 0,
          isTarget: false,
        });
        this.commentPathToIdMap.set(path, String(id));
        if (!childrenOnly) walk(children, path);
      });
    };
    walk(adapter.getCommentBlocks(), "");
    return contextArray;
  }

  /**
   * Gathers context for the entire post and initiates the chat.
   * @param {string} [contextType='descendants'] - The type of context to gather ('descendants', 'children').
   *                                              For post chat, 'parents' is not applicable.
   * @private
   */
  async _gatherPostContextAndInitiateChat(contextType = "descendants") {
    if (!this.currentPostId) {
      console.error("Missing postId in _gatherPostContextAndInitiateChat");
      this._displayMessage(
        "Error: Cannot initiate chat due to missing post ID.",
        "system"
      );
      return;
    }

    // For post chat, only 'descendants' and 'children' make sense
    if (contextType === "parents") {
      contextType = "descendants"; // Default to descendants if parents is selected
    }

    this.aiSession = null; // Reset session on open/switch
    this.currentLlmMessageElement = null;
    this.currentContextType = contextType; // Update current context type state
    this.currentAiProvider = null; // Reset provider for this session/context
    this.currentModel = null; // Reset model for this session/context
    this.conversationHistory = []; // Clear history before loading/gathering
    this.commentPathToIdMap = new Map(); // 重置评论路径到ID的映射
    this.conversationArea.innerHTML = ""; // Clear display area FIRST

    this.enhancer.logDebug(
      `Initiating post chat for post ${this.currentPostId}, context: ${contextType}`
    );

    try {
      // --- Try Loading History First ---
      const storedHistoryEntry = await this.enhancer.hnState.getChatHistory(
        this._getChatSiteKey(),
        this.currentPostId,
        "post",
        contextType
      );

      const loadedHistory = Array.isArray(storedHistoryEntry)
        ? storedHistoryEntry
        : Array.isArray(storedHistoryEntry?.history)
        ? storedHistoryEntry.history
        : null;
      const storedPathPairs = Array.isArray(
        storedHistoryEntry?.commentPathToIdMap
      )
        ? storedHistoryEntry.commentPathToIdMap
        : null;

      if (loadedHistory && loadedHistory.length > 0) {
        this.enhancer.logInfo(
          `Loaded existing post chat history for ${this.currentPostId}/${contextType}`
        );
        this.conversationHistory = loadedHistory;
        this.routerSessionId =
          storedHistoryEntry?.routerSessionId || this.routerSessionId || crypto.randomUUID();
        this.historyProvider = storedHistoryEntry?.provider || null;
        this.historyModel = storedHistoryEntry?.model || null;

        if (storedPathPairs && storedPathPairs.length > 0) {
          this.commentPathToIdMap = new Map(storedPathPairs);
        }

        const systemMessage = this.conversationHistory.find(
          (msg) => msg.role === "system"
        );
        if (
          (!this.commentPathToIdMap ||
            (this.commentPathToIdMap instanceof Map &&
              this.commentPathToIdMap.size === 0)) &&
          systemMessage
        ) {
          this.commentPathToIdMap = this._rebuildCommentPathToIdMap(
            contextType
          );
          if (
            (!this.commentPathToIdMap ||
              (this.commentPathToIdMap instanceof Map &&
                this.commentPathToIdMap.size === 0)) &&
            systemMessage
          ) {
            this._extractCommentPathsFromSystemMessage(systemMessage.content);
          }
        }

        // Render loaded history with simplified system message
        this.conversationHistory.forEach((message) => {
          if (message.role === "system") {
            // Extract and display simplified system message
            const contextInfo = this._extractContextInfoFromSystemMessage(
              message.content
            );
            // 显示指令部分和评论统计信息
            const displayText = contextInfo.promptText
              ? `${contextInfo.promptText}\n\n[包含 ${contextInfo.commentCount} 条评论，共 ${contextInfo.charCount} 字符]`
              : `Loaded previous chat with ${contextInfo.contextType} context: ${contextInfo.commentCount} comments (${contextInfo.charCount} chars).`;

            this._displayMessage(displayText, "system");
          } else {
            // Display user and assistant messages normally
            this._displayMessage(
              message.content,
              message.role === "assistant" ? "llm" : message.role
            );
          }
        });

        // Determine AI provider from settings (needed for sending new messages)
        await this._refreshProviderAndModel();
        const aiProvider = this.currentAiProvider;
        const model = this.currentModel;

        if (!aiProvider) {
          this.enhancer.logInfo(
            "Chat: AI provider not configured (history loaded)."
          );
          this.enhancer.summarization.showConfigureAIMessage(
            this.conversationArea
          );
        } else {
          this.enhancer.logInfo(
            `Chat: Using AI Provider: ${aiProvider}, Model: ${
              model || "default"
            } (history loaded)`
          );
          // If Chrome AI, try to create session (needed for sending new messages)
          if (aiProvider === "chrome-ai") {
            await this._initializeChromeAISessionIfNeeded();
          }
          // Enable input
          this.inputElement.disabled = false;
          this.sendButton.disabled = false;
          this.inputElement.focus();
        }
        this._updateModelIndicator(aiProvider, model);
        return; // History loaded, skip context gathering
      }

      // --- No History Found - Gather Context ---
      this.enhancer.logDebug(
        `No history found for post ${this.currentPostId}/${contextType}. Gathering context...`
      );

      // Get post title and text
      const postTitle = this.enhancer.domUtils.getHNPostTitle() || "未知标题";
      const postText = this._getPostText(); // Get post text content if available

      // Get comments based on context type.
      // Non-HN adapters expose comments via the adapter block interface;
      // the DOM scraping below is HN-specific.
      let contextArray = [];
      const isHnAdapter =
        this.enhancer.adapter?.getSiteKey?.() === "news.ycombinator.com";

      if (
        !isHnAdapter &&
        typeof this.enhancer.adapter?.getCommentBlocks === "function"
      ) {
        contextArray = await this._gatherPostContextFromBlocks(
          contextType === "children"
        );
      } else if (contextType === "descendants") {
        // Get all comments in the post
        const allComments = document.querySelectorAll("tr.athing.comtr");
        let commentIndex = 0;

        allComments.forEach((commentElement) => {
          const commentId = this.enhancer.domUtils.getCommentId(commentElement);
          const author =
            this.enhancer.domUtils.getCommentAuthor(commentElement);
          const text = this.enhancer.domUtils.getCommentText(commentElement);
          const indentLevel =
            this.enhancer.domUtils.getCommentIndentLevel(commentElement) || 0;

          if (commentId && author !== null) {
            // Calculate path based on indentation and position
            const path =
              indentLevel === 0
                ? `${++commentIndex}`
                : `${Math.ceil(commentIndex / 2)}.${indentLevel}`;

            // Get metadata
            const downvotes =
              this.enhancer.domUtils.getDownvoteCount(
                commentElement.querySelector(".commtext")
              ) || 0;
            const directChildren =
              this.enhancer.domUtils.getDirectChildComments(commentElement);
            const replyCount = directChildren.length;

            // Calculate score
            const score = this.enhancer.domUtils.calculateCommentScore(
              commentIndex,
              allComments.length,
              downvotes
            );

            // Add to context array
            contextArray.push({
              id: commentId,
              author,
              text,
              path,
              score,
              replies: replyCount,
              downvotes,
              isTarget: false,
            });

            // Add to path-to-id mapping
            this.commentPathToIdMap.set(path, commentId);
          }
        });
      } else if (contextType === "children") {
        // Get only top-level comments
        const topLevelComments = Array.from(
          document.querySelectorAll("tr.athing.comtr")
        ).filter(
          (comment) =>
            this.enhancer.domUtils.getCommentIndentLevel(comment) === 0
        );

        topLevelComments.forEach((commentElement, index) => {
          const commentId = this.enhancer.domUtils.getCommentId(commentElement);
          const author =
            this.enhancer.domUtils.getCommentAuthor(commentElement);
          const text = this.enhancer.domUtils.getCommentText(commentElement);

          if (commentId && author !== null) {
            // For top-level comments, path is just the index
            const path = `${index + 1}`;

            // Get metadata
            const downvotes =
              this.enhancer.domUtils.getDownvoteCount(
                commentElement.querySelector(".commtext")
              ) || 0;
            const directChildren =
              this.enhancer.domUtils.getDirectChildComments(commentElement);
            const replyCount = directChildren.length;

            // Calculate score
            const score = this.enhancer.domUtils.calculateCommentScore(
              index,
              topLevelComments.length,
              downvotes
            );

            // Add to context array
            contextArray.push({
              id: commentId,
              author,
              text,
              path,
              score,
              replies: replyCount,
              downvotes,
              isTarget: false,
            });

            // Add to path-to-id mapping
            this.commentPathToIdMap.set(path, commentId);
          }
        });
      }

      if (!contextArray || contextArray.length === 0) {
        this._displayMessage(
          `Error: Could not gather ${contextType} context for post.`,
          "system"
        );
        return;
      }

      this.enhancer.logDebug(
        `Context gathered for post ${this.currentPostId}:`,
        contextArray
      );

      // --- Determine AI Provider ---
      await this._refreshProviderAndModel();
      const aiProvider = this.currentAiProvider;
      const model = this.currentModel;

      if (!aiProvider) {
        this.enhancer.logInfo("Chat: AI provider not configured.");
        this.enhancer.summarization.showConfigureAIMessage(
          this.conversationArea
        );
        this._updateModelIndicator(aiProvider, model);
        return;
      }

      this.enhancer.logInfo(
        `Chat: Using AI Provider: ${aiProvider}, Model: ${model || "default"}`
      );

      // --- Prepare Initial System Prompt based on Context Type ---
      let systemPromptIntro = "";

      if (contextType === "descendants") {
        systemPromptIntro = `你是一个 ${this.enhancer?.adapter?.getPromptContext() || 'Hacker News'} 帖子助手。下面提供了整个帖子的所有评论。`;
      } else if (contextType === "children") {
        systemPromptIntro = `你是一个 ${this.enhancer?.adapter?.getPromptContext() || 'Hacker News'} 帖子助手。下面提供了帖子的所有顶级评论（直接回复帖子的评论）。`;
      }

      const systemPrompt = `你是一个 ${this.enhancer?.adapter?.getPromptContext() || 'Hacker News'} 帖子助手。正在讨论的帖子标题是: "${postTitle}"
${postText ? `\n帖子内容:\n${postText}\n` : ""}
${systemPromptIntro}
每个评论都使用以下格式呈现，包含了评论的层级结构和元数据：

[层级路径] (score: 分数) <replies: 回复数> {downvotes: 踩数} 作者名: 评论内容

其中：
- 层级路径：如 [1], [1.2], [1.2.3] 表示评论在树中的位置
- 分数：表示评论的重要性分数（1000为最高）
- 回复数：表示该评论的直接回复数量
- 踩数：表示评论收到的负面评价数量

当你需要引用特定评论时，请使用其层级路径，格式为 [1.2.3]。这样用户就可以点击这些引用直接跳转到对应的评论。例如：
- "正如 [1.2] 中提到的..."
- "我同意 [2.1] 的观点，但是..."
- "根据 [1] 和 [3.2] 的讨论..."

请确保在你的回复中使用这种格式引用评论，这样用户就可以轻松地查看原始评论内容。
`;

      // Format context using the enhanced metadata
      const contextString = contextArray
        .map((comment) => {
          return this.enhancer.domUtils.formatCommentForLLM(
            comment,
            comment.path,
            comment.replies,
            comment.score,
            comment.downvotes,
            comment.isTarget
          );
        })
        .join("\n\n");

      // Add the system prompt and context as the first message in the history
      const initialSystemMessage = {
        role: "system",
        content: `${systemPrompt}\n\n帖子上下文:\n${contextString}`,
      };
      this.conversationHistory.push(initialSystemMessage);
      this.enhancer.logDebug(
        "Initialized conversation history with system prompt and post context."
      );

      // Display context loaded message with prompt text and context statistics
      const totalChars = contextArray.reduce(
        (sum, c) => sum + (c.text?.length || 0),
        0
      );
      // 从系统消息中提取指令部分
      const promptText = initialSystemMessage.content
        .substring(0, initialSystemMessage.content.indexOf("帖子上下文:"))
        .trim();
      this._displayMessage(
        `${promptText}\n\n[已加载 ${contextType} 上下文: ${contextArray.length} 条评论 (${totalChars} 字符)。请输入您的消息。]`,
        "system"
      );

      // --- Prepare Chat based on Provider (but don't send initial message) ---
      if (aiProvider === "chrome-ai") {
        if (
          this.enhancer.isChomeAiAvailable !==
          HNEnhancer.CHROME_AI_AVAILABLE.YES
        ) {
          try {
            const availability = await window.ai.canCreateTextSession();
            this.enhancer.isChomeAiAvailable = availability;
            this.enhancer.logDebug(
              `Chrome AI availability check: ${availability}`
            );
          } catch (err) {
            console.error("Error checking AI availability:", err);
            this.enhancer.isChomeAiAvailable =
              HNEnhancer.CHROME_AI_AVAILABLE.NO;
          }
        }

        if (
          this.enhancer.isChomeAiAvailable ===
          HNEnhancer.CHROME_AI_AVAILABLE.YES
        ) {
          await this._initializeChromeAISessionIfNeeded();
        } else {
          this.enhancer.logDebug("Chrome AI selected but not available/ready.");
          this._displayMessage(
            "Chrome Built-in AI is selected but not available or ready. Cannot start chat.",
            "system"
          );
        }
      } else {
        this.enhancer.logDebug(
          `Ready for user input for provider: ${aiProvider}`
        );
      }

      // Enable input now that context is loaded
      this.inputElement.disabled = false;
      this.sendButton.disabled = false;
      this.inputElement.focus();
      this._updateModelIndicator(aiProvider, model);
    } catch (error) {
      console.error(
        "Error gathering post context or initializing chat:",
        error
      );
      this.inputElement.disabled = false;
      this.sendButton.disabled = false;
      this._displayMessage(
        "Error preparing chat. Please check console.",
        "system"
      );
    }
  }

  /**
   * Gathers post-body context (article and/or cached summary) and initiates
   * a conversational chat. Used for Substack's Post / Summary / Post+Summary
   * context options. The article body uses [P#] paragraph citations; the
   * summary is a free-form prior overview.
   * @param {'post'|'summary'|'post-summary'} contextType
   * @private
   */
  async _gatherPostBodyContextAndInitiateChat(contextType) {
    if (!this.currentPostId) {
      console.error("Missing postId in _gatherPostBodyContextAndInitiateChat");
      this._displayMessage(
        "Error: Cannot initiate chat due to missing post ID.",
        "system"
      );
      return;
    }

    this.aiSession = null;
    this.currentLlmMessageElement = null;
    this.currentContextType = contextType;
    this.currentAiProvider = null;
    this.currentModel = null;
    this.conversationHistory = [];
    this.commentPathToIdMap = new Map();
    this.conversationArea.innerHTML = "";
    this.historyProvider = null;
    this.historyModel = null;
    this._updateModelIndicator(null, null);

    const postId = this.currentPostId;
    const adapter = this.enhancer.adapter;
    const siteKey = this._getChatSiteKey();

    this.enhancer.logInfo(
      `Initiating post-body chat for ${siteKey} post ${postId}, context: ${contextType}`
    );

    try {
      // --- Try loading history first ---
      const storedHistoryEntry = await this.enhancer.hnState.getChatHistory(
        siteKey,
        postId,
        "post",
        contextType
      );

      const loadedHistory = Array.isArray(storedHistoryEntry)
        ? storedHistoryEntry
        : Array.isArray(storedHistoryEntry?.history)
        ? storedHistoryEntry.history
        : null;

      if (loadedHistory && loadedHistory.length > 0) {
        this.enhancer.logInfo(
          `Loaded existing post-body chat history for ${postId}/${contextType}`
        );
        this.conversationHistory = loadedHistory;
        this.routerSessionId =
          storedHistoryEntry?.routerSessionId || this.routerSessionId || crypto.randomUUID();
        this.historyProvider = storedHistoryEntry?.provider || null;
        this.historyModel = storedHistoryEntry?.model || null;

        let contextSummaryShown = false;
        this.conversationHistory.forEach((message) => {
          if (message.role === "system") {
            if (contextSummaryShown) {
              return;
            }

            const contextMessage = this.conversationHistory.find(
              (entry) =>
                entry.role === "user" &&
                this._getMessageTextContent(entry.content).includes(
                  "# Article Title"
                )
            );
            if (contextMessage) {
              const imageUrls = this._getMessageImageUrls(
                contextMessage.content
              );
              this.enhancer.adapter?.restoreImageRefs?.(
                imageUrls.map((url, index) => ({
                  ref: `I${index + 1}`,
                  url,
                }))
              );
              const stats = this._parsePostBodyContextStats(
                contextMessage.content
              );
              this._displayContextLoadedMessage({
                contextType,
                ...stats,
                contextContent: this._getMessageTextContent(
                  contextMessage.content
                ),
                resumed: true,
              });
              contextSummaryShown = true;
            } else {
              this._displayMessage(
                `Loaded previous chat (${contextType} context).`,
                "system"
              );
              contextSummaryShown = true;
            }
            return;
          }

          if (
            message.role === "user" &&
            this._getMessageTextContent(message.content).includes(
              "# Article Title"
            )
          ) {
            return;
          }

          this._displayMessage(
            this._getMessageTextContent(message.content),
            message.role === "assistant" ? "llm" : message.role
          );
        });

        await this._refreshProviderAndModel();
        const aiProvider = this.currentAiProvider;
        const model = this.currentModel;

        if (!aiProvider) {
          this.enhancer.summarization.showConfigureAIMessage(
            this.conversationArea
          );
        } else {
          if (aiProvider === "chrome-ai") {
            await this._initializeChromeAISessionIfNeeded();
          }
          this.inputElement.disabled = false;
          this.sendButton.disabled = false;
          this.inputElement.focus();
        }
        this._updateModelIndicator(aiProvider, model);
        return;
      }

      // --- No history: gather post body and (optionally) cached summary ---
      const postTitle =
        adapter?.getPostTitle?.() || document.title || "Untitled";
      const contextSettingsResult = await chrome.storage.sync.get("settings");
      const contextSettings = contextSettingsResult.settings || {};
      const bodyEnabled = contextSettings.bodyEnabled !== false;
      const postText = bodyEnabled ? adapter?.getPostText?.() || "" : "";
      const canJump = adapter?.supportsParagraphJump?.() !== false;
      const bodyEl = bodyEnabled ? adapter?.getPostBodyElement?.() : null;
      let postParagraphs = [];
      if (canJump && bodyEl && this.enhancer.summarization?._formatPostBodyForLLM) {
        const { formattedText } =
          this.enhancer.summarization._formatPostBodyForLLM(bodyEl, postTitle);
        postParagraphs = formattedText
          .split('\n')
          .slice(1)
          .map((line) => line.replace(/^\[P\d+\]\s*/, '').trim())
          .filter(Boolean);
      } else {
        postParagraphs = postText
          ? postText
              .split(/\n\s*\n/)
              .map((p) => p.trim())
              .filter(Boolean)
          : [];
      }
      // Match preview/summary: when DOM paragraph extraction misses (wiki/CMS
      // layouts), fall back to getPostText() chunks.
      if (postParagraphs.length === 0 && postText) {
        postParagraphs = postText
          .split(/\n\s*\n/)
          .map((p) => p.trim())
          .filter(Boolean);
      }

      let summaryEntry = null;
      if (contextType === "summary" || contextType === "post-summary") {
        summaryEntry = await adapter?.getCachedPostSummary?.(this.enhancer);
        if (!summaryEntry) {
          // Defensive — the option should have been hidden if no summary exists.
          this._displayMessage(
            "No cached summary found. Pick a different context or generate a summary first.",
            "system"
          );
          this.inputElement.disabled = false;
          this.sendButton.disabled = false;
          return;
        }
      }

      await this._refreshProviderAndModel();
      const screenshotCanProvideContext =
        contextSettings.screenshotEnabled === true &&
        this.currentAiProvider === "openai-router" &&
        this.currentModelSupportsImages &&
        this.enhancer.adapter?.supportsScreenshot?.() !== false;

      let imageUrls = [];
      if (
        this.currentAiProvider === "openai-router" &&
        contextSettings.imagesEnabled === true &&
        this.currentModelSupportsImages &&
        contextType !== "summary" &&
        this.enhancer.adapter?.getArticleImages
      ) {
        imageUrls = this.enhancer.adapter.getArticleImages(8) || [];
      }
      const imagesCanProvideContext = imageUrls.length > 0;

      if (
        contextType === "post" &&
        postParagraphs.length === 0 &&
        !screenshotCanProvideContext &&
        !imagesCanProvideContext
      ) {
        this._displayMessage(
          bodyEnabled
            ? "No article body was extracted. Enable Images or Screenshot with a vision-capable model to chat about the webpage."
            : "Article Body is disabled. Enable Body, Images, or Screenshot to provide chat context.",
          "system"
        );
        this.inputElement.disabled = false;
        this.sendButton.disabled = false;
        return;
      }

      // --- Build the system message ---
      const systemMessageFromAdapter = adapter?.getChatSystemMessage?.();
      const systemPrompt =
        systemMessageFromAdapter ||
        (canJump
          ? `You are a reading companion. Use the supplied article (and summary, if provided) to answer the user's questions concisely and accurately. Cite paragraphs with [P#] notation.`
          : `You are a reading companion. Use the supplied article (and summary, if provided) to answer the user's questions concisely and accurately. When quoting, use quotation marks around the relevant text.`);

      // --- Build the initial user message that carries the context ---
      const contextSections = [`# Article Title\n${postTitle}`];

      if (contextType !== "summary" && postParagraphs.length > 0) {
        const bodyText = canJump
          ? postParagraphs.map((para, i) => `[P${i + 1}] ${para}`).join("\n\n")
          : postParagraphs.join("\n\n");
        contextSections.push(`# Article Body\n${bodyText}`);
      }

      if (summaryEntry?.summary) {
        contextSections.push(
          "# Cached Summary\n" + String(summaryEntry.summary).trim()
        );
      }

      contextSections.push(
        canJump
          ? "# Instructions\nAnswer the user's questions using the materials above. Cite the article with [P#] notation when relevant. Reply in the user's language."
          : "# Instructions\nAnswer the user's questions using the materials above. When quoting, use quotation marks. Reply in the user's language."
      );

      let initialUserMessage = contextSections.join("\n\n---\n\n");

      // --- Determine AI provider ---
      await this._refreshProviderAndModel();
      const aiProvider = this.currentAiProvider;
      const model = this.currentModel;

      // --- Optionally attach article images (OpenAI vision format) ---
      // Image content is currently supported only by the OpenAI-compatible
      // router. Other providers keep the same text-only history shape.
      if (imageUrls.length > 0) {
        initialUserMessage =
          this.enhancer.adapter.addImagePlaceholders?.(initialUserMessage) ||
          initialUserMessage;
      }
      const initialUserContent = this.enhancer.adapter
        ?.buildVisionMessageContent
        ? this.enhancer.adapter.buildVisionMessageContent(
            initialUserMessage,
            imageUrls
          )
        : initialUserMessage;

      if (!aiProvider) {
        this.enhancer.logInfo("Post-body chat: AI provider not configured.");
        this.enhancer.summarization.showConfigureAIMessage(
          this.conversationArea
        );
        this._updateModelIndicator(aiProvider, model);
        return;
      }

      this.enhancer.logInfo(
        `Post-body chat: Using AI Provider: ${aiProvider}, Model: ${
          model || "default"
        }`
      );

      // --- Initialize conversation history ---
      this.conversationHistory.push({
        role: "system",
        content: systemPrompt,
      });
      this.conversationHistory.push({
        role: "user",
        content: initialUserContent,
      });
      this.enhancer.logDebug(
        "Initialized post-body chat history with system prompt and context."
      );

      const postCharCount =
        contextType !== "summary" ? postParagraphs.join("\n\n").length : 0;
      const summaryCharCount = summaryEntry
        ? String(summaryEntry.summary).length
        : 0;
      const summaryLineCount = summaryEntry
        ? String(summaryEntry.summary).split("\n").length
        : 0;

      this._displayContextLoadedMessage({
        contextType,
        paraCount: contextType !== "summary" ? postParagraphs.length : 0,
        postChars: postCharCount,
        summaryLines: summaryLineCount,
        summaryChars: summaryCharCount,
        totalChars: postCharCount + summaryCharCount,
        imageCount: imageUrls.length,
        summaryEntry,
        contextContent: initialUserMessage,
      });

      // --- Prepare chat based on provider ---
      if (aiProvider === "chrome-ai") {
        if (
          this.enhancer.isChomeAiAvailable !==
          HNEnhancer.CHROME_AI_AVAILABLE.YES
        ) {
          try {
            const availability = await window.ai.canCreateTextSession();
            this.enhancer.isChomeAiAvailable = availability;
          } catch (err) {
            console.error("Error checking AI availability:", err);
            this.enhancer.isChomeAiAvailable =
              HNEnhancer.CHROME_AI_AVAILABLE.NO;
          }
        }

        if (
          this.enhancer.isChomeAiAvailable ===
          HNEnhancer.CHROME_AI_AVAILABLE.YES
        ) {
          await this._initializeChromeAISessionIfNeeded();
        } else {
          this._displayMessage(
            "Chrome Built-in AI is selected but not available or ready. Cannot start chat.",
            "system"
          );
        }
      }

      // Enable input
      this.inputElement.disabled = false;
      this.sendButton.disabled = false;
      this.inputElement.focus();
      this._updateModelIndicator(aiProvider, model);
    } catch (error) {
      console.error(
        "Error gathering post-body context or initializing chat:",
        error
      );
      this.inputElement.disabled = false;
      this.sendButton.disabled = false;
      this._displayMessage(
        "Error preparing chat. Please check console.",
        "system"
      );
    }
  }

  /**
   * Gets the text content of the post if available.
   * @returns {string|null} The post text content or null if not found.
   * @private
   */
  _getPostText() {
    // Try to find the post text content in the DOM
    // HN posts can have text content in various formats

    // First try to find it in the standard location
    const postText = document.querySelector(".toptext");
    if (postText) {
      return postText.innerText.trim();
    }

    // If not found in standard location, try alternative locations
    // Some posts might have content in an iframe or other format
    const postIframe = document.querySelector("td.default iframe");
    if (postIframe) {
      try {
        return postIframe.contentDocument.body.innerText.trim();
      } catch (e) {
        // Cross-origin restrictions might prevent access
        return "帖子内容无法访问（可能在iframe中）";
      }
    }

    // If no text content found, return null
    return null;
  }

  /**
   * 从系统消息中提取评论路径到ID的映射
   * @param {string} systemMessage - 系统消息内容
   * @private
   */
  _extractCommentPathsFromSystemMessage(systemMessage) {
    try {
      // 重置映射
      this.commentPathToIdMap = new Map();

      // 查找所有评论路径和ID
      const commentLines = systemMessage.split("\n\n");
      const pathIdRegex = /\[(\d+(?:\.\d+)*)\].*?(\d+):/;

      commentLines.forEach((line) => {
        const match = line.match(pathIdRegex);
        if (match && match.length >= 3) {
          const path = match[1];
          const id = match[2];
          this.commentPathToIdMap.set(path, id);
        }
      });

      this.enhancer.logDebug(
        `从系统消息中提取了 ${this.commentPathToIdMap.size} 个评论路径到ID的映射`
      );
    } catch (error) {
      console.error("从系统消息中提取评论路径到ID的映射时出错:", error);
    }
  }

  /**
   * 尝试基于当前上下文重建评论路径到ID的映射
   * @param {string} contextType - 当前上下文类型
   * @returns {Map<string, string>} 重建后的映射
   * @private
   */
  _rebuildCommentPathToIdMap(contextType) {
    const map = new Map();

    try {
      if (this.isPostChat) {
        if (!this.currentPostId) {
          return map;
        }

        if (contextType === "descendants") {
          const allComments = document.querySelectorAll("tr.athing.comtr");
          let commentIndex = 0;

          allComments.forEach((commentElement) => {
            const commentId = this.enhancer.domUtils.getCommentId(commentElement);
            const indentLevel =
              this.enhancer.domUtils.getCommentIndentLevel(commentElement) || 0;

            if (!commentId) {
              return;
            }

            const path =
              indentLevel === 0
                ? `${++commentIndex}`
                : `${Math.ceil(commentIndex / 2)}.${indentLevel}`;

            map.set(path, commentId);
          });
        } else if (contextType === "children") {
          const topLevelComments = Array.from(
            document.querySelectorAll("tr.athing.comtr")
          ).filter(
            (comment) =>
              this.enhancer.domUtils.getCommentIndentLevel(comment) === 0
          );

          topLevelComments.forEach((commentElement, index) => {
            const commentId =
              this.enhancer.domUtils.getCommentId(commentElement);
            if (commentId) {
              map.set(`${index + 1}`, commentId);
            }
          });
        }

        return map;
      }

      if (!this.targetCommentElement) {
        return map;
      }

      const targetId = this.enhancer.domUtils.getCommentId(
        this.targetCommentElement
      );

      switch (contextType) {
        case "parents": {
          const parentContext =
            this.enhancer.domUtils.getCommentContext(
              this.targetCommentElement
            ) || [];
          parentContext.forEach((comment) => {
            if (comment?.path && comment?.id) {
              map.set(comment.path, comment.id);
            }
          });
          break;
        }
        case "descendants": {
          if (targetId) {
            map.set("1", targetId);
          }
          const descendants =
            this.enhancer.domUtils.getDescendantComments(
              this.targetCommentElement
            ) || [];
          descendants.forEach((comment) => {
            if (comment?.path && comment?.id) {
              map.set(comment.path, comment.id);
            }
          });
          break;
        }
        case "children": {
          if (targetId) {
            map.set("1", targetId);
          }
          const children =
            this.enhancer.domUtils.getDirectChildCommentsWithMetadata(
              this.targetCommentElement
            ) || [];
          children.forEach((comment) => {
            if (comment?.path && comment?.id) {
              map.set(comment.path, comment.id);
            }
          });
          break;
        }
        default:
          break;
      }
    } catch (error) {
      console.error("错误：尝试重建评论路径映射时失败", error);
    }

    return map;
  }

  /**
   * Initializes the Chrome AI session if needed and available.
   * Displays messages related to session creation or unavailability.
   * @private
   */
  async _initializeChromeAISessionIfNeeded() {
    if (
      this.enhancer.isChomeAiAvailable !== HNEnhancer.CHROME_AI_AVAILABLE.YES
    ) {
      // Re-check availability if not already confirmed as YES
      try {
        const availability = await window.ai.canCreateTextSession();
        this.enhancer.isChomeAiAvailable = availability;
        this.enhancer.logDebug(
          `Chrome AI availability re-check: ${availability}`
        );
      } catch (err) {
        console.error("Error re-checking AI availability:", err);
        this.enhancer.isChomeAiAvailable = HNEnhancer.CHROME_AI_AVAILABLE.NO;
      }
    }

    if (
      this.enhancer.isChomeAiAvailable === HNEnhancer.CHROME_AI_AVAILABLE.YES
    ) {
      if (!this.aiSession) {
        // Only create if session doesn't exist
        this._displayMessage("Initializing Chrome AI session...", "system");
        try {
          this.aiSession = await window.ai.createTextSession(); // Default options
          this.enhancer.logDebug("Chrome AI session created.");
        } catch (aiError) {
          console.error("Error creating Chrome AI session:", aiError);
          this._displayMessage(
            `Error initializing Chrome AI session: ${aiError.message}.`,
            "system"
          );
          this.aiSession = null; // Ensure session is null on error
        }
      } else {
        this.enhancer.logDebug("Chrome AI session already exists.");
      }
    } else {
      this.enhancer.logDebug("Chrome AI selected but not available/ready.");
      this._displayMessage(
        "Chrome Built-in AI is selected but not available or ready.",
        "system"
      );
      // Optionally suggest changing settings
    }
  }

  /**
   * Updates cache indicators for a specific comment
   * @param {string} commentId - The comment ID to update indicators for
   */
  async updateCacheIndicatorsForComment(commentId) {
    try {
      const commentElement =
        this.enhancer.domUtils.findCommentElementById(commentId);
      if (commentElement) {
        // Remove existing indicators
        const existingIndicators =
          commentElement.querySelector(".cache-indicators");
        if (existingIndicators) {
          existingIndicators.remove();
        }

        // Re-add indicators with updated state
        await this.enhancer.addCacheIndicators(commentElement);
      }
    } catch (error) {
      console.error("Error updating cache indicators:", error);
    }
  }
}

// Make it available globally if not using modules
window.ChatModal = ChatModal;
