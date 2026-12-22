package dev.outpost.pipeline;

import org.springframework.beans.factory.annotation.Value;
import org.springframework.context.annotation.Bean;
import org.springframework.context.annotation.Configuration;

@Configuration(proxyBeanMethods = false)
class BatchLimitsConfiguration {

	@Bean
	BatchLimits batchLimits(@Value("${outpost.ingest.max-batch-rows:5000}") int maxRows,
			@Value("${outpost.ingest.workers:2}") int workers) {
		return BatchLimits.forHeap(maxRows, Runtime.getRuntime().maxMemory(), workers);
	}

}
