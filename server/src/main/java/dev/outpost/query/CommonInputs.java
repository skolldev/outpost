package dev.outpost.query;

import java.util.List;

final class CommonInputs {

	private static final String FROM_FORMAT = "ISO-8601 instant, or a duration back from `to` such as PT1H.";

	static final ToolInput<List<String>> PROJECT_SLUGS = ToolInput.texts("project_slugs")
		.describedAs("Slugs from list_projects.");

	static final ToolInput<List<String>> ENVIRONMENTS = ToolInput.texts("environments")
		.describedAs("Environment Names from list_projects.");

	static final ToolInput<String> RELEASE = ToolInput.text("release")
		.describedAs("Exact version from list_projects, such as shop@1.4.2.");

	static final ToolInput<String> FROM = ToolInput.text("from")
		.describedAs(FROM_FORMAT)
		.withDefault(ToolSupport.DEFAULT_FROM);

	static final ToolInput<String> STATISTICS_FROM = ToolInput.text("from")
		.describedAs(FROM_FORMAT + " At most " + TransactionGroupController.MAX_WINDOW.toDays() + " days before `to`.")
		.withDefault(ToolSupport.DEFAULT_FROM);

	static final ToolInput<String> TO = ToolInput.text("to");

	private CommonInputs() {
	}

}
