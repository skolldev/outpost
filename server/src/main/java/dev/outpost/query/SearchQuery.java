package dev.outpost.query;

import java.util.List;

record SearchQuery(String sql, List<Object> params) {
}
