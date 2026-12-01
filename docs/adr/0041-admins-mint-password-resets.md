# Admins recover access by minting a Password Reset

ADR-0013 made delete-and-recreate the way to recover a forgotten password, on the condition that nothing referenced `app_user`. ADR-0017 broke that condition: `api_token.owner_user_id` cascades, so recovering a password now silently destroys that person's [[Personal Token]]s. ADR-0040 then accepted the cost ADR-0013 had refused, a hashed one-time link with its own table and unauthenticated endpoints, for creating accounts. We reuse that mechanism for recovery. An [[Admin]] mints a [[Password Reset]] for an existing [[Outpost User]], and Outpost shows a `/reset/<secret>` link once. Whoever opens it sees which account it belongs to and sets a new password. Redeeming it consumes the Reset and starts a [[Session]], in one transaction. Nothing else about the account changes. Delete-and-recreate stops being a recovery procedure.

## Decisions that shape the model

- **One outstanding Reset per Outpost User, valid for 24 hours.** It is shorter than an Invitation's seven days because a Reset is minted for someone locked out now, and it is worth more if leaked: it takes over an existing account and locks its owner out. Minting a second Reset replaces the first, so an Admin who lost the link just mints again.
- **Any Admin may reset any other Outpost User, Admins included.** Resetting yourself is refused, because a signed-in user changes their password directly.
- **A password change consumes the Reset.** Changing the password by either route, while signed in or by redemption, deletes any outstanding Reset for that user. Signing in does not.
- **Lifecycle as for Invitations (ADR-0040).** A GET never consumes a Reset. Expired, revoked and used links show the same "no longer valid" message. The page sends `Referrer-Policy: no-referrer`. The row is deleted on redemption, revocation or expiry, and dies with the target user and with the Admin who minted it. The Outpost Users list shows an outstanding Reset's expiry and lets Admins revoke it, but it never shows the link again.
- **A redeemed Reset leaves a mark on the account.** `app_user` records when its password was last reset and by which Admin. The Outpost User sees "Your password was last reset by alice@example.com on 1 Dec" in their account settings, and every [[Session]] that began before the reset shows a banner saying so. That is exactly the rightful owner still signed in elsewhere, since an impersonator's new password keeps them from signing in again. The Session the redemption started shows no banner. The cookie carries no issue time, so it is derived from the expiry. Admins see the same on the Outpost Users list. This is the one exception to ADR-0040's "no history is kept": the Reset row still goes, and only the fact of it stays on the account.
- **Reset and Invitation are independent.** An Invitation names no one, and redeeming it with an already-registered email is refused, so an existing Outpost User never holds one in any sense Outpost tracks. No rule couples the two.
- **Separate table, shared secret mechanics.** A Reset references `app_user` (`NOT NULL`, `ON DELETE CASCADE`) and carries no role. An Invitation carries a role and a note and references no user. One table would need a kind column and mutually exclusive nullable columns. What they genuinely share, generating, hashing, looking up and expiring a secret, lives in one module that both use.

## Considered options

- **Keeping delete-and-recreate.** Costless to build, but it now destroys Personal Tokens, and its cost grows with every future reference to `app_user`.
- **Reusing the Invitation table with a nullable `user_id`.** One lifecycle to build and test. Rejected for the kind column it needs, and because every Invitation query would then have to exclude Resets.
- **Revoking Sessions on reset.** This would make a Reset answer "my password leaked" as well as "I forgot it". Rejected because the only way to do it is the server-side session table or `session_epoch` that ADR-0012 declined, and that is a separate decision.
- **Silent resets.** Nothing recorded, matching Invitations exactly. Rejected because a Reset, unlike delete-and-recreate, leaves the account and its tokens intact, so a takeover would otherwise go unnoticed. The owner's live Session keeps working for up to fourteen days.
- **Requiring the target's confirmation.** This would stop an Admin resetting someone unasked, but without SMTP there is no second channel to confirm through.

## Consequences

- **Any Admin can take over any account.** That was already true of delete-and-recreate, and before ADR-0040 Admins chose every password. Outpost makes it visible rather than impossible. Since a Member can see nothing an Admin cannot, a takeover gains acting under someone's name, not access.
- **Recovery is still not containment.** Sessions issued before the Reset keep working until they expire (ADR-0012), including an attacker's. A Reset answers "I forgot my password", not "my password has leaked". The session table described in ADR-0012 is what would change that.
- **A lone Admin who forgets their password is still stuck.** No one can mint them a Reset, and the env-var bootstrap only seeds an empty user table. Delete-and-recreate could not help either. The recourse is a direct database change by the operator, and closing the gap is a decision of its own.
- **SMTP adds a route, not a replacement.** When mail arrives, a self-service "forgot password" mints the same Password Reset and emails it, and the Admin-minted path stays.
- **Links depend on `OUTPOST_PUBLIC_URL`,** as for Invitations.
