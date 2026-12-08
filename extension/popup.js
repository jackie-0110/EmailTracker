const $ = (id) => document.getElementById(id);
const call = (msg) => new Promise((r) => chrome.runtime.sendMessage(msg, r));

const ago = (t) => {
  const s = Math.round((Date.now() - t) / 1000);
  if (s < 60) return "just now";
  if (s < 3600) return `${Math.round(s / 60)}m ago`;
  if (s < 86400) return `${Math.round(s / 3600)}h ago`;
  return `${Math.round(s / 86400)}d ago`;
};

const el = (tag, cls, text) => {
  const e = document.createElement(tag);
  if (cls) e.className = cls;
  if (text != null) e.textContent = text;
  return e;
};

// one pixel per email, so with several recipients we can't tell which one opened it
function who(recipients) {
  const list = (recipients || "").split(",").map((s) => s.trim()).filter(Boolean);
  if (!list.length) return "Someone";
  if (list.length === 1) return list[0];
  return `${list[0]} or ${list.length - 1} other${list.length > 2 ? "s" : ""}`;
}

const EYE =
  '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M1 12s4-7 11-7 11 7 11 7-4 7-11 7S1 12 1 12z"/><circle cx="12" cy="12" r="3"/></svg>';

async function loadActivity() {
  const res = await call({ type: "activity" });
  const list = $("activity");
  list.innerHTML = "";
  if (!res?.ok) return ($("status").textContent = res?.error || "Couldn't reach your Worker.");
  $("status").textContent = res.data.activity.length ? "" : "No opens yet.";
  for (const a of res.data.activity) {
    const li = el("li");
    li.innerHTML = EYE;
    const body = el("div");
    const line = el("div");
    line.append(el("span", "who", who(a.recipients)), el("span", "what", " opened your email"));
    line.title = a.recipients || "";
    body.append(line, el("div", "sub", `${a.subject || "(no subject)"} · ${ago(a.at)}`));
    li.append(body);
    list.append(li);
  }
}

async function loadEmails() {
  const res = await call({ type: "list" });
  const list = $("emails");
  list.innerHTML = "";
  if (!res?.ok) return ($("status").textContent = res?.error || "Couldn't reach your Worker.");
  // drafts that were thrown away never got a subject or recipient
  const emails = res.data.emails.filter((e) => e.subject || e.recipients);
  $("status").textContent = emails.length ? "" : "No tracked emails yet.";
  for (const e of emails) {
    const li = el("li");
    const opens = el(
      "div",
      "opens" + (e.opens ? " yes" : ""),
      e.opens ? `✓✓ Opened ${e.opens}× · last ${ago(e.lastOpen)}` : "✓ Not opened yet",
    );
    const times = el("div", "times");
    const del = el("button", "del", "×");
    del.title = "Stop tracking and delete";
    del.addEventListener("click", async (ev) => {
      ev.stopPropagation();
      await call({ type: "remove", id: e.id });
      li.remove();
    });
    li.addEventListener("click", async () => {
      li.classList.toggle("open");
      if (!li.classList.contains("open") || times.dataset.loaded) return;
      const r = await call({ type: "opens", id: e.id });
      times.dataset.loaded = "1";
      const rows = r?.ok ? r.data.opens : [];
      times.textContent = rows.length ? rows.map((o) => new Date(o.at).toLocaleString()).join("\n") : "No opens.";
    });
    li.append(el("div", "subj", e.subject || "(no subject)"), el("div", "to", e.recipients || ""), opens, times, del);
    list.append(li);
  }
}

const loaders = { activity: loadActivity, emails: loadEmails };

function show(tab) {
  document.querySelectorAll(".tab").forEach((b) => b.classList.toggle("on", b.dataset.tab === tab));
  $("activity").hidden = tab !== "activity";
  $("emails").hidden = tab !== "emails";
  $("status").textContent = "";
  loaders[tab]();
}

document.querySelectorAll(".tab").forEach((b) => b.addEventListener("click", () => show(b.dataset.tab)));

chrome.storage.sync.get(["workerUrl", "trackByDefault"], (c) => {
  $("byDefault").checked = c.trackByDefault !== false;
  if (!c.workerUrl) {
    $("status").textContent = "Add your Worker URL and key in Settings first.";
    return;
  }
  show("activity");
});
$("byDefault").addEventListener("change", (e) => chrome.storage.sync.set({ trackByDefault: e.target.checked }));
$("opts").addEventListener("click", (e) => {
  e.preventDefault();
  chrome.runtime.openOptionsPage();
});
