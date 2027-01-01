import { getStoredLocale } from "@/lib/i18n";

export type UserRole = string;

export interface PermissionItem {
  id: number;
  code: string;
  name: string;
  category: string;
  description: string;
}

export interface RoleItem {
  id: number;
  code: string;
  name: string;
  description: string;
  is_system: boolean;
  permissions: string[];
  permissions_count: number;
  users_count: number;
  created_at: string;
  updated_at: string;
}

export interface AuthUser {
  id: number;
  username: string;
  first_name: string;
  last_name: string;
  email: string;
  role: UserRole;
  role_id?: number | null;
  role_display: string;
  permissions?: string[];
  badge_number: string;
  totp_confirmed: boolean;
}

export const ADMIN_SECTION_PERMISSIONS = [
  "stats:overview",
  "users:manage",
  "roles:manage",
  "sites:manage",
  "cameras:manage",
  "infractions:manage",
  "vehicles:manage",
  "vehicle_docs:manage",
];

/** Dynamic permission check backed by the user's effective role permissions. */
export function hasPermission(user: AuthUser | null | undefined, code: string): boolean {
  if (!user) return false;
  if (Array.isArray(user.permissions)) {
    return user.permissions.includes(code);
  }
  // Fallback only for stale sessions opened before dynamic RBAC rollout
  if (user.role === "ADMIN") return true;
  if (user.role === "SUPERVISOR") {
    return [
      "dossiers:view",
      "dossiers:decide",
      "dossiers:supervise",
      "dossiers:verify_integrity",
      "videos:submit",
      "cameras:view",
      "vehicles:view",
      "audit:view",
      "evaluation:view",
    ].includes(code);
  }
  if (user.role === "AGENT") {
    return [
      "dossiers:view",
      "dossiers:decide",
      "dossiers:verify_integrity",
      "videos:submit",
      "cameras:view",
      "vehicles:view",
      "audit:view",
      "evaluation:view",
    ].includes(code);
  }
  return false;
}

export function hasAnyPermission(user: AuthUser | null | undefined, codes: string[]): boolean {
  if (!codes.length) return Boolean(user);
  return codes.some((code) => hasPermission(user, code));
}

export interface ManagedUser extends AuthUser {
  is_active: boolean;
  is_locked?: boolean;
  locked_until?: string | null;
  failed_login_attempts?: number;
  last_login_ip?: string | null;
  date_joined: string;
}

export interface UserSessionItem {
  id: string;
  user: number;
  username: string;
  role_display: string;
  ip_address: string | null;
  user_agent: string;
  created_at: string;
  last_seen_at: string;
  expires_at: string;
  revoked_at: string | null;
  revoked_by_username: string | null;
  revoke_reason: string;
  is_active: boolean;
  is_current: boolean;
}

export interface SecurityStatusInfo {
  password_hasher: string;
  mfa_enforced: boolean;
  worm_storage_mode: string;
  audit_chain_algorithm: string;
  throttle_rates: Record<string, string>;
  lockout_max_attempts: number;
  lockout_minutes: number;
  debug_mode: boolean;
  demo_mode: boolean;
  active_sessions_count: number;
  locked_users_count: number;
  failed_logins_24h: number;
  security_headers: {
    x_frame_options: string;
    nosniff: boolean;
    referrer_policy: string;
  };
}

export interface StatsSummary {
  dossiers: {
    total: number;
    to_review: number;
    pending_supervision: number;
    validated: number;
    rejected: number;
  };
  supervision: { reviewed_total: number; agreement_count: number; agreement_rate: number | null };
  retention_policy: { default_days: number; rejected_days: number; validated_days: number };
  supervision_thresholds: { helmet_confidence_min: number; ocr_confidence_min: number; qa_sample_rate: number };
  jobs: { total: number; completed: number; processing: number; pending: number };
}

type DossierCounts = Record<"TO_REVIEW" | "PENDING_SUPERVISION" | "VALIDATED" | "REJECTED", number>;

export interface HeatmapPoint {
  site_code: string;
  site_name: string;
  region_pcode: string;
  region_name: string;
  lat: number;
  lon: number;
  count: number;
  validated: number;
  rejected: number;
  to_review: number;
  pending_supervision: number;
  weight: number;
}

/** Dashboard figures over the last 7, 30 or 90 days. */
export interface StatsOverview {
  days: number;
  dossiers_total: number;
  dossiers_previous: number;
  by_status: DossierCounts;
  timeline: { start: string; end: string; counts: DossierCounts }[];
  by_hour?: { hour: number; label: string; count: number }[];
  by_camera: { code: string; name: string; count: number }[];
  by_site?: { code: string; name: string; region: string; count: number; validated: number; rejected: number }[];
  by_region?: { pcode: string; name: string; count: number }[];
  heatmap_points?: HeatmapPoint[];
  by_category: { label: string; count: number }[];
  decisions_total: number;
  decisions_by_person: { username: string; counts: Record<"VALIDATED" | "REJECTED" | "ESCALATED", number> }[];
  first_decision_median_seconds: number | null;
  rejections_by_reason: { label: string; count: number }[];
  ai_precision?: {
    validated: number;
    rejected: number;
    pending: number;
    closed: number;
    confirmation_rate: number | null;
    avg_ai_confidence: number | null;
  };
  videos: { total: number; failed: number };
}

export interface InfractionTypeMini {
  id: number;
  code: string;
  short_label: string;
  pipeline_status: "ACTIVE_MVP" | "TO_TRAIN" | "SCHEMA_READY";
}

export interface InfractionTypeInfo extends InfractionTypeMini {
  label: string;
  category_group: string;
  category_group_display: string;
  target_vehicles: string;
  legal_reference: string;
  fine_amount_fcfa: number | null;
  required_evidence_kinds: string[];
  requires_roi: boolean;
  default_supervision_threshold: number;
  is_active: boolean;
  /** Known by the detection engine: it can be turned off, not deleted. */
  is_builtin: boolean;
  cameras_count: number;
  dossiers_count: number;
}

export interface RegionGeoProperties {
  id: number;
  pcode: string;
  name: string;
  is_district: boolean;
  population_2022: number | null;
  cercles_count: number;
  arrondissements_count: number;
  communes_count: number;
  centroid: [number, number] | null;
  sites_count: number;
  cameras_count: number;
  dossiers_count: number;
}

export interface RegionGeoFeature {
  type: "Feature";
  id: string;
  properties: RegionGeoProperties;
  geometry: GeoJSON.MultiPolygon;
}

export interface RegionsGeoResponse {
  summary: {
    regions_count: number;
    total_population: number;
    sites_count: number;
    cameras_count: number;
    dossiers_count: number;
    infraction_types_total: number;
    infraction_types_active: number;
  };
  geojson: {
    type: "FeatureCollection";
    features: RegionGeoFeature[];
  };
}

export interface AdminDivisionChild {
  id: number;
  pcode: string;
  name: string;
  level: string;
}

export interface AdminDivisionNode extends AdminDivisionChild {
  children: AdminDivisionChild[];
  arrondissements?: {
    id: number;
    pcode: string;
    name: string;
    level: string;
    communes: AdminDivisionChild[];
  }[];
}

export interface RegionHierarchyResponse {
  region: {
    id: number;
    pcode: string;
    name: string;
    is_district: boolean;
    population_2022: number | null;
  };
  level2_label: string;
  level3_label: string;
  divisions: AdminDivisionNode[];
}

export interface LocatePointResponse {
  found: boolean;
  lat: number;
  lon: number;
  region: {
    id: number;
    pcode: string;
    name: string;
    is_district: boolean;
    population_2022: number | null;
  } | null;
}

export interface SiteInfo {
  id: number;
  code: string;
  name: string;
  site_type: string;
  site_type_display: string;
  region: number;
  region_pcode: string;
  region_name: string;
  region_is_district: boolean;
  circonscription: number | null;
  circonscription_name: string | null;
  circonscription_pcode: string | null;
  locality_label: string;
  address_label: string;
  latitude: number;
  longitude: number;
  cameras_count: number;
  infraction_codes: string[];
  is_active: boolean;
  created_at: string;
}

export interface CameraInfo {
  id: number;
  code: string;
  name: string;
  zone: number | null;
  zone_code: string | null;
  zone_name: string | null;
  site: number | null;
  site_code: string | null;
  site_name: string | null;
  region_pcode: string | null;
  region_name: string | null;
  circonscription_name: string | null;
  locality_label: string;
  camera_role: string;
  camera_role_display: string;
  infraction_types: InfractionTypeMini[];
  roi_config: Record<string, unknown>;
  stream_url: string;
  has_stream_url: boolean;
  live_monitoring_enabled: boolean;
  stream_status: "IDLE" | "CONNECTING" | "ONLINE" | "ERROR";
  stream_status_display: string;
  health_state?: "IDLE" | "ONLINE" | "STALE" | "ERROR";
  health_label?: string;
  live_fps: number;
  last_frame_at: string | null;
  last_stream_error: string;
  live_dossiers_count: number;
  live_frame_url: string | null;
  address_label: string;
  direction: string;
  fps_nominal: number;
  is_active: boolean;
  latitude: number;
  longitude: number;
}

export interface ZoneInfo {
  id: number;
  code: string;
  name: string;
  city: string;
  description: string;
  coordinates: [number, number][];
  camera_count: number;
}

export type VehicleDocType =
  | "INSURANCE"
  | "TECHNICAL_INSPECTION"
  | "VIGNETTE"
  | "REGISTRATION_CARD";

export type VehicleDocAdminStatus =
  | "ACTIVE"
  | "PROVISIONAL"
  | "OPPOSITION"
  | "STOLEN"
  | "SUSPENDED"
  | "NOT_APPLICABLE";

export type DocumentComplianceStatus =
  | "VALID"
  | "EXPIRING_SOON"
  | "GRACE_PERIOD"
  | "EXPIRED"
  | "ALERT"
  | "NOT_APPLICABLE"
  | "MISSING";

export type VehicleOverallCompliance = "COMPLIANT" | "WARNING" | "NON_COMPLIANT" | "ALERT";

export interface VehicleDocument {
  id: number;
  vehicle: number;
  doc_type: VehicleDocType;
  doc_type_display: string;
  reference_number: string;
  issuer: string;
  issued_at: string | null;
  expires_at: string | null;
  admin_status: VehicleDocAdminStatus;
  admin_status_display: string;
  grace_days: number;
  source_system: string;
  synced_at: string;
  is_synthetic: boolean;
  notes: string;
  compliance_status: DocumentComplianceStatus;
  compliance_label: string;
  days_remaining: number | null;
  created_at: string;
  updated_at: string;
}

export interface VehicleComplianceSummary {
  overall_status: VehicleOverallCompliance;
  expired_count: number;
  warning_count: number;
  alert_count: number;
  missing_types: VehicleDocType[];
}

export interface DossierDocumentAlert {
  id: number;
  doc_type: VehicleDocType;
  doc_type_display: string;
  compliance_status: DocumentComplianceStatus;
  compliance_label: string;
  admin_status: VehicleDocAdminStatus;
  admin_status_display: string;
  expires_at: string | null;
  days_remaining: number | null;
  issuer: string;
  reference_number: string;
}

export interface SyntheticVehicle {
  id: number;
  plate_number: string;
  plate_normalized: string;
  plate_format: string;
  plate_format_display: string;
  vehicle_type: string;
  brand_model: string;
  color: string;
  year: number;
  registration_region: string;
  is_synthetic: boolean;
  notes: string;
  owner: {
    id: number;
    full_name: string;
    address: string;
    commune: string;
    phone_synthetic: string;
    email: string;
    is_synthetic: boolean;
  };
  documents: VehicleDocument[];
  compliance_summary: VehicleComplianceSummary;
}

export interface EvidenceFileItem {
  id: string;
  kind: "CLIP_MP4" | "SNAPSHOT_RAW" | "SNAPSHOT_ANNOTATED" | "RIDER_CROP" | "PLATE_CROP" | "CITATION_PDF";
  kind_display: string;
  bucket: string;
  object_key: string;
  content_type: string;
  size_bytes: number;
  sha256: string;
  object_lock_mode: string;
  retain_until: string | null;
  url: string;
  created_at: string;
}

export interface DecisionItem {
  id: string;
  stage: "AGENT_REVIEW" | "SUPERVISOR_REVIEW";
  stage_display: string;
  outcome: "VALIDATED" | "REJECTED" | "ESCALATED";
  outcome_display: string;
  reason_code: string;
  reason_code_display: string;
  reason_detail: string;
  plate_correction: string;
  decided_by: number;
  decided_by_username: string;
  decided_by_role: string;
  created_at: string;
}

export interface AuditLogItem {
  id: number;
  sequence_number: number;
  timestamp: string;
  actor_username: string;
  actor_role: string;
  action: string;
  target_type: string;
  target_id: string;
  reason: string;
  metadata: Record<string, unknown>;
  ip_address: string | null;
  prev_hash: string;
  entry_hash: string;
}

export interface DossierListItem {
  id: string;
  reference: string;
  video_job: string;
  camera: number;
  camera_code: string;
  camera_name: string;
  camera_address: string;
  region_pcode: string | null;
  region_name: string | null;
  circonscription_name: string | null;
  site_code: string | null;
  site_name: string | null;
  locality_label: string;
  infraction_type_code: string;
  infraction_type_label: string;
  event_timestamp: string;
  category: string;
  category_display: string;
  status: "TO_REVIEW" | "PENDING_SUPERVISION" | "VALIDATED" | "REJECTED";
  status_display: string;
  display_plate: string;
  /** When the evidence files were deleted, at the end of the retention period. */
  evidence_purged_at: string | null;
  plate_raw_ocr: string;
  plate_normalized: string;
  plate_corrected: string;
  plate_match_status: "EXACT" | "FUZZY" | "NOT_FOUND";
  match_status_display: string;
  owner_name: string | null;
  vehicle_det_score: number;
  helmet_no_helmet_score: number;
  plate_det_score: number;
  plate_ocr_score: number;
  requires_supervision: boolean;
  supervision_reason: string;
  thumbnail_url: string | null;
  plate_crop_url: string | null;
  initial_decision: {
    outcome: string;
    reason_code: string;
    reason_code_display: string;
    decided_by_username: string;
    decided_by_id: number;
    created_at: string;
  } | null;
  documents_checked: boolean;
  document_check_unverified: boolean;
  document_check_message: string | null;
  document_alerts: DossierDocumentAlert[];
  expires_at: string;
  created_at: string;
}

export interface DossierPage {
  count: number;
  page: number;
  page_size: number;
  /** How many dossiers each status tab holds, under the same filters. */
  status_counts: Record<"ALL" | DossierListItem["status"], number>;
  results: DossierListItem[];
}

export interface Citation {
  number: string;
  issued_at: string;
  amount_fcfa: number | null;
  recipient_name: string;
  sent_at: string | null;
  sent_to: string;
  send_error: string;
  pdf_url: string | null;
}

export interface DossierDetail extends DossierListItem {
  video_offset_seconds: number;
  video_fps: number;
  event_frame_index: number;
  clip_pre_seconds: number;
  clip_post_seconds: number;
  track_id: number;
  rider_predictions: Record<string, { absent: number; helmet: number; no_helmet: number; predicted: string }>;
  plate_edit_distance: number | null;
  model_metadata: Record<string, string | number>;
  video_source_filename: string;
  camera_detail: CameraInfo;
  matched_vehicle_detail: SyntheticVehicle | null;
  evidence_files: EvidenceFileItem[];
  decisions: DecisionItem[];
  audit_history: AuditLogItem[];
  reason_choices: { value: string; label: string }[];
  citation: Citation | null;
  citation_blocker: string | null;
  updated_at: string;
}

export interface IntegrityResult {
  dossier_id: string;
  reference: string;
  all_ok: boolean;
  all_locked: boolean;
  checked_at: string;
  files: {
    evidence_id: string;
    kind: string;
    object_key: string;
    stored_sha256: string;
    computed_sha256: string | null;
    sha256_match: boolean;
    size_bytes: number;
    lock_mode: string | null;
    retain_until: string | null;
    locked: boolean;
    error: string | null;
  }[];
}

export interface VideoJobItem {
  id: string;
  camera: number;
  camera_code: string;
  camera_name: string;
  source_filename: string;
  condition_tag: string;
  pre_event_seconds: number;
  post_event_seconds: number;
  status: "PENDING" | "PROCESSING" | "COMPLETED" | "FAILED";
  status_display: string;
  progress_pct: number;
  fps: number;
  total_frames: number;
  frames_processed: number;
  vehicles_detected: number;
  motorcycles_tracked: number;
  infractions_detected: number;
  annotated_video_key: string;
  annotated_video_sha256: string;
  annotated_video_size: number;
  annotated_video_url: string | null;
  error_message: string;
  submitted_by_username: string | null;
  dossiers_summary: {
    id: string;
    reference: string;
    status: string;
    display_plate: string;
    helmet_no_helmet_score: number;
  }[];
  created_at: string;
  completed_at: string | null;
}

export interface EvaluationCondition {
  condition_name: string;
  condition_label: string;
  videos_count: number;
  tp: number;
  fp: number;
  fn: number;
  tn: number;
  precision: number;
  recall: number;
  f1: number;
  plate_exact_matches: number;
  plate_total: number;
  plate_cer: number;
  avg_latency_ms: number;
  error_cases: {
    filename: string;
    type: string;
    expected_violation?: boolean;
    predicted_violation?: boolean;
    score_no_helmet?: number;
    expected_plate?: string;
    predicted_plate?: string;
    cer?: number;
    note?: string;
  }[];
}

export interface EvaluationRun {
  id: string;
  run_label: string;
  model_versions: Record<string, string>;
  overall_metrics: {
    videos_evaluated: number;
    tp: number;
    fp: number;
    fn: number;
    tn: number;
    precision: number;
    recall: number;
    f1: number;
    plate_exact_matches: number;
    plate_total: number;
    plate_exact_rate: number | null;
    plate_cer: number | null;
    avg_video_latency_ms: number;
    false_positive_rate: number;
    missed_infraction_rate: number;
  };
  limitations: string[];
  conditions: EvaluationCondition[];
  created_at: string;
}

export const API_URL = (process.env.NEXT_PUBLIC_API_URL || "http://localhost:8000/api").replace(/\/$/, "");
export const DEMO_MODE = (process.env.NEXT_PUBLIC_DEMO_MODE || "true") === "true";

const ACCESS_KEY = "sr_access_token";
const REFRESH_KEY = "sr_refresh_token";
const USER_KEY = "sr_user";

export function getStoredToken(): string | null {
  if (typeof window === "undefined") return null;
  return localStorage.getItem(ACCESS_KEY);
}

export function getStoredUser(): AuthUser | null {
  if (typeof window === "undefined") return null;
  const raw = localStorage.getItem(USER_KEY);
  if (!raw) return null;
  try {
    return JSON.parse(raw);
  } catch {
    return null;
  }
}

export function setAuthSession(access: string, refresh: string, user: AuthUser) {
  localStorage.setItem(ACCESS_KEY, access);
  localStorage.setItem(REFRESH_KEY, refresh);
  localStorage.setItem(USER_KEY, JSON.stringify(user));
}

export function updateStoredUser(user: AuthUser) {
  if (typeof window === "undefined") return;
  localStorage.setItem(USER_KEY, JSON.stringify(user));
}

export function clearAuthSession() {
  localStorage.removeItem(ACCESS_KEY);
  localStorage.removeItem(REFRESH_KEY);
  localStorage.removeItem(USER_KEY);
}

export class ApiError extends Error {
  status: number;
  data: unknown;
  constructor(message: string, status: number, data: unknown) {
    super(message);
    this.status = status;
    this.data = data;
  }
}

/** Every message in a DRF error body, however deeply nested. */
function errorMessages(data: unknown): string[] {
  if (typeof data === "string") return [data];
  if (Array.isArray(data)) return data.flatMap(errorMessages);
  if (typeof data === "object" && data !== null) return Object.values(data).flatMap(errorMessages);
  return [];
}

export async function apiFetch<T>(path: string, options: RequestInit = {}): Promise<T> {
  const token = getStoredToken();
  const headers = new Headers(options.headers || {});
  if (!(options.body instanceof FormData) && !headers.has("Content-Type")) {
    headers.set("Content-Type", "application/json");
  }
  if (token) {
    headers.set("Authorization", `Bearer ${token}`);
  }
  const url = path.startsWith("http") ? path : `${API_URL}${path.startsWith("/") ? path : `/${path}`}`;
  const resp = await fetch(url, { ...options, headers });

  if (resp.status === 401 && typeof window !== "undefined" && !path.includes("/auth/")) {
    clearAuthSession();
    if (window.location.pathname !== "/login") {
      window.location.href = "/login";
    }
    throw new ApiError(getStoredLocale() === "en" ? "Session expired" : "Session expirée", 401, null);
  }

  const contentType = resp.headers.get("content-type") || "";
  const data = contentType.includes("application/json") ? await resp.json() : await resp.text();
  if (!resp.ok) {
    const detail =
      typeof data === "object" && data !== null && "detail" in data
        ? String((data as { detail: unknown }).detail)
        : typeof data === "object" && data !== null
        ? errorMessages(data).join(" ")
        : String(data);
    throw new ApiError(
      detail || (getStoredLocale() === "en" ? `HTTP error ${resp.status}` : `Erreur HTTP ${resp.status}`),
      resp.status,
      data
    );
  }
  return data as T;
}

/** Downloads an authenticated binary endpoint (PDF / CSV) using the stored Bearer JWT. */
export async function downloadAuthenticatedFile(path: string, fallbackFilename: string): Promise<void> {
  const token = getStoredToken();
  const headers = new Headers();
  if (token) headers.set("Authorization", `Bearer ${token}`);
  const url = path.startsWith("http") ? path : `${API_URL}${path.startsWith("/") ? path : `/${path}`}`;
  const resp = await fetch(url, { headers });
  if (!resp.ok) {
    let message = getStoredLocale() === "en" ? `HTTP error ${resp.status}` : `Erreur HTTP ${resp.status}`;
    try {
      const json = await resp.json();
      if (json && typeof json === "object" && "detail" in json) {
        message = String((json as { detail: unknown }).detail);
      }
    } catch {
      // keep generic error
    }
    throw new ApiError(message, resp.status, null);
  }
  const disposition = resp.headers.get("content-disposition") || "";
  const match = disposition.match(/filename="?([^";]+)"?/i);
  const filename = match?.[1] || fallbackFilename;
  const blob = await resp.blob();
  const blobUrl = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = blobUrl;
  link.download = filename;
  document.body.appendChild(link);
  link.click();
  link.remove();
  URL.revokeObjectURL(blobUrl);
}
