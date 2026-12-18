package dev.outpost.query;

import com.fasterxml.jackson.annotation.JsonInclude;
import java.util.ArrayList;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import org.jspecify.annotations.Nullable;
import org.springframework.core.annotation.Order;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.stereotype.Component;

@Component
@Order(1)
class ProjectListTool implements Tool {

	public record ProjectListResult(List<ProjectPayload> projects, List<String> caveats) {
	}

	@JsonInclude(JsonInclude.Include.NON_EMPTY)
	public record ReleasePayload(String version, Map<String, String> first_seen_by_environment,
			@Nullable Boolean first_seen_not_retained) {

		ReleasePayload earliest(int environments) {
			Map<String, String> kept = new LinkedHashMap<>();
			first_seen_by_environment.entrySet()
				.stream()
				.limit(environments)
				.forEach(entry -> kept.put(entry.getKey(), entry.getValue()));
			return new ReleasePayload(version, kept, first_seen_not_retained);
		}
	}

	@JsonInclude(JsonInclude.Include.NON_NULL)
	public record ProjectPayload(String slug, String name, @Nullable String platform,
			List<String> environments, List<ReleasePayload> recent_releases) {

		ProjectPayload listing(int environmentsEach, int releasesEach, int firstSeenEach) {
			return new ProjectPayload(slug, name, platform, first(environmentsEach, environments),
					first(releasesEach, recent_releases).stream()
						.map(release -> release.earliest(firstSeenEach))
						.toList());
		}

		boolean hasFirstSeenBeyond(int releasesEach, int firstSeenEach) {
			return first(releasesEach, recent_releases).stream()
				.anyMatch(release -> release.first_seen_by_environment().size() > firstSeenEach);
		}

		private static <T> List<T> first(int most, List<T> all) {
			return all.subList(0, Math.min(most, all.size()));
		}
	}

	static final int MAX_RECENT_RELEASES = 10;

	private static final int ENVIRONMENTS_KEPT_BEFORE_RELEASES = 50;

	private static final ToolDeclaration DECLARATION = ToolDeclaration.of("list_projects", """
			List every Project with its Environment Names and most recent Release versions. The other Tools \
			filter by these exact values, which cannot be guessed. first_seen_by_environment is when Outpost \
			first received telemetry for a Release there, not when it was deployed.""");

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

		Map<Long, Map<String, ReleasePayload>> releasesByProject = new LinkedHashMap<>();
		jdbc.query(releases.sql(), rs -> {
			Boolean notRetained = rs.getBoolean("first_seen_not_retained") ? Boolean.TRUE : null;
			ReleasePayload release = releasesByProject
				.computeIfAbsent(rs.getLong("project_id"), id -> new LinkedHashMap<>())
				.computeIfAbsent(rs.getString("version"),
						version -> new ReleasePayload(version, new LinkedHashMap<>(), notRetained));
			if (rs.getString("environment") != null) {
				release.first_seen_by_environment()
					.put(rs.getString("environment"), rs.getTimestamp("first_seen").toInstant().toString());
			}
		}, releases.params().toArray());
		List<ProjectPayload> payloads = jdbc.query(projects.sql(),
				(rs, row) -> new ProjectPayload(rs.getString("slug"), rs.getString("name"),
						rs.getString("platform"), environmentsByProject.getOrDefault(rs.getLong("id"), List.of()),
						List.copyOf(releasesByProject.getOrDefault(rs.getLong("id"), Map.of()).values())),
				projects.params().toArray());
		int mostFirstSeen = payloads.stream()
			.flatMap(project -> project.recent_releases().stream())
			.mapToInt(release -> release.first_seen_by_environment().size())
			.max()
			.orElse(0);
		int firstSeenEach = support.budget()
			.most(0, mostFirstSeen, most -> answer(payloads, payloads.size(), ENVIRONMENTS_KEPT_BEFORE_RELEASES,
					MAX_RECENT_RELEASES, most));
		int releasesEach = support.budget()
			.most(0, MAX_RECENT_RELEASES, most -> answer(payloads, payloads.size(),
					ENVIRONMENTS_KEPT_BEFORE_RELEASES, most, firstSeenEach));
		int mostEnvironments = payloads.stream().mapToInt(project -> project.environments().size()).max().orElse(0);
		int environmentsEach = support.budget()
			.most(0, mostEnvironments, most -> answer(payloads, payloads.size(), most, releasesEach, firstSeenEach));
		return support.budget()
			.page(payloads, payloads.size(),
					shown -> answer(shown, payloads.size(), environmentsEach, releasesEach, firstSeenEach));
	}

	private static ProjectListResult answer(List<ProjectPayload> projects, int all, int environmentsEach,
			int releasesEach, int firstSeenEach) {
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
		if (projects.stream().anyMatch(project -> project.hasFirstSeenBeyond(releasesEach, firstSeenEach))) {
			caveats.add(firstSeenEach == 0
					? "first_seen_by_environment is left out of every Release: this answer has no room for it."
					: "first_seen_by_environment lists only the first " + firstSeenEach
							+ " of the Environments each Release was seen in, earliest first.");
		}
		if (projects.size() < all) {
			caveats.add("Only " + projects.size() + " of " + all + " Projects fit in this answer. The slugs of the others "
					+ "remain valid filters.");
		}
		return new ProjectListResult(projects.stream().map(project -> project.listing(environmentsEach, releasesEach, firstSeenEach)).toList(), caveats);
	}

}
