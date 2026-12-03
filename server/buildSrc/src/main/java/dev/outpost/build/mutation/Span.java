package dev.outpost.build.mutation;

record Span(int first, int last) {

	boolean contains(int line) {
		return first <= line && line <= last;
	}

	boolean contains(Span other) {
		return first <= other.first && other.last <= last;
	}

	@Override
	public String toString() {
		return first + "-" + last;
	}
}
