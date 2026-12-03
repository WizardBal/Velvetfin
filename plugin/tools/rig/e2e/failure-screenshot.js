'use strict';

async function retainFailureScreenshot(page, failure, target) {
  if (!failure) return null;
  if (!page) return { saved: false, path: target, error: 'No browser page was available' };
  try {
    await page.screenshot(target);
    return { saved: true, path: target };
  } catch (error) {
    return { saved: false, path: target, error: String(error.stack || error) };
  }
}

module.exports = { retainFailureScreenshot };
