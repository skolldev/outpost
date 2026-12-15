package dev.outpost.query;

import java.util.Set;

interface Tool {

	ToolDeclaration declaration();

	Object call(ToolArguments arguments);

	default boolean canBeNarrowed() {
		return true;
	}

	default Set<String> fieldsAnotherToolReturnsWhole() {
		return Set.of();
	}

}
