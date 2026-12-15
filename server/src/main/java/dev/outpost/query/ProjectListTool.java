package dev.outpost.query;

import com.fasterxml.jackson.annotation.JsonInclude;
import java.util.ArrayList;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import org.jspecify.annotations.Nullable;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.stereotype.Component;

@Component
class ProjectListTool implements Tool {

	public record ProjectListResult(List<ProjectPayload> projects, List<String> caveats) {
	}

	@JsonInclude(JsonInclude.Include.NON_NULL)
	public record ProjectPayload(String slug, String name, @Nullable String platform,
			List<String> environments, List<String> recent_releases) {

		ProjectPayload listing(int environmentsEach, int releasesEach) {
			return new ProjectPayload(slug, name, platform, first(environmentsEach, environments),
					first(releasesEach, recent_releases));
		}

		private static List<String> first(int most, List<String> names) {
			return names.subList(0, Math.min(most, names.size()));
		}
	}

	static final int MAX_RECENT_RELEASES = 10;

	private static final int ENVIRONMENTS_KEPT_BEFORE_RELEASES = 50;

	private static final ToolDeclaration DECLARATION = ToolDeclaration.of("list_projects", """
			Every Project in this Outpost installation, with the Environment Names telemetry has arrived \
			under and the most recently created release versions for each. Call this first: the other Tools \
			identify a Project by its `slug`, an Environment by its exact name and a release by its exact \
			version string, and none of these can be guessed. Takes no parameters.""");

	private final JdbcTemplate jdbc;

	private final ToolSupport support;

	ProjectListTool(ToolSupport support) {
		this.jdbc = support.jdbc();
		this.support = support;
	}

	@Override
	public ToolDeclaration declaration() {
		return DECLARATION;
	}

	@Override
	public boolean canBeNarrowed() {
		return false;
	}

	@Override
	public ProjectListResult call(ToolArguments arguments) {
		SearchQuery projects = ProjectController.buildProjectListQuery();
		SearchQuery environments = ProjectController.buildEnvironmentsQuery(List.of());
		SearchQuery releases = ReleaseController.buildRecentReleasesQuery(MAX_RECENT_RELEASES + 1);

		Map<Long, List<String>> environmentsByProject = new LinkedHashMap<>();
		jdbc.query(environments.sql(), rs -> {
			environmentsByProject.computeIfAbsent(rs.getLong("project_id"), id -> new ArrayList<>())
				.add(rs.getString("name"));
		}, environments.params().toArray());

		Map<Long, List<String>> releasesByProject = new LinkedHashMap<>();
		jdbc.query(releases.sql(), rs -> {
			releasesByProject.computeIfAbsent(rs.getLong("project_id"), id -> new ArrayList<>())
				.add(rs.getString("version"));
		}, releases.params().toArray());
		List<ProjectPayload> payloads = jdbc.query(projects.sql(),
				(rs, row) -> new ProjectPayload(rs.getString("slug"), rs.getString("name"),
						rs.getString("platform"), environmentsByProject.getOrDefault(rs.getLong("id"), List.of()),
						releasesByProject.getOrDefault(rs.getLong("id"), List.of())),
				projects.params().toArray());
		int releasesEach = support.budget()
			.most(0, MAX_RECENT_RELEASES, most -> answer(payloads, payloads.size(), ENVIRONMENTS_KEPT_BEFORE_RELEASES, most));
		int mostEnvironments = payloads.stream().mapToInt(project -> project.environments().size()).max().orElse(0);
		int environmentsEach = support.budget()
			.most(0, mostEnvironments, most -> answer(payloads, payloads.size(), most, releasesEach));
		return support.budget()
			.page(payloads, payloads.size(), shown -> answer(shown, payloads.size(), environmentsEach, releasesEach));
	}

	private static ProjectListResult answer(List<ProjectPayload> projects, int all, int environmentsEach,
			int releasesEach) {
		List<String> caveats = new ArrayList<>();
		if (projects.isEmpty()) {
			caveats.add("This installation has no Projects, so no telemetry can have been received. "
					+ "Every other Tool will return nothing until one is created in the Outpost UI.");
		}
		else if (projects.stream().anyMatch(project -> project.environments().isEmpty())) {
			caveats.add("An empty environments list means no telemetry carrying an Environment Name has been "
					+ "received for that Project yet, not that it has no environments.");
		}
		if (projects.stream().anyMatch(project -> project.environments().size() > environmentsEach)) {
			caveats.add("environments lists only the first " + environmentsEach + " Environment Names per Project. The others "
					+ "remain valid filters.");
		}
		if (projects.stream().anyMatch(project -> project.recent_releases().size() > releasesEach)) {
			caveats.add("recent_releases lists only the " + releasesEach + " most recently created release "
					+ "versions per Project. Older versions still exist and remain valid release filters.");
		}
		if (projects.size() < all) {
			caveats.add("Only " + projects.size() + " of " + all + " Projects fit in this answer. The slugs of the others "
					+ "remain valid filters.");
		}
		return new ProjectListResult(projects.stream().map(project -> project.listing(environmentsEach, releasesEach)).toList(), caveats);
	}

}
