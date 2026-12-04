# Sokilé bounded reply worker

This function implements a narrow, deterministic reply policy. It never sends native agent draft prose. Its migration installs the global switch with `enabled=false`.

## Runtime contract

Deploy with Supabase gateway `verify_jwt=true`. The handler also requires an exact `Authorization: Bearer <SUPABASE_SERVICE_ROLE_KEY>` value, and the expected Supabase project origin. It uses only existing runtime variables `SUPABASE_URL`, `SUPABASE_SERVICE_ROLE_KEY`, and `RESEND_API_KEY`; no secret is returned or logged.

`POST {"action":"readiness"}` reads the service-only database configuration and, when a provider key exists, GETs both configured Inboxes. It returns booleans and numeric status/limit information. `configured` means the key can read both expected Inboxes; `ready` additionally means the switch is enabled. **Neither proves that a send is authorized or will succeed.** `send_permission_verified` and `send_test_performed` are always false. No provider send happens in readiness.

`POST {"action":"dispatch","event_key":"<verified-svix-id>"}` loads an existing normalized ledger event. The caller cannot supply message text, recipient addresses, sender addresses, Inbox IDs, test overrides, or templates. Only agent-created/updated reply drafts on the two configured Inboxes are candidates. The Vercel webhook must first commit the verified event to `sokile_agent_record_event`.

The provider state is read twice, including just before the final database gate. The original inbound message, active thread, single recipient, Reply-To, attachment/copy absence, unchanged draft, latest message and unsubscribe/review labels must all pass. Any dashboard/API edit to the draft found in the ledger blocks automatic dispatch. A provider draft version newer than the triggering event, or changed between reads, also blocks it. Receipt timestamps may differ from webhook timestamps by up to five minutes; IDs must always match.

An exact, short whole question must select one of three versioned templates: publication is free, the public site link, or a basic presentation of Sokilé. Extra requests, quoted histories, signatures, arbitrary native draft prose, and subjects about AGIICAM/legal/payment matters are not automatically answered. The template is signed Joël Ateba and links to `https://www.sokile.com`.

Test threads marked `is_test` in the trusted ledger can produce `preview`, even when the switch is disabled. They never reserve sending capacity, submit a message or create an answered CRM proof. There is deliberately no flag that enables a real test send.

## Persistence and failure behavior

Apply the event-ledger migration first, then `20261204124900_sokile_agent_dispatch_outbox.sql`. All dispatch RPCs use `SECURITY INVOKER`, and only `service_role` can access the configuration/outbox or execute these RPCs.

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

The reply endpoint does not have a documented guarantee that it consumes the original native draft. This worker does not delete a potentially operator-owned draft. If a draft remains, an operator must review it and clear it; Resend's native agent may decline to create another draft on that thread while an existing draft remains. Full repeated autonomous conversations are therefore not claimed by this implementation.

## Local verification

```sh
node --test tests/sokile-agent-dispatch.test.mjs tests/sokile-agent-dispatch-db.test.mjs
```

HTTP/provider calls are injected fixtures and cannot contact external services. SQL tests execute both migrations in PGlite with the service/admin role model. They cover permissions, default-off behavior, static templates, human edits/replies, opt-outs, duplicate/unknown contacts, repeated leases, persistent uncertainty, kill-switch changes and both global budgets. PGlite serializes its connection, so these tests validate repeated claim behavior and uniqueness but are not a load test of parallel PostgreSQL sessions.
