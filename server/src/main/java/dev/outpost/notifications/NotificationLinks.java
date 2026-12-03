package dev.outpost.notifications;

record NotificationLinks(String baseUrl) {

	String forOccurrence(NotificationOccurrence occurrence) {
		return switch (occurrence) {
			case NotificationOccurrence.NewIssue issue -> baseUrl + "/issues/" + issue.issueId();
			case NotificationOccurrence.IncidentStarted incident -> monitorPage(incident.monitorId());
			case NotificationOccurrence.IncidentResolved incident -> monitorPage(incident.monitorId());
			case NotificationOccurrence.Test test -> baseUrl + "/settings";
		};
	}

	private String monitorPage(long monitorId) {
		return baseUrl + "/uptime/" + monitorId;
	}
}
