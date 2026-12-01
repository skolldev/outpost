package dev.outpost.build;

import static org.junit.jupiter.api.Assertions.assertEquals;

import org.junit.jupiter.api.Test;

class CommentScannerTest {

	private static String strip(String file, String text) {
		return CommentScanner.strip(text, CommentScanner.scan(file, text));
	}

	private static int lines(String file, String text) {
		return CommentScanner.commentLines(CommentScanner.scan(file, text));
	}

	@Test
	void javaStringsAndTextBlocksAreNotComments() {
		String java = """
				class A {
					String url = "http://x/*y*/";
					char quote = '"';
					String sql = \"""
							SELECT 1 -- not java
							\""";
				}
				""";
		assertEquals(0, lines("A.java", java));
		assertEquals(java, strip("A.java", java));
	}

	@Test
	void javadocAndLineCommentsAreRemovedWithTheirLines() {
		String java = """
				class A {

					/**
					 * Docs.
					 */
					void a() {
						// why
						b(); // trailing
					}
				}
				""";
		assertEquals(5, lines("A.java", java));
		assertEquals("""
				class A {

					void a() {
						b();
					}
				}
				""", strip("A.java", java));
	}

	@Test
	void blankLinesAroundARemovedBlockCollapse() {
		String java = """
				class A {
					int a;

					// gone

					int b;

					// gone too
				}
				""";
		assertEquals("""
				class A {
					int a;

					int b;
				}
				""", strip("A.java", java));
	}

	@Test
	void leadingBlockCommentKeepsIndentation() {
		assertEquals("\tfoo();\n", strip("A.java", "\t/* x */ foo();\n"));
	}

	@Test
	void sqlDashesAndDollarQuotes() {
		String sql = """
				-- header
				SELECT '--x', $$ -- y $$ FROM t; -- tail
				""";
		assertEquals(2, lines("V1__a.sql", sql));
	}

	@Test
	void yamlHashNeedsLeadingSpaceAndSkipsBlockScalars() {
		String yaml = """
				# top
				a: http://x#frag
				b: 1 # tail
				c: >-
				  text # kept
				d: '#quoted'
				""";
		assertEquals(2, lines("application.yaml", yaml));
		assertEquals("""
				a: http://x#frag
				b: 1
				c: >-
				  text # kept
				d: '#quoted'
				""", strip("application.yaml", yaml));
	}
}
