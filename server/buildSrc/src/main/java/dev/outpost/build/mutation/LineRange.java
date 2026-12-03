package dev.outpost.build.mutation;

record LineRange(int first, int last) {

	boolean contains(int line) {
		return first <= line && line <= last;
	}

	@Override
	public String toString() {
		return first + "-" + last;
	}
}
