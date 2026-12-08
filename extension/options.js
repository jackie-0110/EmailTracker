const $ = (id) => document.getElementById(id);

chrome.storage.sync.get(["workerUrl", "apiKey"], (c) => {
  $("url").value = c.workerUrl || "";
  $("key").value = c.apiKey || "";
});

$("save").addEventListener("click", async () => {
  const workerUrl = $("url").value.trim().replace(/\/+$/, "");
  const apiKey = $("key").value.trim();
  try {
    if (new URL(workerUrl).protocol !== "https:") throw 0;
  } catch {
    $("msg").textContent = "That doesn't look like an https URL.";
    return;
  }
  await chrome.storage.sync.set({ workerUrl, apiKey });
  $("msg").textContent = "Saved. Testing…";
  const res = await new Promise((r) => chrome.runtime.sendMessage({ type: "list" }, r));
  $("msg").textContent = res?.ok
    ? "Connected. Reload Gmail to start tracking."
    : `Saved, but the test failed: ${res?.error}`;
});
