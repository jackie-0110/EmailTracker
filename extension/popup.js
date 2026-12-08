const $ = (id) => document.getElementById(id);
const call = (msg) => new Promise((r) => chrome.runtime.sendMessage(msg, r));

const ago = (t) => {
  const s = Math.round((Date.now() - t) / 1000);
  if (s < 60) return "just now";
  if (s < 3600) return `${Math.round(s / 60)}m ago`;
  if (s < 86400) return `${Math.round(s / 3600)}h ago`;
  return `${Math.round(s / 86400)}d ago`;
};

async function load() {
  const res = await call({ type: "list" });
  const list = $("list");
  list.innerHTML = "";
  if (!res?.ok) {
    $("status").textContent = res?.error || "Couldn't reach your Worker.";
    return;
  }
  // drafts that were thrown away never got a subject or recipient
  const emails = res.data.emails.filter((e) => e.subject || e.recipients);
  $("status").textContent = emails.length ? "" : "No tracked emails yet.";
  for (const e of emails) {
    const li = document.createElement("li");
    const subj = document.createElement("div");
    subj.className = "subj";
    subj.textContent = e.subject || "(no subject)";
    const to = document.createElement("div");
    to.className = "to";
    to.textContent = e.recipients || "";
    const opens = document.createElement("div");
    opens.className = "opens" + (e.opens ? " yes" : "");
    opens.textContent = e.opens ? `✓✓ Opened ${e.opens}× · last ${ago(e.lastOpen)}` : "✓ Not opened yet";
    const times = document.createElement("div");
    times.className = "times";
    const del = document.createElement("button");
    del.className = "del";
    del.title = "Stop tracking and delete";
    del.textContent = "×";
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
      times.style.whiteSpace = "pre-line";
    });
    li.append(subj, to, opens, times, del);
    list.append(li);
  }
}

chrome.storage.sync.get(["workerUrl", "trackByDefault"], (c) => {
  $("byDefault").checked = c.trackByDefault !== false;
  if (!c.workerUrl) {
    $("status").textContent = "Add your Worker URL and key in Settings first.";
    return;
  }
  load();
});
$("byDefault").addEventListener("change", (e) => chrome.storage.sync.set({ trackByDefault: e.target.checked }));
$("opts").addEventListener("click", (e) => {
  e.preventDefault();
  chrome.runtime.openOptionsPage();
});
