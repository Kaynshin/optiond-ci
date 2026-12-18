import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { chromium } from 'playwright-core';
import AxeBuilder from '@axe-core/playwright';

const VIEWPORTS = [
  { name: 'desktop', width: 1440, height: 900 },
  { name: 'mobile', width: 390, height: 844 },
];

function parseRoutes(raw) {
  const tokens = (raw || '/')
    .split(/[\s,]+/)
    .map((entry) => entry.trim())
    .filter(Boolean);
  return tokens.length > 0 ? tokens : ['/'];
}

function routeToSlug(route) {
  if (route === '/' || route === '') {
    return 'root';
  }
  return route
    .replace(/^\/+/, '')
    .replace(/[^a-zA-Z0-9_-]+/g, '-')
    .replace(/-+/g, '-')
    .replace(/^-|-$/g, '') || 'route';
}

async function fileExists(targetPath) {
  try {
    await fs.access(targetPath);
    return true;
  } catch {
    return false;
  }
}

async function findCachedChromiumExecutable() {
  const cacheRoot =
    process.env.PLAYWRIGHT_BROWSERS_PATH ||
    path.join(os.homedir(), '.cache', 'ms-playwright');

  let entries;
  try {
    entries = await fs.readdir(cacheRoot, { withFileTypes: true });
  } catch {
    return null;
  }

  const candidates = [];
  for (const entry of entries) {
    if (!entry.isDirectory()) {
      continue;
    }
    const base = path.join(cacheRoot, entry.name);
    if (entry.name.startsWith('chromium_headless_shell-')) {
      const rev = Number(entry.name.split('-').pop()) || 0;
      candidates.push({
        priority: 2,
        rev,
        paths: [
          path.join(base, 'chrome-headless-shell-linux64', 'chrome-headless-shell'),
          path.join(base, 'chrome-linux', 'headless_shell'),
        ],
      });
    } else if (entry.name.startsWith('chromium-')) {
      const rev = Number(entry.name.split('-').pop()) || 0;
      candidates.push({
        priority: 1,
        rev,
        paths: [
          path.join(base, 'chrome-linux64', 'chrome'),
          path.join(base, 'chrome-linux', 'chrome'),
        ],
      });
    }
  }

  candidates.sort((a, b) => b.priority - a.priority || b.rev - a.rev);

  for (const candidate of candidates) {
    for (const binPath of candidate.paths) {
      if (await fileExists(binPath)) {
        return binPath;
      }
    }
  }
  return null;
}

async function openBrowser() {
  const wsEndpoint = (process.env.PLAYWRIGHT_WS_ENDPOINT || '').trim();
  if (wsEndpoint) {
    return chromium.connect(wsEndpoint);
  }

  try {
    return await chromium.launch({ headless: true });
  } catch (launchError) {
    const fallbackExecutable = await findCachedChromiumExecutable();
    if (!fallbackExecutable) {
      throw launchError;
    }
    return chromium.launch({
      headless: true,
      executablePath: fallbackExecutable,
    });
  }
}

async function evaluateGeometry(page) {
  return page.evaluate(() => {
    const issues = [];
    const scrollWidth = document.documentElement.scrollWidth;
    const innerWidth = window.innerWidth;
    if (scrollWidth > innerWidth + 1) {
      issues.push({
        code: 'horizontal-overflow',
        message: `scrollWidth (${scrollWidth}) > innerWidth (${innerWidth})`,
      });
    }

    const headers = Array.from(document.querySelectorAll('header'));
    headers.forEach((header, headerIndex) => {
      const headerStyle = window.getComputedStyle(header);
      if (
        headerStyle.display === 'none' ||
        headerStyle.visibility === 'hidden' ||
        Number.parseFloat(headerStyle.opacity) === 0
      ) {
        return;
      }

      const headerRect = header.getBoundingClientRect();
      if (headerRect.height < 32) {
        issues.push({
          code: 'header-too-small',
          message: `header[${headerIndex}] height (${headerRect.height.toFixed(1)}px) < 32px`,
        });
      }

      const headings = Array.from(header.querySelectorAll('h1'));
      headings.forEach((heading, headingIndex) => {
        const headingStyle = window.getComputedStyle(heading);
        if (
          headingStyle.display === 'none' ||
          headingStyle.visibility === 'hidden' ||
          Number.parseFloat(headingStyle.opacity) === 0
        ) {
          return;
        }

        const headingRect = heading.getBoundingClientRect();
        if (headingRect.height <= 0 || headingRect.width <= 0) {
          issues.push({
            code: 'h1-collapsed',
            message: `header[${headerIndex}] h1[${headingIndex}] has zero dimensions`,
          });
          return;
        }

        if (
          headingRect.top < headerRect.top - 1 ||
          headingRect.bottom > headerRect.bottom + 1
        ) {
          issues.push({
            code: 'h1-outside-header-bounds',
            message: `header[${headerIndex}] h1[${headingIndex}] vertical bounds [${headingRect.top.toFixed(1)}, ${headingRect.bottom.toFixed(1)}] outside header [${headerRect.top.toFixed(1)}, ${headerRect.bottom.toFixed(1)}]`,
          });
        }

        if (heading.scrollHeight > heading.clientHeight + 4) {
          issues.push({
            code: 'h1-truncated',
            message: `header[${headerIndex}] h1[${headingIndex}] scrollHeight (${heading.scrollHeight}) > clientHeight (${heading.clientHeight})`,
          });
        }

        const centerX = headingRect.left + headingRect.width / 2;
        const centerY = headingRect.top + headingRect.height / 2;
        const stack = document.elementsFromPoint(centerX, centerY);
        const topElement = stack[0] || null;
        if (!topElement || (topElement !== heading && !heading.contains(topElement))) {
          const blocker = topElement ? topElement.tagName.toLowerCase() : 'none';
          issues.push({
            code: 'h1-occluded',
            message: `header[${headerIndex}] h1[${headingIndex}] occluded at center by <${blocker}>`,
          });
        }
      });
    });

    return {
      scrollWidth,
      innerWidth,
      issues,
    };
  });
}

function isUntrustworthyHttpBase(baseUrl) {
  const parsed = new URL(baseUrl);
  if (parsed.protocol !== 'http:') {
    return false;
  }
  return !['localhost', '127.0.0.1', '[::1]'].includes(parsed.hostname);
}

function isIgnoredCoopConsoleError(text, untrustworthyHttp) {
  return (
    untrustworthyHttp &&
    text.includes('Cross-Origin-Opener-Policy header has been ignored') &&
    text.includes('untrustworthy')
  );
}

async function auditRouteViewport(browser, baseUrl, route, viewport, artifactsDir) {
  const context = await browser.newContext({
    viewport: { width: viewport.width, height: viewport.height },
  });
  const page = await context.newPage();
  const consoleErrors = [];
  const pageErrors = [];
  const failedResponses = [];
  const untrustworthyHttp = isUntrustworthyHttpBase(baseUrl);

  page.on('console', (message) => {
    if (message.type() === 'error') {
      const text = message.text();
      if (!isIgnoredCoopConsoleError(text, untrustworthyHttp)) {
        consoleErrors.push(text);
      }
    }
  });
  page.on('pageerror', (error) => {
    pageErrors.push(error.message);
  });
  page.on('response', (response) => {
    if (response.status() >= 400) {
      failedResponses.push({
        url: response.url(),
        status: response.status(),
      });
    }
  });

  const targetUrl = new URL(route, baseUrl).toString();
  const slug = routeToSlug(route);
  const screenshotName = `${viewport.name}-${slug}.png`;
  const screenshotPath = path.join(artifactsDir, screenshotName);
  const failures = [];
  let mainStatus = null;
  let geometry = null;
  let criticalA11yViolations = [];

  try {
    const response = await page.goto(targetUrl, {
      waitUntil: 'networkidle',
      timeout: 30000,
    });
    mainStatus = response ? response.status() : null;
    if (mainStatus === null || mainStatus >= 400) {
      failures.push({
        type: 'http-status',
        message: `Main response status ${mainStatus}`,
      });
    }

    if (failedResponses.length > 0) {
      for (const item of failedResponses) {
        failures.push({
          type: 'network-status',
          message: `${item.status} ${item.url}`,
        });
      }
    }

    geometry = await evaluateGeometry(page);
    for (const issue of geometry.issues) {
      failures.push({
        type: 'geometry',
        code: issue.code,
        message: issue.message,
      });
    }

    const axeResults = await new AxeBuilder({ page }).analyze();
    criticalA11yViolations = axeResults.violations
      .filter((violation) => violation.impact === 'critical')
      .map((violation) => ({
        id: violation.id,
        help: violation.help,
        nodes: violation.nodes.length,
      }));

    for (const violation of criticalA11yViolations) {
      failures.push({
        type: 'a11y-critical',
        code: violation.id,
        message: `${violation.id}: ${violation.help} (${violation.nodes} nodes)`,
      });
    }

    for (const text of consoleErrors) {
      failures.push({
        type: 'console-error',
        message: text,
      });
    }

    for (const text of pageErrors) {
      failures.push({
        type: 'page-error',
        message: text,
      });
    }

    await page.screenshot({ path: screenshotPath, fullPage: true });
  } catch (error) {
    failures.push({
      type: 'runtime-error',
      message: error instanceof Error ? error.message : String(error),
    });
  } finally {
    await context.close();
  }

  return {
    route,
    url: targetUrl,
    viewport: viewport.name,
    status: mainStatus,
    screenshot: screenshotName,
    passed: failures.length === 0,
    failures,
  };
}

async function run() {
  const baseUrl = (process.env.UI_BASE_URL || 'http://127.0.0.1:3000').trim();
  const routes = parseRoutes(process.env.UI_ROUTES || '/');
  const artifactsDir = path.resolve(
    process.env.UI_ARTIFACTS_DIR || 'ui-guard-artifacts'
  );

  await fs.mkdir(artifactsDir, { recursive: true });

  const browser = await openBrowser();
  const checks = [];

  try {
    for (const route of routes) {
      for (const viewport of VIEWPORTS) {
        const result = await auditRouteViewport(
          browser,
          baseUrl,
          route,
          viewport,
          artifactsDir
        );
        checks.push(result);
        const badge = result.passed ? 'PASS' : 'FAIL';
        console.log(`[${badge}] ${viewport.name} ${route}`);
        for (const failure of result.failures) {
          console.error(`  - [${failure.type}] ${failure.message}`);
        }
      }
    }
  } finally {
    await browser.close();
  }

  const passed = checks.every((check) => check.passed);
  const report = {
    baseUrl,
    routes,
    passed,
    totalChecks: checks.length,
    failedChecks: checks.filter((check) => !check.passed).length,
    checks,
  };

  const reportPath = path.join(artifactsDir, 'report.json');
  await fs.writeFile(reportPath, `${JSON.stringify(report, null, 2)}\n`, 'utf8');

  if (!passed) {
    process.exitCode = 1;
  }
}

run().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
