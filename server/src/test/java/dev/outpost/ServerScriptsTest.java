package dev.outpost;

import static org.assertj.core.api.Assertions.assertThat;

import java.io.IOException;
import java.nio.file.Files;
import java.nio.file.Path;
import java.util.Arrays;
import java.util.List;
import java.util.stream.Collectors;
import java.util.stream.Stream;
import org.junit.jupiter.api.Test;

class ServerScriptsTest {

	@Test
	void everyScriptHasAScriptTestNamedAfterIt() throws IOException {
		assertThat(scripts()).isNotEmpty().allSatisfy(script -> assertThat(testClassExists(testNameOf(script)))
			.as("scripts/%s needs a test class dev.outpost.%s that runs it", script, testNameOf(script))
			.isTrue());
	}

	private static List<String> scripts() throws IOException {
		try (Stream<Path> files = Files.list(Path.of("scripts"))) {
			return files.map(file -> file.getFileName().toString()).filter(name -> name.endsWith(".sh")).sorted().toList();
		}
	}

	private static String testNameOf(String script) {
		return Arrays.stream(script.replaceFirst("\\.sh$", "").split("-"))
			.map(word -> word.substring(0, 1).toUpperCase() + word.substring(1))
			.collect(Collectors.joining()) + "ScriptTest";
	}

	private static boolean testClassExists(String name) {
		try {
			Class.forName("dev.outpost." + name);
			return true;
		}
		catch (ClassNotFoundException absent) {
			return false;
		}
	}
}
