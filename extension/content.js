(() => {
  let host = "";
  let base = "";
  let trackByDefault = true;

  const send = (msg) =>
    new Promise((resolve) => {
      try {
        chrome.runtime.sendMessage(msg, (res) => resolve(res || { ok: false }));
      } catch {
        resolve({ ok: false });
      }
    });

  const newId = () => {
    const b = crypto.getRandomValues(new Uint8Array(12));
    return btoa(String.fromCharCode(...b)).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
  };

  const pixelId = (src) => {
    if (!host || !src) return null;
    const i = src.indexOf(host + "/o/");
    if (i < 0) return null;
    const m = src.slice(i + host.length).match(/^\/o\/([A-Za-z0-9_-]+)\.gif/);
    return m ? m[1] : null;
  };

  const ago = (t) => {
    const s = Math.round((Date.now() - t) / 1000);
    if (s < 60) return "just now";
    if (s < 3600) return `${Math.round(s / 60)}m ago`;
    if (s < 86400) return `${Math.round(s / 3600)}h ago`;
    return `${Math.round(s / 86400)}d ago`;
  };

  // ---- compose ----

  const SEND_SEL = '[role="button"][data-tooltip^="Send"], [role="button"].aoO';
  const composes = new Map(); // body -> state

  function composeRoot(body) {
    let el = body;
    while (el && el !== document.body) {
      if (el.querySelector(SEND_SEL)) return el;
      el = el.parentElement;
    }
    return null;
  }

  function readMeta(root) {
    const subjectBox = root.querySelector('input[name="subjectbox"]');
    let subject = subjectBox?.value?.trim() || "";
    if (!subject) subject = document.querySelector("h2.hP")?.textContent?.trim() || "";
    const emails = new Set();
    root.querySelectorAll("[email]").forEach((el) => emails.add(el.getAttribute("email")));
    root.querySelectorAll("[data-hovercard-id]").forEach((el) => {
      const v = el.getAttribute("data-hovercard-id");
      if (v && v.includes("@")) emails.add(v);
    });
    // Gmail's tab title has your own address in it
    const me = document.title.match(/[\w.+-]+@[\w-]+(\.[\w-]+)+/)?.[0];
    if (me) emails.delete(me);
    return { subject: subject || null, recipients: emails.size ? [...emails].join(", ") : null };
  }

  function makePixel(id) {
    const img = document.createElement("img");
    img.src = `${base}/o/${id}.gif`;
    img.width = 1;
    img.height = 1;
    img.alt = "";
    img.style.cssText = "width:1px;height:1px;border:0";
    return img;
  }

  function findOwnPixel(body) {
    for (const img of body.querySelectorAll("img")) {
      if (img.closest(".gmail_quote, blockquote")) continue;
      const id = pixelId(img.getAttribute("src"));
      if (id) return { img, id };
    }
    return null;
  }

  function setTracked(state, on) {
    if (on && !state.img) {
      state.id = state.id || newId();
      state.img = makePixel(state.id);
      state.body.appendChild(state.img);
      send({ type: "register", email: { id: state.id, ...readMeta(state.root) } });
    } else if (!on && state.img) {
      state.img.remove();
      state.img = null;
    }
    paintToggle(state);
  }

  function paintToggle(state) {
    if (!state.toggle) return;
    const on = !!state.img;
    state.toggle.textContent = on ? "✓✓ Tracked" : "Not tracked";
    state.toggle.classList.toggle("et-off", !on);
  }

  function attachCompose(body) {
    if (composes.has(body) || !base) return;
    const root = composeRoot(body);
    if (!root) return;
    const state = { body, root, id: null, img: null, toggle: null, sent: false };
    composes.set(body, state);

    const existing = findOwnPixel(body);
    if (existing) {
      state.id = existing.id;
      state.img = existing.img;
    } else if (trackByDefault) {
      setTracked(state, true);
    }

    const sendBtn = root.querySelector(SEND_SEL);
    if (sendBtn?.parentElement) {
      const t = document.createElement("span");
      t.className = "et-toggle";
      t.title = "Read tracking for this email";
      t.addEventListener("click", (e) => {
        e.preventDefault();
        e.stopPropagation();
        setTracked(state, !state.img);
      });
      sendBtn.parentElement.insertAdjacentElement("afterend", t);
      state.toggle = t;
      paintToggle(state);
    }

    let timer;
    const update = () => {
      clearTimeout(timer);
      timer = setTimeout(() => {
        if (state.img) send({ type: "register", email: { id: state.id, ...readMeta(root) } });
      }, 1200);
    };
    root.addEventListener("input", update, true);
    root.addEventListener("focusout", update, true);
  }

  function markSent(state) {
    if (!state || state.sent || !state.img) return;
    state.sent = true;
    // keep the pixel at the very end in case Gmail moved things around
    if (state.img.parentNode !== state.body) state.body.appendChild(state.img);
    send({ type: "register", email: { id: state.id, ...readMeta(state.root), sentAt: Date.now() } });
  }

  const stateFor = (el) => {
    for (const s of composes.values()) if (s.root.contains(el)) return s;
    return null;
  };

  document.addEventListener(
    "mousedown",
    (e) => {
      const btn = e.target.closest?.(SEND_SEL);
      if (btn) markSent(stateFor(btn));
    },
    true,
  );
  document.addEventListener(
    "keydown",
    (e) => {
      if (e.key === "Enter" && (e.ctrlKey || e.metaKey)) markSent(stateFor(e.target));
    },
    true,
  );

  // ---- your own views ----

  const pendingSeen = new Set();
  let seenTimer;
  function flushSeen() {
    const ids = [...pendingSeen];
    pendingSeen.clear();
    if (ids.length) send({ type: "seen", ids });
  }
  function noteSeen(id) {
    pendingSeen.add(id);
    clearTimeout(seenTimer);
    seenTimer = setTimeout(flushSeen, 150);
  }

  const badgeQueue = new Map(); // id -> anchor element
  let badgeTimer;

  function scanImages(root) {
    const imgs = root.tagName === "IMG" ? [root] : root.querySelectorAll?.("img") || [];
    for (const img of imgs) {
      if (img.dataset.etDone) continue;
      const src = img.getAttribute("src") || "";
      const id = pixelId(src);
      if (!id) continue;
      const editable = img.closest('[contenteditable="true"]');
      if (editable) {
        // old pixels quoted in a reply would count the recipient re-reading this reply
        if (img.closest(".gmail_quote, blockquote")) {
          img.remove();
          noteSeen(id);
        } else if (src.includes("googleusercontent.com")) {
          noteSeen(id);
        }
        continue;
      }
      img.dataset.etDone = "1";
      noteSeen(id);
      img.removeAttribute("src");
      const msg = img.closest(".a3s");
      if (msg) {
        badgeQueue.set(id, msg);
        clearTimeout(badgeTimer);
        badgeTimer = setTimeout(flushBadges, 300);
      }
    }
  }

  function badgeText(e) {
    if (!e) return "Tracked";
    if (!e.opens) return "✓ Not opened yet";
    return `✓✓ Opened ${e.opens}× · last ${ago(e.lastOpen)}`;
  }

  async function flushBadges() {
    const entries = [...badgeQueue.entries()];
    badgeQueue.clear();
    if (!entries.length) return;
    const res = await send({ type: "list", ids: entries.map(([id]) => id) });
    const byId = new Map((res.ok ? res.data.emails : []).map((e) => [e.id, e]));
    for (const [id, msg] of entries) {
      let badge = msg.parentElement?.querySelector(`:scope > .et-badge[data-id="${id}"]`);
      if (!badge) {
        badge = document.createElement("div");
        badge.className = "et-badge";
        badge.dataset.id = id;
        msg.insertAdjacentElement("beforebegin", badge);
      }
      const e = byId.get(id);
      badge.textContent = badgeText(e);
      badge.classList.toggle("et-opened", !!e?.opens);
    }
  }

  // ---- sent / scheduled list ----

  let listCache = { at: 0, emails: [] };
  async function recentEmails() {
    if (Date.now() - listCache.at < 30_000) return listCache.emails;
    const res = await send({ type: "list" });
    listCache = { at: Date.now(), emails: res.ok ? res.data.emails : [] };
    return listCache.emails;
  }

  let listTimer;
  function queueListBadges() {
    clearTimeout(listTimer);
    listTimer = setTimeout(paintListBadges, 400);
  }

  async function paintListBadges() {
    if (!/^#(sent|scheduled)/.test(location.hash)) return;
    const rows = document.querySelectorAll("tr.zA");
    if (!rows.length) return;
    const emails = await recentEmails();
    const bySubject = new Map();
    for (const e of emails) if (e.subject && !bySubject.has(e.subject)) bySubject.set(e.subject, e);
    for (const row of rows) {
      const subj = row.querySelector(".bog")?.textContent?.trim();
      const e = subj && bySubject.get(subj);
      let tag = row.querySelector(".et-list");
      if (!e) {
        tag?.remove();
        continue;
      }
      if (!tag) {
        tag = document.createElement("span");
        tag.className = "et-list";
        row.querySelector(".bog")?.insertAdjacentElement("beforebegin", tag);
      }
      tag.textContent = e.opens ? `✓✓ ${e.opens}` : "✓";
      tag.title = e.opens ? `Opened ${e.opens}×, last ${ago(e.lastOpen)}` : "Not opened yet";
      tag.classList.toggle("et-opened", !!e.opens);
    }
  }

  // ---- wiring ----

  function scan(node) {
    if (node.nodeType !== 1) return;
    scanImages(node);
    const bodies = node.matches?.('[contenteditable="true"][g_editable="true"]')
      ? [node]
      : node.querySelectorAll?.('[contenteditable="true"][g_editable="true"]') || [];
    bodies.forEach(attachCompose);
  }

  function start() {
    scan(document.body);
    new MutationObserver((muts) => {
      let rows = false;
      for (const m of muts) {
        if (m.type === "attributes") {
          if (m.target.tagName === "IMG") scanImages(m.target);
          continue;
        }
        m.addedNodes.forEach(scan);
        if (m.addedNodes.length) rows = true;
        m.removedNodes.forEach((n) => {
          for (const body of composes.keys()) if (n === body || n.contains?.(body)) composes.delete(body);
        });
      }
      if (rows) queueListBadges();
    }).observe(document.body, { childList: true, subtree: true, attributes: true, attributeFilter: ["src"] });
    window.addEventListener("hashchange", () => {
      listCache.at = 0;
      queueListBadges();
    });
    setInterval(() => {
      listCache.at = 0;
      queueListBadges();
    }, 60_000);
  }

  chrome.storage.sync.get(["workerUrl", "trackByDefault"], (c) => {
    if (c.workerUrl) {
      base = c.workerUrl.replace(/\/+$/, "");
      host = new URL(base).host;
    }
    trackByDefault = c.trackByDefault !== false;
    start();
  });
  chrome.storage.onChanged.addListener((ch) => {
    if (ch.trackByDefault) trackByDefault = ch.trackByDefault.newValue !== false;
    if (ch.workerUrl?.newValue) {
      base = ch.workerUrl.newValue.replace(/\/+$/, "");
      host = new URL(base).host;
    }
  });
})();
