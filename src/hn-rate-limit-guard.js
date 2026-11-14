/**
 * HNStatusGuard — polite auto-retry for Hacker News' rate-limit page.
 *
 * When too many requests arrive from one IP in a short window, HN answers with
 * HTTP 503 and a stub page whose only content is
 * "Sorry, we're not able to serve your requests this quickly."
 * Only document requests count against that budget (news.css / hn.js / y18.svg
 * measured free: 40 static fetches left the budget untouched). From a full
 * budget 60 back-to-back page loads still pass, so ordinary browsing alone does
 * not trip the limiter — the usual cause is a shared egress IP (VPN / proxy)
 * whose budget other users have already spent, which is exactly when a reload
 * a few seconds later succeeds.
 *
 * Instead of leaving the user to click "reload" over and over, this guard
 * re-loads the page with exponential backoff and shows how long it waits.
 * Each attempt costs a single document request, so the backoff is cheap.
 * It never retries a healthy page, and it stops after MAX_ATTEMPTS so a
 * long-lived block is not hammered further.
 */
(function () {
    const RETRY_KEY = "hnRateLimitRetry";
    const PHRASE = /not able to serve your requests this quickly/i;
    const DELAYS_MS = [5000, 10000, 20000, 30000, 30000, 30000];
    const CARD_ID = "hn-rate-limit-guard";

    const log = (...args) => console.log("[HN Companion] rate-limit guard:", ...args);

    function readState() {
        try {
            const raw = sessionStorage.getItem(RETRY_KEY);
            const parsed = raw ? JSON.parse(raw) : null;
            if (parsed && typeof parsed.attempts === "number") {
                return parsed;
            }
        } catch (error) {
            log("failed to read retry state", error);
        }
        return { attempts: 0 };
    }

    function writeState(state) {
        try {
            sessionStorage.setItem(RETRY_KEY, JSON.stringify(state));
        } catch (error) {
            log("failed to store retry state", error);
        }
    }

    function clearState() {
        try {
            sessionStorage.removeItem(RETRY_KEY);
        } catch (error) {
            log("failed to clear retry state", error);
        }
    }

    /**
     * True only for HN's rate-limit stub. A real HN page carries an item list
     * (and a comment quoting the phrase would be far longer than the stub).
     * @returns {boolean}
     */
    function isRateLimitedPage() {
        const body = document.body;
        if (!body || location.hostname !== "news.ycombinator.com") {
            return false;
        }
        if (document.querySelector("table.itemlist, .athing, .comtr")) {
            return false;
        }
        const text = (body.textContent || "").replace(/\s+/g, " ").trim();
        return text.length < 1200 && PHRASE.test(text);
    }

    function removeCard() {
        document.getElementById(CARD_ID)?.remove();
    }

    /**
     * Render the status card.
     * @param {{secondsLeft: number, attempt: number, auto: boolean}} options
     * @returns {HTMLElement}
     */
    function renderCard({ secondsLeft, attempt, auto }) {
        removeCard();

        const card = document.createElement("div");
        card.id = CARD_ID;
        Object.assign(card.style, {
            position: "fixed",
            right: "16px",
            bottom: "16px",
            zIndex: "2147483647",
            maxWidth: "320px",
            padding: "12px 14px",
            border: "1px solid #ff6600",
            borderRadius: "6px",
            background: "#1f1f1f",
            color: "#f6f6ef",
            font: "13px/1.5 -apple-system, BlinkMacSystemFont, 'Segoe UI', sans-serif",
            boxShadow: "0 4px 16px rgba(0, 0, 0, 0.35)",
        });

        const title = document.createElement("div");
        title.textContent = "Hacker News 正在限流（同一 IP 请求过快）";
        Object.assign(title.style, { fontWeight: "600", marginBottom: "4px" });
        card.appendChild(title);

        const detail = document.createElement("div");
        detail.textContent = auto
            ? `第 ${attempt} 次自动重试，${secondsLeft}s 后刷新`
            : "自动重试已停止，请稍后手动刷新";
        Object.assign(detail.style, { color: "#c9c9c4", marginBottom: "8px" });
        card.appendChild(detail);

        const actions = document.createElement("div");
        Object.assign(actions.style, { display: "flex", gap: "8px" });

        const retry = document.createElement("button");
        retry.type = "button";
        retry.textContent = "立即重试";
        Object.assign(retry.style, {
            padding: "4px 10px",
            border: "1px solid #ff6600",
            borderRadius: "4px",
            background: "#ff6600",
            color: "#ffffff",
            cursor: "pointer",
            font: "inherit",
        });
        retry.addEventListener("click", () => {
            writeState({ attempts: 0 });
            location.reload();
        });
        actions.appendChild(retry);

        if (auto) {
            const stop = document.createElement("button");
            stop.type = "button";
            stop.textContent = "停止自动重试";
            Object.assign(stop.style, {
                padding: "4px 10px",
                border: "1px solid #6b6b68",
                borderRadius: "4px",
                background: "transparent",
                color: "#f6f6ef",
                cursor: "pointer",
                font: "inherit",
            });
            stop.addEventListener("click", () => {
                stopTimer();
                writeState({ attempts: DELAYS_MS.length });
                renderCard({
                    secondsLeft: 0,
                    attempt: DELAYS_MS.length,
                    auto: false,
                });
            });
            actions.appendChild(stop);
        }

        card.appendChild(actions);
        document.body.appendChild(card);
        return card;
    }

    let timerId = null;

    function stopTimer() {
        if (timerId !== null) {
            clearInterval(timerId);
            timerId = null;
        }
    }

    function startCountdown(delayMs, attempt) {
        stopTimer();
        let secondsLeft = Math.round(delayMs / 1000);
        const card = renderCard({ secondsLeft, attempt, auto: true });
        const detail = card.querySelector("div:nth-child(2)");

        timerId = setInterval(() => {
            secondsLeft -= 1;
            if (secondsLeft <= 0) {
                stopTimer();
                location.reload();
                return;
            }
            if (detail) {
                detail.textContent = `第 ${attempt} 次自动重试，${secondsLeft}s 后刷新`;
            }
        }, 1000);
    }

    function init() {
        if (!isRateLimitedPage()) {
            // A healthy page means the block is over — forget the backoff state.
            if (readState().attempts > 0) {
                clearState();
            }
            return;
        }

        const state = readState();
        const attempt = state.attempts + 1;

        if (attempt > DELAYS_MS.length) {
            log("auto retry exhausted, waiting for a manual reload");
            writeState({ attempts: attempt });
            renderCard({ secondsLeft: 0, attempt, auto: false });
            return;
        }

        writeState({ attempts: attempt });
        const delayMs = DELAYS_MS[attempt - 1];
        log(`rate limited, retry ${attempt} in ${Math.round(delayMs / 1000)}s`);
        startCountdown(delayMs, attempt);
    }

    if (document.readyState === "loading") {
        document.addEventListener("DOMContentLoaded", init, { once: true });
    } else {
        init();
    }

    window.HNStatusGuard = { isRateLimitedPage, init };
})();