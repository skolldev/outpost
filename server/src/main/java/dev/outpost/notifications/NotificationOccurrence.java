package dev.outpost.notifications;

import java.time.Duration;
import java.time.Instant;

public sealed interface NotificationOccurrence {

	String triggerType();

	record NewIssue(long projectId, long issueId, String title, String culprit, String environment,
			Instant firstSeen) implements NotificationOccurrence {

		@Override
		public String triggerType() {
			return "new_issue";
		}
	}

	record IncidentStarted(long projectId, long monitorId, String monitorUrl, String environment,
			String failureReason, Instant openedAt) implements NotificationOccurrence {

		@Override
		public String triggerType() {
			return "incident_started";
		}
	}

	record IncidentResolved(long projectId, long monitorId, String monitorUrl, String environment, Instant openedAt,
			Instant closedAt, Duration downtime) implements NotificationOccurrence {

		@Override
		public String triggerType() {
			return "incident_resolved";
		}
	}

	record Test(long channelId, String channelName, Instant firedAt) implements NotificationOccurrence {

		@Override
		public String triggerType() {
			return "test";
		}

		public String message() {
			return "Test notification from Outpost — the channel \"" + channelName + "\" is configured correctly.";
		}
	}
}
