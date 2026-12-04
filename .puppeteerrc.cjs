// .puppeteerrc.cjs
//
// Puppeteer downloads Chrome when it installs. By default that goes to ~/.cache/puppeteer,
// which on App Engine is the build machine's home folder: it is never shipped with the app,
// so headless Chrome can't start at runtime (issue-analysis landing-page checks then fall
// back to page markup only). Keeping the cache inside the repo makes the build ship Chrome.
// `.cache` is git-ignored, and not excluded by .gcloudignore.
const { join } = require('path');

module.exports = {
  cacheDirectory: join(__dirname, '.cache', 'puppeteer'),
  // landing-pages.ts launches with headless: true, which uses full Chrome; the separate
  // headless-shell build is never used, so don't ship it (it roughly doubles the size).
  'chrome-headless-shell': { skipDownload: true },
};
