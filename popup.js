let state = {};
let timerInterval = null;

function cleanDomain(input) {
  return input
    .trim()
    .toLowerCase()
    .replace(/^https?:\/\//, "")
    .replace(/^www\./, "")
    .split("/")[0]
    .split("?")[0];
}

async function saveState(updates) {
  state = { ...state, ...updates, updatedAt: Date.now() };
  await chrome.storage.local.set(state);
  render();
}

function isFolderLocked(folderId) {
  if (!state.activeSession || state.activeSession.endTime <= Date.now()) return false;
  return state.activeSession.folderIds.includes(folderId);
}

function render() {
  const now = Date.now();
  const isLocked = state.activeSession && state.activeSession.endTime > now;

  // Active lock banner
  const activeBox = document.getElementById("activeBox");
  if (isLocked) {
    activeBox.style.display = "block";
    const names = state.activeSession.folderIds
      .map((id) => state.folders[id]?.name)
      .filter(Boolean)
      .join(", ");
    document.getElementById("lockedFoldersList").textContent = `Locked folders: ${names}`;
    updateCountdown();
    if (!timerInterval) timerInterval = setInterval(updateCountdown, 1000);
  } else {
    activeBox.style.display = "none";
    if (timerInterval) {
      clearInterval(timerInterval);
      timerInterval = null;
    }
  }

  // Folder checkboxes & dropdown
  const checkboxesDiv = document.getElementById("folderCheckboxes");
  const quickSelect = document.getElementById("quickFolderSelect");
  const container = document.getElementById("foldersContainer");

  checkboxesDiv.innerHTML = "";
  quickSelect.innerHTML = "";
  container.innerHTML = "";

  Object.entries(state.folders || {}).forEach(([id, folder]) => {
    const locked = isFolderLocked(id);

    // Checkbox for multi-select locking
    const label = document.createElement("label");
    label.style.display = "block";
    label.style.fontSize = "12px";
    label.style.marginBottom = "4px";
    label.innerHTML = `<input type="checkbox" value="${id}" ${locked ? "checked disabled" : ""}> ${folder.name} (${folder.sites.length} sites) ${locked ? "🔒" : ""}`;
    checkboxesDiv.appendChild(label);

    // Dropdown option for quick add
    const opt = document.createElement("option");
    opt.value = id;
    opt.textContent = folder.name;
    quickSelect.appendChild(opt);

    // Folder detail card
    const fDiv = document.createElement("div");
    fDiv.className = "folder-item";
    fDiv.innerHTML = `
      <div class="folder-header">
        <span>${folder.name} ${locked ? "🔒" : ""}</span>
        ${!locked ? `<button class="danger" data-del-folder="${id}" style="padding:2px 6px; font-size:10px;">Delete</button>` : ""}
      </div>
      <div class="row" style="margin-top:6px;">
        <input type="text" placeholder="Add site (e.g. netflix.com)" data-add-input="${id}" />
        <button class="secondary" data-add-btn="${id}">Add</button>
      </div>
      <div class="site-tags" id="tags-${id}"></div>
    `;
    container.appendChild(fDiv);

    const tagsDiv = fDiv.querySelector(`#tags-${id}`);
    folder.sites.forEach((site) => {
      const tag = document.createElement("div");
      tag.className = "tag";
      tag.innerHTML = `${site} ${!locked ? `<span data-rm-site="${site}" data-folder="${id}">×</span>` : ""}`;
      tagsDiv.appendChild(tag);
    });
  });

  // Populate settings inputs if unfocused
  const passInput = document.getElementById("passphraseInput");
  const fbInput = document.getElementById("firebaseUrlInput");
  if (document.activeElement !== passInput) passInput.value = state.passphrase || "";
  if (document.activeElement !== fbInput) fbInput.value = state.firebaseUrl || "";
}

function updateCountdown() {
  if (!state.activeSession) return;
  const diff = Math.max(0, state.activeSession.endTime - Date.now());
  const mins = Math.floor(diff / 60000);
  const secs = Math.floor((diff % 60000) / 1000);
  document.getElementById("timeRemaining").textContent =
    `${String(mins).padStart(2, "0")}:${String(secs).padStart(2, "0")}`;
  if (diff === 0) render();
}

document.addEventListener("DOMContentLoaded", async () => {
  // Check incognito access
  chrome.extension.isAllowedIncognitoAccess((allowed) => {
    if (!allowed) {
      document.getElementById("incognitoWarning").style.display = "block";
    }
  });

  // Pre-fill current tab URL for trial-and-error blocking
  const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
  if (tab && tab.url && tab.url.startsWith("http")) {
    document.getElementById("quickSiteInput").value = cleanDomain(new URL(tab.url).hostname);
  }

  state = await chrome.storage.local.get(null);
  render();

  // Quick Add current tab site
  document.getElementById("quickAddBtn").addEventListener("click", async () => {
    const site = cleanDomain(document.getElementById("quickSiteInput").value);
    const folderId = document.getElementById("quickFolderSelect").value;
    if (!site || !folderId || !state.folders[folderId]) return;
    if (!state.folders[folderId].sites.includes(site)) {
      state.folders[folderId].sites.push(site);
      await saveState({ folders: state.folders });
    }
    document.getElementById("quickSiteInput").value = "";
  });

  // Create new folder
  document.getElementById("createFolderBtn").addEventListener("click", async () => {
    const name = document.getElementById("newFolderName").value.trim();
    if (!name) return;
    const id = "folder_" + Date.now();
    state.folders[id] = { name, sites: [] };
    document.getElementById("newFolderName").value = "";
    await saveState({ folders: state.folders });
  });

  // Start Focus Lock across multiple selected folders
  document.getElementById("startLockBtn").addEventListener("click", async () => {
    const checked = Array.from(
      document.querySelectorAll("#folderCheckboxes input[type='checkbox']:checked")
    ).map((cb) => cb.value);
    const mins = parseInt(document.getElementById("durationInput").value, 10);

    if (checked.length === 0) {
      alert("Select at least one folder to lock.");
      return;
    }
    if (!mins || mins < 1) return;

    const existingEnd =
      state.activeSession && state.activeSession.endTime > Date.now()
        ? state.activeSession.endTime
        : 0;
    const newEnd = Math.max(existingEnd, Date.now() + mins * 60000);
    const mergedFolders = Array.from(
      new Set([...(state.activeSession?.folderIds || []), ...checked])
    );

    await saveState({
      activeSession: { endTime: newEnd, folderIds: mergedFolders }
    });
  });

  // Delegate folder actions (Add site, remove site, delete folder)
  document.getElementById("foldersContainer").addEventListener("click", async (e) => {
    const addBtnId = e.target.getAttribute("data-add-btn");
    if (addBtnId) {
      const input = document.querySelector(`input[data-add-input="${addBtnId}"]`);
      const site = cleanDomain(input.value);
      if (site && !state.folders[addBtnId].sites.includes(site)) {
        state.folders[addBtnId].sites.push(site);
        await saveState({ folders: state.folders });
      }
      return;
    }

    const rmSite = e.target.getAttribute("data-rm-site");
    const folderId = e.target.getAttribute("data-folder");
    if (rmSite && folderId && !isFolderLocked(folderId)) {
      state.folders[folderId].sites = state.folders[folderId].sites.filter((s) => s !== rmSite);
      await saveState({ folders: state.folders });
      return;
    }

    const delFolderId = e.target.getAttribute("data-del-folder");
    if (delFolderId && !isFolderLocked(delFolderId)) {
      delete state.folders[delFolderId];
      await saveState({ folders: state.folders });
    }
  });

  // Save Passphrase & Firebase settings
  document.getElementById("saveSettingsBtn").addEventListener("click", async () => {
    const pass = document.getElementById("passphraseInput").value.trim();
    const fbUrl = document.getElementById("firebaseUrlInput").value.trim();
    if (pass.length < 20) {
      alert("Passphrase must be at least 20 characters long to create real friction.");
      return;
    }
    await saveState({ passphrase: pass, firebaseUrl: fbUrl });
    alert("Settings saved.");
  });

  document.getElementById("syncNowBtn").addEventListener("click", () => {
    chrome.runtime.sendMessage({ type: "SYNC_NOW" }, async () => {
      state = await chrome.storage.local.get(null);
      render();
      alert("Synced with Firebase.");
    });
  });
});