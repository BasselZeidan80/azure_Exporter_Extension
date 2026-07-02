/**
 * content.js
 * Runs on https://dev.azure.com/* pages.
 * Responsible for detecting Organization / Project / Plan / Suite from the
 * current Test Plan URL and reporting it back to the popup on request.
 */

(function () {
  /**
   * Parses the current page URL for Azure DevOps Test Plan context.
   * Expected URL shapes:
   *   https://dev.azure.com/{org}/{project}/_testPlans/execute?planId=1&suiteId=2
   *   https://dev.azure.com/{org}/{project}/_testPlans/define?planId=1&suiteId=2
   * @returns {{organization:string, project:string, planId:string, suiteId:string} | null}
   */
  function detectContext() {
    try {
      const url = new URL(window.location.href);
      const segments = url.pathname.split("/").filter(Boolean);

      // Expect at least: {org}/{project}/_testPlans/...
      if (segments.length < 3) return null;

      const organization = decodeURIComponent(segments[0]);
      const project = decodeURIComponent(segments[1]);
      const section = segments[2];

      if (section !== "_testPlans") return null;

      const planId = url.searchParams.get("planId");
      const suiteId = url.searchParams.get("suiteId");

      if (!organization || !project || !planId || !suiteId) return null;

      return { organization, project, planId, suiteId };
    } catch (e) {
      return null;
    }
  }

  chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
    if (message && message.type === "GET_CONTEXT") {
      const context = detectContext();
      sendResponse({ context });
    }
    // Return true is not needed here since sendResponse is called synchronously.
    return false;
  });
})();
