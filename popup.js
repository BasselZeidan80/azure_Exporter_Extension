/**
 * popup.js
 * Drives the popup UI: context detection, PAT management, export triggers,
 * and progress / status rendering.
 */

const STORAGE_KEY_PAT = "adoExporterPat";
const STORAGE_KEY_REMEMBER = "adoExporterRememberPat";

// In-memory PAT used when "Remember PAT" is unchecked (not persisted).
let sessionPat = "";
let currentContext = null;

// --- DOM references -------------------------------------------------------
const contextLoadingEl = document.getElementById("contextLoading");
const contextInfoEl = document.getElementById("contextInfo");
const contextErrorEl = document.getElementById("contextError");
const ctxOrgEl = document.getElementById("ctxOrg");
const ctxProjectEl = document.getElementById("ctxProject");
const ctxPlanEl = document.getElementById("ctxPlan");
const ctxSuiteEl = document.getElementById("ctxSuite");

const patInput = document.getElementById("patInput");
const rememberPatCheckbox = document.getElementById("rememberPat");
const saveBtn = document.getElementById("saveBtn");
const clearBtn = document.getElementById("clearBtn");
const exportJsonBtn = document.getElementById("exportJsonBtn");
const exportCsvBtn = document.getElementById("exportCsvBtn");

const progressBlock = document.getElementById("progressBlock");
const progressOperation = document.getElementById("progressOperation");
const progressFill = document.getElementById("progressFill");
const progressPercent = document.getElementById("progressPercent");
const progressCounts = document.getElementById("progressCounts");
const progressBatch = document.getElementById("progressBatch");

const statusMessageEl = document.getElementById("statusMessage");

// --- Initialization ---------------------------------------------------------
document.addEventListener("DOMContentLoaded", init);

async function init() {
  await loadStoredPat();
  await detectContext();
  wireEvents();
  updateExportButtonsState();
}

/**
 * Loads a previously saved PAT (if any) from chrome.storage.local.
 */
async function loadStoredPat() {
  const data = await chrome.storage.local.get([STORAGE_KEY_PAT, STORAGE_KEY_REMEMBER]);
  if (data[STORAGE_KEY_PAT]) {
    patInput.value = data[STORAGE_KEY_PAT];
    sessionPat = data[STORAGE_KEY_PAT];
    rememberPatCheckbox.checked = true;
  }
}

/**
 * Asks the active tab's content script for the detected Test Plan context.
 */
async function detectContext() {
  contextLoadingEl.classList.remove("hidden");
  contextInfoEl.classList.add("hidden");
  contextErrorEl.classList.add("hidden");

  try {
    const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });

    if (!tab || !tab.url || !tab.url.startsWith("https://dev.azure.com/")) {
      showNoContext();
      return;
    }

    let response;
    try {
      response = await chrome.tabs.sendMessage(tab.id, { type: "GET_CONTEXT" });
    } catch (e) {
      // Content script might not be injected yet (e.g. page just loaded).
      showNoContext();
      return;
    }

    if (!response || !response.context) {
      showNoContext();
      return;
    }

    currentContext = response.context;
    showContext(currentContext);
  } catch (e) {
    showNoContext();
  }
}

function showContext(context) {
  contextLoadingEl.classList.add("hidden");
  contextErrorEl.classList.add("hidden");
  contextInfoEl.classList.remove("hidden");

  ctxOrgEl.textContent = context.organization;
  ctxProjectEl.textContent = context.project;
  ctxPlanEl.textContent = context.planId;
  ctxSuiteEl.textContent = context.suiteId;
}

function showNoContext() {
  currentContext = null;
  contextLoadingEl.classList.add("hidden");
  contextInfoEl.classList.add("hidden");
  contextErrorEl.classList.remove("hidden");
}

// --- Event wiring ------------------------------------------------------------
function wireEvents() {
  saveBtn.addEventListener("click", onSavePat);
  clearBtn.addEventListener("click", onClearPat);
  exportJsonBtn.addEventListener("click", () => onExport("json"));
  exportCsvBtn.addEventListener("click", () => onExport("csv"));
  patInput.addEventListener("input", () => {
    sessionPat = patInput.value;
    updateExportButtonsState();
  });

  chrome.runtime.onMessage.addListener((message) => {
    if (!message || !message.type) return;
    switch (message.type) {
      case "PROGRESS":
        renderProgress(message);
        break;
      case "DONE":
        renderDone(message);
        break;
      case "ERROR":
        renderError(message.message);
        break;
    }
  });
}

// --- PAT handling ------------------------------------------------------------
async function onSavePat() {
  const pat = patInput.value.trim();

  if (!pat) {
    renderStatus("Please enter a PAT before saving.", "error");
    return;
  }

  sessionPat = pat;

  if (rememberPatCheckbox.checked) {
    await chrome.storage.local.set({
      [STORAGE_KEY_PAT]: pat,
      [STORAGE_KEY_REMEMBER]: true
    });
    renderStatus("PAT saved and will be remembered.", "success");
  } else {
    await chrome.storage.local.remove([STORAGE_KEY_PAT, STORAGE_KEY_REMEMBER]);
    renderStatus("PAT saved for this session only.", "success");
  }

  updateExportButtonsState();
}

async function onClearPat() {
  await chrome.storage.local.remove([STORAGE_KEY_PAT, STORAGE_KEY_REMEMBER]);
  patInput.value = "";
  sessionPat = "";
  rememberPatCheckbox.checked = false;
  renderStatus("PAT cleared.", "info");
  updateExportButtonsState();
}

// --- Export ------------------------------------------------------------------
function onExport(format) {
  const pat = sessionPat || patInput.value.trim();

  if (!currentContext) {
    renderStatus("Please open an Azure DevOps Test Suite.", "error");
    return;
  }
  if (!pat) {
    renderStatus("Please enter and save a PAT before exporting.", "error");
    return;
  }

  setExportButtonsDisabled(true);
  resetProgressUI();
  progressBlock.classList.remove("hidden");
  hideStatus();

  chrome.runtime.sendMessage({
    type: "EXPORT",
    format,
    context: currentContext,
    pat
  });
}

function resetProgressUI() {
  progressOperation.textContent = "Starting…";
  progressFill.style.width = "0%";
  progressPercent.textContent = "0%";
  progressCounts.textContent = "0 / 0";
  progressBatch.textContent = "";
}

function renderProgress(msg) {
  progressBlock.classList.remove("hidden");
  progressOperation.textContent = msg.operation || "Working…";
  const percent = Number.isFinite(msg.percent) ? msg.percent : 0;
  progressFill.style.width = `${percent}%`;
  progressPercent.textContent = `${percent}%`;
  progressCounts.textContent = `${msg.processed ?? 0} / ${msg.total ?? 0}`;
  if (msg.totalBatches) {
    progressBatch.textContent = `Batch ${msg.batch} of ${msg.totalBatches}`;
  }
}

function renderDone(msg) {
  progressFill.style.width = "100%";
  progressPercent.textContent = "100%";
  progressOperation.textContent = "Completed";
  renderStatus(msg.message || "Export complete.", "success");
  setExportButtonsDisabled(false);
}

function renderError(message) {
  renderStatus(message || "An unexpected error occurred.", "error");
  setExportButtonsDisabled(false);
}

function setExportButtonsDisabled(disabled) {
  exportJsonBtn.disabled = disabled || !currentContext || !(sessionPat || patInput.value.trim());
  exportCsvBtn.disabled = disabled || !currentContext || !(sessionPat || patInput.value.trim());
}

function updateExportButtonsState() {
  const hasPat = !!(sessionPat || patInput.value.trim());
  const enabled = !!currentContext && hasPat;
  exportJsonBtn.disabled = !enabled;
  exportCsvBtn.disabled = !enabled;
}

// --- Status helpers ------------------------------------------------------------
function renderStatus(text, type) {
  statusMessageEl.textContent = text;
  statusMessageEl.className = `status ${type}`;
  statusMessageEl.classList.remove("hidden");
}

function hideStatus() {
  statusMessageEl.classList.add("hidden");
}
