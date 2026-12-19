package dev.outpost.auth;

import java.util.Arrays;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.security.core.Authentication;
import org.springframework.stereotype.Component;

@Component
public class UserActions {

	private static final Logger log = LoggerFactory.getLogger(UserActions.class);

	private final UserService users;

	public UserActions(UserService users) {
		this.users = users;
	}

	public void completed(Authentication actor, String action, Object... details) {
		completed(actor.getName(), action, details);
	}

	void completed(String actorEmail, String action, Object... details) {
		try {
			users.findByEmail(actorEmail)
				.ifPresentOrElse(user -> log.info(action + " by user {}", and(details, user.id())),
						() -> log.warn(action + " by a session whose account is gone", details));
		}
		catch (RuntimeException e) {
			log.warn(action + " by a user whose id could not be read ({})", and(details, e.getClass().getSimpleName()));
		}
	}

	private static Object[] and(Object[] details, Object last) {
		Object[] all = Arrays.copyOf(details, details.length + 1, Object[].class);
		all[details.length] = last;
		return all;
	}
}
