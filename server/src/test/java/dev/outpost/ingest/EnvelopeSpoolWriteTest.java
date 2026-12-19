package dev.outpost.ingest;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.catchThrowableOfType;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.when;

import jakarta.servlet.ReadListener;
import jakarta.servlet.ServletInputStream;
import jakarta.servlet.http.HttpServletRequest;
import java.io.IOException;
import java.nio.file.Files;
import java.nio.file.Path;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.io.TempDir;

class EnvelopeSpoolWriteTest {

	@TempDir
	Path directory;

	@Test
	void anAbortedUploadIsNotMistakenForADiskFailure() throws IOException {
		HttpServletRequest request = mock(HttpServletRequest.class);
		when(request.getInputStream()).thenReturn(new AbortedUpload());

		EnvelopeSpool.SpoolWriteException failure = write(directory, request);

		assertThat(failure.clientStoppedSending()).isTrue();
		assertThat(directory).isEmptyDirectory();
	}

	@Test
	void aDirectoryThatCannotBeCreatedIsADiskFailure() throws IOException {
		Path file = Files.createFile(directory.resolve("not-a-directory"));

		assertThat(write(file, mock(HttpServletRequest.class)).clientStoppedSending()).isFalse();
	}

	private static EnvelopeSpool.SpoolWriteException write(Path directory, HttpServletRequest request) {
		return catchThrowableOfType(EnvelopeSpool.SpoolWriteException.class,
				() -> new EnvelopeSpool(directory, 1000, 1000).write(request));
	}

	private static final class AbortedUpload extends ServletInputStream {

		@Override
		public int read() throws IOException {
			throw new IOException("connection reset");
		}

		@Override
		public boolean isFinished() {
			return false;
		}

		@Override
		public boolean isReady() {
			return true;
		}

		@Override
		public void setReadListener(ReadListener listener) {
		}
	}
}
