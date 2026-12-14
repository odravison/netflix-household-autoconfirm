# Netflix Household auto-confirm (AWS Lambda)

Gmail filter → [Cloudflare Email Worker](worker/) → **this Lambda** → opens the "Sim, fui eu" link in headless Chromium → clicks **Confirmar atualização** → checks for "Você atualizou sua residência Netflix".

No S3 needed: the libraries go in a small Lambda Layer (`layer.zip`, ~8 MB), and Chrome itself is downloaded into `/tmp` on cold starts from the official [@sparticuz/chromium](https://github.com/Sparticuz/chromium/releases) release.

## Files

| File | What it does |
|---|---|
| `index.mjs` | Lambda handler: checks the secret, parses the email, checks sender + DMARC, finds the link, calls the browser |
| `extract.mjs` | Parses the MIME email and picks the confirmation link (only `https://*.netflix.com` links) |
| `browser.mjs` | Downloads/starts Chromium, opens the link, clicks `data-uia="update-household-confirm-cta"`, waits for the success heading |
| `test/extract.test.mjs` | Local tests for everything except the browser (`npm test`) |
| `worker/` | Cloudflare Email Worker that forwards the email to the Lambda, with its own [setup guide](worker/README.md) |

## Deploy (console only)

1. **Layer**: Lambda → **Layers** → **Create layer** → name `netflix-deps` → **Upload a .zip file** → `layer.zip` → architecture **x86_64**, runtime **Node.js 26.x** → **Create**.
2. **Attach it**: your function → **Code** tab → **Layers** → **Add a layer** → **Custom layers** → `netflix-deps` → **Add**.
3. **Code**: in the console editor, create/replace `index.mjs`, `extract.mjs`, `browser.mjs` with the files here → **Deploy**.
4. **Runtime settings**: **Node.js 26.x**, **x86_64**, handler **`index.handler`**.
5. **General configuration**: memory **2048 MB**, timeout **90 s**.
6. **Environment variables**: `SECRET` (same as the Worker), `DRY_RUN` = `true` for the first test.

## First run (dry run)

With `DRY_RUN=true` the Lambda opens the page but does **not** click. Trigger a real Netflix household email, then in **CloudWatch Logs** check:

- `Confirmation link found`: the right link was picked
- `Result` → `wouldClick: 'Confirmar atualização'`, `found: 'data-uia'`

If everything looks right, set `DRY_RUN=false`. Real runs log `success: true` when the success screen appears.

## Troubleshooting

| Log | Meaning / fix |
|---|---|
| `Cannot find package '…'` | Layer not attached, or attached to a different runtime/architecture |
| `Unexpected status code` (on start) | Chrome download failed; check `CHROMIUM_PACK_URL` (version must match `@sparticuz/chromium-min` in the layer) |
| `No space left on device` | Configuration → General → raise **Ephemeral storage** to 1024 MB |
| `Ignored: sender is not netflix.com` | Email wasn't from Netflix (or the From header changed) |
| `Ignored: DMARC check failed` | Cloudflare's top `Authentication-Results` header didn't show `dmarc=pass` for netflix.com: likely a forged email |
| `No confirmation link found` | The log lists the Netflix links found; adjust `extract.mjs` |
| `no confirm button found` | Check `pageText` in the log; Netflix may have changed the page |
| `success: false` after clicking | Netflix showed an error instead of the success screen; check `pageText` |
| Timeout / out of memory | Raise memory to 3008 MB or timeout to 2 min |

## Rebuilding the layer

```bash
npm install && npm test
mkdir -p build/layer/nodejs && cp package.json package-lock.json build/layer/nodejs/
(cd build/layer/nodejs && npm ci --omit=dev && rm package.json package-lock.json)
(cd build/layer && zip -qr ../../layer.zip nodejs) && rm -rf build
```

## Cost

- Lambda: about 2 GB × ~20 s ≈ 40 GB-s per run. The always-free 400,000 GB-s per month covers ~10,000 runs.
- Downloading Chrome into Lambda: incoming data to AWS is free.
- No S3.
