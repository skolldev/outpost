package dev.outpost.build;

import java.io.File;

import org.gradle.api.provider.Property;
import org.gradle.api.tasks.Input;
import org.gradle.api.tasks.TaskAction;
import org.gradle.work.DisableCachingByDefault;

@DisableCachingByDefault(because = "Prints to the console")
public abstract class CommentReportTask extends CommentTask {

	@Input
	public abstract Property<String> getOnly();

	@TaskAction
	public void report() {
		int total = 0;
		for (File file : selected(getOnly().get())) {
			if (!CommentScanner.supports(file.getName())) {
				continue;
			}
			String text = CommentBaseline.read(file.toPath());
			String path = CommentBaseline.relative(rootPath(), file);
			for (CommentScanner.Comment comment : CommentScanner.scan(file.getName(), text)) {
				String body = text.substring(comment.start(), comment.end()).replaceAll("\\s*\\n\\s*", " ");
				System.out.println(path + ":" + (comment.startLine() + 1) + "-" + (comment.endLine() + 1) + ": " + body);
				total += comment.endLine() - comment.startLine() + 1;
			}
		}
		getLogger().lifecycle("{} comment lines", total);
	}
}
