// ==UserScript==
// @name         YT HoldToSpeed
// @namespace    http://tampermonkey.net/
// @version      1.5
// @description  Hold configured keys to temporarily change playback speed on YouTube, embedded YouTube/Vimeo videos, and HTML5 video pages with a visual fast-forward indicator
// @downloadURL  https://raw.githubusercontent.com/IshaanKr/video-hold-seek/main/video-hold-speed.user.js
// @updateURL    https://raw.githubusercontent.com/IshaanKr/video-hold-seek/main/video-hold-speed.user.js
// @match        *://*/*
// @grant        none
// ==/UserScript==

(function () {
  "use strict";

  const SPEED_KEYS = {
    q: 1.5,
    w: 2,
    e: 3,
  };
  const DEFAULT_SPEED = 1;

  // Tracks currently held speed keys in press order
  const heldKeys = [];
  let baseSpeed = DEFAULT_SPEED;
  let activeVideo = null;

  let badgeEl = null;
  let speedLabelEl = null;

  const isYouTubeHost = /(^|\.)youtube(?:-nocookie)?\.com$/.test(
    location.hostname,
  );
  const isYouTubeEmbed =
    isYouTubeHost && location.pathname.startsWith("/embed/");
  const isVimeoEmbed =
    /(^|\.)player\.vimeo\.com$/.test(location.hostname) &&
    location.pathname.startsWith("/video/");
  const isEmbeddedPlayer = isYouTubeEmbed || isVimeoEmbed;

  const YOUTUBE_EMBED_RE = /youtube(?:-nocookie)?\.com\/embed\//;
  const VIMEO_EMBED_RE = /player\.vimeo\.com\/video\//;

  function isEditableTarget(event) {
    const target = event.composedPath?.()[0] || event.target;
    if (!target || !(target instanceof Element)) return false;
    const tag = target.tagName;
    return (
      tag === "INPUT" ||
      tag === "TEXTAREA" ||
      tag === "SELECT" ||
      target.isContentEditable
    );
  }

  function getEmbedType(iframe) {
    const src = iframe.src || "";
    if (YOUTUBE_EMBED_RE.test(src)) return "youtube";
    if (VIMEO_EMBED_RE.test(src)) return "vimeo";
    return null;
  }

  function findEmbedIframes(root = document) {
    const iframes = [];
    for (const el of root.querySelectorAll("*")) {
      if (el.tagName === "IFRAME" && getEmbedType(el)) {
        iframes.push(el);
      }
      if (el.shadowRoot) {
        iframes.push(...findEmbedIframes(el.shadowRoot));
      }
    }
    return iframes;
  }

  function getYouTubePlayer(video) {
    return video?.closest?.(".html5-video-player") || null;
  }

  function isPlayerPlaying(video) {
    const player = getYouTubePlayer(video);
    return player ? player.classList.contains("playing-mode") : false;
  }

  function isShortsPage() {
    return (
      isYouTubeHost &&
      (location.pathname.startsWith("/shorts/") ||
        Boolean(document.querySelector("ytd-app[is-shorts-page]")))
    );
  }

  function getActiveVideo() {
    const videos = Array.from(document.querySelectorAll("video"));
    if (videos.length === 0) return null;

    const visible = videos.filter((v) => {
      const rect = v.getBoundingClientRect();
      return rect.width > 0 && rect.height > 0;
    });

    const candidates = visible.length > 0 ? visible : videos;

    // 1. Prefer an actively playing video
    const playing = candidates.filter((v) => !v.paused && !v.ended);
    if (playing.length > 0) {
      return (
        playing.find((v) => v.readyState > 0) ||
        playing.find((v) => isPlayerPlaying(v)) ||
        playing[0]
      );
    }

    // 2. YouTube player explicitly in playing-mode (e.g. buffering/transitioning)
    const modePlaying = candidates.find((v) => isPlayerPlaying(v));
    if (modePlaying) return modePlaying;

    // 3. On YouTube Shorts, prefer the Shorts player over the miniplayer
    if (isShortsPage()) {
      const shortsVideo = candidates.find(
        (v) => getYouTubePlayer(v)?.id === "shorts-player",
      );
      if (shortsVideo) return shortsVideo;
    }

    // 4. Otherwise prefer loaded/main videos, deprioritizing inline previews
    return (
      candidates.find(
        (v) =>
          v.classList.contains("html5-main-video") &&
          v.readyState > 0 &&
          getYouTubePlayer(v)?.id !== "inline-preview-player",
      ) ||
      candidates.find(
        (v) =>
          v.readyState > 0 &&
          getYouTubePlayer(v)?.id !== "inline-preview-player",
      ) ||
      candidates.find((v) => v.readyState > 0) ||
      candidates.find((v) => v.classList.contains("html5-main-video")) ||
      candidates[0]
    );
  }

  function getDirectVideo(iframes = findEmbedIframes()) {
    const video = getActiveVideo();
    if (!video) return null;
    if (isYouTubeHost || iframes.length === 0 || !video.paused) {
      return video;
    }
    return null;
  }

  function getBadgeContainer() {
    const fsEl = document.fullscreenElement || document.webkitFullscreenElement;
    if (fsEl && fsEl.tagName !== "IFRAME" && fsEl.tagName !== "VIDEO") {
      return fsEl;
    }
    return document.body || document.documentElement;
  }

  function ensureBadge() {
    const container = getBadgeContainer();

    if (badgeEl) {
      if (badgeEl.parentNode !== container && container) {
        container.appendChild(badgeEl);
      }
      return badgeEl;
    }

    badgeEl = document.createElement("div");
    Object.assign(badgeEl.style, {
      position: "fixed",
      top: "18px",
      left: "50%",
      transform: "translateX(-50%) scale(0.95)",
      zIndex: "2147483647",
      display: "flex",
      alignItems: "center",
      gap: "6px",
      padding: "6px 14px",
      borderRadius: "9999px",
      backgroundColor: "rgba(15, 15, 15, 0.82)",
      backdropFilter: "blur(6px)",
      color: "#ffffff",
      fontFamily:
        '-apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif',
      fontSize: "14px",
      fontWeight: "600",
      letterSpacing: "0.02em",
      boxShadow: "0 4px 16px rgba(0, 0, 0, 0.35)",
      border: "1px solid rgba(255, 255, 255, 0.14)",
      pointerEvents: "none",
      userSelect: "none",
      opacity: "0",
      transition: "opacity 140ms ease, transform 140ms ease",
    });

    // Animated double-chevron fast-forward cue (built without innerHTML for Trusted Types compatibility)
    const iconWrap = document.createElement("span");
    Object.assign(iconWrap.style, {
      display: "inline-flex",
      alignItems: "center",
      fontSize: "11px",
      lineHeight: "1",
      color: "#ff4e45",
    });

    for (let i = 0; i < 2; i++) {
      const chevron = document.createElement("span");
      chevron.textContent = "▶";
      chevron.style.marginRight = i === 0 ? "-1px" : "0";
      chevron.animate(
        [
          { opacity: 0.3, transform: "translateX(0px)" },
          { opacity: 1, transform: "translateX(1.5px)" },
          { opacity: 0.3, transform: "translateX(0px)" },
        ],
        {
          duration: 650,
          delay: i * 180,
          iterations: Infinity,
          easing: "ease-in-out",
        },
      );
      iconWrap.appendChild(chevron);
    }

    speedLabelEl = document.createElement("span");
    speedLabelEl.textContent = "1x";

    badgeEl.appendChild(iconWrap);
    badgeEl.appendChild(speedLabelEl);
    if (container) container.appendChild(badgeEl);

    return badgeEl;
  }

  function updateVisualCue(rate, iframes = [], video = null) {
    if (heldKeys.length === 0) {
      if (badgeEl) {
        badgeEl.style.opacity = "0";
        badgeEl.style.transform = "translateX(-50%) scale(0.95)";
      }
      return;
    }

    const badge = ensureBadge();
    speedLabelEl.textContent = `${rate}x`;

    const fsEl = document.fullscreenElement || document.webkitFullscreenElement;

    if (fsEl || isEmbeddedPlayer) {
      badge.style.top = "18px";
      badge.style.left = "50%";
    } else if (isYouTubeHost || video) {
      const targetEl =
        (isYouTubeHost && getYouTubePlayer(video)) ||
        video ||
        getActiveVideo();
      const rect = targetEl?.getBoundingClientRect();
      if (rect && rect.width > 0 && rect.height > 0) {
        badge.style.top = `${Math.max(12, rect.top + 16)}px`;
        badge.style.left = `${rect.left + rect.width / 2}px`;
      } else {
        badge.style.top = "18px";
        badge.style.left = "50%";
      }
    } else {
      // Position over the visible YouTube iframe when running on the host page
      const targetIframe = iframes.find((iframe) => {
        const rect = iframe.getBoundingClientRect();
        return rect.width > 0 && rect.height > 0;
      });

      if (targetIframe) {
        const rect = targetIframe.getBoundingClientRect();
        badge.style.top = `${Math.max(12, rect.top + 16)}px`;
        badge.style.left = `${rect.left + rect.width / 2}px`;
      } else {
        badge.style.top = "18px";
        badge.style.left = "50%";
      }
    }

    badge.style.opacity = "1";
    badge.style.transform = "translateX(-50%) scale(1)";
  }

  function setPlaybackSpeed(rate) {
    const iframes = isYouTubeHost ? [] : findEmbedIframes();
    const video =
      activeVideo && activeVideo.isConnected
        ? activeVideo
        : getDirectVideo(iframes);

    // On youtube.com, inside a YouTube embed, or on pages with an active <video>, control it directly
    if (video) {
      video.playbackRate = rate;
      updateVisualCue(rate, [], video);
      if (heldKeys.length === 0) activeVideo = null;
      return;
    }

    if (heldKeys.length === 0) activeVideo = null;

    if (isYouTubeHost) {
      if (heldKeys.length === 0) updateVisualCue(rate);
      return;
    }

    // When focus is on the host page, traverse Shadow DOM and send embed JS API postMessage
    if (iframes.length === 0) {
      if (heldKeys.length === 0) updateVisualCue(rate);
      return;
    }
    updateVisualCue(rate, iframes);

    for (const iframe of iframes) {
      if (!iframe.contentWindow) continue;
      let targetOrigin = "*";
      try {
        targetOrigin = new URL(iframe.src).origin;
      } catch {}

      const embedType = getEmbedType(iframe);
      const payload =
        embedType === "vimeo"
          ? { method: "setPlaybackRate", value: rate }
          : { event: "command", func: "setPlaybackRate", args: [rate] };

      iframe.contentWindow.postMessage(JSON.stringify(payload), targetOrigin);
    }
  }

  function applyActiveSpeed() {
    if (heldKeys.length === 0) {
      setPlaybackSpeed(baseSpeed);
    } else {
      const activeKey = heldKeys[heldKeys.length - 1];
      setPlaybackSpeed(SPEED_KEYS[activeKey]);
    }
  }

  function resetHeldKeys() {
    if (heldKeys.length > 0) {
      heldKeys.length = 0;
      setPlaybackSpeed(baseSpeed);
    }
  }

  window.addEventListener(
    "keydown",
    (e) => {
      if (e.repeat || e.ctrlKey || e.metaKey || e.altKey) return;
      if (isEditableTarget(e)) return;

      const key = e.key.toLowerCase();
      if (!(key in SPEED_KEYS)) return;

      if (!heldKeys.includes(key)) {
        if (heldKeys.length === 0) {
          const video = getDirectVideo();
          activeVideo = video;
          baseSpeed = video ? video.playbackRate : DEFAULT_SPEED;
        }
        heldKeys.push(key);
        applyActiveSpeed();
      }
    },
    true,
  );

  window.addEventListener(
    "keyup",
    (e) => {
      const key = e.key.toLowerCase();
      const idx = heldKeys.indexOf(key);
      if (idx === -1) return;

      heldKeys.splice(idx, 1);
      applyActiveSpeed();
    },
    true,
  );

  // Reset speed if window loses focus or tab becomes hidden while a key is held
  window.addEventListener("blur", resetHeldKeys);
  document.addEventListener("visibilitychange", () => {
    if (document.hidden) resetHeldKeys();
  });

  // Keep the badge mounted inside the active fullscreen element (top layer)
  for (const evt of ["fullscreenchange", "webkitfullscreenchange"]) {
    document.addEventListener(evt, () => {
      if (badgeEl) ensureBadge();
    });
  }
})();
