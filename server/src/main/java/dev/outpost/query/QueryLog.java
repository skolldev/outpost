package dev.outpost.query;

import java.lang.reflect.RecordComponent;
import java.time.Duration;
import java.time.Instant;
import java.util.Arrays;
import java.util.Collection;
import java.util.List;
import java.util.Map;
import java.util.TreeMap;
import org.jspecify.annotations.Nullable;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.core.MethodParameter;
import org.springframework.http.MediaType;
import org.springframework.http.converter.HttpMessageConverter;
import org.springframework.http.server.ServerHttpRequest;
import org.springframework.http.server.ServerHttpResponse;
import org.springframework.http.server.ServletServerHttpRequest;
import org.springframework.http.server.ServletServerHttpResponse;
import org.springframework.web.bind.annotation.RestControllerAdvice;
import org.springframework.web.servlet.HandlerMapping;
import org.springframework.web.servlet.mvc.method.annotation.ResponseBodyAdvice;

@RestControllerAdvice(assignableTypes = { IssueController.class, LogController.class, LogAttributeController.class,
		ReleaseController.class, TraceController.class, TransactionGroupController.class, TuiController.class })
class QueryLog implements ResponseBodyAdvice<Object> {

	private static final Logger log = LoggerFactory.getLogger(QueryLog.class);

	private static final List<String> FILTERS = List.of("environment", "status", "level", "release", "version",
			"baseline", "query", "name", "op", "no_op", "min_duration", "max_duration", "has_errors", "trace_id", "attr",
			"attr_not", "key", "sort", "order", "cursor");

	@Override
	public boolean supports(MethodParameter returnType, Class<? extends HttpMessageConverter<?>> converterType) {
		return log.isDebugEnabled();
	}

	@Override
	public @Nullable Object beforeBodyWrite(@Nullable Object body, MethodParameter returnType,
			MediaType selectedContentType, Class<? extends HttpMessageConverter<?>> selectedConverterType,
			ServerHttpRequest request, ServerHttpResponse response) {
		if (request instanceof ServletServerHttpRequest received
				&& response instanceof ServletServerHttpResponse answered) {
			try {
				record(received, answered.getServletResponse().getStatus(), body);
			}
			catch (RuntimeException e) {
				log.debug("could not describe a query: {}", e.getClass().getSimpleName());
			}
		}
		return body;
	}

	private static void record(ServletServerHttpRequest received, int status, @Nullable Object body) {
		var request = received.getServletRequest();
		log.debug("{} {} answered {}: returned {}, more {}, {} projects, range {}, filters {}", request.getMethod(),
				request.getAttribute(HandlerMapping.BEST_MATCHING_PATTERN_ATTRIBUTE), status, sizes(body), more(body),
				projects(request.getParameterValues("project")),
				range(request.getParameter("from"), request.getParameter("to")),
				FILTERS.stream().filter(name -> supplied(request.getParameterValues(name))).toList());
	}

	private static boolean supplied(String @Nullable [] values) {
		return values != null && Arrays.stream(values).anyMatch(value -> !value.isBlank());
	}

	private static long projects(String @Nullable [] values) {
		return values == null ? 0
				: Arrays.stream(values)
					.flatMap(value -> Arrays.stream(value.split(",")))
					.filter(id -> !id.isBlank())
					.distinct()
					.count();
	}

	private static String range(@Nullable String from, @Nullable String to) {
		if (from == null || from.isBlank()) {
			return to == null || to.isBlank() ? "unbounded" : "without start";
		}
		Instant end = to == null || to.isBlank() ? Instant.now() : Instant.parse(to);
		return Duration.ofSeconds(Duration.between(Instant.parse(from), end).toSeconds()).toString();
	}

	private static Map<String, Integer> sizes(@Nullable Object body) {
		Map<String, Integer> sizes = new TreeMap<>();
		if (body instanceof Collection<?> rows) {
			sizes.put("rows", rows.size());
		}
		fields(body).forEach((name, value) -> {
			if (value instanceof Collection<?> rows) {
				sizes.put(name, rows.size());
			}
		});
		return sizes;
	}

	private static boolean more(@Nullable Object body) {
		Map<String, Object> fields = fields(body);
		return fields.get("next_cursor") != null || Boolean.TRUE.equals(fields.get("hasMore"))
				|| Boolean.TRUE.equals(fields.get("truncated"));
	}

	private static Map<String, Object> fields(@Nullable Object body) {
		Map<String, Object> fields = new TreeMap<>();
		if (body instanceof Map<?, ?> map) {
			map.forEach((name, value) -> fields.put(String.valueOf(name), value));
		}
		else if (body instanceof Record) {
			for (RecordComponent component : body.getClass().getRecordComponents()) {
				fields.put(component.getName(), read(component, body));
			}
		}
		return fields;
	}

	private static @Nullable Object read(RecordComponent component, Object owner) {
		try {
			return component.getAccessor().invoke(owner);
		}
		catch (ReflectiveOperationException e) {
			return null;
		}
	}
}
