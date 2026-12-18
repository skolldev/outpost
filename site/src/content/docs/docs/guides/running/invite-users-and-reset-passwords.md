---
title: Invite users and reset passwords
description: Add people to Outpost with an invitation, reset a forgotten password, and remove someone who has left.
sidebar:
  order: 5
---

Sign in as an admin. Outpost does not send email, so you pass each link on yourself.
[Outpost Users](/docs/learn/access/#outpost-users) explains the roles, invitations and password resets.

## Invite someone

1. Open **Settings → Users** and choose **Invite user**.
2. Choose the **Role**. A **Note**, such as the person's name, helps you tell pending invitations apart.
3. Choose **Create invitation**, then **Copy**. The link is shown only once.
4. Send the link to the person.

They open it, enter their email address and a password of at least 8 characters, and choose
**Create account**.

Until then, the invitation is listed under **Pending invitations**. **Revoke** cancels it.

## Reset a forgotten password

1. Open **Settings → Users** and choose **Reset password** next to the account.
2. Choose **Copy**. The link is shown only once.
3. Send the link to the person.

They open it, enter a new password, and choose **Set password**. Until then, **Revoke reset** cancels
the link.

You cannot reset your own password this way. If you forget it, ask another admin, so keep a second
admin account.

## Change your own password

Open the menu under your email address, choose **Account**, and fill in **Change password**.

## Remove someone

:::caution[Deleting an account leaves existing sessions active]
Anyone already signed in can keep using Outpost until their session expires,
[up to 14 days after sign-in](/docs/reference/limits/#access). Resetting a password also leaves sessions active.
:::

1. Open **Settings → Users** and choose **Delete** next to the account, then **Confirm**.
2. Open **Settings → API tokens** and revoke any installation token they knew.

## Next

- [Authentication and permissions](/docs/learn/access/)
- [Scopes](/docs/reference/scopes/)
