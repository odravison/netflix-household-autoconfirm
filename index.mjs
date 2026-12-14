import { parseEmail, extractLinks, findConfirmLink, isFromNetflix, isNetflixUrl, passesNetflixDmarc } from './extract.mjs';
import { openAndConfirm } from './browser.mjs';

export const handler = async (event) => {
  // 1. Only accept calls from your Cloudflare Worker
  if (event.headers?.['x-secret'] !== process.env.SECRET) {
    return reply(403, 'forbidden');
  }

  const body = event.isBase64Encoded ? Buffer.from(event.body, 'base64').toString('utf8') : event.body;
  const payload = JSON.parse(body || '{}');
  if (!payload.raw) return reply(400, 'missing raw email');

  // 2. Parse the email and make sure it comes from Netflix
  const mail = await parseEmail(payload.raw);
  console.log('Email received', { from: mail.from, subject: mail.subject });

  if (!isFromNetflix(mail.from)) {
    console.log('Ignored: sender is not netflix.com');
    return reply(200, 'ignored: not from netflix');
  }
  if (!passesNetflixDmarc(mail.authResults)) {
    console.log('Ignored: DMARC check failed (possible forged email)', { authResults: mail.authResults.slice(0, 300) });
    return reply(200, 'ignored: dmarc failed');
  }

  // 3. Find the confirmation link
  const links = extractLinks(mail.html);
  const link = findConfirmLink(links);

  if (!link) {
    console.log('No confirmation link found. Netflix links in the email:',
      links.filter((l) => isNetflixUrl(l.href)).map((l) => ({ text: l.text, path: new URL(l.href).pathname })));
    return reply(200, 'no confirmation link');
  }

  // 4. Open it and click the confirm button (DRY_RUN is on unless set to "false")
  const dryRun = process.env.DRY_RUN !== 'false';
  console.log('Confirmation link found', { text: link.text, path: new URL(link.href).pathname, dryRun });

  const result = await openAndConfirm(link.href, { dryRun });
  console.log('Result', result);

  return reply(200, JSON.stringify(result));
};

function reply(statusCode, body) {
  return { statusCode, body };
}
