export type Locale = "fr" | "en";

export const LOCALE_STORAGE_KEY = "sr_locale";

export function isLocale(value: string | null | undefined): value is Locale {
  return value === "fr" || value === "en";
}

export function getStoredLocale(): Locale {
  if (typeof window === "undefined") return "en";
  try {
    const stored = window.localStorage.getItem(LOCALE_STORAGE_KEY);
    if (isLocale(stored)) return stored;
  } catch {
    // Ignore storage access errors.
  }
  return "en";
}

export function intlLocale(locale: Locale): string {
  return locale === "en" ? "en-GB" : "fr-FR";
}

export function pickText(locale: Locale, fr: string, en: string): string {
  return locale === "en" ? en : fr;
}

const DOSSIER_STATUS_EN: Record<string, string> = {
  TO_REVIEW: "To review",
  PENDING_SUPERVISION: "Pending supervision",
  VALIDATED: "Validated",
  REJECTED: "Rejected",
};

export function translateDossierStatus(status: string, fallback: string, locale: Locale): string {
  if (locale === "fr") return fallback;
  return DOSSIER_STATUS_EN[status] ?? fallback;
}

const DECISION_OUTCOME_EN: Record<string, string> = {
  VALIDATED: "Validated",
  REJECTED: "Rejected",
  ESCALATED: "Escalated",
};

export function translateDecisionOutcome(outcome: string, fallback: string, locale: Locale): string {
  if (locale === "fr") return fallback;
  return DECISION_OUTCOME_EN[outcome] ?? fallback;
}

const DECISION_STAGE_EN: Record<string, string> = {
  AGENT_REVIEW: "Officer review",
  SUPERVISOR_REVIEW: "Supervisor review (4-eyes)",
};

export function translateDecisionStage(stage: string, fallback: string, locale: Locale): string {
  if (locale === "fr") return fallback;
  return DECISION_STAGE_EN[stage] ?? fallback;
}

const INFRACTION_EN: Record<string, string> = {
  NO_HELMET: "No motorcycle helmet",
  NO_HELMET_MOTO: "No motorcycle helmet",
  RED_LIGHT: "Red-light running",
  WRONG_WAY: "Wrong-way driving",
  NO_SEATBELT: "No seatbelt",
  PHONE_DRIVING: "Phone while driving",
  STOP_LINE: "Stop-line encroachment",
  ILLEGAL_PARKING: "Illegal parking",
  SPEEDING: "Speeding",
  EXCESS_SPEED: "Speeding",
};

const INFRACTION_SHORT_EN: Record<string, string> = {
  NO_HELMET: "No helmet",
  NO_HELMET_MOTO: "No helmet",
  RED_LIGHT: "Red light",
  WRONG_WAY: "Wrong way",
  NO_SEATBELT: "Seatbelt",
  PHONE_DRIVING: "Phone",
  STOP_LINE: "Stop line",
  ILLEGAL_PARKING: "Parking",
  SPEEDING: "Speeding",
  EXCESS_SPEED: "Speeding",
};

const INFRACTION_CATEGORY_GROUP_EN: Record<string, string> = {
  SECURITE_USAGER: "Road user safety",
  HELMET_PROTECTION: "Protective equipment",
  SIGNALISATION: "Traffic signals & right-of-way",
  CIRCULATION: "Traffic flow & parking",
  DIRECTION: "Traffic direction",
  CABIN_BEHAVIOR: "In-cabin behavior",
  PARKING: "Parking",
  VITESSE: "Speed",
  SPEED: "Speed",
  OTHER: "Other",
};

export function translateInfraction(code: string | null | undefined, fallback: string, locale: Locale): string {
  if (locale === "fr") return fallback;
  if (code && INFRACTION_EN[code]) return INFRACTION_EN[code];
  const byLabel: Record<string, string> = {
    "Absence de casque (moto)": "No motorcycle helmet",
    "Port du casque (moto)": "No motorcycle helmet",
    "Non-port du casque moto": "No motorcycle helmet",
    "Franchissement de feu rouge": "Red-light running",
    "Feu rouge": "Red-light running",
    "Circulation en sens interdit": "Wrong-way driving",
    "Sens interdit": "Wrong-way driving",
    "Non-port de la ceinture": "No seatbelt",
    "Téléphone au volant": "Phone while driving",
    "Franchissement ligne d'arrêt": "Stop-line encroachment",
    "Stationnement interdit": "Illegal parking",
    "Excès de vitesse": "Speeding",
  };
  return byLabel[fallback] ?? fallback;
}

export function translateInfractionShort(code: string | null | undefined, fallback: string, locale: Locale): string {
  if (locale === "fr") return fallback;
  if (code && INFRACTION_SHORT_EN[code]) return INFRACTION_SHORT_EN[code];
  return translateInfraction(code, fallback, locale);
}

export function translateCategoryGroup(group: string, fallback: string, locale: Locale): string {
  if (locale === "fr") return fallback;
  return INFRACTION_CATEGORY_GROUP_EN[group] ?? fallback;
}

const ROLE_EN: Record<string, string> = {
  AGENT: "Review officer",
  SUPERVISOR: "Supervisor",
  ADMIN: "Administrator",
  SYSTEM: "System",
};

export function translateRole(role: string, fallback: string, locale: Locale): string {
  if (locale === "fr") return fallback;
  return ROLE_EN[role] ?? fallback;
}

const MATCH_STATUS_EN: Record<string, string> = {
  EXACT: "Exact match",
  FUZZY: "Fuzzy match",
  NOT_FOUND: "Not found",
};

export function translateMatchStatus(status: string, fallback: string, locale: Locale): string {
  if (locale === "fr") return fallback;
  return MATCH_STATUS_EN[status] ?? fallback;
}

const EVIDENCE_KIND_EN: Record<string, string> = {
  CLIP_MP4: "MP4 video clip",
  SNAPSHOT_RAW: "Raw snapshot",
  SNAPSHOT_ANNOTATED: "AI-annotated snapshot",
  RIDER_CROP: "Rider crop",
  PLATE_CROP: "Plate crop",
  CITATION_PDF: "PDF citation notice",
};

export function translateEvidenceKind(kind: string, fallback: string, locale: Locale): string {
  if (locale === "fr") return fallback;
  return EVIDENCE_KIND_EN[kind] ?? fallback;
}

const JOB_STATUS_EN: Record<string, string> = {
  PENDING: "Pending",
  PROCESSING: "Processing",
  COMPLETED: "Completed",
  FAILED: "Failed",
};

export function translateJobStatus(status: string, fallback: string, locale: Locale): string {
  if (locale === "fr") return fallback;
  return JOB_STATUS_EN[status] ?? fallback;
}

const STREAM_STATUS_EN: Record<string, string> = {
  IDLE: "Idle",
  CONNECTING: "Connecting…",
  ONLINE: "Online",
  STALE: "Signal lost",
  ERROR: "Error",
};

export function translateStreamStatus(status: string, fallback: string, locale: Locale): string {
  if (locale === "fr") return fallback;
  return STREAM_STATUS_EN[status] ?? fallback;
}

const SITE_TYPE_EN: Record<string, string> = {
  CARREFOUR_FEUX: "Signalized intersection",
  ROND_POINT: "Roundabout",
  PONT: "Bridge / Overpass",
  AXE_ROUTIER: "Road corridor",
  PEAGE: "Toll booth",
  ZONE_SENSIBLE: "Sensitive zone (school/hospital)",
};

export function translateSiteType(siteType: string, fallback: string, locale: Locale): string {
  if (locale === "fr") return fallback;
  return SITE_TYPE_EN[siteType] ?? fallback;
}

const CAMERA_ROLE_EN: Record<string, string> = {
  OVERVIEW_INTERSECTION: "Intersection overview",
  REAR_PLATE: "Rear plate / Motorcycle",
  FRONT_WINDSHIELD: "Front windshield (seatbelt / phone)",
  RADAR_COUPLED: "Speed-radar coupled",
};

export function translateCameraRole(cameraRole: string, fallback: string, locale: Locale): string {
  if (locale === "fr") return fallback;
  return CAMERA_ROLE_EN[cameraRole] ?? fallback;
}

const DOC_TYPE_EN: Record<string, string> = {
  INSURANCE: "Third-party insurance (CIMA)",
  TECHNICAL_INSPECTION: "Technical inspection",
  VIGNETTE: "Road tax vignette",
  REGISTRATION_CARD: "Vehicle registration card",
};

const DOC_TYPE_SHORT_EN: Record<string, string> = {
  INSURANCE: "Insurance",
  TECHNICAL_INSPECTION: "Inspection",
  VIGNETTE: "Vignette",
  REGISTRATION_CARD: "Registration",
};

export function translateDocType(docType: string, fallback: string, locale: Locale, short = false): string {
  if (locale === "fr") return fallback;
  return (short ? DOC_TYPE_SHORT_EN[docType] : DOC_TYPE_EN[docType]) ?? fallback;
}

const DOC_ADMIN_STATUS_EN: Record<string, string> = {
  ACTIVE: "Active",
  PROVISIONAL: "Provisional (WW)",
  OPPOSITION: "Lien / Hold",
  STOLEN: "Reported stolen",
  SUSPENDED: "Suspended",
  NOT_APPLICABLE: "Not applicable",
};

export function translateDocAdminStatus(status: string, fallback: string, locale: Locale): string {
  if (locale === "fr") return fallback;
  return DOC_ADMIN_STATUS_EN[status] ?? fallback;
}

const DOC_COMPLIANCE_EN: Record<string, string> = {
  VALID: "Valid",
  EXPIRING_SOON: "Expiring soon",
  GRACE_PERIOD: "Grace period",
  EXPIRED: "Expired",
  ALERT: "Alert",
  NOT_APPLICABLE: "Not applicable",
  MISSING: "Missing",
  COMPLIANT: "Compliant",
  WARNING: "Needs attention",
  NON_COMPLIANT: "Expired",
};

export function translateDocCompliance(status: string, fallback: string, locale: Locale): string {
  if (locale === "fr") return fallback;
  return DOC_COMPLIANCE_EN[status] ?? fallback;
}

const REASON_CODE_EN: Record<string, string> = {
  CONFIRMED_VIOLATION: "Confirmed violation",
  CLEAR_VIOLATION: "Clear violation confirmed",
  HELMET_WORN: "Helmet worn (AI false positive)",
  FALSE_POSITIVE_HELMET: "Helmet worn (AI false positive)",
  FALSE_POSITIVE_AI: "AI false positive",
  NO_VIOLATION: "No violation observed",
  POOR_IMAGE_QUALITY: "Insufficient image quality",
  LOW_QUALITY: "Insufficient image quality",
  UNREADABLE_PLATE: "Unreadable or obscured plate",
  PLATE_UNREADABLE: "Unreadable or obscured plate",
  OCCLUDED: "Subject obscured / occluded",
  EXEMPT_VEHICLE: "Authorized / exempt vehicle",
  DUPLICATE: "Duplicate case",
  DOUBT_NEEDS_SUPERVISOR: "Doubtful case — needs supervisor review",
  LOW_CONFIDENCE: "Low AI confidence",
  OTHER: "Other reason",
};

export function translateReasonCode(code: string, fallback: string, locale: Locale): string {
  if (locale === "fr") return fallback;
  if (REASON_CODE_EN[code]) return REASON_CODE_EN[code];
  const byLabel: Record<string, string> = {
    "Infraction clairement constatée": "Violation clearly confirmed",
    "Casque présent (faux positif IA)": "Helmet worn (AI false positive)",
    "Qualité d'image insuffisante": "Insufficient image quality",
    "Plaque illisible ou masquée": "Unreadable or obscured plate",
    "Véhicule non concerné / hors champ": "Unaffected / out-of-frame vehicle",
    "Doublon d'un dossier existant": "Duplicate of an existing case",
    "Doute — demande de second avis": "Doubtful — second opinion requested",
    "Autre motif": "Other reason",
  };
  return byLabel[fallback] ?? fallback;
}

const PIPELINE_STATUS_EN: Record<string, string> = {
  ACTIVE_MVP: "Active in AI",
  TO_TRAIN: "Needs training",
  SCHEMA_READY: "Catalog only",
};

export function translatePipelineStatus(status: string, locale: Locale): string {
  if (locale === "en") return PIPELINE_STATUS_EN[status] ?? status;
  if (status === "ACTIVE_MVP") return "Actif en IA";
  if (status === "TO_TRAIN") return "À entraîner";
  if (status === "SCHEMA_READY") return "Catalogue seul";
  return status;
}

const PERMISSION_CATEGORY_EN: Record<string, string> = {
  Dossiers: "Cases",
  Vidéos: "Videos",
  Caméras: "Cameras",
  Sites: "Sites",
  Véhicules: "Vehicles",
  Infractions: "Violations",
  Audit: "Audit",
  Évaluation: "Evaluation",
  Utilisateurs: "Users",
  Rôles: "Roles",
  Statistiques: "Statistics",
  Système: "System",
};

export function translatePermissionCategory(category: string, locale: Locale): string {
  if (locale === "fr") return category;
  return PERMISSION_CATEGORY_EN[category] ?? category;
}
