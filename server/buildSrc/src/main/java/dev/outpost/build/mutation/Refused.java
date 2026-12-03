package dev.outpost.build.mutation;

final class Refused extends RuntimeException {

	Refused(String message) {
		super(message);
	}
}
