package dev.outpost.auth;

import java.util.Map;
import org.springframework.http.HttpHeaders;
import org.springframework.http.HttpStatus;
import org.springframework.http.ResponseEntity;
import org.springframework.web.bind.annotation.ExceptionHandler;
import org.springframework.web.bind.annotation.RestControllerAdvice;

@RestControllerAdvice
class TooManyPasswordsAdvice {

	@ExceptionHandler(PasswordHashing.TooManyAtOnceException.class)
	ResponseEntity<Map<String, String>> tooManyAtOnce(PasswordHashing.TooManyAtOnceException e) {
		return ResponseEntity.status(HttpStatus.TOO_MANY_REQUESTS)
			.header(HttpHeaders.RETRY_AFTER, "1")
			.body(Map.of("detail", e.getMessage()));
	}

}
