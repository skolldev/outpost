package dev.outpost.build;

import java.io.File;
import java.io.IOException;
import java.io.UncheckedIOException;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.util.List;

import org.gradle.api.GradleException;
import org.gradle.api.provider.Property;
import org.gradle.api.tasks.Input;
import org.gradle.api.tasks.TaskAction;
import org.gradle.work.DisableCachingByDefault;

@DisableCachingByDefault(because = "Rewrites source files in place")
public abstract class StripCommentsTask extends CommentTask {

	static final String MIGRATIONS = "src/main/resources/db/migration/";

	@Input
	public abstract Property<String> getOnly();

	@TaskAction
	public void strip() {
		if (getOnly().get().isBlank()) {
			throw new GradleException("Name what to strip: ./gradlew stripComments -Pfiles=src/main/java/dev/outpost/ingest");
		}
		int files = 0;
		int removed = 0;
		for (File file : selected(getOnly().get())) {
			String path = CommentBaseline.relative(rootPath(), file);
			if (!CommentScanner.supports(file.getName()) || path.startsWith(MIGRATIONS)) {
				continue;
			}
			String text = CommentBaseline.read(file.toPath());
			List<CommentScanner.Comment> comments = CommentScanner.scan(file.getName(), text);
			if (comments.isEmpty()) {
				continue;
			}
			String stripped = CommentScanner.strip(text, comments);
			removed += text.split("\n", -1).length - stripped.split("\n", -1).length;
			files++;
			try {
				Files.writeString(file.toPath(), stripped, StandardCharsets.UTF_8);
			} catch (IOException e) {
				throw new UncheckedIOException(e);
			}
		}
		getLogger().lifecycle("stripped comments from {} files, {} lines removed", files, removed);
	}
}
