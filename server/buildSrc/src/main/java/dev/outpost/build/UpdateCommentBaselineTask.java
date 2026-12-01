package dev.outpost.build;

import java.util.Map;
import java.util.TreeMap;

import org.gradle.api.file.RegularFileProperty;
import org.gradle.api.tasks.Internal;
import org.gradle.api.tasks.TaskAction;
import org.gradle.work.DisableCachingByDefault;

@DisableCachingByDefault(because = "Rewrites a checked-in file")
public abstract class UpdateCommentBaselineTask extends CommentTask {

	@Internal
	public abstract RegularFileProperty getBaseline();

	@TaskAction
	public void update() {
		java.io.File file = getBaseline().get().getAsFile();
		boolean seeding = !file.exists();
		Map<String, Integer> allowed = CommentBaseline.read(file);
		Map<String, Integer> actual = CommentBaseline.measure(rootPath(), getSources());
		Map<String, Integer> next = new TreeMap<>();
		actual.forEach((path, lines) -> next.put(path, seeding ? lines : Math.min(lines, allowed.getOrDefault(path, 0))));
		CommentBaseline.write(file, next);
		int before = allowed.values().stream().mapToInt(Integer::intValue).sum();
		int after = next.values().stream().mapToInt(Integer::intValue).sum();
		getLogger().lifecycle("comment baseline: {} -> {} comment lines across {} files", before, after, next.size());
	}
}
