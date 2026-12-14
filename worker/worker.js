// Cloudflare Email Worker: receives the Netflix email forwarded by a Gmail filter
// and passes the raw message to the AWS Lambda Function URL.
//
// Variables (Worker → Settings → Variables and Secrets):
//   LAMBDA_URL      Lambda Function URL
//   SECRET          shared secret, same value as the Lambda's SECRET (type: Secret)
//   ALLOWED_SENDER  your Gmail username (the part before @gmail.com)

export default {
  async email(message, env, ctx) {
    // Gmail forwards with an envelope sender like "you+caf_=...@gmail.com":
    // accept only your own Gmail account, reject everything else.
    const from = message.from.toLowerCase();
    const user = (env.ALLOWED_SENDER || '').toLowerCase();
    const fromYourGmail =
      user !== '' && from.endsWith('@gmail.com') && (from.startsWith(`${user}@`) || from.startsWith(`${user}+`));

    if (!fromYourGmail) {
      console.log('Rejected sender', from);
      message.setReject('Not allowed');
      return;
    }

    const raw = await new Response(message.raw).text();

    const res = await fetch(env.LAMBDA_URL, {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'x-secret': env.SECRET },
      body: JSON.stringify({
        from: message.headers.get('from'), // original sender (Netflix)
        subject: message.headers.get('subject'),
        date: message.headers.get('date'),
        raw, // full MIME email; the Lambda parses and verifies it
      }),
    });

    console.log('Lambda responded', res.status, (await res.text()).slice(0, 300));
  },
};
