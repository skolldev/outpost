package dev.outpost.build;

import org.gradle.api.Plugin;
import org.gradle.api.Project;
import org.gradle.api.file.ConfigurableFileTree;
import org.gradle.api.tasks.TaskProvider;

public class CommentRatchetPlugin implements Plugin<Project> {

	static final String GROUP = "comments";

	@Override
	public void apply(Project project) {
		ConfigurableFileTree sources = project.fileTree(project.getProjectDir(), tree -> {
			tree.include("src/**/*.java", "src/**/*.sql", "src/**/*.yaml", "src/**/*.yml", "src/**/*.properties",
					"*.gradle", "buildSrc/*.gradle", "buildSrc/src/**/*.java");
			tree.exclude("**/build/**", "**/.gradle/**", "gradle/wrapper/**");
		});
		String root = project.getProjectDir().getAbsolutePath();

		TaskProvider<CommentRatchetTask> ratchet = project.getTasks().register("commentRatchet", CommentRatchetTask.class, task -> {
			task.setGroup("verification");
			task.setDescription("Fails if any file has more comment lines than config/comment-baseline.txt allows.");
			task.getSources().from(sources);
			task.getBaseline().set(project.getLayout().getProjectDirectory().file("config/comment-baseline.txt"));
			task.getRoot().set(root);
		});
		project.getPlugins().withId("java", plugin ->
				project.getTasks().named("check").configure(check -> check.dependsOn(ratchet)));

		project.getTasks().register("updateCommentBaseline", UpdateCommentBaselineTask.class, task -> {
			task.setGroup(GROUP);
			task.setDescription("Lowers config/comment-baseline.txt to the current counts. Never raises a count.");
			task.getSources().from(sources);
			task.getBaseline().set(project.getLayout().getProjectDirectory().file("config/comment-baseline.txt"));
			task.getRoot().set(root);
		});

		project.getTasks().register("commentReport", CommentReportTask.class, task -> {
			task.setGroup(GROUP);
			task.setDescription("Lists every comment, or those in -Pfiles=a,b (paths or directories under server/).");
			task.getSources().from(sources);
			task.getRoot().set(root);
			task.getOnly().set(project.getProviders().gradleProperty("files").orElse(""));
		});

		project.getTasks().register("stripComments", StripCommentsTask.class, task -> {
			task.setGroup(GROUP);
			task.setDescription("Deletes every comment in -Pfiles=a,b (paths or directories under server/).");
			task.getSources().from(sources);
			task.getRoot().set(root);
			task.getOnly().set(project.getProviders().gradleProperty("files").orElse(""));
		});
	}
}
