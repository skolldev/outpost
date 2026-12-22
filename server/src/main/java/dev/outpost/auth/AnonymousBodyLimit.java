package dev.outpost.auth;

import jakarta.servlet.FilterChain;
import jakarta.servlet.ReadListener;
import jakarta.servlet.ServletException;
import jakarta.servlet.ServletInputStream;
import jakarta.servlet.http.HttpServletRequest;
import jakarta.servlet.http.HttpServletRequestWrapper;
import jakarta.servlet.http.HttpServletResponse;
import java.io.BufferedReader;
import java.io.ByteArrayInputStream;
import java.io.IOException;
import java.io.InputStreamReader;
import java.nio.charset.StandardCharsets;
import java.util.Set;
import org.springframework.http.HttpStatus;
import org.springframework.http.MediaType;
import org.springframework.security.authentication.AnonymousAuthenticationToken;
import org.springframework.security.core.Authentication;
import org.springframework.security.core.context.SecurityContextHolder;
import org.springframework.security.web.servlet.util.matcher.PathPatternRequestMatcher;
import org.springframework.security.web.util.matcher.RequestMatcher;
import org.springframework.web.filter.OncePerRequestFilter;

final class AnonymousBodyLimit extends OncePerRequestFilter {

	static final int MAX_BODY_BYTES = 16 * 1024;

	private static final Set<String> NO_BODY_EXPECTED = Set.of("GET", "HEAD");

	private static final RequestMatcher INGEST_WITH_ITS_OWN_LIMITS = PathPatternRequestMatcher.withDefaults()
		.matcher("/api/{projectId:\\d+}/**");

	@Override
	protected void doFilterInternal(HttpServletRequest request, HttpServletResponse response, FilterChain chain)
			throws ServletException, IOException {
		if (request.getContentLengthLong() > MAX_BODY_BYTES) {
			refuse(response, HttpStatus.CONTENT_TOO_LARGE, "request body exceeds " + MAX_BODY_BYTES + " bytes");
			return;
		}
		byte[] body;
		try {
			body = request.getInputStream().readNBytes(MAX_BODY_BYTES + 1);
		}
		catch (IOException clientStoppedSendingOrSentAnInvalidBody) {
			refuse(response, HttpStatus.BAD_REQUEST, "request body could not be read");
			return;
		}
		if (body.length > MAX_BODY_BYTES) {
			refuse(response, HttpStatus.CONTENT_TOO_LARGE, "request body exceeds " + MAX_BODY_BYTES + " bytes");
			return;
		}
		chain.doFilter(new ReadRequest(request, NO_BODY_EXPECTED.contains(request.getMethod()) ? new byte[0] : body),
				response);
	}

	@Override
	protected boolean shouldNotFilter(HttpServletRequest request) {
		Authentication caller = SecurityContextHolder.getContext().getAuthentication();
		boolean anonymous = caller == null || caller instanceof AnonymousAuthenticationToken;
		return !anonymous || INGEST_WITH_ITS_OWN_LIMITS.matches(request);
	}

	private static void refuse(HttpServletResponse response, HttpStatus status, String detail) throws IOException {
		response.setStatus(status.value());
		response.setContentType(MediaType.APPLICATION_JSON_VALUE);
		response.getOutputStream().write(("{\"detail\":\"" + detail + "\"}").getBytes(StandardCharsets.UTF_8));
	}

	private static final class ReadRequest extends HttpServletRequestWrapper {

		private final ServletInputStream body;

		ReadRequest(HttpServletRequest request, byte[] body) {
			super(request);
			this.body = new ReadBody(body);
		}

		@Override
		public ServletInputStream getInputStream() {
			return body;
		}

		@Override
		public BufferedReader getReader() throws IOException {
			String encoding = getCharacterEncoding();
			return new BufferedReader(
					new InputStreamReader(body, encoding == null ? StandardCharsets.UTF_8.name() : encoding));
		}
	}

	private static final class ReadBody extends ServletInputStream {

		private final ByteArrayInputStream bytes;

		ReadBody(byte[] body) {
			this.bytes = new ByteArrayInputStream(body);
		}

		@Override
		public int read() {
			return bytes.read();
		}

		@Override
		public int read(byte[] target, int offset, int length) {
			return bytes.read(target, offset, length);
		}

		@Override
		public boolean isFinished() {
			return bytes.available() == 0;
		}

		@Override
		public boolean isReady() {
			return true;
		}

		@Override
		public void setReadListener(ReadListener listener) {
			throw new UnsupportedOperationException("the body is already read");
		}
	}
}
