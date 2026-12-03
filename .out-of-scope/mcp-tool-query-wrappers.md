# Removing the MCP Tools' query-builder wrappers

`IssueSearchTool`, `LogSearchTool` and `PerformanceOverviewTool` each keep a
one-line static method (`buildIssueSearchQuery`, `buildLogSearchQuery`,
`buildPerformanceOverviewQuery`) that delegates to the matching controller's
query factory. `McpToolQueryReuseTest` uses those named methods to prove a Tool
reuses the controller's SQL instead of carrying its own copy.

We are keeping them.

## Why this is out of scope

The proposal was to call the controller factories directly and have the reuse
test capture the executed SQL through a `DataSource` proxy instead. That swaps
three trivial delegations for test infrastructure that is larger, slower and
harder to read than what it replaces. The guard it protects (ADR-0016: Tools
read through the same queries as the UI) works today and fails when someone
copies SQL into a Tool.

A named seam that a test leans on is not a defect when it costs one line and
documents intent. Nothing user-facing changes either way.

Revisit only if the wrappers start to diverge from the controller factories or
the reuse test needs to cover many more Tools.

## Prior requests

- #239: "MCP Tools keep wrapper factories that exist only for McpToolQueryReuseTest"
