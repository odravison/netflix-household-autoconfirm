// Local test of the parts that don't need Chromium: run with `npm test`
import assert from 'node:assert/strict';
import { parseEmail, extractLinks, findConfirmLink, isFromNetflix, passesNetflixDmarc } from '../extract.mjs';
import { handler } from '../index.mjs';

// A made-up email in the same shape as a forwarded Netflix message (quoted-printable HTML)
const sample = [
  'From: Netflix <info@account.netflix.com>',
  'To: me@gmail.com',
  'Subject: How to update your Netflix Household',
  'MIME-Version: 1.0',
  'Content-Type: text/html; charset="UTF-8"',
  'Content-Transfer-Encoding: quoted-printable',
  '',
  '<html><body>',
  '<a href=3D"https://www.netflix.com/help">Help Center</a>',
  '<a href=3D"https://evil.example.com/household?x=3D1">Yes, This Was Me</a>',
  '<a href=3D"https://www.netflix.com/account/no-it-wasnt-me?t=3Dabc">No, it wasn&#39;t me</a>',
  '<a href=3D"https://www.netflix.com/account/update-primary-location?nftoken=3D=',
  'ABC123&amp;g=3Dxyz" style=3D"color:#fff"><span>Yes, This</span> <b>Was Me</b></a>',
  '</body></html>',
].join('\r\n');

const mail = await parseEmail(sample);
assert.equal(mail.from, 'info@account.netflix.com');
assert.ok(isFromNetflix(mail.from));
assert.ok(!isFromNetflix('netflix.com@evil.com'));
assert.ok(!isFromNetflix('info@notnetflix.com'));

const links = extractLinks(mail.html);
assert.equal(links.length, 4);

const link = findConfirmLink(links);
assert.ok(link, 'should find a link');
assert.equal(link.text, 'Yes, This Was Me');
assert.equal(link.href, 'https://www.netflix.com/account/update-primary-location?nftoken=ABC123&g=xyz');

// No Netflix confirm link at all → null
assert.equal(findConfirmLink(extractLinks('<a href="https://www.netflix.com/help">Help</a>')), null);

// ---- Real-world structure (pt-BR email, as forwarded Gmail → Cloudflare) ----
const { readFile } = await import('node:fs/promises');
const real = await readFile(new URL('./fixtures/netflix-ptbr.eml', import.meta.url), 'utf8');
const realMail = await parseEmail(real);

assert.equal(realMail.from, 'info@account.netflix.com');
assert.match(realMail.subject, /residência Netflix/);
assert.ok(passesNetflixDmarc(realMail.authResults), 'Cloudflare DMARC result should pass');

const realLinks = extractLinks(realMail.html);
const realLink = findConfirmLink(realLinks);
assert.ok(realLink, 'should find the "Sim, fui eu" link');
assert.equal(realLink.text, 'Sim, fui eu');
assert.equal(
  realLink.href,
  'https://www.netflix.com/account/update-primary-location?nftoken=Bgi/xOvcFAKE+TOKEN/with+plus/AND/slash' +
    '&g=abc&lnktrk=EVO&operation=update&lkid=UPDATE_HOUSEHOLD_REQUESTED_OTP_CTA',
);

// DMARC: forged email (no Cloudflare pass on top) must fail, even with a fake "pass" lower down
assert.ok(!passesNetflixDmarc(''));
assert.ok(!passesNetflixDmarc('mx.cloudflare.net; dkim=none; dmarc=fail header.from=account.netflix.com'));
assert.ok(!passesNetflixDmarc('mx.cloudflare.net; dmarc=pass header.from=evilnetflix.com'));
assert.ok(!passesNetflixDmarc('mx.google.com; dmarc=pass header.from=netflix.com'));
const forged = real.replace(/dmarc=pass header\.from=account\.netflix\.com policy/, 'dmarc=fail header.from=account.netflix.com policy');
assert.ok(!passesNetflixDmarc((await parseEmail(forged)).authResults), 'top header decides, not the lower one');

// ---- Button on the Netflix page ----
const { pickButtonLabel } = await import('../browser.mjs');
// Exact label wins even if another matching button comes first on the page
assert.equal(pickButtonLabel(['Sim', 'Cancelar', 'Confirmar Atualização']), 'Confirmar Atualização');
assert.equal(pickButtonLabel(['  Confirmar\n  atualização ']), 'Confirmar atualização');
// Decomposed accents (ç = c + U+0327) still match
assert.equal(pickButtonLabel(['Confirmar Atualização']), 'Confirmar Atualização');
assert.equal(pickButtonLabel(['Confirm Update', 'Cancel']), 'Confirm Update');
assert.equal(pickButtonLabel(['Não fui eu', 'Cancelar', 'Central de Ajuda']), null);

// Handler: wrong secret, non-Netflix sender
process.env.SECRET = 's3cret';
assert.equal((await handler({ headers: { 'x-secret': 'nope' }, body: '{}' })).statusCode, 403);
const notNetflix = sample.replace('info@account.netflix.com', 'someone@example.com');
const r = await handler({ headers: { 'x-secret': 's3cret' }, body: JSON.stringify({ raw: notNetflix }) });
assert.equal(r.body, 'ignored: not from netflix');
const r2 = await handler({ headers: { 'x-secret': 's3cret' }, body: JSON.stringify({ raw: forged }) });
assert.equal(r2.body, 'ignored: dmarc failed');

console.log('\nAll tests passed ✔');
