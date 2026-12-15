package dev.outpost.query;

record ToolAnswer(Kind kind, String text) {

	enum Kind {

		ANSWERED, REFUSED, TIMED_OUT, FAILED

	}

}
