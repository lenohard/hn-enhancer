class SummaryPanel {
  /**
   * @param {Element} [mountTarget] - Where to attach the panel.
   *   - Default: `.main-content-wrapper` (flex layout with resizer, ideal for HN).
   *   - `document.body`: append panel directly to body with `position: fixed`.
   *     Use this when the article container is too narrow to host a side panel
   *     (e.g. Substack's `.single-post` constrains to ~700px).
   */
  constructor(mountTarget) {
    this.panel = this.createPanel();
    this.resizer = this.createResizer();
    this.fixed = mountTarget === document.body;

    /** True after the user closes the panel on purpose; content updates must not reopen it. */
    this.userClosed = false;

    this.isResizing = false;
    this.startX = 0;
    this.startWidth = 0;
    this.resizerWidth = 8;

    // set up resize handlers at the resizer and at the window level
    // (skipped for fixed-mounted panels — they have no resizer)
    if (!this.fixed) {
      this.setupResizeHandlers();
    }
    this.setupWindowResizeHandler();

    // Resolve mount target: explicit arg → document.querySelector fallback
    this.mainWrapper =
      mountTarget || document.querySelector(".main-content-wrapper");

    if (!this.mainWrapper) {
      console.error(
        "SummaryPanel: Could not find .main-content-wrapper to attach panel."
      );
      return;
    }

    if (this.fixed) {
      // Floating side panel: no resizer, fixed positioning handles width
      this.panel.classList.add("summary-panel-fixed");
      this.mainWrapper.appendChild(this.panel);
    } else {
      // Flex layout: resizer sits between content and panel
      this.mainWrapper.appendChild(this.resizer);
      this.mainWrapper.appendChild(this.panel);
    }
  }

  get isVisible() {
    return this.panel && this.panel.style.display !== "none";
  }

  createPanel() {
    // Panel creation logic only, wrapper is handled by HNEnhancer
    const panel = document.createElement("div");
    panel.className = "summary-panel";
    panel.style.display = "none";

    const header = document.createElement("div");
    header.className = "summary-panel-header";

    const title = document.createElement("h3");
    title.className = "summary-panel-title";
    title.textContent = "Summary";
    header.appendChild(title);

    const content = document.createElement("div");
    content.className = "summary-panel-content";
    content.innerHTML = `
            <div class="summary-metadata"></div>
            <div class="summary-text">Select a thread to summarize. More details <a class="navs" href="https://github.com/levelup-apps/hn-enhancer" target="_blank">here</a>.</div>
        `;

    panel.appendChild(header);
    panel.appendChild(content);

    return panel;
  }

  createResizer() {
    const resizer = document.createElement("div");
    resizer.className = "panel-resizer";
    resizer.style.display = "none";
    return resizer;
  }

  setupResizeHandlers() {
    this.resizer.addEventListener("mousedown", (e) => {
      this.isResizing = true;
      this.startX = e.clientX;
      this.startWidth = this.panel.offsetWidth;
      document.body.style.userSelect = "none";
      e.preventDefault();
    });

    document.addEventListener("mousemove", (e) => {
      if (!this.isResizing) return;

      const maxAvailableWidth =
        this.mainWrapper.offsetWidth - this.resizerWidth;
      const { minWidth, maxWidth } =
        this.calculatePanelConstraints(maxAvailableWidth);

      const deltaX = this.startX - e.clientX;
      const newPanelWidth = Math.max(
        minWidth,
        Math.min(maxWidth, this.startWidth + deltaX)
      );

      this.panel.style.flexBasis = `${newPanelWidth}px`;
      this.adjustMainContentWidth(newPanelWidth, e.clientX);
    });

    document.addEventListener("mouseup", () => {
      if (this.isResizing) {
        this.isResizing = false;
        document.body.style.userSelect = "";
      }
    });
  }

  setupWindowResizeHandler() {
    window.addEventListener("resize", () => {
      if (this.isVisible) {
        const maxAvailableWidth =
          this.mainWrapper.offsetWidth - this.resizerWidth;
        const { minWidth, maxWidth } =
          this.calculatePanelConstraints(maxAvailableWidth);
        const currentWidth = this.panel.offsetWidth;

        if (currentWidth < minWidth) {
          this.panel.style.flexBasis = `${minWidth}px`;
        } else if (currentWidth > maxWidth) {
          this.panel.style.flexBasis = `${maxWidth}px`;
        }
      }
    });
  }

  calculatePanelConstraints(maxAvailableWidth) {
    if (maxAvailableWidth < 768) {
      return {
        minWidth: Math.min(200, maxAvailableWidth * 0.85),
        maxWidth: Math.min(300, maxAvailableWidth * 0.95),
      };
    }

    if (maxAvailableWidth < 1024) {
      return {
        minWidth: Math.min(350, maxAvailableWidth * 0.6),
        maxWidth: Math.min(500, maxAvailableWidth * 0.8),
      };
    }

    return {
      minWidth: Math.min(400, maxAvailableWidth * 0.3),
      maxWidth: Math.min(700, maxAvailableWidth * 0.4),
    };
  }

  adjustMainContentWidth(panelWidth, clientX) {
    const hnTable = document.querySelector("#hnmain");
    if (!hnTable) return;
    const viewportWidth = window.innerWidth;
    const availableWidth = viewportWidth - panelWidth - this.resizerWidth;
    const movePercent = (viewportWidth - clientX) / availableWidth;

    const tableWidthPercent = 85 + 14 * Math.min(1, movePercent * 1.5);
    const clampedTableWidthPercent = Math.min(
      99,
      Math.max(85, tableWidthPercent)
    );
    hnTable.style.width = `${clampedTableWidthPercent}%`;
  }

  toggle() {
    if (!this.panel) return;

    if (!this.isVisible) {
      // Any explicit open re-enables auto-show on subsequent content updates.
      this.userClosed = false;
      if (this.fixed) {
        this.panel.style.display = "block";
      } else {
        const maxAvailableWidth =
          this.mainWrapper.offsetWidth - this.resizerWidth;
        const { minWidth } = this.calculatePanelConstraints(maxAvailableWidth);
        this.panel.style.flexBasis = `${minWidth}px`;

        this.panel.style.display = "block";
        this.resizer.style.display = "block";

        const hnTable = document.querySelector("#hnmain");
        if (hnTable) hnTable.style.minWidth = "0";
      }
    } else {
      this.panel.style.display = "none";
      if (!this.fixed) {
        this.resizer.style.display = "none";

        const hnTable = document.querySelector("#hnmain");
        if (hnTable) {
          hnTable.style.removeProperty("min-width");
          hnTable.style.removeProperty("width");
        }
      }
    }
  }

  /**
   * Explicit user close. Unlike a bare toggle(), later content updates
   * (streaming chunks, cache refreshes) leave the panel closed.
   */
  close() {
    this.userClosed = true;
    if (this.isVisible) {
      this.toggle();
    }
  }

  updateContent({ title, metadata, text }) {
    if (!this.panel) return;

    if (!this.isVisible && !this.userClosed) {
      this.toggle();
    }

    const titleElement = this.panel.querySelector(".summary-panel-title");
    if (title && titleElement) titleElement.textContent = title;

    const metadataElement = this.panel.querySelector(".summary-metadata");
    if (metadata && metadataElement) metadataElement.innerHTML = metadata;

    const textElement = this.panel.querySelector(".summary-text");
    if (text && textElement) textElement.innerHTML = text;
  }
}

// Make the class available globally
window.SummaryPanel = SummaryPanel;
