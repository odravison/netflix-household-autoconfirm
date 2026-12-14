import { NEGATIVE } from './extract.mjs';

// IDs Netflix puts on the page (seen on the real page, Dec 2026)
const CONFIRM_SELECTOR = '[data-uia="update-household-confirm-cta"]'; // "Confirmar atualização"
const SUCCESS_SELECTOR = '[data-uia="update-household-success-heading"]'; // "Você atualizou sua residência Netflix"

// Fallback by label, if Netflix renames the IDs
const EXACT_BUTTON = /^confirmar\s+atualiza[cç][aã]o$/i;
const CONFIRM_BUTTON =
  /^(confirm(ar)?\b|yes\b|sim\b|update\s+(netflix\s+)?household|atualizar\s+(a\s+)?resid)/i;

// Chrome is not bundled: on a cold start it's downloaded (~75 MB) from the official
// @sparticuz/chromium GitHub release into /tmp, then reused while the Lambda stays warm.
// The version must match the @sparticuz/chromium-min version in the layer.
const CHROMIUM_PACK_URL =
  process.env.CHROMIUM_PACK_URL ??
  'https://github.com/Sparticuz/chromium/releases/download/v158.0.1/chromium-v158.0.1-pack.x64.tar';

const BUTTON_WAIT_MS = 10_000; // wait for the confirm button after the page loads
const SUCCESS_WAIT_MS = 15_000; // wait for the success screen after clicking

/** From the visible button labels, pick the one to click: exact label first, then the fallback. */
export function pickButtonLabel(labels) {
  const clean = labels.map((l) => l.normalize('NFC').replace(/\s+/g, ' ').trim()).filter(Boolean);
  return (
    clean.find((l) => EXACT_BUTTON.test(l)) ??
    clean.find((l) => CONFIRM_BUTTON.test(l) && !NEGATIVE.test(l)) ??
    null
  );
}

/**
 * Open the link in headless Chromium and click "Confirmar atualização".
 * With dryRun = true it only reports what it would click.
 */
export async function openAndConfirm(url, { dryRun }) {
  // Imported lazily so the rest of the code can be tested without Chromium
  const { default: chromium } = await import('@sparticuz/chromium-min');
  const { default: puppeteer } = await import('puppeteer-core');

  const browser = await puppeteer.launch({
    args: await puppeteer.defaultArgs({ args: chromium.args, headless: 'shell' }),
    executablePath: await chromium.executablePath(CHROMIUM_PACK_URL),
    headless: 'shell',
    defaultViewport: { width: 1280, height: 900 },
  });

  try {
    const page = await browser.newPage();
    await page.goto(url, { waitUntil: 'networkidle2', timeout: 30_000 });

    const button = await waitForConfirmButton(page);
    if (!button) {
      return { clicked: false, success: false, reason: 'no confirm button found', pageText: await summary(page) };
    }
    if (dryRun) {
      return { clicked: false, success: false, reason: 'dry run', wouldClick: button.label, found: button.via, pageText: await summary(page) };
    }

    await button.handle.click();

    // Netflix swaps the page content in place (no navigation): wait for the success heading
    const success = await page
      .waitForSelector(SUCCESS_SELECTOR, { visible: true, timeout: SUCCESS_WAIT_MS })
      .then(() => true)
      .catch(() => false);

    return { clicked: true, success, button: button.label, found: button.via, pageText: await summary(page) };
  } finally {
    await browser.close();
  }
}

/** Find the confirm button: by Netflix's ID first, then by label. Retries until BUTTON_WAIT_MS. */
async function waitForConfirmButton(page) {
  const deadline = Date.now() + BUTTON_WAIT_MS;
  do {
    const byId = await page.$(CONFIRM_SELECTOR);
    if (byId && (await byId.isVisible())) {
      return { handle: byId, label: await labelOf(byId), via: 'data-uia' };
    }

    const visible = [];
    for (const handle of await page.$$('button, [role="button"], input[type="submit"], a')) {
      if (await handle.isVisible()) visible.push({ handle, label: await labelOf(handle) });
    }
    const chosen = pickButtonLabel(visible.map((v) => v.label));
    if (chosen) return { ...visible.find((v) => v.label === chosen), via: 'label' };

    await new Promise((r) => setTimeout(r, 500));
  } while (Date.now() < deadline);
  return null;
}

async function labelOf(handle) {
  const raw = await handle.evaluate((e) => e.innerText || e.value || '');
  return raw.normalize('NFC').replace(/\s+/g, ' ').trim();
}

async function summary(page) {
  const text = await page.evaluate(() => document.body?.innerText ?? '');
  return text.replace(/\s+/g, ' ').slice(0, 600);
}
