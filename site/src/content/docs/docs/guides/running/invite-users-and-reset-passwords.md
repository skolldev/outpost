---
title: Invite users and reset passwords
description: Add people to Outpost with an Invitation, reset a forgotten password, and remove someone who has left.
sidebar:
  order: 5
---

You need an Admin's account. Outpost does not send email, so you pass each link on yourself.
[Outpost Users](/docs/learn/access/#outpost-users) explains the roles, Invitations and Password Resets.

## Invite someone

1. Open **Settings → Users** and choose **Invite user**.
2. Choose the **Role**. A **Note**, such as the person's name, helps you tell pending Invitations apart.
3. Choose **Create invitation**, then **Copy**. The link is shown only once.
4. Send the link to the person.

They open it, enter their email address and a password of at least 8 characters, and choose
**Create account**.

Until then, the Invitation is listed under **Pending invitations**. **Revoke** cancels it.

## Reset a forgotten password

1. Open **Settings → Users** and choose **Reset password** next to the account.
2. Choose **Copy**. The link is shown only once.
3. Send the link to the person.

They open it, enter a new password, and choose **Set password**. Until then, **Revoke reset** cancels
the link.

You cannot reset your own password this way. If you forget it, ask another Admin, so keep a second
Admin account.

## Change your own password

Open the menu under your email address, choose **Account**, and fill in **Change password**.

## Remove someone

1. Open **Settings → Users** and choose **Delete** next to the account, then **Confirm**.
2. Open **Settings → API tokens** and revoke any Installation Token they knew.

A browser they already signed in to keeps working until its [Session](/docs/learn/access/#sessions)
expires.
