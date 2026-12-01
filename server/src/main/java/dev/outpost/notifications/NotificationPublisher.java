package dev.outpost.notifications;

public interface NotificationPublisher {

	void publish(NotificationOccurrence occurrence);
}
