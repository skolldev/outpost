export interface SessionUser {
  email: string;
  role: 'admin' | 'member';
}

export interface OutpostVersion {
  outpost_version: string;
}

export interface Project {
  id: number;
  slug: string;
  name: string;
  platform: string | null;
  created_at: string;
}

export interface ProjectKey {
  id: number;
  project_id: number;
  public_key: string;
  is_active: boolean;
  created_at: string;
  dsn: string;
  otlp_endpoint: string;
}

export type IssueStatus = 'unresolved' | 'resolved' | 'muted';

export interface Issue {
  id: number;
  project_id: number;
  title: string;
  culprit: string | null;
  level: string;
  status: IssueStatus;
  first_seen: string;
  last_seen: string;
  event_count: number;
  sparkline?: number[];
  users_affected: number;
  drops_new_events: boolean;
  dropped_event_count: number;
  last_dropped_at: string | null;
  environments?: string[];
}

export type IssueState = Pick<Issue, 'status' | 'drops_new_events'>;

export interface IssueDetail extends Issue {
  env_stats: { environment: string; event_count: number; last_seen: string }[];
  first_release: string | null;
  last_release: string | null;
}

export interface FrequencyBucket {
  start: string;
  count: number;
}

export interface EventFrequency {
  from: string;
  to: string;
  bucket_seconds: number;
  buckets: FrequencyBucket[];
}

export interface EventFrequencyFilters {
  environment?: string[];
  from?: string;
}

export interface IssuePage {
  issues: Issue[];
  next_cursor: string | null;
}

export interface EventSummary {
  id: string;
  timestamp: string;
  environment: string;
  release: string | null;
  level: string | null;
  message: string | null;
  user_ident: string | null;
  trace_id: string | null;
}

export interface EventPage {
  events: EventSummary[];
  next_cursor: string | null;
}

export interface EventDetail extends EventSummary {
  project_id: number;
  issue_id: number;
  exception_type: string | null;
  symbolication_status: string;
  prev_event_id: string | null;
  next_event_id: string | null;
  data: SentryEventData;
}

export interface SentryEventData {
  platform?: string;
  exception?: { values?: SentryException[] } | SentryException[];
  breadcrumbs?: { values?: Breadcrumb[] } | Breadcrumb[];
  tags?: Record<string, string>;
  user?: Record<string, unknown>;
  contexts?: Record<string, Record<string, unknown>>;
  request?: { url?: string; method?: string; headers?: Record<string, string> };
  _outpost_symbolication?: {
    status: string;
    missing: { debug_id: string; abs_path: string }[];
  };
  [key: string]: unknown;
}

export interface SentryException {
  type?: string;
  value?: string;
  module?: string;
  stacktrace?: { frames?: StackFrame[] };
  raw_stacktrace?: { frames?: StackFrame[] };
}

export interface StackFrame {
  filename?: string;
  abs_path?: string;
  module?: string;
  function?: string;
  lineno?: number;
  colno?: number;
  in_app?: boolean;
  context_line?: string;
  pre_context?: string[];
  post_context?: string[];
}

export interface Breadcrumb {
  timestamp?: number | string;
  type?: string;
  category?: string;
  level?: string;
  message?: string;
  data?: Record<string, unknown>;
}

export interface LogRecord {
  id: string;
  project_id: number;
  environment: string;
  timestamp: string;
  trace_id: string | null;
  span_id: string | null;
  level: string;
  severity_number: number | null;
  body: string;
  attributes: Record<string, unknown>;
  release: string | null;
}

export interface LogPage {
  logs: LogRecord[];
  next_cursor: string | null;
}

export interface LogTimelineBucket {
  start: string;
  counts: Record<string, number>;
}

export interface LogTimeline {
  from: string;
  to: string;
  bucket_seconds: number;
  buckets: LogTimelineBucket[];
}

export interface LogAttributeKey {
  key: string;
  count: number;
}

export interface LogAttributeKeys {
  keys: LogAttributeKey[];
}

export interface LogAttributeValue {
  value: string;
  count: number;
}

export interface LogAttributeValues {
  values: LogAttributeValue[];
  sampled_records: number;
}

export interface LogAttributeKeyFilters {
  project?: number[];
  from?: string;
}

export type LogSuggestionFilters = Omit<LogFilters, 'cursor' | 'order'>;

export type LogAttributeValueFilters = LogSuggestionFilters & { key: string };

export interface LogFilters {
  project?: number[];
  environment?: string[];
  level?: string[];
  trace_id?: string;
  release?: string;
  attr?: string[];
  attr_not?: string[];
  query?: string;
  from?: string;
  to?: string;
  cursor?: string;
  order?: 'asc' | 'desc';
}

export interface Release {
  id: number;
  version: string;
  created_at: string;
  bundle_count: number;
  artifact_count: number;
  issue_count: number;
  first_seen_by_environment: Record<string, string>;
  first_seen_not_retained: boolean;
}

export type ReleaseComparisonCategory =
  'new' | 'returning' | 'ongoing' | 'no_earlier_events_retained' | 'not_seen';

export interface ReleaseEvidence {
  event_count: number;
  first_seen: string;
  last_seen: string;
}

export interface ReleaseBaseline {
  version: string;
  first_seen: string;
}

export interface ComparedIssue {
  id: number;
  title: string;
  culprit: string | null;
  level: string;
  status: IssueStatus;
  category: ReleaseComparisonCategory;
  on_release: ReleaseEvidence | null;
  on_baseline: ReleaseEvidence | null;
}

export interface ReleaseComparison {
  version: string;
  baseline: string | null;
  on_release: ReleaseEvidence | null;
  on_baseline: ReleaseEvidence | null;
  baselines: ReleaseBaseline[];
  counts: Record<ReleaseComparisonCategory, number>;
  issues: ComparedIssue[];
}

export interface ReleaseArtifact {
  id: number;
  debug_id: string;
  artifact_type: 'source_map' | 'minified_source';
  file_path: string;
  size_bytes: number;
  bundle_checksum: string;
  uploaded_at: string;
}

export type TokenScope = 'telemetry:read' | 'issues:write' | 'artifacts:write';

export interface ApiToken {
  id: number;
  name: string;
  scopes: TokenScope[];
  created_at: string;
  owner_user_id: number | null;
  owner_email: string | null;
  expires_at: string | null;
  last_used_at: string | null;
  token?: string;
  mcp_url?: string;
}

export interface AppUser {
  id: number;
  email: string;
  role: 'admin' | 'member';
  created_at: string;
  password_reset_at: string | null;
  password_reset_by: string | null;
  password_reset_expires_at: string | null;
}

export type RetentionDays = 30 | 60 | 90 | 180;

export interface DataRetentionSetting {
  enabled: boolean;
  retention_days: RetentionDays;
}

export interface IssueFilters {
  event_from?: string;
  event_to?: string;
  project?: number[];
  environment?: string[];
  status?: string;
  release?: string;
  query?: string;
  sort?: string;
  from?: string;
  cursor?: string;
}

export interface TraceSummary {
  id: string;
  project_id: number;
  environment: string;
  release: string | null;
  trace_id: string;
  name: string;
  op: string | null;
  start_ts: string;
  end_ts: string;
  duration_ms: number;
  status: string | null;
  span_count: number;
  error_count: number;
}

export interface TracePage {
  traces: TraceSummary[];
  next_cursor: string | null;
}

export interface TraceFilters {
  project?: number[];
  environment?: string[];
  release?: string;
  query?: string;
  name?: string;
  op?: string;
  no_op?: boolean;
  min_duration?: number;
  max_duration?: number;
  has_errors?: boolean;
  from?: string;
  to?: string;
  cursor?: string;
}

export interface TraceTransaction {
  id: string;
  project_id: number;
  environment: string;
  release: string | null;
  trace_id: string;
  span_id: string;
  parent_span_id: string | null;
  name: string;
  op: string | null;
  start_ts: string;
  end_ts: string;
  duration_ms: number;
  status: string | null;
  data: Record<string, unknown>;
}

export interface TraceSpan {
  id: string;
  txn_id: string;
  project_id: number;
  trace_id: string;
  span_id: string;
  parent_span_id: string | null;
  op: string | null;
  description: string | null;
  start_ts: string;
  end_ts: string;
  duration_ms: number;
  status: string | null;
  data: Record<string, unknown>;
}

export interface TraceError {
  id: string;
  project_id: number;
  issue_id: number;
  environment: string;
  timestamp: string;
  span_id: string | null;
  level: string | null;
  message: string | null;
  exception_type: string | null;
}

export interface TraceDetail {
  trace_id: string;
  transactions: TraceTransaction[];
  spans: TraceSpan[];
  errors: TraceError[];
  logs: LogRecord[];
}

export interface TransactionGroup {
  project_id: number;
  name: string;
  op: string | null;
  count: number;
  last_seen: string;
  total_ms: number;
  avg_ms: number;
  max_ms: number;
  p50_ms: number;
  p95_ms: number;
  p99_ms: number;
}

export interface TransactionGroupPage {
  from: string;
  to: string;
  range_clamped: boolean;
  distinct_groups: number;
  truncated: boolean;
  groups: TransactionGroup[];
}

export type TransactionGroupSort = 'total_ms' | 'p95' | 'p50' | 'count';

export interface TransactionGroupFilters {
  project?: number[];
  environment?: string[];
  release?: string;
  query?: string;
  sort?: TransactionGroupSort;
  from?: string;
}

export interface TransactionGroupTrendPoint {
  start: string;
  count: number;
  p50_ms: number;
  p95_ms: number;
}

export interface TransactionGroupTrend {
  from: string;
  bucket_seconds: number;
  points: TransactionGroupTrendPoint[];
}

export interface TransactionGroupDetail {
  from: string;
  to: string;
  range_clamped: boolean;
  group: TransactionGroup;
  transactions_with_errors: number;
  trend: TransactionGroupTrend;
}

export interface TransactionGroupDetailNotFound {
  detail: string;
  from: string;
  to: string;
  range_clamped: boolean;
}

export interface TransactionGroupDetailFilters {
  project: number;
  name: string;
  op?: string | null;
  environment?: string[];
  release?: string;
  from?: string;
}

export interface UptimeMonitor {
  id: number;
  project_id: number;
  project_slug: string;
  environment: string;
  url: string;
  interval_seconds: number;
  timeout_seconds: number;
  consecutive_failures: number;
  created_at: string;
}

export type UptimeFailureKind =
  'dns' | 'connection_refused' | 'tls' | 'timeout' | 'http_status' | 'other';

export interface UptimeFailureDetails {
  status_code: number | null;
  error: string | null;
  failure_kind: UptimeFailureKind | null;
  requested_url: string | null;
  final_url: string | null;
  response_excerpt: string | null;
  response_headers: Record<string, string> | null;
}

export interface UptimeTestResult extends UptimeFailureDetails {
  success: boolean;
  latency_ms: number;
}

export interface UptimeFailedCheck extends UptimeFailureDetails {
  id: number;
  checked_at: string;
  latency_ms: number;
  incident_id: number | null;
}

export interface UptimeFailedCheckFilters {
  day?: string | null;
  incident_id?: number | null;
}

export interface UptimeFailedCheckPage {
  failed_checks: UptimeFailedCheck[];
  next_cursor: string | null;
}

export interface UptimeIncidentEntry {
  id: number;
  opened_at: string;
  closed_at: string | null;
  first_failed_at: string | null;
  last_error: string | null;
  failed_checks: number;
}

export interface UptimeIncidentHistory {
  incidents: UptimeIncidentEntry[];
}

export interface UptimeDay {
  date: string;
  total: number;
  failures: number;
  uptime_pct: number;
  avg_latency_ms: number | null;
}

export interface UptimeOpenIncident {
  id: number;
  monitor_id: number;
  opened_at: string;
  last_error: string | null;
}

export interface UptimeMonitorOverview {
  id: number;
  project_id: number;
  project_slug: string;
  environment: string;
  url: string;
  interval_seconds: number;
  status: 'up' | 'down' | 'unknown';
  open_incident: UptimeOpenIncident | null;
  days: UptimeDay[];
}

export interface UptimeOverviewFilters {
  project?: number[];
  environment?: string[];
}

export interface UptimeOverview {
  monitors: UptimeMonitorOverview[];
}

export type NotificationChannelType = 'teams' | 'generic_json';
export type NotificationTrigger = 'new_issue' | 'incident_started' | 'incident_resolved';

export interface NotificationChannel {
  id: number;
  name: string;
  type: NotificationChannelType;
  url: string;
  enabled: boolean;
  triggers: NotificationTrigger[];
  project_filter: number[];
  environment_filter: string[];
  created_at: string;
  last_status: NotificationDeliveryStatus | null;
  last_delivery_at: string | null;
}

export type NotificationDeliveryStatus = 'pending' | 'sent' | 'failed' | 'suppressed';

export type NotificationHistoryTrigger = NotificationTrigger | 'test';

export interface NotificationHistoryEntry {
  id: number;
  trigger_type: NotificationHistoryTrigger;
  status: NotificationDeliveryStatus;
  summary: string;
  error_detail: string | null;
  created_at: string;
  updated_at: string;
}

export interface NotificationTestResult {
  status: 'sent' | 'failed';
  error_detail: string | null;
}

export interface NotificationChannelInput {
  name: string;
  type: NotificationChannelType;
  url: string;
  enabled: boolean;
  triggers: NotificationTrigger[];
  project_filter: number[];
  environment_filter: string[];
}

export interface Invitation {
  id: number;
  role: 'admin' | 'member';
  note: string | null;
  created_at: string;
  expires_at: string;
}

export interface CreatedInvitation extends Invitation {
  url: string;
}

export interface InvitationLookup {
  role: 'admin' | 'member';
}

export interface CreatedPasswordReset {
  expires_at: string;
  url: string;
}

export interface PasswordResetLookup {
  email: string;
}

export interface PasswordResetNotice {
  reset_at: string;
  reset_by: string;
  after_session_began: boolean;
}

export interface UiMonitoring {
  dsn: string;
  environment: string;
  release: string;
  traces_sample_rate: number;
}

export type HealthStatus = 'ok' | 'attention' | 'problem' | 'unavailable';

export type HealthReasonCode =
  | 'ingest_stalled'
  | 'dropped_processing'
  | 'dropped_storing'
  | 'spool_write_failed'
  | 'worker_died'
  | 'queue_nearly_full'
  | 'queue_full'
  | 'database_unreachable'
  | 'retention_failed'
  | 'retention_unfinished'
  | 'retention_overdue'
  | 'monitors_overdue'
  | 'uptime_run_failed';

export interface HealthReason {
  code: HealthReasonCode;
  status: 'attention' | 'problem';
}

export interface SystemHealth {
  generated_at: string;
  started_at: string;
  outpost_version: string;
  window: HealthWindow;
  ingest: IngestHealth;
  sdk_discards: SdkDiscards;
  database: DatabaseHealth;
  storage: StorageHealth;
  retention: RetentionHealth;
  uptime: UptimeCheckerHealth;
}

export interface HealthWindow {
  from: string;
  minutes: number;
  since_start: boolean;
}

export interface IngestHealth {
  status: HealthStatus;
  reasons: HealthReason[];
  queue_depth: number;
  queue_capacity: number;
  alive_workers: number;
  worker_count: number;
  stalled_seconds: number | null;
  rejected: { queue_full: number; oversize: number; malformed: number; forbidden: number };
  dropped: { pipeline: number; store: number };
  spool_write_failures: number;
  spool_reaped_files: number;
  spool_reaped_bytes: number;
  queue_wait_p95_millis: Partial<Record<'error' | 'log' | 'transaction' | 'span', number>>;
}

export interface SdkDiscards {
  total: number;
  by_reason: { reason: string; count: number }[];
  top_projects: {
    project_id: number;
    project_name: string | null;
    project_slug: string | null;
    count: number;
  }[];
}

export interface DatabaseHealth {
  status: HealthStatus;
  reasons: HealthReason[];
  reachable: boolean;
}

export interface StorageHealth {
  status: HealthStatus;
  measured_at: string | null;
  database_bytes: number | null;
  error_bytes: number | null;
  log_bytes: number | null;
  transaction_bytes: number | null;
  span_bytes: number | null;
  weeks: { week_start: string; bytes: number }[] | null;
  oldest_week: string | null;
}

export interface RetentionRun {
  finished_at: string;
  duration_millis: number;
  failed: boolean;
  telemetry_expired: boolean;
  events: number;
  issues: number;
  dropped_partitions: number;
  logs: number;
  transactions: number;
  spans: number;
  uptime_checks: number;
  uptime_incidents: number;
  notifications: number;
  deferred_projects: number;
  timed_out_steps: number;
}

export interface RetentionHealth {
  status: HealthStatus;
  reasons: HealthReason[];
  enabled: boolean | null;
  retention_days: number | null;
  next_run_at: string;
  last_run: RetentionRun | null;
}

export interface UptimeCheckerHealth {
  status: HealthStatus;
  reasons: HealthReason[];
  enabled: boolean;
  overdue_monitors: number | null;
  failed_ticks: number;
}
