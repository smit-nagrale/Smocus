let expectedPassphrase = "";
let lastLength = 0;

document.addEventListener("DOMContentLoaded", async () => {
  const data = await chrome.storage.local.get(["activeSession", "passphrase"]);
  expectedPassphrase =
    data.passphrase || "I am choosing deep focus over cheap distraction right now";

  document.getElementById("targetPassphrase").textContent = expectedPassphrase;

  const input = document.getElementById("passInput");
  const errorMsg = document.getElementById("errorMsg");

  // Block paste, drop, context menu, and Ctrl/Cmd+V
  ["paste", "drop", "contextmenu"].forEach((evt) => {
    input.addEventListener(evt, (e) => {
      e.preventDefault();
      errorMsg.textContent = "Pasting is disabled. Type it manually.";
    });
  });

  input.addEventListener("keydown", (e) => {
    if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "v") {
      e.preventDefault();
      errorMsg.textContent = "Keyboard paste is disabled.";
    }
  });

  // Catch autofill or script injection (more than 1 char added at once)
  input.addEventListener("input", () => {
    if (input.value.length - lastLength > 2) {
      input.value = "";
      lastLength = 0;
      errorMsg.textContent = "Bulk text insertion detected. Input cleared.";
      return;
    }
    lastLength = input.value.length;
  });

  document.getElementById("unlockBtn").addEventListener("click", async () => {
    if (input.value === expectedPassphrase) {
      await chrome.storage.local.set({
        activeSession: null,
        updatedAt: Date.now()
      });
      errorMsg.style.color = "#4ade80";
      errorMsg.textContent = "Unlocked. Redirecting back...";
      setTimeout(() => history.back(), 600);
    } else {
      errorMsg.style.color = "#f87171";
      errorMsg.textContent = "Passphrase does not match exactly.";
    }
  });

  // Live countdown
  setInterval(async () => {
    const current = await chrome.storage.local.get(["activeSession"]);
    if (!current.activeSession || current.activeSession.endTime <= Date.now()) {
      document.getElementById("countdown").textContent = "00:00";
      return;
    }
    const diff = current.activeSession.endTime - Date.now();
    const mins = Math.floor(diff / 60000);
    const secs = Math.floor((diff % 60000) / 1000);
    document.getElementById("countdown").textContent =
      `${String(mins).padStart(2, "0")}:${String(secs).padStart(2, "0")}`;
  }, 1000);
});