import { simpleParser } from 'mailparser';

// The confirm link in the real email:
//   https://www.netflix.com/account/update-primary-location?nftoken=...&lkid=UPDATE_HOUSEHOLD_REQUESTED_OTP_CTA
const CONFIRM_PATH = '/account/update-primary-location';
const CONFIRM_LKID = /UPDATE_HOUSEHOLD/i;
// Fallback: button text in English / Portuguese / Spanish
const LINK_TEXT = /(yes,?\s*(this|it)\s*(was|is)\s*me|sim,?\s*fui\s*eu|s[ií],?\s*fui\s*yo|update\s+(netflix\s+)?household|atualizar\s+resid)/i;
// Never pick links like "No, it wasn't me", "alterar a senha", "Central de Ajuda"
export const NEGATIVE =
  /\b(no|not|wasn'?t|cancel(ar)?|help|ajuda|unsubscribe|privacy|privacidade|terms|termos|senha|password|desconectar)\b|\bn[aã]o(?![a-z])/i;

/** Parse the raw MIME email (as sent by the Cloudflare Worker). */
export async function parseEmail(raw) {
  const mail = await simpleParser(raw);
  // The topmost Authentication-Results header is the one Cloudflare added on arrival
  const authLine = mail.headerLines.find((h) => h.key === 'authentication-results')?.line ?? '';
  return {
    from: mail.from?.value?.[0]?.address?.toLowerCase() ?? '',
    subject: mail.subject ?? '',
    html: mail.html || '',
    text: mail.text || '',
    authResults: authLine.replace(/^authentication-results:\s*/i, '').replace(/\s+/g, ' ').trim(),
  };
}

export function isFromNetflix(address) {
  const domain = address.split('@')[1] ?? '';
  return domain === 'netflix.com' || domain.endsWith('.netflix.com');
}

/**
 * True only if Cloudflare's own check says DMARC passed for a netflix.com sender.
 * A forged "From: Netflix" email fails this, because it can't carry Netflix's DKIM signature.
 */
export function passesNetflixDmarc(authResults) {
  if (!/^mx\.cloudflare\.net\b/i.test(authResults)) return false;
  return /\bdmarc=pass\b[^;]*\bheader\.from=([\w-]+\.)*netflix\.com\b/i.test(authResults);
}

/** Only https links on netflix.com (or a subdomain) are ever opened. */
export function isNetflixUrl(url) {
  try {
    const u = new URL(url);
    return u.protocol === 'https:' && (u.hostname === 'netflix.com' || u.hostname.endsWith('.netflix.com'));
  } catch {
    return false;
  }
}

/** All <a href> links in the HTML body, with their visible text. */
export function extractLinks(html) {
  const links = [];
  const re = /<a\b[^>]*?\bhref\s*=\s*(["'])(.*?)\1[^>]*>([\s\S]*?)<\/a>/gi;
  for (const m of html.matchAll(re)) {
    const href = decodeEntities(m[2].trim());
    const text = decodeEntities(m[3].replace(/<[^>]*>/g, ' ')).replace(/\s+/g, ' ').trim();
    links.push({ href, text });
  }
  return links;
}

/** Pick the household-confirmation link, or null if none is found. */
export function findConfirmLink(links) {
  const netflixLinks = links.filter((l) => isNetflixUrl(l.href));

  // 1. Exact match on Netflix's own link: path + tracking id
  const exact = netflixLinks.find((l) => {
    const u = new URL(l.href);
    return u.pathname === CONFIRM_PATH && CONFIRM_LKID.test(u.searchParams.get('lkid') ?? '');
  });
  if (exact) return exact;

  // 2. Same path without the tracking id, or 3. by button text
  return (
    netflixLinks.find((l) => new URL(l.href).pathname === CONFIRM_PATH && !NEGATIVE.test(l.text)) ??
    netflixLinks.find((l) => LINK_TEXT.test(l.text) && !NEGATIVE.test(l.text)) ??
    null
  );
}

function decodeEntities(s) {
  return s
    .replace(/&#x([0-9a-f]+);/gi, (_, h) => String.fromCodePoint(parseInt(h, 16)))
    .replace(/&#(\d+);/g, (_, n) => String.fromCodePoint(Number(n)))
    .replace(/&quot;/g, '"')
    .replace(/&(apos|#39);/g, "'")
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&nbsp;/g, ' ')
    .replace(/&amp;/g, '&'); // last, so "&amp;lt;" doesn't get decoded twice
}
