async function config() {
  const { workerUrl = "", apiKey = "" } = await chrome.storage.sync.get(["workerUrl", "apiKey"]);
  return { workerUrl: workerUrl.replace(/\/+$/, ""), apiKey };
}

async function api(path, opts = {}) {
  const { workerUrl, apiKey } = await config();
  if (!workerUrl) throw new Error("Set your Worker URL in the extension options.");
  const res = await fetch(workerUrl + path, {
    ...opts,
    headers: { authorization: `Bearer ${apiKey}`, "content-type": "application/json", ...(opts.headers || {}) },
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error || `HTTP ${res.status}`);
  return data;
}

// stop Gmail's compose window from loading our own pixel straight from the Worker
async function syncBlockRule() {
  const { workerUrl } = await config();
  const rules = [];
  if (workerUrl) {
    const host = new URL(workerUrl).host;
    rules.push({
      id: 1,
      priority: 1,
      action: { type: "block" },
      condition: {
        urlFilter: `||${host}/o/`,
        initiatorDomains: ["mail.google.com"],
        resourceTypes: ["image"],
      },
    });
  }
  await chrome.declarativeNetRequest.updateDynamicRules({ removeRuleIds: [1], addRules: rules });
}

chrome.runtime.onInstalled.addListener(syncBlockRule);
chrome.runtime.onStartup.addListener(syncBlockRule);
chrome.storage.onChanged.addListener((changes) => {
  if (changes.workerUrl) syncBlockRule();
});

const handlers = {
  config,
  register: (m) => api("/api/emails", { method: "POST", body: JSON.stringify(m.email) }),
  seen: (m) => api("/api/seen", { method: "POST", body: JSON.stringify({ ids: m.ids }) }),
  list: (m) => api("/api/emails" + (m.ids?.length ? `?ids=${m.ids.join(",")}` : "")),
  activity: () => api("/api/activity?limit=50"),
  opens: (m) => api(`/api/emails/${m.id}`),
  remove: (m) => api(`/api/emails/${m.id}`, { method: "DELETE" }),
};

chrome.runtime.onMessage.addListener((msg, _sender, reply) => {
  const fn = handlers[msg?.type];
  if (!fn) return false;
  fn(msg)
    .then((data) => reply({ ok: true, data }))
    .catch((e) => reply({ ok: false, error: String(e.message || e) }));
  return true;
});
