"use client";

import { useQuery } from "@tanstack/react-query";
import {
  apiFetch,
  AuditLogItem,
  CameraInfo,
  InfractionTypeInfo,
  ManagedUser,
  PermissionItem,
  RegionsGeoResponse,
  RoleItem,
  SiteInfo,
  SyntheticVehicle,
  VehicleDocAdminStatus,
  VehicleDocType,
  VehicleDocument,
} from "@/lib/api";
import type { Locale } from "@/lib/i18n";

export interface VehicleDocumentPayload {
  doc_type: VehicleDocType;
  reference_number?: string;
  issuer?: string;
  issued_at?: string | null;
  expires_at?: string | null;
  admin_status: VehicleDocAdminStatus;
  grace_days?: number;
  source_system?: string;
  notes?: string;
}

export const createVehicleDocument = (vehicleId: number, payload: VehicleDocumentPayload) =>
  send<VehicleDocument>("POST", `/registry/vehicles/${vehicleId}/documents/`, payload);

export const updateVehicleDocument = (
  vehicleId: number,
  docId: number,
  payload: Partial<VehicleDocumentPayload>
) => send<VehicleDocument>("PATCH", `/registry/vehicles/${vehicleId}/documents/${docId}/`, payload);

export const deleteVehicleDocument = (vehicleId: number, docId: number) =>
  send<void>("DELETE", `/registry/vehicles/${vehicleId}/documents/${docId}/`);

export const send = <T = unknown>(method: "POST" | "PATCH" | "DELETE", path: string, body?: unknown) =>
  apiFetch<T>(path, { method, body: body === undefined ? undefined : JSON.stringify(body) });

// The keys of cameras, sites and infraction types are shared with the other pages.
export const useUsers = () =>
  useQuery<ManagedUser[], Error>({ queryKey: ["admin-users"], queryFn: () => apiFetch("/auth/users/") });

export const useRoles = () =>
  useQuery<RoleItem[], Error>({ queryKey: ["auth-roles"], queryFn: () => apiFetch("/auth/roles/") });

export const usePermissions = () =>
  useQuery<PermissionItem[], Error>({
    queryKey: ["auth-permissions"],
    queryFn: () => apiFetch("/auth/permissions/"),
  });

export const useSites = () =>
  useQuery<SiteInfo[], Error>({ queryKey: ["sites", "all"], queryFn: () => apiFetch("/sites/") });

export const useCameras = () =>
  useQuery<CameraInfo[], Error>({ queryKey: ["cameras", "all"], queryFn: () => apiFetch("/cameras/") });

export const useInfractionTypes = () =>
  useQuery<InfractionTypeInfo[], Error>({
    queryKey: ["infraction-types"],
    queryFn: () => apiFetch("/infraction-types/"),
  });

export const useVehicles = () =>
  useQuery<{ count: number; results: SyntheticVehicle[] }, Error>({
    queryKey: ["registry", "all"],
    queryFn: () => apiFetch("/registry/vehicles/"),
  });

export const useRegions = () =>
  useQuery<RegionsGeoResponse, Error>({
    queryKey: ["geo-regions"],
    queryFn: () => apiFetch("/geo/regions/"),
    staleTime: 60_000,
  });

export const useAuditEntries = (limit: number) =>
  useQuery<{ count: number; results: AuditLogItem[] }, Error>({
    queryKey: ["audit-logs", "recent", limit],
    queryFn: () => apiFetch(`/audit/?limit=${limit}`),
  });

export const ROLE_OPTIONS = [
  { value: "AGENT", label: "Agent vérificateur" },
  { value: "SUPERVISOR", label: "Superviseur" },
  { value: "ADMIN", label: "Administrateur" },
];

export const getRoleOptions = (locale: Locale) =>
  locale === "en"
    ? [
        { value: "AGENT", label: "Review officer" },
        { value: "SUPERVISOR", label: "Supervisor" },
        { value: "ADMIN", label: "Administrator" },
      ]
    : ROLE_OPTIONS;

export const SITE_TYPE_OPTIONS = [
  { value: "CARREFOUR_FEUX", label: "Carrefour à feux" },
  { value: "ROND_POINT", label: "Rond-point" },
  { value: "PONT", label: "Pont / Ouvrage" },
  { value: "AXE_ROUTIER", label: "Axe routier" },
  { value: "PEAGE", label: "Poste de péage" },
  { value: "ZONE_SENSIBLE", label: "Zone sensible (école/hôpital)" },
];

export const getSiteTypeOptions = (locale: Locale) =>
  locale === "en"
    ? [
        { value: "CARREFOUR_FEUX", label: "Signalized intersection" },
        { value: "ROND_POINT", label: "Roundabout" },
        { value: "PONT", label: "Bridge / Overpass" },
        { value: "AXE_ROUTIER", label: "Road corridor" },
        { value: "PEAGE", label: "Toll booth" },
        { value: "ZONE_SENSIBLE", label: "Sensitive zone (school/hospital)" },
      ]
    : SITE_TYPE_OPTIONS;

export const CAMERA_ROLE_OPTIONS = [
  { value: "OVERVIEW_INTERSECTION", label: "Vue d'ensemble carrefour" },
  { value: "REAR_PLATE", label: "Lecture plaque arrière / Moto" },
  { value: "FRONT_WINDSHIELD", label: "Pare-brise (ceinture / téléphone)" },
  { value: "RADAR_COUPLED", label: "Couplée radar vitesse" },
];

export const getCameraRoleOptions = (locale: Locale) =>
  locale === "en"
    ? [
        { value: "OVERVIEW_INTERSECTION", label: "Intersection overview" },
        { value: "REAR_PLATE", label: "Rear plate / Motorcycle" },
        { value: "FRONT_WINDSHIELD", label: "Front windshield (seatbelt / phone)" },
        { value: "RADAR_COUPLED", label: "Speed-radar coupled" },
      ]
    : CAMERA_ROLE_OPTIONS;

export const STATE_OPTIONS = [
  { value: "active", label: "Actifs" },
  { value: "inactive", label: "Inactifs" },
];

export const getStateOptions = (locale: Locale) =>
  locale === "en"
    ? [
        { value: "active", label: "Active" },
        { value: "inactive", label: "Inactive" },
      ]
    : STATE_OPTIONS;

export const DOC_TYPE_OPTIONS: { value: VehicleDocType; label: string; shortLabel: string }[] = [
  { value: "INSURANCE", label: "Assurance RC (CIMA)", shortLabel: "Assurance" },
  { value: "TECHNICAL_INSPECTION", label: "Visite technique", shortLabel: "Visite tech." },
  { value: "VIGNETTE", label: "Vignette fiscale", shortLabel: "Vignette" },
  { value: "REGISTRATION_CARD", label: "Carte grise", shortLabel: "Carte grise" },
];

export const getDocTypeOptions = (locale: Locale): { value: VehicleDocType; label: string; shortLabel: string }[] =>
  locale === "en"
    ? [
        { value: "INSURANCE", label: "Third-party insurance (CIMA)", shortLabel: "Insurance" },
        { value: "TECHNICAL_INSPECTION", label: "Technical inspection", shortLabel: "Inspection" },
        { value: "VIGNETTE", label: "Road tax vignette", shortLabel: "Vignette" },
        { value: "REGISTRATION_CARD", label: "Vehicle registration card", shortLabel: "Registration" },
      ]
    : DOC_TYPE_OPTIONS;

export const DOC_ADMIN_STATUS_OPTIONS: { value: VehicleDocAdminStatus; label: string }[] = [
  { value: "ACTIVE", label: "Actif" },
  { value: "PROVISIONAL", label: "Provisoire (WW)" },
  { value: "OPPOSITION", label: "Opposition / Gage" },
  { value: "STOLEN", label: "Véhicule signalé volé" },
  { value: "SUSPENDED", label: "Suspendu" },
  { value: "NOT_APPLICABLE", label: "Non applicable" },
];

export const getDocAdminStatusOptions = (locale: Locale): { value: VehicleDocAdminStatus; label: string }[] =>
  locale === "en"
    ? [
        { value: "ACTIVE", label: "Active" },
        { value: "PROVISIONAL", label: "Provisional (WW)" },
        { value: "OPPOSITION", label: "Lien / Hold" },
        { value: "STOLEN", label: "Reported stolen" },
        { value: "SUSPENDED", label: "Suspended" },
        { value: "NOT_APPLICABLE", label: "Not applicable" },
      ]
    : DOC_ADMIN_STATUS_OPTIONS;

export const COMPLIANCE_FILTER_OPTIONS = [
  { value: "COMPLIANT", label: "En règle" },
  { value: "WARNING", label: "À surveiller" },
  { value: "NON_COMPLIANT", label: "Expiré" },
  { value: "ALERT", label: "Alerte" },
];

export const getComplianceFilterOptions = (locale: Locale) =>
  locale === "en"
    ? [
        { value: "COMPLIANT", label: "Compliant" },
        { value: "WARNING", label: "Needs attention" },
        { value: "NON_COMPLIANT", label: "Expired" },
        { value: "ALERT", label: "Alert" },
      ]
    : COMPLIANCE_FILTER_OPTIONS;

const ACTION_LABELS_FR: Record<string, string> = {
  USER_CREATED: "Compte créé",
  USER_UPDATED: "Compte modifié",
  USER_ACTIVATED: "Compte réactivé",
  USER_DEACTIVATED: "Compte désactivé",
  USER_PASSWORD_RESET: "Mot de passe réinitialisé",
  USER_PASSWORD_CHANGED: "Mot de passe changé",
  USER_PASSWORD_CHANGE_FAILED: "Changement de mot de passe refusé",
  USER_2FA_RESET: "Double authentification réinitialisée",
  ROLE_CREATED: "Rôle créé",
  ROLE_UPDATED: "Rôle modifié",
  ROLE_DELETED: "Rôle supprimé",
  SITE_CREATED: "Site créé",
  SITE_UPDATED: "Site modifié",
  SITE_DELETED: "Site supprimé",
  CAMERA_CREATED: "Caméra créée",
  CAMERA_UPDATED: "Caméra modifiée",
  CAMERA_DELETED: "Caméra supprimée",
  INFRACTION_TYPE_CREATED: "Infraction créée",
  INFRACTION_TYPE_UPDATED: "Infraction modifiée",
  INFRACTION_TYPE_DELETED: "Infraction supprimée",
  VEHICLE_CREATED: "Véhicule créé",
  VEHICLE_UPDATED: "Véhicule modifié",
  VEHICLE_DELETED: "Véhicule supprimé",
  VEHICLE_DOC_CREATED: "Document véhicule ajouté",
  VEHICLE_DOC_UPDATED: "Document véhicule modifié",
  VEHICLE_DOC_DELETED: "Document véhicule supprimé",
  DOSSIER_CREATED: "Dossier créé",
  DOSSIER_VIEWED: "Dossier consulté",
  DOSSIER_VALIDATED: "Dossier validé",
  DOSSIER_REJECTED: "Dossier rejeté",
  DOSSIER_ESCALATED: "Second avis demandé",
  CITATION_ISSUED: "Avis de contravention créé",
  CITATION_SENT: "Avis envoyé au propriétaire",
  CITATION_SEND_FAILED: "Avis non envoyé",
  RETENTION_PURGE: "Données expirées effacées",
  SYSTEM_INITIALIZED: "Système initialisé",
  PLATE_CORRECTED: "Plaque corrigée",
  SUPERVISION_REVIEWED: "Dossier supervisé",
  INTEGRITY_VERIFIED: "Preuves vérifiées",
  VIDEO_JOB_SUBMITTED: "Vidéo envoyée à l'analyse",
  VIDEO_JOB_COMPLETED: "Analyse vidéo terminée",
  VIDEO_JOB_REQUEUED: "Analyse vidéo relancée",
  VIDEO_JOB_ABANDONED: "Analyse vidéo abandonnée",
  EVALUATION_RECORDED: "Évaluation enregistrée",
  SUPERVISION_4EYES_BLOCKED: "Auto-supervision bloquée",
  LOGIN_2FA_VERIFIED: "Connexion",
  LOGIN_2FA_FAILED: "Code de connexion refusé",
  LOGIN_PASSWORD_OK: "Mot de passe accepté",
  LOGIN_FAILED: "Connexion refusée",
  LOGIN_LOCKED_BLOCKED: "Connexion bloquée (compte verrouillé)",
  ACCOUNT_LOCKED: "Compte verrouillé automatiquement",
  ACCOUNT_UNLOCKED: "Compte déverrouillé",
  SESSION_REVOKED: "Session révoquée",
  DOSSIER_EXPORTED_PDF: "Export PDF d'un dossier",
  DOSSIERS_EXPORTED_CSV: "Export CSV des dossiers",
  AUDIT_EXPORTED_CSV: "Export CSV du journal d'audit",
  VEHICLES_EXPORTED_CSV: "Export CSV des véhicules fictifs",
  LOGOUT: "Déconnexion",
};

const ACTION_LABELS_EN: Record<string, string> = {
  USER_CREATED: "Account created",
  USER_UPDATED: "Account updated",
  USER_ACTIVATED: "Account reactivated",
  USER_DEACTIVATED: "Account deactivated",
  USER_PASSWORD_RESET: "Password reset",
  USER_PASSWORD_CHANGED: "Password changed",
  USER_PASSWORD_CHANGE_FAILED: "Password change refused",
  USER_2FA_RESET: "2FA reset",
  ROLE_CREATED: "Role created",
  ROLE_UPDATED: "Role updated",
  ROLE_DELETED: "Role deleted",
  SITE_CREATED: "Site created",
  SITE_UPDATED: "Site updated",
  SITE_DELETED: "Site deleted",
  CAMERA_CREATED: "Camera created",
  CAMERA_UPDATED: "Camera updated",
  CAMERA_DELETED: "Camera deleted",
  INFRACTION_TYPE_CREATED: "Violation type created",
  INFRACTION_TYPE_UPDATED: "Violation type updated",
  INFRACTION_TYPE_DELETED: "Violation type deleted",
  VEHICLE_CREATED: "Vehicle created",
  VEHICLE_UPDATED: "Vehicle updated",
  VEHICLE_DELETED: "Vehicle deleted",
  VEHICLE_DOC_CREATED: "Vehicle document added",
  VEHICLE_DOC_UPDATED: "Vehicle document updated",
  VEHICLE_DOC_DELETED: "Vehicle document deleted",
  DOSSIER_CREATED: "Case created",
  DOSSIER_VIEWED: "Case viewed",
  DOSSIER_VALIDATED: "Case validated",
  DOSSIER_REJECTED: "Case rejected",
  DOSSIER_ESCALATED: "Second review requested",
  CITATION_ISSUED: "Citation notice issued",
  CITATION_SENT: "Citation sent to owner",
  CITATION_SEND_FAILED: "Citation delivery failed",
  RETENTION_PURGE: "Expired evidence purged",
  SYSTEM_INITIALIZED: "System initialized",
  PLATE_CORRECTED: "Plate corrected",
  SUPERVISION_REVIEWED: "Case supervised",
  INTEGRITY_VERIFIED: "Evidence verified",
  VIDEO_JOB_SUBMITTED: "Video submitted for analysis",
  VIDEO_JOB_COMPLETED: "Video analysis completed",
  VIDEO_JOB_REQUEUED: "Video analysis requeued",
  VIDEO_JOB_ABANDONED: "Video analysis abandoned",
  EVALUATION_RECORDED: "Evaluation recorded",
  SUPERVISION_4EYES_BLOCKED: "Self-supervision blocked",
  LOGIN_2FA_VERIFIED: "Signed in",
  LOGIN_2FA_FAILED: "2FA code rejected",
  LOGIN_PASSWORD_OK: "Password accepted",
  LOGIN_FAILED: "Sign-in failed",
  LOGIN_LOCKED_BLOCKED: "Sign-in blocked (account locked)",
  ACCOUNT_LOCKED: "Account auto-locked",
  ACCOUNT_UNLOCKED: "Account unlocked",
  SESSION_REVOKED: "Session revoked",
  DOSSIER_EXPORTED_PDF: "Case PDF exported",
  DOSSIERS_EXPORTED_CSV: "Cases CSV exported",
  AUDIT_EXPORTED_CSV: "Audit log CSV exported",
  VEHICLES_EXPORTED_CSV: "Fictional vehicles CSV exported",
  LOGOUT: "Signed out",
};

export function actionLabel(action: string, locale: Locale = "fr"): string {
  const dict = locale === "en" ? ACTION_LABELS_EN : ACTION_LABELS_FR;
  if (dict[action]) return dict[action];
  const text = action.replaceAll("_", " ").toLowerCase();
  return text.charAt(0).toUpperCase() + text.slice(1);
}
