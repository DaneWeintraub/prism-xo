# Prism XO rooms

This Worker supplies game rooms and optional voice for the Pages build. One Durable Object per room serializes moves and broadcasts the board. Socket attachments keep seat roles through hibernation. Audio consists of 80 ms frames of 16 kHz mono PCM. Each unmuted player sends about 32 KB per second before WebSocket overhead. Congested senders drop frames, and the playback queue is bounded.

## Free deployment

Use a dedicated **Workers Free** account without a payment method, subscription or trial. Verify the plan in the Cloudflare dashboard before deploying. The source cannot prevent an account owner from upgrading. Do not enable Workers Paid, Realtime TURN, SFU, a paid domain or paid logging. This implementation uses only Workers Free, the included workers.dev endpoint and SQLite-backed Durable Objects. It requires no API keys in the frontend, no DNS changes and no paid relay.

If a [Workers limit](https://developers.cloudflare.com/workers/platform/limits/) or [Durable Objects limit](https://developers.cloudflare.com/durable-objects/platform/pricing/) is reached on Free, requests may fail. The daily limits reset at 00:00 UTC. Quotas are shared across an account. Local modes continue without the Worker. This is a small public demo. A burst of use can exhaust free capacity. The per-room connection limit and per-socket message checks help contain abuse but do not guarantee availability.

1. Use a supported Node.js LTS and Wrangler 4. Run `node --test cloudflare/game.test.mjs` at the repository root.
2. Set `GAME_ORIGIN` in `cloudflare/wrangler.jsonc` to the exact HTTPS origin of your site, without a path. Register a free workers.dev subdomain. Sign in using `wrangler login` for the dedicated account. Never put credentials in the repository.
3. Run `wrangler deploy --dry-run --config cloudflare/wrangler.jsonc`. Check that the only resource binding is the Room Durable Object and the migration uses SQLite. Deploy with `wrangler deploy --config cloudflare/wrangler.jsonc` after confirming the account and Free plan.
4. Put the resulting public origin in `cloudflare/endpoint.txt` using `wss://prism-xo-rooms.YOUR-SUBDOMAIN.workers.dev` with the actual lowercase subdomain. The Pages builder restricts the connection policy to that origin. Empty the file to publish local modes only.
5. Check the Worker's HTTPS `/health` endpoint and test with two independent browser profiles and a third spectator. Check that a move arrives on both sides, a level change requires agreement, and microphone capture stops on mute and leave. Verify that only the two players hear voice.

### Maintenance

Publish compatible Worker changes before updating the Pages client. The Pages workflow does not have deployment credentials for Cloudflare. To retire the backend, disable the Worker's route and publish with an empty endpoint file. Existing cached clients may continue to retry until refreshed.

For local Worker testing, use `wrangler dev --local --config cloudflare/wrangler.jsonc --var GAME_ORIGIN:http://127.0.0.1:8000` from a disposable checkout. The production builder accepts only secure workers.dev addresses. Do not commit loopback endpoints. Keep room credentials, invitations and local emulator state out of logs and Git.
