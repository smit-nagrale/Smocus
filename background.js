const DEFAULT_STATE = {
  folders: {
    ai: { name: "AI", sites: [] },
    movies: { name: "Movies", sites: [] }
  },
  activeSession: null, // { endTime: number, folderIds: string[] }
  passphrase: "I am choosing deep focus over cheap distraction right now",
  firebaseUrl: "",
  updatedAt: 0
};

function cleanDomain(input) {
  return input
    .trim()
    .toLowerCase()
    .replace(/^https?:\/\//, "")
    .replace(/^www\./, "")
    .split("/")[0]
    .split("?")[0];
}

async function getState() {
  const data = await chrome.storage.local.get(Object.keys(DEFAULT_STATE));
  return { ...DEFAULT_STATE, ...data };
}

async function applyBlockingRules() {
  const state = await getState();
  const now = Date.now();
  let blockedDomains = [];

  if (state.activeSession && state.activeSession.endTime > now) {
    const domainSet = new Set();
    for (const folderId of state.activeSession.folderIds) {
      const folder = state.folders[folderId];
      if (folder && Array.isArray(folder.sites)) {
        folder.sites.forEach((s) => {
          const clean = cleanDomain(s);
          if (clean) domainSet.add(clean);
        });
      }
    }
    blockedDomains = Array.from(domainSet);
  } else if (state.activeSession && state.activeSession.endTime <= now) {
    await chrome.storage.local.set({ activeSession: null, updatedAt: now });
    await pushToFirebase();
  }

  const existingRules = await chrome.declarativeNetRequest.getDynamicRules();
  const removeRuleIds = existingRules.map((r) => r.id);

  const addRules = blockedDomains.map((domain, index) => ({
    id: index + 1,
    priority: 1,
    action: {
      type: "redirect",
      redirect: { extensionPath: "/blocked.html" }
    },
    condition: {
      urlFilter: `||${domain}^`,
      resourceTypes: ["main_frame"]
    }
  }));

  await chrome.declarativeNetRequest.updateDynamicRules({
    removeRuleIds,
    addRules
  });

  if (blockedDomains.length > 0) {
    const tabs = await chrome.tabs.query({});
    const blockedUrl = chrome.runtime.getURL("blocked.html");
    for (const tab of tabs) {
      if (!tab.url || tab.url.startsWith(blockedUrl)) continue;
      try {
        const hostname = cleanDomain(new URL(tab.url).hostname);
        const isBlocked = blockedDomains.some(
          (d) => hostname === d || hostname.endsWith("." + d)
        );
        if (isBlocked) {
          chrome.tabs.update(tab.id, { url: blockedUrl });
        }
      } catch (_) {}
    }
  }
}

async function pushToFirebase() {
  const state = await getState();
  if (!state.firebaseUrl) return;
  const baseUrl = state.firebaseUrl.replace(/\/$/, "");
  try {
    await fetch(`${baseUrl}/smocusState.json`, {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        folders: state.folders,
        activeSession: state.activeSession,
        passphrase: state.passphrase,
        updatedAt: state.updatedAt
      })
    });
  } catch (err) {
    console.error("Firebase push failed:", err);
  }
}

async function pullFromFirebase() {
  const state = await getState();
  if (!state.firebaseUrl) return;
  const baseUrl = state.firebaseUrl.replace(/\/$/, "");
  try {
    const res = await fetch(`${baseUrl}/smocusState.json`);
    if (!res.ok) return;
    const remote = await res.json();
    if (remote && remote.updatedAt && remote.updatedAt > (state.updatedAt || 0)) {
      await chrome.storage.local.set({
        folders: remote.folders || state.folders,
        activeSession: remote.activeSession || null,
        passphrase: remote.passphrase || state.passphrase,
        updatedAt: remote.updatedAt
      });
    }
  } catch (err) {
    console.error("Firebase pull failed:", err);
  }
}

chrome.runtime.onInstalled.addListener(async () => {
  const current = await chrome.storage.local.get(null);
  if (!current.folders) {
    await chrome.storage.local.set(DEFAULT_STATE);
  }
  chrome.alarms.create("syncAndCheck", { periodInMinutes: 0.5 });
  await applyBlockingRules();
});

chrome.runtime.onStartup.addListener(async () => {
  chrome.alarms.create("syncAndCheck", { periodInMinutes: 0.5 });
  await pullFromFirebase();
  await applyBlockingRules();
});

chrome.alarms.onAlarm.addListener(async (alarm) => {
  if (alarm.name === "syncAndCheck") {
    await pullFromFirebase();
    await applyBlockingRules();
  }
});

chrome.storage.onChanged.addListener(async (changes, area) => {
  if (area === "local") {
    await applyBlockingRules();
    if (changes.updatedAt) {
      await pushToFirebase();
    }
  }
});

chrome.runtime.onMessage.addListener((msg, _sender, sendResponse) => {
  if (msg.type === "SYNC_NOW") {
    pullFromFirebase().then(applyBlockingRules).then(() => sendResponse({ ok: true }));
    return true;
  }
});