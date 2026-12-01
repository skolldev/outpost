package dev.outpost.notifications;

public interface NotificationFormatter {

	String channelType();

	String format(NotificationOccurrence occurrence, NotificationContext context);
}
