# Sokilé bounded reply worker

This function implements a narrow, deterministic reply policy. It never sends native agent draft prose. Its migration installs the global switch with `enabled=false`.

## Runtime contract

Deploy with Supabase gateway `verify_jwt=true`. The handler also requires a service credential in `Authorization: Bearer <credential>`, and the expected Supabase project origin. An exact match to runtime `SUPABASE_SERVICE_ROLE_KEY` takes the direct path. Otherwise the handler verifies the caller's effective permissions by invoking the fixed, read-only `sokile_agent_dispatch_readiness` RPC **with the caller's credential only**. This RPC and its configuration table are accessible only to `service_role`; anonymous and authenticated users cannot execute it. A successful response must be HTTP 200 and an object containing exactly `enabled` (boolean), `daily_limit` (integer 1–20), and `hourly_limit` (integer 1–5). No role claim is trusted by decoding a JWT locally.

That verification forbids redirects, has a ten-second timeout, and caps the response at 1 KiB. HTTP 401/403 returns an unauthorized response; network errors, other statuses or malformed data return 503. All such failures happen before any Resend call. Following either successful authentication path, every database RPC uses the incoming credential. Modern API keys are forwarded on `apikey` only; legacy service JWTs also use `Authorization`. The runtime key is never used to make a failed caller verification succeed. Authentication uses the existing variables `SUPABASE_URL` and `SUPABASE_SERVICE_ROLE_KEY`; no secret is returned or logged.

After authorization, the worker obtains its provider credential from the no-argument, service-only RPC `sokile_agent_provider_key()`. This function reads only the unique Vault secret named `sokile_agent_resend_api_key`; its result is bounded to 1 KiB in transit and validated before use as a header. The secret is kept only in request-local memory and sent only to the fixed Resend origin, with redirects forbidden. The legacy runtime `RESEND_API_KEY` is not read and is never a fallback, including after a provider 401/403. Missing or invalid Vault values produce no provider request; a failed lookup returns 503. The lookup is skipped for disabled, already-processed or ledger-blocked dispatches.

`POST {"action":"readiness"}` reads the service-only database configuration and, when a provider key exists, GETs both configured Inboxes. It returns booleans and numeric status/limit information. `configured` means the key can read both expected Inboxes; `ready` additionally means the switch is enabled. **Neither proves that a send is authorized or will succeed.** `send_permission_verified` and `send_test_performed` are always false. No provider send happens in readiness.

`POST {"action":"dispatch","event_key":"<verified-svix-id>"}` loads an existing normalized ledger event. The caller cannot supply message text, recipient addresses, sender addresses, Inbox IDs, test overrides, or templates. Only agent-created/updated reply drafts on the two configured Inboxes are candidates. The Vercel webhook must first commit the verified event to `sokile_agent_record_event`.

The provider state is read twice, including just before the final database gate. The original inbound message, active thread, single recipient, Reply-To, attachment/copy absence, unchanged draft, latest message and unsubscribe/review labels must all pass. Any dashboard/API edit to the draft found in the ledger blocks automatic dispatch. A provider draft version newer than the triggering event, or changed between reads, also blocks it. Receipt timestamps may differ from webhook timestamps by up to five minutes; IDs must always match.

The existing `contact@notifications.sokile.com` Inbox also accepts its observed exact incoming delivery alias `899354f3@yoonexo.resend.app`. This exception applies only to that Inbox and still requires exactly one incoming `To` address. No generic Resend domain or `contact@sokile.com` alias is accepted. Outgoing replies remain addressed by the verified original sender/Reply-To rules.

An exact, short whole question must select one of three versioned templates: publication is free, the public site link, or a basic presentation of Sokilé. Extra requests, quoted histories, signatures, arbitrary native draft prose, and subjects about AGIICAM/legal/payment matters are not automatically answered. The template is signed Joël Ateba and links to `https://www.sokile.com`.

Test threads marked `is_test` in the trusted ledger can produce `preview`, even when the switch is disabled. They never reserve sending capacity, submit a message or create an answered CRM proof. There is deliberately no flag that enables a real test send.

## Persistence and failure behavior

Apply the event-ledger migration first, then `20261204124900_sokile_agent_dispatch_outbox.sql`. All dispatch RPCs use `SECURITY INVOKER`, and only `service_role` can access the configuration/outbox or execute these RPCs.

Also apply `20261204131520_sokile_agent_provider_vault.sql` before deploying this worker. Vault must already be installed, and an operator must provision the dedicated secret separately. The migration contains no secret value and creates or changes no Vault entry. The provider-key lookup is the sole `SECURITY DEFINER` exception: no arguments, empty fixed `search_path`, fully qualified Vault view, exact name, and a null result unless exactly one match exists. `EXECUTE` is revoked from `PUBLIC`, `anon`, and `authenticated` and granted only to `service_role`. It grants no general Vault access and leaves other secrets and functions unchanged.

The unique key `(inbox_id, inbound_email_id, action)` persists beyond Resend's idempotency lifetime. A two-minute token-bound lease protects concurrent/repeated work. `submitted_at` is committed before the provider POST. A submitted or uncertain attempt can never automatically submit again; an accepted response is recorded with its provider ID and one CRM answered proof.

The maximums are 5 submissions per rolling hour and 20 per rolling 24 hours, across both Inboxes. Active leases reserve budget. Unknown submissions still consume budget. The configuration can lower these caps, and the final submit gate checks them again.

Before a submit, transient database/provider failures, busy leases and exhausted limits return HTTP 503 for webhook retries. Missing/read-restricted provider keys and policy failures return HTTP 200 with a persisted review/suppression decision. After the durable submit marker, any uncertain result returns HTTP 200 `needs_review`; it never becomes a retryable send. A provider success with a failed database acknowledgement stays submitted and requires reconciliation.

There is no autonomous queue sweeper. Deferred work depends on the originating webhook's retry window; work that outlives that window needs operator review. Long/paginated threads are conservatively sent for review.

## Operational switch

Inspect the readiness response and review installation evidence before changing the service-only switch. The installation leaves it disabled. An operator can stop new submissions without redeploying:

```sql
update public.sokile_agent_dispatch_config
set enabled=false, updated_at=now()
where id='commercial';
```

The switch gates the final database submission; a message already handed to the provider cannot be recalled by this switch.

## Known boundaries

Provider and database checks cannot form one transaction. A manual answer or edit made after the last provider read and before the send remains a small race window; the implementation checks again as late as possible and also rechecks ledger state at submission.

Sender/CRM matching is not cryptographic sender authentication. The current Inbox API data used here does not establish DMARC/authentication results. Templates therefore contain only public, non-sensitive information.

The internal server probe on 2026-12-04 confirmed that the reply endpoint retained the original native draft (`retained_unsent`) after an accepted reply. This worker does not delete a potentially operator-owned draft. If a draft remains, an operator must review it and clear it; Resend's native agent may decline to create another draft on that thread while an existing draft remains. Full repeated autonomous conversations are therefore not claimed by this implementation.

## Local verification

```sh
node --test tests/sokile-agent-dispatch.test.mjs tests/sokile-agent-dispatch-db.test.mjs tests/sokile-agent-provider-key-db.test.mjs
```

HTTP/provider calls are injected fixtures and cannot contact external services. SQL tests execute both migrations in PGlite with the service/admin role model. They cover permissions, default-off behavior, static templates, human edits/replies, opt-outs, duplicate/unknown contacts, repeated leases, persistent uncertainty, kill-switch changes and both global budgets. PGlite serializes its connection, so these tests validate repeated claim behavior and uniqueness but are not a load test of parallel PostgreSQL sessions.

The provider-key SQL tests model Vault's protected view with inert local strings. They verify service-only execution, no direct Vault grant, fixed no-argument scope, missing/duplicate fail-closed behavior, unchanged unrelated values and resistance to caller search-path changes. HTTP tests verify no Vault access before authorization, no runtime-key fallback, bounded lookup failures and no secret in worker responses. They do not test Vault's cryptographic implementation or disclose a real provider key.
