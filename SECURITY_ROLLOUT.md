# AGS security review — draft, not deployed

This branch preserves the static design and embedded assets while preparing access control and payment fixes. Production must remain on main until database rollout is approved and tested with representative sessions.

## Prepared changes

- The public catalog requests an explicit list of safe columns. `products.access_url` is readable only through an admin/owner-creator RPC or a buyer's library.
- Creator products receive an owner ID. RLS limits creator inserts and edits to that owner; transactions, settings, approvals and role/premium changes remain admin-only.
- Uploaded payment proofs and product files become private. The frontend requests short-lived signed URLs under ownership/entitlement policies.
- Checkout obtains canonical product prices from a database function. An INSERT trigger revalidates every direct REST insert, verifies the uploaded proof path and ignores client access links.
- Unknown referral codes and self-referrals fail. Ambassador enrollment and reward issuance remain pending campaign data and final reward limits; no roster is imported from other projects.
- Approval locks the order and grants all bundle components within one database transaction. Repeated approval does not grant duplicates. Missing product links abort approval.
- Email requires an authenticated admin and a paid order. Recipients and product titles come from the database; HTML is escaped. A per-order database claim and provider idempotency key limit duplicate sends. `email_sent` is written only after provider acceptance.
- Vercel explicitly builds the two HTML pages and email function, routes `/api/send-access-email`, excludes SQL/source artifacts, and leaves unverified Midtrans endpoints unavailable.
- Admin page removes fabricated demo records when connected and reports actual email outcomes. Product form adds draft/published state, UUID codes, cover preview and 4:1 image validation.

## Verification completed

- `npm test`: 10 mocked email security tests and 25 isolated PostgreSQL access-control/checkout tests pass; no real email or payment sent.
- `node --check` for the inline scripts in both HTML files and email module.
- `git diff --check`.
- Existing embedded image bytes preserved.

## Not verified / not applied

- Production application requires a coordinated release with the matching frontend. Fatih explicitly approved the draft PR, isolated testing and staged production remediation on 8 December 2026.
- SQL has been run in isolated in-memory PostgreSQL (PGlite) using fictional users, tables for Auth/Storage integration, and 25 behavioral tests. This does not replace live Supabase Auth, Storage HTTP or concurrency smoke checks. The SQL is a one-time migration, not an idempotent reset.
- Full anonymous/member/creator/admin E2E flows require a safe test database with fixture users and mock payment evidence. Do not test by approving real orders.
- Private bucket visibility changes may affect cached public URLs; verify origin access and CDN behavior after rollout.
- Real email delivery requires Resend credentials and an authorized sender. Provider acceptance is not inbox delivery.
- Existing paid-order email flags are untrusted historical state. Do not bulk resend without checking delivery history.
- Missing product files/links cannot be reconstructed from empty URLs. Do not fabricate them or grant an unrelated product.
- Guest journal state is local and browser-editable; the UI is not a security boundary for offline feature flags.
- Booking authorization and auth provider/password settings need a separate follow-up before claiming a complete end-to-end audit pass.

## Rollout sequence after approval

1. Record current policies, grants, bucket settings, product ownership and schema; keep a database backup. The existing base schema is not a rollback script.
2. Test migration in an isolated database without copying journal content or real payment proofs. Test anonymous access, creator cross-owner writes, attempted self-escalation, forged order amounts/status, missing bundle components, repeated and concurrent approvals, proof ownership, purchased/private file access and email retries.
3. Provision any pending creator accounts only after verified registration. Assign ownership of existing products deliberately; unassigned products remain admin-managed.
4. Deploy the matching frontend and database migration within one coordinated release. The preview branch points to the production project by default and must not be used for write testing.
5. Re-run access assertions and smoke checks; compare order/library/product counts. Keep checkout unavailable if consistency checks fail.
6. Configure Resend and test an explicitly designated inbox. Restore incomplete purchased assets from the original source before fulfillment repair.
7. Supply verified AGS ambassador identities and referral codes. Confirm reward frequency, first-customer definition, multi-item limits and redemption rules before enabling rewards.

A separate limited production hardening migration already revoked unused TRUNCATE/REFERENCES/TRIGGER privileges and direct execution of the signup trigger function. That change did not alter rows or checkout behavior. Keep its production migration history as the authoritative record.
