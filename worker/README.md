# Cloudflare Email Worker

Receives the Netflix email (forwarded by a Gmail filter) on an address of your domain and sends it to the Lambda.

```
Gmail filter ──forward──► trigger-xxxx@yourdomain.com ──► Email Routing ──► this Worker ──POST──► Lambda Function URL
```

## Setup

1. **Domain on Cloudflare**, then **Email → Email Routing** enabled (Cloudflare adds the MX/SPF records).
2. **Worker**: Workers & Pages → **Create** → **Create Worker** → paste [`worker.js`](worker.js) → **Deploy**.
3. **Variables** (Worker → Settings → Variables and Secrets):

   | Name | Value |
   |---|---|
   | `LAMBDA_URL` | your Lambda Function URL |
   | `SECRET` | same value as the Lambda's `SECRET` (type **Secret**) |
   | `ALLOWED_SENDER` | your Gmail username, the part before `@gmail.com` |

4. **Routing rule**: Email Routing → Routing rules → **Custom address**, something hard to guess (e.g. `trigger-x7k2@yourdomain.com`) → action **Send to a Worker** → this Worker.
5. **Gmail**: Settings → Forwarding → add the address above (confirm it), then create a **filter** for the Netflix household emails → **Forward it to** that address.

   To receive Gmail's confirmation email, point the routing rule temporarily to **Send to an email** (your Gmail), confirm, then switch it back to the Worker.

## Checks

- **Worker**: only accepts mail whose envelope sender is your own Gmail (`you@gmail.com` or `you+caf_=…@gmail.com`).
- **Lambda**: checks the shared `SECRET`, that the email is from `netflix.com`, and that Cloudflare's DMARC result passed.

## Logs

Workers & Pages → the Worker → **Logs**: `Lambda responded 200 …` means the email reached the Lambda.
