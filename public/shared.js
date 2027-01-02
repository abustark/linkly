(function () {
    "use strict";

    const THEME_KEY = "linkly_theme";

    const THEME_TOGGLES = ["themeToggle", "sheetThemeToggle"];

    function applyTheme(theme) {
        document.documentElement.setAttribute("data-theme", theme);
        THEME_TOGGLES.forEach((id) => {
            const t = document.getElementById(id);
            if (t) t.checked = theme === "dark";
        });
        const label = document.getElementById("themeLabel");
        if (label) label.textContent = theme === "dark" ? "Dark mode" : "Light mode";
        const meta = document.querySelector('meta[name="theme-color"]');
        if (meta) meta.setAttribute("content", theme === "dark" ? "#080d18" : "#f4f7fb");
        try { localStorage.setItem(THEME_KEY, theme); } catch (e) {}
    }

    function setTheme(theme, animate) {
        const current = document.documentElement.getAttribute("data-theme");
        const reduceMotion = window.matchMedia && window.matchMedia("(prefers-reduced-motion: reduce)").matches;
        if (animate && current !== theme && !reduceMotion && typeof document.startViewTransition === "function") {
            document.documentElement.setAttribute("data-theme-dir", theme === "dark" ? "to-dark" : "to-light");
            try {
                const vt = document.startViewTransition(function () { applyTheme(theme); });
                if (vt && vt.finished) {
                    vt.finished.finally(function () {
                        document.documentElement.removeAttribute("data-theme-dir");
                    });
                }
                return;
            } catch (e) {
                document.documentElement.removeAttribute("data-theme-dir");
            }
        }
        applyTheme(theme);
    }

    function initTheme() {
        let theme = null;
        try { theme = localStorage.getItem(THEME_KEY); } catch (e) {}
        if (!theme) {
            theme = (window.matchMedia && window.matchMedia("(prefers-color-scheme: dark)").matches)
                ? "dark" : "light";
        }
        setTheme(theme, false);
        THEME_TOGGLES.forEach((id) => {
            const t = document.getElementById(id);
            if (t) t.addEventListener("change", () => setTheme(t.checked ? "dark" : "light", true));
        });
    }

    const TOAST_ICONS = {
        success: '<svg viewBox="0 0 20 20" fill="currentColor" aria-hidden="true"><path fill-rule="evenodd" d="M16.707 5.293a1 1 0 010 1.414l-8 8a1 1 0 01-1.414 0l-4-4a1 1 0 011.414-1.414L8 12.586l7.293-7.293a1 1 0 011.414 0z" clip-rule="evenodd"></path></svg>',
        error: '<svg viewBox="0 0 20 20" fill="currentColor" aria-hidden="true"><path fill-rule="evenodd" d="M4.293 4.293a1 1 0 011.414 0L10 8.586l4.293-4.293a1 1 0 111.414 1.414L11.414 10l4.293 4.293a1 1 0 01-1.414 1.414L10 11.414l-4.293 4.293a1 1 0 01-1.414-1.414L8.586 10 4.293 5.607a1 1 0 010-1.414z" clip-rule="evenodd"></path></svg>',
        info: '<svg viewBox="0 0 20 20" fill="currentColor" aria-hidden="true"><path fill-rule="evenodd" d="M18 10a8 8 0 11-16 0 8 8 0 0116 0zm-7-4a1 1 0 11-2 0 1 1 0 012 0zM9 9a.75.75 0 000 1.5h.253a.25.25 0 01.244.304l-.459 2.066A1.75 1.75 0 0010.747 15H11a.75.75 0 000-1.5h-.253a.25.25 0 01-.244-.304l.459-2.066A1.75 1.75 0 009.253 9H9z" clip-rule="evenodd"></path></svg>'
    };
    const TOAST_LIMIT = 3;
    const toastTimers = new WeakMap();

    function ensureToastStack() {
        let stack = document.getElementById("toast-stack");
        if (!stack && document.body) {
            stack = document.createElement("div");
            stack.id = "toast-stack";
            stack.setAttribute("aria-live", "polite");
            document.body.appendChild(stack);
        }
        return stack;
    }

    function dismissToast(el) {
        if (!el) return;
        clearTimeout(toastTimers.get(el));
        el.classList.add("toast-out");
        setTimeout(function () { if (el.parentNode) el.remove(); }, 220);
    }

    function attachToastSwipe(el) {
        let startX = null;
        let dx = 0;
        let startTime = 0;
        const settle = function () {
            startX = null;
            el.style.transition = "transform 220ms cubic-bezier(0.22, 1, 0.36, 1)";
            if (Math.abs(dx) > 48 || (Math.abs(dx) > 20 && Date.now() - startTime < 180)) {
                el.style.transform = `translateX(${dx > 0 ? 120 : -120}%)`;
                dismissToast(el);
            } else {
                el.style.transform = "";
            }
            dx = 0;
        };
        el.addEventListener("pointerdown", function (e) {
            if (e.pointerType === "mouse") return;
            startX = e.clientX;
            startTime = Date.now();
            el.style.transition = "none";
        });
        el.addEventListener("pointermove", function (e) {
            if (startX === null) return;
            dx = e.clientX - startX;
            el.style.transform = `translateX(${dx}px)`;
        });
        el.addEventListener("pointerup", settle);
        el.addEventListener("pointercancel", settle);
    }

    function showToast(msg, type = "success", opts = {}) {
        const stack = ensureToastStack();
        if (!stack) return null;
        const existing = stack.querySelectorAll(".linkly-toast:not(.toast-out)");
        if (existing.length >= TOAST_LIMIT) {
            dismissToast(existing[0]);
        }
        const el = document.createElement("div");
        el.className = "linkly-toast";
        el.setAttribute("role", "status");
        const iconCls = type === "error" ? "err" : type === "info" ? "" : "ok";
        el.innerHTML =
            `<span class="toast-icon ${iconCls}">${TOAST_ICONS[type] || TOAST_ICONS.success}</span>` +
            `<div class="toast-msg"></div>` +
            `<button type="button" class="toast-close" aria-label="Dismiss notification">` +
            `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><line x1="18" y1="6" x2="6" y2="18"/><line x1="6" y1="6" x2="18" y2="18"/></svg>` +
            `</button>`;
        const msgEl = el.querySelector(".toast-msg");
        msgEl.textContent = String(msg || "");
        if (opts && opts.version) {
            const badge = document.createElement("span");
            badge.className = "toast-version";
            badge.textContent = `v${String(opts.version).replace(/^v/i, "")}`;
            msgEl.appendChild(badge);
        }
        const closeBtn = el.querySelector(".toast-close");
        closeBtn.addEventListener("click", function () { dismissToast(el); });
        if (opts && opts.actionLabel && typeof opts.onAction === "function") {
            const actionBtn = document.createElement("button");
            actionBtn.type = "button";
            actionBtn.className = "toast-action-btn";
            actionBtn.textContent = opts.actionLabel;
            actionBtn.addEventListener("click", function () { opts.onAction(actionBtn); });
            el.insertBefore(actionBtn, closeBtn);
        }
        attachToastSwipe(el);
        stack.appendChild(el);
        if (!opts || !opts.persistent) {
            const duration = (opts && opts.duration) || 3200;
            toastTimers.set(el, setTimeout(function () { dismissToast(el); }, duration));
        }
        return el;
    }

    function injectGlassChrome() {
        if (!document.body) return;
        if (!document.querySelector(".ambient-canvas")) {
            const ambient = document.createElement("div");
            ambient.className = "ambient-canvas";
            ambient.setAttribute("aria-hidden", "true");
            document.body.insertBefore(ambient, document.body.firstChild);
        }
        const topbar = document.querySelector(".topbar");
        if (!topbar) return;
        let veil = document.querySelector(".header-blur-veil");
        if (!veil) {
            veil = document.createElement("div");
            veil.className = "header-blur-veil";
            veil.setAttribute("aria-hidden", "true");
            veil.innerHTML = '<div class="header-blur-step-1"></div><div class="header-blur-step-2"></div><div class="header-blur-tint"></div>';
            document.body.insertBefore(veil, document.body.firstChild);
        }
        let glass = topbar.querySelector(".topbar-glass");
        if (!glass) {
            glass = document.createElement("div");
            glass.className = "topbar-glass liquid-glass";
            glass.setAttribute("aria-hidden", "true");
            topbar.insertBefore(glass, topbar.firstChild);
        }
        const syncScroll = function () {
            const scrolled = window.scrollY > 8 ? "true" : "false";
            veil.setAttribute("data-scrolled", scrolled);
            glass.setAttribute("data-scrolled", scrolled);
        };
        syncScroll();
        window.addEventListener("scroll", syncScroll, { passive: true });
    }

    function readWorkerVersion(worker) {
        return new Promise(function (resolve) {
            if (!worker || typeof MessageChannel === "undefined") { resolve(""); return; }
            const timer = setTimeout(function () { resolve(""); }, 1000);
            try {
                const channel = new MessageChannel();
                channel.port1.onmessage = function (ev) {
                    clearTimeout(timer);
                    resolve((ev.data && ev.data.version) || "");
                };
                worker.postMessage({ type: "GET_VERSION" }, [channel.port2]);
            } catch (e) {
                clearTimeout(timer);
                resolve("");
            }
        });
    }

    async function fetchLatestVersionString(waitingWorker) {
        const workerVer = await readWorkerVersion(waitingWorker);
        if (workerVer) return workerVer;
        try {
            const res = await fetch("/version.json?t=" + Date.now(), { cache: "no-store" });
            if (res.ok) {
                const data = await res.json();
                if (data && data.version) return String(data.version);
            }
        } catch (e) {}
        return "";
    }

    function registerServiceWorker() {
        if (!("serviceWorker" in navigator) || location.protocol.indexOf("http") !== 0) return;
        const hadController = !!navigator.serviceWorker.controller;
        let reloadingForUpdate = false;
        let updateToastShown = false;

        const showUpdateToast = async function (waitingWorker) {
            if (updateToastShown || !waitingWorker) return;
            updateToastShown = true;
            const version = await fetchLatestVersionString(waitingWorker);
            const label = version
                ? "New version available"
                : "New version available";
            const el = showToast(label, "info", {
                version: version || "",
                actionLabel: "Refresh",
                persistent: true,
                onAction: function (btn) {
                    btn.disabled = true;
                    btn.textContent = "Updating…";
                    waitingWorker.postMessage({ type: "SKIP_WAITING" });
                }
            });
            if (el) {
                const keep = setInterval(function () {
                    if (!document.contains(el)) { clearInterval(keep); return; }
                    el.classList.remove("toast-out");
                }, 3000);
                setTimeout(function () { clearInterval(keep); }, 60000);
            }
        };

        navigator.serviceWorker.addEventListener("controllerchange", function () {
            if (!hadController || reloadingForUpdate) return;
            reloadingForUpdate = true;
            window.location.reload();
        });

        navigator.serviceWorker.register("/sw.js", { updateViaCache: "none" })
            .then(function (reg) {
                if (reg.waiting && navigator.serviceWorker.controller) {
                    showUpdateToast(reg.waiting);
                }
                reg.addEventListener("updatefound", function () {
                    const installing = reg.installing;
                    if (!installing) return;
                    installing.addEventListener("statechange", function () {
                        if (installing.state === "installed" && navigator.serviceWorker.controller) {
                            showUpdateToast(installing);
                        }
                    });
                });
            })
            .catch(function () { /* ignore */ });
    }

    function escapeHtml(value) {
        return String(value).replace(/[&<>"']/g, (char) => ({
            "&": "&amp;",
            "<": "&lt;",
            ">": "&gt;",
            '"': "&quot;",
            "'": "&#39;"
        })[char]);
    }

    function initials(name) {
        if (!name) return "?";
        const parts = String(name).trim().split(/\s+/);
        if (parts.length === 1) return parts[0].slice(0, 2).toUpperCase();
        return (parts[0][0] + parts[parts.length - 1][0]).toUpperCase();
    }

    function personIcon() {
        const svg = document.createElementNS("http://www.w3.org/2000/svg", "svg");
        svg.setAttribute("viewBox", "0 0 24 24");
        svg.setAttribute("width", "18");
        svg.setAttribute("height", "18");
        svg.setAttribute("fill", "none");
        svg.setAttribute("stroke", "currentColor");
        svg.setAttribute("stroke-width", "2");
        svg.setAttribute("stroke-linecap", "round");
        svg.setAttribute("stroke-linejoin", "round");
        const circle = document.createElementNS("http://www.w3.org/2000/svg", "circle");
        circle.setAttribute("cx", "12");
        circle.setAttribute("cy", "8");
        circle.setAttribute("r", "4");
        const path = document.createElementNS("http://www.w3.org/2000/svg", "path");
        path.setAttribute("d", "M4 20c0-3.5 3.6-6 8-6s8 2.5 8 6");
        svg.appendChild(circle);
        svg.appendChild(path);
        return svg;
    }

    function renderAvatar(user) {
        const av = document.getElementById("avatarBtn");
        if (!av) return;
        av.innerHTML = "";
        if (user && user.photoURL) {
            const img = document.createElement("img");
            img.src = user.photoURL;
            img.alt = (user.displayName || user.email || "user");
            av.appendChild(img);
        } else if (user) {
            av.textContent = initials(user.displayName || user.email || "U");
        } else {
            av.appendChild(personIcon());
        }
    }

    // Sign in with Google.
    //
    // Google's own button widget draws itself inside an accounts.google.com
    // iframe for some accounts, and that iframe paints a white card around the
    // button - a "box inside a box" on dark pages that cannot be styled away.
    // So we draw the button ourselves (same label, same G mark) and use
    // Google's OAuth popup instead: it returns an access token that Firebase
    // accepts exactly like the ID token the widget used to hand us. Nothing
    // Google draws lands inside the page any more.
    const GOOGLE_G_SVG = '<svg viewBox="0 0 48 48" aria-hidden="true" focusable="false">' +
        '<path fill="#FFC107" d="M43.611,20.083H42V20H24v8h11.303c-1.649,4.657-6.08,8-11.303,8c-6.627,0-12-5.373-12-12c0-6.627,5.373-12,12-12c3.059,0,5.842,1.154,7.961,3.039l5.657-5.657C34.046,6.053,29.268,4,24,4C12.955,4,4,12.955,4,24c0,11.045,8.955,20,20,20c11.045,0,20-8.955,20-20C44,22.659,43.862,21.35,43.611,20.083z"/>' +
        '<path fill="#FF3D00" d="M6.306,14.691l6.571,4.819C14.655,15.108,18.961,12,24,12c3.059,0,5.842,1.154,7.961,3.039l5.657-5.657C34.046,6.053,29.268,4,24,4C16.318,4,9.656,8.337,6.306,14.691z"/>' +
        '<path fill="#4CAF50" d="M24,44c5.166,0,9.86-1.977,13.409-5.192l-6.19-5.238C29.211,35.091,26.715,36,24,36c-5.219,0-9.559-3.397-11.28-7.962l-6.522,5.025C9.505,39.556,16.227,44,24,44z"/>' +
        '<path fill="#1976D2" d="M43.611,20.083H42V20H24v8h11.303c-0.792,2.237-2.231,4.166-4.087,5.574l6.19,5.238C39.99,35.59,44,29.89,44,24C44,22.659,43.862,21.35,43.611,20.083z"/>' +
        '</svg>';

    let tokenClient = null;
    let oneTapReady = false;
    let oneTapRetryTimer = null;
    let googleClientId = null;
    let googleCallback = null;
    let googleSignInPending = false;

    // Supports plain JWT strings, JSON strings, or wrapper objects returned by
    // One Tap and Chrome FedCM.
    function extractGoogleIdToken(raw) {
        if (!raw) return null;
        if (typeof raw === "object") {
            const candidate = raw.id_token || raw.credential || raw.token || null;
            return typeof candidate === "string" && candidate.trim() ? candidate.trim() : null;
        }
        if (typeof raw !== "string") return null;
        const trimmed = raw.trim();
        if (!trimmed) return null;
        if (trimmed.charAt(0) === "{") {
            try {
                const parsed = JSON.parse(trimmed);
                const candidate = parsed && (parsed.id_token || parsed.credential || parsed.token);
                return typeof candidate === "string" && candidate.trim() ? candidate.trim() : null;
            } catch (e) {
                return null;
            }
        }
        return trimmed;
    }

    function buildFedcmCredentialOptions(clientId) {
        const nonce = (window.crypto && typeof window.crypto.randomUUID === "function")
            ? window.crypto.randomUUID()
            : `${Date.now()}-${Math.random().toString(36).slice(2)}`;
        return {
            identity: {
                context: "signin",
                mode: "active",
                providers: [{
                    configURL: "https://accounts.google.com/gsi/fedcm.json",
                    clientId: clientId,
                    fields: ["name", "email", "picture"],
                    params: {
                        response_type: "id_token",
                        ss_domain: window.location.origin,
                        scope: "email profile openid",
                        nonce: nonce
                    }
                }]
            },
            mediation: "required"
        };
    }

    async function triggerGoogleFedcmActiveSignIn() {
        if (!googleClientId || typeof window.IdentityCredential !== "function" || !navigator.credentials || typeof navigator.credentials.get !== "function") {
            return "unsupported";
        }
        try {
            const cred = await navigator.credentials.get(buildFedcmCredentialOptions(googleClientId));
            if (cred && cred.token) {
                if (googleCallback) googleCallback({ credential: cred.token });
                return "ok";
            }
            return "aborted";
        } catch (err) {
            if (err && (err.name === "TypeError" || err.name === "NotSupportedError")) {
                return "unsupported";
            }
            // User dismissed the browser's bottom sheet / in-browser prompt;
            // stay on the current view instead of forcing an OAuth popup tab.
            return "aborted";
        }
    }

    function triggerOAuthPopupFallback() {
        if (!tokenClient && googleClientId) initGSI(googleClientId, googleCallback);
        if (!tokenClient) {
            showToast("Google sign-in is still loading - try again in a second.");
            return;
        }
        try {
            tokenClient.requestAccessToken();
        } catch (e) {
            showToast("Google sign-in failed");
        }
    }

    function googleButton() {
        const btn = document.createElement("button");
        btn.type = "button";
        btn.className = "btn btn-google";
        btn.innerHTML = GOOGLE_G_SVG + "<span>Sign in with Google</span>";
        btn.addEventListener("click", startGoogleSignIn);
        return btn;
    }

    async function startGoogleSignIn() {
        if (googleSignInPending) return;
        googleSignInPending = true;
        try {
            // Try Chrome's native FedCM active prompt first (bottom sheet on
            // mobile, in-browser prompt on desktop) without changing our button UI.
            const fedcmOutcome = await triggerGoogleFedcmActiveSignIn();
            if (fedcmOutcome === "ok" || fedcmOutcome === "aborted") return;

            if (window.google && google.accounts && google.accounts.id) {
                initGSI(googleClientId, googleCallback);
                try {
                    google.accounts.id.prompt(function (notification) {
                        const blocked = (notification && typeof notification.isNotDisplayed === "function" && notification.isNotDisplayed())
                            || (notification && typeof notification.isSkippedMoment === "function" && notification.isSkippedMoment());
                        if (blocked) triggerOAuthPopupFallback();
                    });
                    return;
                } catch (e) {
                    // Fall through to OAuth popup when the prompt API throws.
                }
            }
            triggerOAuthPopupFallback();
        } finally {
            googleSignInPending = false;
        }
    }

    function clearOneTapRetry() {
        if (oneTapRetryTimer) {
            clearTimeout(oneTapRetryTimer);
            oneTapRetryTimer = null;
        }
    }

    function cancelOneTap() {
        clearOneTapRetry();
        try {
            if (window.google && google.accounts && google.accounts.id && typeof google.accounts.id.cancel === "function") {
                google.accounts.id.cancel();
            }
        } catch (e) {}
    }

    function disableGoogleAutoSelect() {
        try {
            if (window.google && google.accounts && google.accounts.id && typeof google.accounts.id.disableAutoSelect === "function") {
                google.accounts.id.disableAutoSelect();
            }
        } catch (e) {}
    }

    // Triggers the browser's FedCM / One Tap prompt when signed out on both
    // mobile (bottom sheet) and desktop (in-browser prompt).
    function promptOneTap(clientId, callback, attempt) {
        const tryCount = attempt || 0;
        if (clientId) googleClientId = clientId;
        if (callback) googleCallback = callback;
        clearOneTapRetry();
        if (initGSI(googleClientId, googleCallback) && window.google && google.accounts && google.accounts.id) {
            try {
                google.accounts.id.prompt();
            } catch (e) {}
            return true;
        }
        if (tryCount < 30) {
            oneTapRetryTimer = setTimeout(function () {
                promptOneTap(googleClientId, googleCallback, tryCount + 1);
            }, 200);
        }
        return false;
    }

    // Idempotent: pages and the auth-state callback can call this any number of
    // times, in any order, without racing or re-initializing.
    function initGSI(clientId, callback) {
        if (clientId) googleClientId = clientId;
        if (callback) googleCallback = callback;
        if (!window.google || !google.accounts) return false;
        if (!tokenClient && google.accounts.oauth2) {
            try {
                tokenClient = google.accounts.oauth2.initTokenClient({
                    client_id: googleClientId,
                    scope: "openid email profile",
                    callback: function (resp) {
                        if (!googleCallback) return;
                        if (resp && (resp.access_token || resp.credential)) googleCallback(resp);
                        else googleCallback({ error: (resp && resp.error) || "google_signin_failed" });
                    }
                });
            } catch (e) { tokenClient = null; }
        }
        // FedCM-enabled One Tap / browser prompt for both returning and new users.
        if (!oneTapReady && google.accounts.id) {
            try {
                google.accounts.id.initialize({
                    client_id: googleClientId,
                    callback: function (resp) { if (googleCallback) googleCallback(resp); },
                    auto_select: false,
                    cancel_on_tap_outside: false,
                    itp_support: true,
                    use_fedcm_for_prompt: true,
                    context: "signin"
                });
                oneTapReady = true;
            } catch (e) { /* ignore: the button does not depend on it */ }
        }
        renderGSI();
        return !!(tokenClient || oneTapReady);
    }

    function renderGSI() {
        const mobile = window.matchMedia("(max-width: 760px)").matches;
        const targets = [];
        const header = document.getElementById("gsi-button-container");
        const sheet = document.getElementById("gsi-sheet-container");
        const prompt = document.getElementById("gsi-prompt-container");
        const signin = document.getElementById("gsi-signin-container");
        const signinModal = document.getElementById("signinModal");
        if (!mobile && header) targets.push(header);
        if (mobile && sheet) targets.push(sheet);
        if (prompt && !prompt.hidden) targets.push(prompt);
        if (signin && signinModal && signinModal.classList.contains("open")) targets.push(signin);
        targets.forEach((t) => {
            if (t.getAttribute("data-gsi-rendered") === "1") return;
            // A container inside a hidden section renders nothing; leave it
            // unmarked so the next call (after the section is shown) retries.
            if (!t.offsetParent && t.id !== "gsi-button-container") return;
            t.innerHTML = "";
            t.appendChild(googleButton());
            t.setAttribute("data-gsi-rendered", "1");
        });
    }

    function openSheet() {
        const av = document.getElementById("avatarBtn");
        const b = document.getElementById("sheetBackdrop");
        const s = document.getElementById("profileSheet");
        if (av) av.setAttribute("aria-expanded", "true");
        if (s) {
            s.setAttribute("aria-modal", window.matchMedia("(max-width: 760px)").matches ? "true" : "false");
        }
        if (b) b.classList.add("open");
        if (s) s.classList.add("open");
        renderGSI();
        const firstItem = s && s.querySelector(".sheet-item");
        if (firstItem) firstItem.focus({ preventScroll: true });
    }

    function closeSheet() {
        const av = document.getElementById("avatarBtn");
        const b = document.getElementById("sheetBackdrop");
        const s = document.getElementById("profileSheet");
        const wasOpen = !!(s && s.classList.contains("open"));
        if (av) av.setAttribute("aria-expanded", "false");
        if (b) b.classList.remove("open");
        if (s) s.classList.remove("open");
        if (wasOpen && s && s.contains(document.activeElement) && av) {
            av.focus({ preventScroll: true });
        }
    }

    function wireProfileMenu() {
        const av = document.getElementById("avatarBtn");
        const b = document.getElementById("sheetBackdrop");
        if (av) {
            av.setAttribute("aria-haspopup", "true");
            av.setAttribute("aria-expanded", "false");
            av.addEventListener("click", openSheet);
        }
        if (b) b.addEventListener("click", closeSheet);
        const closeBtns = document.querySelectorAll("[data-close-sheet]");
        closeBtns.forEach((el) => el.addEventListener("click", closeSheet));
        document.addEventListener("keydown", (e) => {
            if (e.key === "Escape") { closeSheet(); return; }
            if (e.key !== "Tab") return;
            const s = document.getElementById("profileSheet");
            if (!s || !s.classList.contains("open")) return;
            // Only the mobile bottom sheet is modal; the desktop dropdown is not.
            if (!window.matchMedia("(max-width: 760px)").matches) return;
            const focusables = Array.from(
                s.querySelectorAll("button, [href], input, select, textarea, [tabindex]:not([tabindex='-1'])")
            ).filter((el) => el.offsetParent !== null);
            if (!focusables.length) return;
            const first = focusables[0];
            const last = focusables[focusables.length - 1];
            if (e.shiftKey && document.activeElement === first) {
                e.preventDefault();
                last.focus();
            } else if (!e.shiftKey && document.activeElement === last) {
                e.preventDefault();
                first.focus();
            } else if (!s.contains(document.activeElement)) {
                e.preventDefault();
                first.focus();
            }
        });
    }

    function setYear() {
        const y = document.getElementById("year");
        if (y) y.textContent = new Date().getFullYear();
    }

    // Light haptic tick on interactive elements. navigator.vibrate is
    // Android/Chromium-only (iOS Safari ignores it) — silent no-op elsewhere.
    function haptic(pattern) {
        if (!navigator.vibrate) return;
        try { navigator.vibrate(pattern); } catch (e) {}
    }

    function wireHaptics() {
        document.addEventListener("click", (e) => {
            const el = e.target.closest(
                "button, a[href], [role='button'], label, select, input[type='checkbox'], input[type='radio']"
            );
            if (!el) return;
            if (el.matches("input")) { haptic(6); return; }
            if (el.classList.contains("btn-danger") || el.classList.contains("del") || el.classList.contains("logout")) {
                haptic([10, 25, 10]);
                return;
            }
            if (el.classList.contains("btn-primary") || el.matches("button[type='submit']")) { haptic(16); return; }
            haptic(8);
        });
    }

    window.Linkly = {
        initTheme, setTheme, showToast, renderAvatar, renderGSI, initGSI,
        promptOneTap, cancelOneTap, disableGoogleAutoSelect, extractGoogleIdToken,
        openSheet, closeSheet, wireProfileMenu, setYear, initials, escapeHtml, haptic
    };

    document.addEventListener("DOMContentLoaded", function () {
        initTheme();
        injectGlassChrome();
        wireProfileMenu();
        wireHaptics();
        setYear();
        registerServiceWorker();
    });
})();
