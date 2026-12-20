# NDUVEX AI proxy

A small Cloudflare Worker that keeps the DeepSeek API key off every device. The key
is stored as an encrypted Cloudflare secret; neither the app nor this repository
ever contains it.

## Deploy once (about 10 minutes)

You need a free Cloudflare account and Node.js on a computer.

```sh
cd proxy/ai
npx wrangler login                       # opens the browser to sign in to Cloudflare
npx wrangler kv namespace create LIMITS  # copy the id it prints into wrangler.toml
npx wrangler secret put DEEPSEEK_API_KEY # paste the key when asked; it is encrypted
npx wrangler deploy                      # prints the address, e.g. https://nduvex-ai.<name>.workers.dev
```

The app uses https://nduvex-ai.joysilas389.workers.dev by default (set in `.github/workflows/pages.yml`). To use another address, in GitHub: **Settings › Secrets and variables › Actions › Variables › New repository
variable**, name `AI_PROXY_URL`, value the address printed by `wrangler deploy`. Run the
"Deploy web app to GitHub Pages" workflow again (or merge any change) and the app uses
the proxy. The address is not secret; the key is.

## Limits

Set in `wrangler.toml` and applied before any request reaches DeepSeek:

- `DAILY_REQUESTS`: requests for everyone per day (default 300).
- `PER_IP_HOURLY`: requests per network address per hour (default 30).
- Each request: at most 60,000 characters in and 4,000 tokens out; only `deepseek-flash`
  and `deepseek-v4-pro`.

Set a spending limit in the DeepSeek console as well; it is the final backstop.

## Changing or revoking the key

Run `npx wrangler secret put DEEPSEEK_API_KEY` again with the new key, or delete the key in
the DeepSeek console to stop all use at once.
