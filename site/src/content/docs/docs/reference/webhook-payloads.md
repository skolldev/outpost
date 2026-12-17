---
title: Webhook payloads
description: The JSON and Teams messages Outpost sends to a Notification Channel, and how it delivers them.
sidebar:
  order: 6
---

A [Notification Channel](/docs/learn/issues/#notification-channels) sends each Notification as an HTTP `POST` with `Content-Type: application/json`.
Its type decides the format:

- **Generic JSON** is for your own receiver. Its format is versioned and documented here.
- **Teams** is for a Microsoft Teams channel. Its format can change with any Outpost Version, so do not
  build a receiver for it.

## Delivery

- Any `2xx` answer counts as delivered.
- Outpost waits 10 seconds for an answer and tries 3 times in total. After that the Notification is
  recorded as failed and is not sent again.
- A Notification Channel gets at most 10 Notifications in a minute. Further ones are recorded as
  suppressed and are not sent later. A test counts towards the 10 but is never suppressed.
- Payloads are not signed. Anyone who knows the URL can post to it, so treat the URL as a secret.
- The URL may point to a private address or `localhost`.

An Issue or Incident stays visible in Outpost when its Notification was not delivered.

## Generic JSON

Every payload has these fields:

| Field     | Type    | Meaning                                                        |
| --------- | ------- | -------------------------------------------------------------- |
| `version` | integer | version of the format, currently `1`                           |
| `type`    | string  | `new_issue`, `incident_started`, `incident_resolved` or `test` |

Within a `version`, fields are only added. Existing fields keep their name and meaning, so ignore fields
you do not know. All times are ISO-8601 instants in UTC.

### `new_issue`

Sent when the first Event of a new Issue arrives. Further Events of the Issue do not send it, and neither
does an Event that reopens a resolved Issue.

```json
{
  "version": 1,
  "type": "new_issue",
  "project": { "id": 42, "slug": "shop", "name": "Shop" },
  "issue": {
    "id": 100,
    "title": "TypeError: Cannot read properties of undefined (reading 'user')",
    "culprit": "main.js in handleClick",
    "environment": "production",
    "first_seen": "2026-07-20T10:00:00Z",
    "link": "https://outpost.example.com/issues/100"
  }
}
```

| Field               | Type           | Meaning                                              |
| ------------------- | -------------- | ---------------------------------------------------- |
| `project.id`        | integer        | id of the Project                                    |
| `project.slug`      | string         | Project Slug                                         |
| `project.name`      | string         | Project Name                                         |
| `issue.id`          | integer        | id of the Issue                                      |
| `issue.title`       | string         | exception type and message, or the message           |
| `issue.culprit`     | string or null | Culprit, or `null` when Outpost could not derive one |
| `issue.environment` | string or null | Environment Name of the first Event                  |
| `issue.first_seen`  | string         | time of the first Event                              |
| `issue.link`        | string         | address of the Issue in Outpost                      |

### `incident_started`

Sent once per Incident, when it opens.

```json
{
  "version": 1,
  "type": "incident_started",
  "project": { "id": 42, "slug": "shop", "name": "Shop" },
  "monitor": {
    "id": 9,
    "url": "https://shop.example.com/health",
    "environment": "production",
    "link": "https://outpost.example.com/uptime/9"
  },
  "incident": {
    "failure_reason": "HTTP 503",
    "opened_at": "2026-07-20T10:00:00Z"
  }
}
```

| Field                     | Type           | Meaning                                           |
| ------------------------- | -------------- | ------------------------------------------------- |
| `project.*`               |                | as in `new_issue`                                 |
| `monitor.id`              | integer        | id of the Uptime Monitor                          |
| `monitor.url`             | string         | the probed URL                                    |
| `monitor.environment`     | string         | Environment Name of the Uptime Monitor            |
| `monitor.link`            | string         | address of the Uptime Monitor in Outpost          |
| `incident.failure_reason` | string or null | the HTTP status, such as `HTTP 503`, or the error |
| `incident.opened_at`      | string         | when the Incident opened                          |

### `incident_resolved`

Sent once per Incident, when the next successful Uptime Check closes it.

```json
{
  "version": 1,
  "type": "incident_resolved",
  "project": { "id": 42, "slug": "shop", "name": "Shop" },
  "monitor": {
    "id": 9,
    "url": "https://shop.example.com/health",
    "environment": "production",
    "link": "https://outpost.example.com/uptime/9"
  },
  "incident": {
    "opened_at": "2026-07-20T10:00:00Z",
    "closed_at": "2026-07-20T12:05:30Z",
    "downtime_seconds": 7530,
    "downtime_human": "2h 5m 30s"
  }
}
```

| Field                       | Type    | Meaning                                                   |
| --------------------------- | ------- | --------------------------------------------------------- |
| `project.*`, `monitor.*`    |         | as in `incident_started`                                  |
| `incident.opened_at`        | string  | when the Incident opened                                  |
| `incident.closed_at`        | string  | when the Incident closed                                  |
| `incident.downtime_seconds` | integer | whole seconds between the two                             |
| `incident.downtime_human`   | string  | the same for display; use `downtime_seconds` to calculate |

### `test`

Sent when an Admin tests a Notification Channel. It ignores the channel's triggers and filters. A
disabled Notification Channel cannot be tested.

```json
{
  "version": 1,
  "type": "test",
  "channel": { "id": 4, "name": "Ops JSON" },
  "message": "Test notification from Outpost — the channel \"Ops JSON\" is configured correctly.",
  "fired_at": "2026-07-20T10:00:00Z",
  "link": "https://outpost.example.com/settings"
}
```

| Field          | Type    | Meaning                            |
| -------------- | ------- | ---------------------------------- |
| `channel.id`   | integer | id of the Notification Channel     |
| `channel.name` | string  | its name                           |
| `message`      | string  | a sentence to display              |
| `fired_at`     | string  | when the test was sent             |
| `link`         | string  | address of the settings in Outpost |

## Teams

Outpost posts an Adaptive Card to the URL of a Teams Workflows webhook. Each card has a button that opens
the Issue, Uptime Monitor or settings in Outpost.

| Type                | Heading                   | Facts                                             |
| ------------------- | ------------------------- | ------------------------------------------------- |
| `new_issue`         | title of the Issue        | Project, Culprit, Environment, First seen         |
| `incident_started`  | URL of the Uptime Monitor | Project, Monitor, Environment, Failure, Opened    |
| `incident_resolved` | URL of the Uptime Monitor | Project, Monitor, Environment, Downtime, Resolved |
| `test`              | the test message          | none                                              |

A fact without a value, such as a missing Culprit, is left out.

The card is wrapped in a message, as Teams expects:

```json
{
  "type": "message",
  "attachments": [
    {
      "contentType": "application/vnd.microsoft.card.adaptive",
      "content": {
        "type": "AdaptiveCard",
        "$schema": "http://adaptivecards.io/schemas/adaptive-card.json",
        "version": "1.4",
        "body": [
          {
            "type": "TextBlock",
            "text": "New issue",
            "weight": "Bolder",
            "size": "Small",
            "isSubtle": true
          },
          {
            "type": "TextBlock",
            "text": "TypeError: x is undefined",
            "weight": "Bolder",
            "size": "Large",
            "wrap": true
          },
          {
            "type": "FactSet",
            "facts": [
              { "title": "Project", "value": "Shop" },
              { "title": "Environment", "value": "production" },
              { "title": "First seen", "value": "2026-07-20T10:00:00Z" }
            ]
          }
        ],
        "actions": [
          {
            "type": "Action.OpenUrl",
            "title": "View issue in Outpost",
            "url": "https://outpost.example.com/issues/100"
          }
        ]
      }
    }
  ]
}
```
