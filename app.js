(function () {
  const THEME_KEY = "yichuan-theme";

  let currentCategory = "all";
  let currentKeyword = "all";
  let searchQuery = "";

  const KEYWORD_LABELS = {
    quantization: "模型量化",
    transformer: "Transformer",
    "vllm-ascend": "vLLM × Ascend",
    parallelism: "并行与通信",
    pymotor: "PyMotor",
    speculative: "投机推理",
    attention: "Attention 加速",
    "inference-systems": "推理框架",
    kubernetes: "容器与 K8s",
    "pd-disagg": "PD 分离",
    mooncake: "Mooncake",
    training: "训练",
    "llm-gateway": "LLM Gateway",
    determinism: "确定性",
    hardware: "硬件与 Kernel",
    pytorch: "PyTorch",
    rope: "RoPE · 位置编码",
  };

  function initTheme() {
    const saved = localStorage.getItem(THEME_KEY);
    const prefersNight = window.matchMedia("(prefers-color-scheme: dark)").matches;
    const theme = saved || (prefersNight ? "night" : "day");
    document.documentElement.setAttribute("data-theme", theme);
    updateToggleLabel(theme);
  }

  function updateToggleLabel(theme) {
    const btn = document.getElementById("theme-toggle");
    if (!btn) return;
    btn.setAttribute("aria-label", theme === "night" ? "Switch to day" : "Switch to night");
  }

  function toggleTheme() {
    const current = document.documentElement.getAttribute("data-theme");
    const next = current === "night" ? "day" : "night";
    document.documentElement.setAttribute("data-theme", next);
    localStorage.setItem(THEME_KEY, next);
    updateToggleLabel(next);
    updateUtterancesTheme(next);
  }

  function initStars() {
    let canvas = document.getElementById("star-canvas");
    // Article layouts share this effect even when they omit the decorative canvas.
    if (!canvas) {
      canvas = document.createElement("canvas");
      canvas.id = "star-canvas";
      document.body.appendChild(canvas);
    }
    canvas.setAttribute("aria-hidden", "true");

    const ctx = canvas.getContext("2d");
    if (!ctx) return;
    const stars = [];

    function resize() {
      canvas.width = window.innerWidth;
      canvas.height = window.innerHeight;
    }

    resize();
    window.addEventListener("resize", resize);

    document.addEventListener("click", function (e) {
      if (e.target.closest("a, button, input, textarea, .theme-toggle, .tag-pill, .keyword-pill, .post-keyword-chip")) {
        return;
      }

      const FADE_MS = 1400;
      const count = 3 + Math.floor(Math.random() * 3);
      const now = performance.now();
      for (let i = 0; i < count; i++) {
        stars.push({
          x: e.clientX + (Math.random() - 0.5) * 30,
          y: e.clientY + (Math.random() - 0.5) * 30,
          size: 16 + Math.random() * 14,
          rotation: Math.random() * Math.PI * 2,
          born: now,
          fadeMs: FADE_MS,
          driftX: (Math.random() - 0.5) * 1.0,
          driftY: -0.7 - Math.random() * 1.2,
        });
      }
      ensureAnimate();
    });

    function drawStar(x, y, size, rotation, alpha) {
      const theme = document.documentElement.getAttribute("data-theme");
      const color = theme === "night" ? "#ffe9a0" : "#e8a830";
      ctx.save();
      ctx.translate(x, y);
      ctx.rotate(rotation);
      ctx.globalAlpha = alpha;
      ctx.fillStyle = color;
      ctx.font = size + "px serif";
      ctx.textAlign = "center";
      ctx.textBaseline = "middle";
      ctx.fillText("✦", 0, 0);
      ctx.restore();
    }

    let animating = false;

    function animate(now) {
      ctx.clearRect(0, 0, canvas.width, canvas.height);
      for (let i = stars.length - 1; i >= 0; i--) {
        const s = stars[i];
        const life = 1 - (now - s.born) / s.fadeMs;
        s.x += s.driftX;
        s.y += s.driftY;
        s.rotation += 0.02;
        if (life <= 0) {
          stars.splice(i, 1);
        } else {
          drawStar(s.x, s.y, s.size, s.rotation, life);
        }
      }

      if (stars.length > 0) {
        requestAnimationFrame(animate);
      } else {
        animating = false;
      }
    }

    function ensureAnimate() {
      if (!animating) {
        animating = true;
        requestAnimationFrame(animate);
      }
    }
  }

  function setKeyword(keyword, syncUrl) {
    currentKeyword = keyword || "all";
    document.querySelectorAll(".keyword-pill").forEach((p) => {
      p.classList.toggle("active", (p.dataset.keyword || "all") === currentKeyword);
    });
    if (syncUrl !== false) {
      const url = new URL(window.location.href);
      if (currentKeyword === "all") {
        url.searchParams.delete("keyword");
      } else {
        url.searchParams.set("keyword", currentKeyword);
      }
      history.replaceState(null, "", url.pathname + url.search + url.hash);
    }
  }

  function filterPosts() {
    const cards = Array.from(document.querySelectorAll(".post-card[data-category]"));
    const list = document.getElementById("post-list");
    const empty = document.getElementById("empty-state");
    if (!list) return;

    const q = searchQuery.toLowerCase().trim();
    const visible = cards.filter((card) => {
      const categories = (card.dataset.category || "").split(/\s+/).filter(Boolean);
      const keywords = (card.dataset.keywords || "").split(/\s+/).filter(Boolean);
      const catMatch = currentCategory === "all" || categories.includes(currentCategory);
      if (!catMatch) return false;
      const kwMatch = currentKeyword === "all" || keywords.includes(currentKeyword);
      if (!kwMatch) return false;
      if (!q) return true;
      const title = (card.dataset.title || "").toLowerCase();
      const excerpt = (card.querySelector(".post-excerpt")?.textContent || "").toLowerCase();
      const keywordText = keywords
        .map((k) => KEYWORD_LABELS[k] || k)
        .join(" ")
        .toLowerCase();
      return title.includes(q) || excerpt.includes(q) || keywordText.includes(q);
    });

    visible.sort((a, b) => (b.dataset.date || "").localeCompare(a.dataset.date || ""));

    cards.forEach((c) => c.classList.add("hidden"));
    visible.forEach((c) => {
      c.classList.remove("hidden");
      list.appendChild(c);
    });

    if (empty) empty.classList.toggle("hidden", visible.length > 0);
  }

  function initFilters() {
    document.querySelectorAll(".tag-pill").forEach((pill) => {
      pill.addEventListener("click", function () {
        currentCategory = pill.dataset.category;
        document.querySelectorAll(".tag-pill").forEach((p) => {
          p.classList.toggle("active", p === pill);
        });
        filterPosts();
      });
    });

    document.querySelectorAll(".keyword-pill").forEach((pill) => {
      pill.addEventListener("click", function () {
        setKeyword(pill.dataset.keyword || "all");
        filterPosts();
      });
    });

    document.querySelectorAll(".post-keyword-chip[data-keyword]").forEach((chip) => {
      chip.addEventListener("click", function (e) {
        e.preventDefault();
        e.stopPropagation();
        setKeyword(chip.dataset.keyword || "all");
        filterPosts();
        const cloud = document.getElementById("keywords");
        if (cloud) cloud.scrollIntoView({ behavior: "smooth", block: "nearest" });
      });
    });

    const params = new URLSearchParams(window.location.search);
    const fromUrl = params.get("keyword");
    if (fromUrl && (fromUrl === "all" || KEYWORD_LABELS[fromUrl])) {
      setKeyword(fromUrl, false);
    }

    const search = document.getElementById("search-input");
    if (search) {
      search.addEventListener("input", function () {
        searchQuery = search.value;
        filterPosts();
      });
    }
  }

  function initPostArchive() {
    const archive = document.getElementById("article-archive");
    const list = document.getElementById("post-list");
    const months = document.getElementById("archive-months");
    const jumpLink = document.getElementById("archive-link");
    const panel = archive?.querySelector("details");
    if (!panel || !list || !months || !jumpLink) return;

    const groups = new Map();
    const cards = [...list.querySelectorAll(".post-card[data-date]")]
      .sort((a, b) => b.dataset.date.localeCompare(a.dataset.date));

    for (const card of cards) {
      const date = card.dataset.date;
      const link = card.querySelector(".post-card-link[href]");
      const title = card.querySelector(".post-title")?.textContent.trim() || card.dataset.title;
      if (!/^\d{4}-(0[1-9]|1[0-2])-(0[1-9]|[12]\d|3[01])$/.test(date) || !link || !title) continue;

      const month = date.slice(0, 7);
      if (!groups.has(month)) groups.set(month, []);
      groups.get(month).push({ date, title, href: link.getAttribute("href") });
    }
    if (groups.size === 0) return;

    for (const [month, posts] of groups) {
      const group = document.createElement("details");
      group.className = "archive-month";
      group.open = months.childElementCount === 0;

      const [year, monthNumber] = month.split("-");
      const summary = document.createElement("summary");
      summary.textContent = year + " 年 " + Number(monthNumber) + " 月";
      const count = document.createElement("span");
      count.className = "archive-month-count";
      count.textContent = posts.length + " 篇";
      summary.append(count);

      const entries = document.createElement("ul");
      entries.className = "archive-posts";
      for (const post of posts) {
        const item = document.createElement("li");
        const link = document.createElement("a");
        link.href = post.href;
        const date = document.createElement("time");
        date.dateTime = post.date;
        date.textContent = post.date.slice(5);
        const title = document.createElement("span");
        title.textContent = post.title;
        link.append(date, title);
        item.append(link);
        entries.append(item);
      }
      group.append(summary, entries);
      months.append(group);
    }

    const desktop = window.matchMedia("(min-width: 1100px)");
    const updatePanel = () => {
      panel.open = desktop.matches || window.location.hash === jumpLink.hash;
    };
    jumpLink.addEventListener("click", () => { panel.open = true; });
    window.addEventListener("hashchange", () => {
      if (window.location.hash === jumpLink.hash) panel.open = true;
    });
    desktop.addEventListener("change", updatePanel);
    updatePanel();
    archive.hidden = false;
    jumpLink.hidden = false;
    archive.parentElement.classList.add("has-archive");
  }

  function initYear() {
    const el = document.getElementById("year");
    if (el) el.textContent = new Date().getFullYear();
  }

  function initInterviewView() {
    const directory = document.querySelector(".interview-directory");
    const buttons = document.querySelectorAll("[data-interview-view]");
    if (!directory || !buttons.length) return;

    const storageKey = "mofang-interview-view";

    function setView(view) {
      const next = view === "cards" ? "cards" : "list";
      directory.classList.toggle("view-cards", next === "cards");
      buttons.forEach(function (button) {
        const active = button.dataset.interviewView === next;
        button.classList.toggle("active", active);
        button.setAttribute("aria-pressed", String(active));
      });
      try {
        localStorage.setItem(storageKey, next);
      } catch (e) {}
    }

    let savedView = "list";
    try {
      savedView = localStorage.getItem(storageKey) || "list";
    } catch (e) {}
    setView(savedView);

    buttons.forEach(function (button) {
      button.addEventListener("click", function () {
        setView(button.dataset.interviewView);
      });
    });
  }

  // Chinese reading pace used for 预计阅读时间 (~300 字 / min).
  const CHARS_PER_MINUTE = 300;

  function formatZhDate(isoDate) {
    const parts = String(isoDate || "").split("-").map(Number);
    if (parts.length < 3 || parts.some((n) => !n)) return isoDate || "";
    const [y, m, d] = parts;
    return y + "年" + m + "月" + d + "日";
  }

  function countReadableChars(root) {
    if (!root) return 0;
    const clone = root.cloneNode(true);
    clone.querySelectorAll("pre, code, .katex, .katex-display, script, style, noscript, [data-reading-ui]").forEach(function (el) {
      el.remove();
    });
    const text = clone.textContent || "";
    const cjk = (text.match(/[\u4e00-\u9fff\u3400-\u4dbf]/g) || []).length;
    const latinWords = (text.match(/[A-Za-z0-9]+(?:[-'][A-Za-z0-9]+)*/g) || []).length;
    return cjk + latinWords;
  }

  function formatReadingMeta(isoDate, chars, author, minutesOverride) {
    const minutes =
      minutesOverride != null
        ? Math.max(1, minutesOverride)
        : Math.max(1, Math.ceil(chars / CHARS_PER_MINUTE));
    return formatZhDate(isoDate) + " · " + minutes + " 分钟 · " + chars + " 字 · " + (author || "MOFANG");
  }

  function initReadingStats() {
    const meta = document.querySelector(".post-page-meta[data-date]");
    const content = document.querySelector(".post-page-content");
    if (!meta || !content) return;

    const chars = countReadableChars(content);
    const overrideRaw = meta.getAttribute("data-minutes");
    const minutesOverride = overrideRaw ? Number(overrideRaw) : null;
    meta.textContent = formatReadingMeta(
      meta.getAttribute("data-date"),
      chars,
      meta.getAttribute("data-author") || "MOFANG",
      Number.isFinite(minutesOverride) ? minutesOverride : null
    );
    meta.setAttribute("data-chars", String(chars));
  }

  function simplifyInterviewLabels() {
    if (!document.querySelector(".interview-article")) return;
    document.querySelectorAll(".interview-question .question-top span").forEach(function (label) {
      label.textContent = label.textContent.replace(/\s+·\s+★+/g, "");
    });
  }

  function escapeHtml(value) {
    return value
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;");
  }

  function highlightPython(code) {
    const tokenPattern = /(#.*$)|("[^"\n]*"|'[^'\n]*')|\b(\d+(?:\.\d+)?)\b|\b(from|import|for|in|if|else|elif|return|def|class|with|as|try|except|finally|while|break|continue|pass|True|False|None)\b/gm;
    let html = "";
    let lastIndex = 0;

    code.replace(tokenPattern, function (match, comment, string, number, keyword, offset) {
      html += escapeHtml(code.slice(lastIndex, offset));
      const className = comment
        ? "token-comment"
        : string
          ? "token-string"
          : number
            ? "token-number"
            : "token-keyword";
      html += '<span class="' + className + '">' + escapeHtml(match) + "</span>";
      lastIndex = offset + match.length;
      return match;
    });

    return html + escapeHtml(code.slice(lastIndex));
  }

  function initCodeHighlighting() {
    document.querySelectorAll("code.language-python").forEach((block) => {
      block.innerHTML = highlightPython(block.textContent || "");
    });
  }

  function getUtterancesTheme(theme) {
    return theme === "night" ? "github-dark" : "github-light";
  }

  function initComments() {
    const container = document.getElementById("utterances-container");
    if (!container) return;

    const theme = document.documentElement.getAttribute("data-theme") || "night";
    const script = document.createElement("script");
    script.src = "https://utteranc.es/client.js";
    script.async = true;
    script.crossOrigin = "anonymous";
    script.setAttribute("repo", "xiaomofang/xiaomofang.github.io");
    script.setAttribute("issue-term", "pathname");
    script.setAttribute("label", "comment");
    script.setAttribute("theme", getUtterancesTheme(theme));
    container.appendChild(script);
  }

  function updateUtterancesTheme(theme) {
    const iframe = document.querySelector(".utterances-frame");
    if (!iframe) return;
    iframe.contentWindow.postMessage(
      {
        type: "set-theme",
        theme: getUtterancesTheme(theme),
      },
      "https://utteranc.es"
    );
  }

  document.addEventListener("DOMContentLoaded", function () {
    initTheme();
    initStars();
    initFilters();
    initPostArchive();
    initYear();
    initInterviewView();
    initCodeHighlighting();
    initReadingStats();
    simplifyInterviewLabels();
    initComments();
    filterPosts();

    const toggle = document.getElementById("theme-toggle");
    if (toggle) toggle.addEventListener("click", toggleTheme);
  });
})();
