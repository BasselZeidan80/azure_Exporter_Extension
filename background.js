/**
 * background.js (MV3 service worker, ES module)
 * Handles the full export workflow:
 *   1. Fetch the list of test case IDs for a given plan/suite.
 *   2. Batch-fetch work item details (max 200 IDs per request).
 *   3. Build JSON or CSV output.
 *   4. Trigger a download via chrome.downloads.
 *   5. Stream progress updates back to the popup via runtime messages.
 */

import {
  BATCH_SIZE,
  REQUESTED_FIELDS,
  chunkIds,
  buildAuthHeader,
  mapWorkItemToExportRow,
  rowsToCsv,
  friendlyHttpError,
  fetchWithTimeout,
  buildExportFilename
} from "./utils.js";

// Guards against duplicate concurrent export requests.
let exportInProgress = false;

chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
  if (message && message.type === "EXPORT") {
    handleExport(message).catch((err) => {
      broadcast({ type: "ERROR", message: err.message || "Unexpected error occurred." });
      exportInProgress = false;
    });
    // Indicate we'll respond asynchronously (not strictly required since we
    // communicate via broadcast messages instead of sendResponse).
    sendResponse({ accepted: true });
    return true;
  }
  return false;
});

/**
 * Sends a runtime message to whoever is listening (the popup).
 * Swallows errors caused by the popup being closed.
 * @param {object} payload
 */
function broadcast(payload) {
  try {
    chrome.runtime.sendMessage(payload).catch(() => {});
  } catch (e) {
    // Popup likely closed — ignore.
  }
}

/**
 * Main export orchestration.
 * @param {{format:'json'|'csv', context:object, pat:string}} message
 */
async function handleExport(message) {
  if (exportInProgress) {
    broadcast({ type: "ERROR", message: "An export is already in progress. Please wait for it to finish." });
    return;
  }
  exportInProgress = true;

  const { format, context, pat } = message;
  const { organization, project, planId, suiteId } = context || {};

  try {
    // --- Validation -------------------------------------------------
    if (!organization || !project) {
      throw new Error("Missing organization or project. Please reopen the Test Plan page.");
    }
    if (!planId) {
      throw new Error("Missing Plan ID. Please open a valid Test Plan suite.");
    }
    if (!suiteId) {
      throw new Error("Missing Suite ID. Please open a valid Test Plan suite.");
    }
    if (!pat || !pat.trim()) {
      throw new Error("Invalid PAT: please enter a Personal Access Token.");
    }

    const authHeader = buildAuthHeader(pat.trim());

    // --- Step 1: get test case IDs -----------------------------------
    broadcast({ type: "PROGRESS", operation: "Fetching test case list…", processed: 0, total: 0, percent: 0, batch: 0, totalBatches: 0 });

    const ids = await fetchTestCaseIds({ organization, project, planId, suiteId, authHeader });

    if (!ids.length) {
      throw new Error("Empty suite: no test cases were found in this Test Suite.");
    }

    // --- Step 2: batch-fetch work item details -----------------------
    const batches = chunkIds(ids, BATCH_SIZE);
    const totalBatches = batches.length;
    const allRows = [];
    let processed = 0;

    for (let i = 0; i < batches.length; i++) {
      const batchIds = batches[i];
      const batchNumber = i + 1;

      broadcast({
        type: "PROGRESS",
        operation: `Fetching batch ${batchNumber} of ${totalBatches}…`,
        processed,
        total: ids.length,
        percent: Math.round((processed / ids.length) * 100),
        batch: batchNumber,
        totalBatches
      });

      const workItems = await fetchWorkItemsBatch({ organization, project, ids: batchIds, authHeader });

      for (const wi of workItems) {
        allRows.push(mapWorkItemToExportRow(wi, organization, project));
      }

      processed += batchIds.length;

      broadcast({
        type: "PROGRESS",
        operation: `Processed batch ${batchNumber} of ${totalBatches}`,
        processed,
        total: ids.length,
        percent: Math.round((processed / ids.length) * 100),
        batch: batchNumber,
        totalBatches
      });
    }

    // --- Step 3: build output -----------------------------------------
    broadcast({
      type: "PROGRESS",
      operation: format === "csv" ? "Generating CSV…" : "Generating JSON…",
      processed,
      total: ids.length,
      percent: 100,
      batch: totalBatches,
      totalBatches
    });

    let fileContent;
    let mimeType;
    let ext;

    if (format === "csv") {
      fileContent = rowsToCsv(allRows);
      mimeType = "text/csv;charset=utf-8";
      ext = "csv";
    } else {
      // Wrap the rows with a summary header so the total exported count is
      // immediately visible at the top of the JSON file for verification.
      const exportPayload = {
        totalTestCases: allRows.length,
        totalIdsFound: ids.length,
        exportedAt: new Date().toISOString(),
        organization,
        project,
        planId,
        suiteId,
        testCases: allRows
      };
      fileContent = JSON.stringify(exportPayload, null, 2);
      mimeType = "application/json;charset=utf-8";
      ext = "json";
    }

    // --- Step 4: trigger download ---------------------------------------
    broadcast({
      type: "PROGRESS",
      operation: "Preparing download…",
      processed,
      total: ids.length,
      percent: 100,
      batch: totalBatches,
      totalBatches
    });

    const filename = buildExportFilename(project, planId, suiteId, ext);
    const dataUrl = `data:${mimeType},${encodeURIComponent(fileContent)}`;

    await chrome.downloads.download({
      url: dataUrl,
      filename,
      saveAs: true
    });

    broadcast({
      type: "DONE",
      message: `Export complete: ${allRows.length} test case(s) exported.`,
      total: allRows.length
    });
  } finally {
    exportInProgress = false;
  }
}

/**
 * Fetches every test case ID assigned to a suite (handles pagination via
 * continuationToken if Azure DevOps returns one).
 * @returns {Promise<number[]>}
 */
async function fetchTestCaseIds({ organization, project, planId, suiteId, authHeader }) {
  const ids = [];
  let continuationToken = null;

  do {
    let url = `https://dev.azure.com/${encodeURIComponent(organization)}/${encodeURIComponent(project)}/_apis/test/Plans/${planId}/suites/${suiteId}/testcases?api-version=7.1`;
    if (continuationToken) {
      url += `&continuationToken=${encodeURIComponent(continuationToken)}`;
    }

    const response = await fetchWithTimeout(url, {
      method: "GET",
      headers: {
        Authorization: authHeader,
        Accept: "application/json"
      }
    });

    if (!response.ok) {
      throw new Error(friendlyHttpError(response.status));
    }

    const data = await response.json();
    const values = data.value || [];

    for (const item of values) {
      const id = item?.testCase?.id ?? item?.workItem?.id;
      if (id) ids.push(Number(id));
    }

    continuationToken = response.headers.get("x-ms-continuationtoken") || null;
  } while (continuationToken);

  // De-duplicate defensively in case the API returns overlapping pages.
  return Array.from(new Set(ids));
}

/**
 * Fetches a single batch (<= 200) of work item details.
 * @returns {Promise<object[]>}
 */
async function fetchWorkItemsBatch({ organization, project, ids, authHeader }) {
  const url = `https://dev.azure.com/${encodeURIComponent(organization)}/${encodeURIComponent(project)}/_apis/wit/workitemsbatch?api-version=7.1`;

  const response = await fetchWithTimeout(url, {
    method: "POST",
    headers: {
      Authorization: authHeader,
      "Content-Type": "application/json",
      Accept: "application/json"
    },
    body: JSON.stringify({
      ids,
      fields: REQUESTED_FIELDS
    })
  });

  if (!response.ok) {
    throw new Error(friendlyHttpError(response.status));
  }

  const data = await response.json();
  return data.value || [];
}
