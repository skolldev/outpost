package dev.outpost.pipeline;

import java.util.List;

public record StreamedSpans(List<ProcessedTransaction> segments, List<ProcessedSpan> spans) {
}
