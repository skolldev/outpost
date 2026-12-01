# Outpost Users join through Admin-minted Invitations

An [[Admin]] used to add an [[Outpost User]] by typing their email and a password, then passing that password on out of band, usually pasted into a chat message. That password is long-lived, the Admin knows it, and nothing compels a change. We replace this with an [[Invitation]]: the Admin chooses only Member or Admin, and Outpost returns a link once. Whoever opens the link supplies their own email and password, and redeeming it creates the account and starts a [[Session]]. The link still travels through chat, but what sits in the chat history is now a credential that expires after seven days, stops working once used, and never reveals the password. That is strictly better than what it replaces. Admin-set passwords go away entirely, and the Invitation becomes the only way to add an Outpost User other than the env-var bootstrap of the first Admin.

ADR-0013 rejected an Admin-minted one-time link for password recovery, on the grounds that without SMTP it ends up pasted into chat, and that it costs a token table and a second unauthenticated endpoint. Both objections still stand for recovery, which has a costless alternative. Neither stands for onboarding. Onboarding has no costless alternative, and the thing it replaces already pastes a credential into chat, a worse one. This ADR accepts the table and the endpoints for onboarding only. It leaves ADR-0013's ruling on recovery to be reopened on its own terms (see Consequences).

## Decisions that shape the model

- **An Invitation is not an Outpost User.** It is a separate row, and only redemption creates the `app_user`. An unredeemed Admin Invitation therefore never satisfies the last-Admin guard (ADR-0012), and no "pending" state leaks into authentication.
- **The holder chooses the email.** The Admin does not fix it in advance. Possession of the link is the whole authority, and the Admin learns who joined only after redemption. An optional note, visible only to Admins, lets them tell outstanding Invitations apart.
- **Redemption is atomic and forgiving.** The account is created and the Invitation consumed in one transaction. An email that is already registered rejects the request and leaves the Invitation usable. A GET never consumes an Invitation, so chat link previews are harmless.
- **No history is kept.** Redeemed, revoked and expired Invitations are deleted. Once redeemed, the Outpost User row is the record. Deleting an Admin revokes the Invitations they created, just as their [[Personal Token]]s die with them (ADR-0017).
- **Invalid links do not explain themselves.** Expired, revoked and used Invitations all show the same "no longer valid" message.

## Considered options

- **Keeping Admin-set passwords alongside Invitations.** Rejected: as long as the path exists, an Admin may know someone's password, and the point of the change is that no one but the user ever does.
- **The Admin fixes the email and the invitee sets only a password.** This binds the link to one person, so a leaked link cannot be claimed by someone else. Rejected because the Admin's job shrinks to choosing a role, and because without SMTP nothing verifies the address anyway, so binding it adds a form field without adding assurance.
- **The secret in the URL fragment (`/invite#<secret>`) instead of the path.** It would keep the secret out of reverse-proxy access logs on the first GET. Rejected because that is its only advantage: browser history stores fragments too, modern `Referer` defaults already drop the path cross-origin, and the secret reaches the server on submit regardless. Fragments are the convention when the server must never see the secret, such as end-to-end-encrypted share links, and that does not apply here. The path (`/invite/<secret>`) is what invitation and reset links conventionally use. It is hardened in the conventional way: single use, a short lifetime and `Referrer-Policy: no-referrer` on the invite page.

## Consequences

- **ADR-0013's precondition is already broken.** It held delete-and-recreate to be lossless only while nothing referenced `app_user`. Since ADR-0017, `api_token.owner_user_id` does, with `ON DELETE CASCADE`, so recovering a forgotten password now silently destroys that person's Personal Tokens. The planned remedy is an Admin-minted Password Reset that reuses this mechanism: a single-use, expiring, hashed link whose holder sets a new password. That is a separate decision and should be recorded as one.
- **Outpost now has unauthenticated endpoints beyond sign-in.** These are looking up an Invitation's validity and role, and redeeming it. Secrets are random and long enough that guessing is not a concern, consistent with the absence of login rate limiting (ADR-0012).
- **Links depend on `OUTPOST_PUBLIC_URL`.** An Installation with the default `http://localhost:8080` hands out links that work only on the Admin's own machine.
