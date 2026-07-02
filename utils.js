/**
 * utils.js
 * Shared helper functions used by background.js and popup.js.
 * Pure functions only — no DOM / chrome.* side effects except where noted.
 */

/** Maximum number of work item IDs Azure DevOps allows per workitemsbatch call. */
export const BATCH_SIZE = 200;

/** Fields requested for every test case work item. */
export const REQUESTED_FIELDS = [
  "System.Id",
  "System.Title",
  "System.State",
  "System.Tags",
  "System.AssignedTo",
  "System.AreaPath",
  "Microsoft.VSTS.Common.Priority",
  "Microsoft.VSTS.TCM.AutomationStatus"
];

/**
 * Splits an array of IDs into chunks no larger than BATCH_SIZE.
 * @param {number[]} ids
 * @returns {number[][]}
 */
export function chunkIds(ids, size = BATCH_SIZE) {
  const chunks = [];
  for (let i = 0; i < ids.length; i += size) {
    chunks.push(ids.slice(i, i + size));
  }
  return chunks;
}

/**
 * Builds the Basic auth header value for a Personal Access Token.
 * @param {string} pat
 * @returns {string}
 */
export function buildAuthHeader(pat) {
  // Azure DevOps PAT auth uses Basic auth with an empty username.
  const token = btoa(`:${pat}`);
  return `Basic ${token}`;
}

/**
 * Resolves a friendly display name for the assignedTo field, which can be
 * either a plain string or an identity object depending on API version.
 * @param {*} assignedTo
 * @returns {string}
 */
export function resolveAssignedTo(assignedTo) {
  if (!assignedTo) return "";
  if (typeof assignedTo === "string") return assignedTo;
  return assignedTo.displayName || assignedTo.uniqueName || "";
}

/**
 * Maps a raw work item (from workitemsbatch) into the export shape.
 * @param {object} workItem
 * @param {string} organization
 * @param {string} project
 * @returns {object}
 */
export function mapWorkItemToExportRow(workItem, organization, project) {
  const f = workItem.fields || {};
  const id = workItem.id ?? f["System.Id"];
  return {
    id,
    title: f["System.Title"] || "",
    priority: f["Microsoft.VSTS.Common.Priority"] ?? "",
    state: f["System.State"] || "",
    tags: f["System.Tags"] || "",
    assignedTo: resolveAssignedTo(f["System.AssignedTo"]),
    areaPath: f["System.AreaPath"] || "",
    automationStatus: f["Microsoft.VSTS.TCM.AutomationStatus"] || "",
    url: `https://dev.azure.com/${organization}/${project}/_workitems/edit/${id}`
  };
}

/**
 * Escapes a single CSV field per RFC 4180.
 * @param {*} value
 * @returns {string}
 */
export function escapeCsvField(value) {
  const str = value === null || value === undefined ? "" : String(value);
  if (/[",\n\r]/.test(str)) {
    return `"${str.replace(/"/g, '""')}"`;
  }
  return str;
}

/**
 * Converts an array of export rows into a CSV string.
 * @param {object[]} rows
 * @returns {string}
 */
export function rowsToCsv(rows) {
  const headers = [
    "id", "title", "priority", "state", "tags", "assignedTo", "areaPath",
    "automationStatus", "url"
  ];

  const lines = [headers.join(",")];

  for (const row of rows) {
    const line = headers.map((h) => escapeCsvField(row[h])).join(",");
    lines.push(line);
  }

  return lines.join("\r\n");
}

/**
 * Maps an HTTP status code (and optional context) to a friendly message.
 * @param {number} status
 * @returns {string}
 */
export function friendlyHttpError(status) {
  switch (status) {
    case 401:
      return "Unauthorized: your Personal Access Token is invalid or has expired.";
    case 403:
      return "Forbidden: your PAT does not have permission to access this resource.";
    case 404:
      return "Not found: the Test Plan, Suite, or Project could not be located.";
    case 429:
      return "Rate limited by Azure DevOps. Please wait a moment and try again.";
    case 500:
      return "Azure DevOps server error. Please try again later.";
    default:
      return `Request failed with status ${status}.`;
  }
}

/**
 * Performs a fetch with a timeout, returning a friendly error on failure.
 * @param {string} url
 * @param {object} options
 * @param {number} timeoutMs
 * @returns {Promise<Response>}
 */
export async function fetchWithTimeout(url, options = {}, timeoutMs = 30000) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const response = await fetch(url, { ...options, signal: controller.signal });
    return response;
  } catch (err) {
    if (err.name === "AbortError") {
      throw new Error("Request timed out. Please check your connection and try again.");
    }
    throw new Error("Network error: unable to reach Azure DevOps. Check your internet connection.");
  } finally {
    clearTimeout(timer);
  }
}

/**
 * Generates a safe filename for the export download.
 * @param {string} project
 * @param {string} planId
 * @param {string} suiteId
 * @param {"json"|"csv"} ext
 * @returns {string}
 */
export function buildExportFilename(project, planId, suiteId, ext) {
  const safeProject = String(project).replace(/[^a-z0-9_-]/gi, "_");
  const ts = new Date().toISOString().replace(/[:.]/g, "-");
  return `ADO_TestCases_${safeProject}_Plan${planId}_Suite${suiteId}_${ts}.${ext}`;
}
