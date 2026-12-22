package dev.outpost.query;

import java.util.Map;
import org.springframework.http.ResponseEntity;
import org.springframework.web.bind.annotation.ExceptionHandler;
import org.springframework.web.bind.annotation.RestControllerAdvice;

@RestControllerAdvice
class InvalidCursorAdvice {

	@ExceptionHandler(KeysetPage.InvalidCursorException.class)
	ResponseEntity<Map<String, String>> invalidCursor(KeysetPage.InvalidCursorException e) {
		return ResponseEntity.badRequest().body(Map.of("detail", e.getMessage()));
	}

}
