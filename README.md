# Render Ready Media Gate

Local-first preflight and delivery evidence tools for short-form video teams, agencies, and creator workflows. Inspect final MP4 container layout, audit SRT/WebVTT timing, classify caller-supplied TikTok/Instagram/YouTube upload traces, compare exact delivery manifests, and package the resulting report as a LoaF archive.

The browser studio reads MP4 box metadata with file-range reads and never uploads the video. It skips `mdat` media payloads. The MCP convenience tool accepts base64 MP4 up to 8 MiB. Caption text and traces supplied to MCP are processed by the Worker. None of the structural checks decode video/audio or establish platform acceptance or publication. Status and manifest inputs are assertions from the caller.

## Free and paid use

- The browser studio and `/v1/readiness-preview` provide a free trial. Browser checks require no account or server upload.
- `/v1/dispatch-receipt` offers a US$0.10 x402 payment for a checksum-verified LoaF report receipt on Base (`eip155:8453`). Payment is handled by the external facilitator; this service receives no uploaded video for local browser checks.
- Stripe Checkout is optional at US$0.50 and remains unavailable until `STRIPE_SECRET_KEY`, `STRIPE_WEBHOOK_SECRET`, and the `REPORTS` KV binding are configured. A signed paid webhook is required to release its report.
- Manual destinations are ETH/EVM `0x8CDcbCAC0453b1e94aFf0DDB552d409fea6b7F9F`, BTC `bc1q7x4n86m5u8lkekzlqjwqnx2fdjdzm0elgwuud5`, and Interac e-Transfer/PayPal `jeremy@jeremycarter.ca`. Manual payments require operator reconciliation and do not automatically unlock API results.

This repository does not claim that these payment methods are configured as Stripe-supported payment methods. Stripe only handles Stripe Checkout when the account secret and webhook are configured.

## Local development

Requires Node.js 20+.

```sh
npm install
npm test
npm run build
```

Set a real KV namespace id in `wrangler.toml` before `wrangler deploy`. Set Stripe values with `wrangler secret put`; never commit secrets. A deployed service requires a Cloudflare Workers account with the needed API rights.

## MCP

Streamable HTTP endpoint: `POST /mcp`. Tools: `inspect_mp4_upload`, `audit_caption_upload`, `analyze_platform_upload_trace`, `compare_upload_revisions`, and `build_media_dispatch_receipt`.

## Demand and scope

Creator teams have surfaced real upload failures around incomplete or stalled file transfer. For example, [Postiz issue #2369](https://github.com/gitroomhq/postiz-app/issues/2369) describes a TikTok upload stuck with zero bytes, and the [Instagram media publishing reference](https://developers.facebook.com/documentation/instagram-platform/instagram-graph-api/reference/ig-user/media) documents container constraints such as the `moov` atom and edit lists. This service focuses on a lightweight diagnostic and evidence bundle; it is not a replacement for platform upload APIs or an assertion that no competitors exist.

## License

MIT. See [LICENSE](LICENSE).
