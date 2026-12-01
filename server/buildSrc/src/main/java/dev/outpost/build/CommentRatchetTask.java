package dev.outpost.build;

import java.util.ArrayList;
import java.util.List;
import java.util.Map;

import org.gradle.api.GradleException;
import org.gradle.api.file.RegularFileProperty;
import org.gradle.api.tasks.InputFile;
import org.gradle.api.tasks.Optional;
import org.gradle.api.tasks.PathSensitive;
import org.gradle.api.tasks.PathSensitivity;
import org.gradle.api.tasks.TaskAction;

public abstract class CommentRatchetTask extends CommentTask {

	@InputFile
	@Optional
	@PathSensitive(PathSensitivity.RELATIVE)
	public abstract RegularFileProperty getBaseline();

	@TaskAction
	public void check() {
		Map<String, Integer> allowed = CommentBaseline.read(getBaseline().get().getAsFile());
		Map<String, Integer> actual = CommentBaseline.measure(rootPath(), getSources());
		List<String> grown = new ArrayList<>();
		List<String> shrunk = new ArrayList<>();
		actual.forEach((path, lines) -> {
			int limit = allowed.getOrDefault(path, 0);
			if (lines > limit) {
				grown.add("  " + path + ": " + lines + " comment lines, baseline allows " + limit);
			}
		});
		allowed.forEach((path, limit) -> {
			int lines = actual.getOrDefault(path, 0);
			if (lines < limit) {
				shrunk.add("  " + path + ": " + lines + " comment lines, baseline still allows " + limit);
			}
		});
		if (!grown.isEmpty()) {
			throw new GradleException("""
					Comments are banned in server/ (see docs/adr/0031-no-code-comments.md).
					Record the decision in an ADR, encode it in a name or a test, or delete the comment:
					%s""".formatted(String.join("\n", grown)));
		}
		if (!shrunk.isEmpty()) {
			throw new GradleException("""
					Comments were deleted; ratchet the baseline down so they can't come back.
					Run ./gradlew updateCommentBaseline and commit config/comment-baseline.txt:
					%s""".formatted(String.join("\n", shrunk)));
		}
	}
}
