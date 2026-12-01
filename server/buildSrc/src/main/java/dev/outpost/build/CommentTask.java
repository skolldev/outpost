package dev.outpost.build;

import java.io.File;
import java.nio.file.Path;
import java.util.ArrayList;
import java.util.Arrays;
import java.util.List;

import org.gradle.api.DefaultTask;
import org.gradle.api.file.ConfigurableFileCollection;
import org.gradle.api.provider.Property;
import org.gradle.api.tasks.Input;
import org.gradle.api.tasks.InputFiles;
import org.gradle.api.tasks.PathSensitive;
import org.gradle.api.tasks.PathSensitivity;

public abstract class CommentTask extends DefaultTask {

	@InputFiles
	@PathSensitive(PathSensitivity.RELATIVE)
	public abstract ConfigurableFileCollection getSources();

	@Input
	public abstract Property<String> getRoot();

	protected Path rootPath() {
		return Path.of(getRoot().get());
	}

	protected List<File> selected(String only) {
		List<String> prefixes = Arrays.stream(only.split(",")).map(String::strip).filter(s -> !s.isEmpty())
				.map(s -> s.replaceAll("/+$", "")).toList();
		List<File> out = new ArrayList<>();
		for (File file : getSources().getFiles().stream().sorted().toList()) {
			String relative = CommentBaseline.relative(rootPath(), file);
			if (prefixes.isEmpty() || prefixes.stream().anyMatch(p -> relative.equals(p) || relative.startsWith(p + "/"))) {
				out.add(file);
			}
		}
		return out;
	}
}
