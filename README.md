# Azure DevOps Test Case Exporter

A Manifest V3 Chrome Extension that exports Azure DevOps **Test Plan** test
cases (and their key fields) to **JSON** or **CSV**, directly from the Test
Suite page — no server, no external libraries, no build step.

## Features

- Auto-detects Organization, Project, Plan ID, and Suite ID from the current
  `dev.azure.com` Test Plan URL.
- Secure local storage of your Personal Access Token (PAT) via
  `chrome.storage.local` — only stored if you explicitly check **Remember PAT**.
- Automatic batching of work item requests (Azure DevOps allows a maximum of
  200 IDs per `workitemsbatch` call). Handles suites with thousands of test
  cases without exceeding that limit.
- Exports: `id, title, priority, state, tags, assignedTo, areaPath,
  iterationPath, automationStatus, automatedTestName, automatedTestStorage,
  automatedTestType, createdDate, changedDate, url`.
- Live progress bar with percentage, current batch, processed/remaining counts.
- Friendly error handling for 401 / 403 / 404 / 429 / 500, network failures,
  timeouts, invalid PAT, empty suite, and missing plan/suite IDs.

## Installation

1. Download or clone this repository folder, `AzureDevOpsExporter/`.
2. Add icon files (`icons/16.png`, `icons/48.png`, `icons/128.png`) if not
   already present — any square PNGs at those sizes will work.
3. Open Chrome and navigate to `chrome://extensions`.
4. Enable **Developer mode** (top-right toggle).
5. Click **Load unpacked** and select the `AzureDevOpsExporter/` folder.
6. The extension icon will appear in your toolbar.

## How to obtain a Personal Access Token (PAT)

1. Sign in to your Azure DevOps organization at `https://dev.azure.com/{your-org}`.
2. Click your profile icon (top-right) → **Personal access tokens**.
3. Click **+ New Token**.
4. Give it a name (e.g. `Test Case Exporter`) and set an expiration.
5. Under **Scopes**, choose **Custom defined** and enable:
   - **Test Management** → `Read`
   - **Work Items** → `Read`
6. Click **Create**, then copy the generated token immediately (it is shown
   only once).

### Required PAT scopes summary

| Scope             | Permission |
|--------------------|-----------|
| Test Management    | Read      |
| Work Items         | Read      |

## How to use

1. Navigate to an Azure DevOps Test Plan suite, e.g.:
   `https://dev.azure.com/{org}/{project}/_testPlans/execute?planId=12&suiteId=34`
2. Click the extension icon. The popup will automatically detect the
   Organization, Project, Plan ID, and Suite ID.
3. Paste your PAT into the **Personal Access Token** field.
4. (Optional) Check **Remember PAT** to persist it locally for future use.
5. Click **Save**.
6. Click **Export JSON** or **Export CSV**.
7. Watch the progress bar as test cases are fetched in batches of up to 200.
8. When complete, Chrome's Save dialog will appear — choose where to save
   the generated file.

## Troubleshooting

| Symptom | Likely cause | Fix |
|---|---|---|
| "Please open an Azure DevOps Test Suite." | You're not on a `_testPlans` URL with `planId` and `suiteId` query params | Open a specific suite inside a Test Plan (Execute or Define view) |
| "Unauthorized: your Personal Access Token is invalid or has expired." | PAT is wrong, expired, or missing required scopes | Generate a new PAT with **Work Items: Read** and **Test Management: Read** |
| "Forbidden" | PAT lacks permission to the project/org | Verify the PAT's organization access and scopes |
| "Empty suite: no test cases were found in this Test Suite." | The selected suite has zero test cases | Choose a different suite, or add test cases to this one |
| "Rate limited by Azure DevOps" (429) | Too many requests in a short window | Wait a minute and retry; the extension already batches requests to minimize this |
| "Request timed out." | Slow network or Azure DevOps outage | Check your connection and retry |
| "Network error: unable to reach Azure DevOps." | No internet connection or DNS/proxy issue | Verify connectivity and retry |
| Export button stays disabled | Missing context or PAT | Confirm you're on a valid Test Suite page and have saved a PAT |

## Permissions used (and why)

- `storage` — to optionally persist your PAT locally (`chrome.storage.local`).
- `downloads` — to save the generated JSON/CSV file.
- `activeTab` / `scripting` — to read the active tab's URL for context
  detection (no broad host access beyond `dev.azure.com`).
- `host_permissions: https://dev.azure.com/*` — required to call the Azure
  DevOps REST API and inject the content script that detects page context.

## Notes on performance

- Designed to handle **5,000+ test cases** by streaming batches of 200 work
  items at a time rather than loading everything in one request.
- Uses `async/await` throughout with reusable helper functions in
  `utils.js`.
- The export runs in the background service worker, so it continues even if
  you close the popup mid-export; the download still completes.

## Project structure

```
AzureDevOpsExporter/
│
├── manifest.json      # MV3 manifest
├── popup.html          # Popup UI markup
├── popup.css            # Popup styling
├── popup.js              # Popup logic (context detection, PAT, progress UI)
├── content.js            # Detects org/project/planId/suiteId from the page
├── background.js         # Service worker: batched fetch + export + download
├── utils.js               # Shared pure helper functions
├── icons/
│   ├── 16.png
│   ├── 48.png
│   └── 128.png
└── README.md
```
