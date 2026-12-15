package dev.outpost.query;

interface Tool {

	ToolDeclaration declaration();

	Object call(ToolArguments arguments);

}
