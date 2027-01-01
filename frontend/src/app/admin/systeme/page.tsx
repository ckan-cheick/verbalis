"use client";

import React from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { LogOut, RefreshCw, ShieldCheck } from "lucide-react";
import { apiFetch, SecurityStatusInfo, StatsSummary, UserSessionItem } from "@/lib/api";
import { send } from "@/lib/admin";
import { intlLocale, translateRole, type Locale } from "@/lib/i18n";
import { formatDateTime, formatPct } from "@/lib/utils";
import { LanguageSwitcher, useI18n } from "@/components/i18n-provider";
import { PageHeader } from "@/components/admin/page-header";
import { Status } from "@/components/admin/status";
import { Button } from "@/components/keyframery/button";
import { motionStyle, PreferenceSwitcher } from "@/components/keyframery/preferences";
import { Skeleton } from "@/components/keyframery/skeleton";
import { Tabs, TabsList, TabsPanel, TabsTab } from "@/components/keyframery/tabs";
import { toast } from "@/components/keyframery/toast";
import { ThemeSwitcher } from "@/components/theme-provider";

interface Health {
  status: string;
  database_ok: boolean;
  minio_ok?: boolean;
  postgis_version: string | null;
  cameras_health?: {
    total: number;
    online: number;
    stale: number;
    error: number;
    idle: number;
  };
}

interface ChainCheck {
  valid: boolean;
  total_entries: number;
  broken_at_sequence?: number;
  reason?: string;
}

function Row({ label, hint, children }: { label: string; hint?: string; children: React.ReactNode }) {
  return (
    <div className="flex min-h-14 flex-wrap items-center justify-between gap-x-6 gap-y-1.5 border-b px-4 py-3 text-[13px] last:border-0">
      <div className="max-w-xl min-w-0">
        <p className="font-medium">{label}</p>
        {hint ? <p className="mt-0.5 text-xs leading-4 text-muted-foreground">{hint}</p> : null}
      </div>
      <div className="tabular-nums">{children}</div>
    </div>
  );
}

const box = "max-w-4xl rounded-lg border";
const days = (count: number | undefined, locale: Locale) =>
  count === undefined ? (
    <Skeleton className="h-3.5 w-14" />
  ) : locale === "en" ? (
    `${count} ${count > 1 ? "days" : "day"}`
  ) : (
    `${count} jour${count > 1 ? "s" : ""}`
  );
const percent = (ratio: number | undefined, locale: Locale) =>
  ratio === undefined ? <Skeleton className="h-3.5 w-12" /> : formatPct(ratio, locale);

const ROLE_CODE_BY_DISPLAY: Record<string, string> = {
  "Agent vérificateur": "AGENT",
  Superviseur: "SUPERVISOR",
  Administrateur: "ADMIN",
  Système: "SYSTEM",
};

function shortAgent(ua: string, locale: Locale): string {
  if (!ua) return locale === "en" ? "API client" : "Client API";
  if (ua.includes("Edg/")) return "Microsoft Edge";
  if (ua.includes("Chrome/")) return "Google Chrome";
  if (ua.includes("Firefox/")) return "Mozilla Firefox";
  if (ua.includes("Safari/")) return "Safari";
  return ua.slice(0, 40);
}

export default function SystemPage() {
  const { locale, tr } = useI18n();
  const queryClient = useQueryClient();
  const health = useQuery<Health, Error>({
    queryKey: ["health"],
    queryFn: () => apiFetch("/health/"),
    refetchInterval: 20_000,
  });
  const chain = useQuery<ChainCheck, Error>({ queryKey: ["audit-verify"], queryFn: () => apiFetch("/audit/verify/") });
  const stats = useQuery<StatsSummary, Error>({
    queryKey: ["stats-summary"],
    queryFn: () => apiFetch("/stats/summary/"),
  });
  const security = useQuery<SecurityStatusInfo, Error>({
    queryKey: ["security-status"],
    queryFn: () => apiFetch("/auth/security-status/"),
  });
  const sessions = useQuery<UserSessionItem[], Error>({
    queryKey: ["auth-sessions", "all"],
    queryFn: () => apiFetch("/auth/sessions/?all=true"),
    refetchInterval: 20_000,
  });

  const retention = stats.data?.retention_policy;
  const thresholds = stats.data?.supervision_thresholds;
  const camHealth = health.data?.cameras_health;
  const camAlerts = camHealth ? camHealth.error + camHealth.stale : 0;

  async function revokeSession(session: UserSessionItem) {
    try {
      await send("POST", `/auth/sessions/${session.id}/revoke/`);
      toast.success(tr("Session révoquée", "Session revoked"), { description: session.username });
      void queryClient.invalidateQueries({ queryKey: ["auth-sessions"] });
      void queryClient.invalidateQueries({ queryKey: ["security-status"] });
    } catch (err) {
      toast.error(tr("Révocation impossible", "Could not revoke session"), {
        description: err instanceof Error ? err.message : undefined,
      });
    }
  }

  return (
    <>
      <PageHeader
        title={tr("Système", "System")}
        description={tr(
          "L'état des services, la sécurité des accès, les règles de conservation et l'affichage de l'interface.",
          "Service health, access security, retention policies, and interface preferences."
        )}
      />

      <Tabs defaultValue="state">
        <div className="-mx-1 mb-4 overflow-x-auto px-1 py-0.5 [scrollbar-width:none]">
          <TabsList aria-label={tr("Sections du système", "System sections")}>
            <TabsTab value="state">{tr("État", "Status")}</TabsTab>
            <TabsTab value="security">{tr("Sécurité & Sessions", "Security & Sessions")}</TabsTab>
            <TabsTab value="rules">{tr("Règles", "Rules")}</TabsTab>
            <TabsTab value="display">{tr("Affichage", "Display")}</TabsTab>
          </TabsList>
        </div>

        <TabsPanel value="state">
          <div className={box}>
            <Row
              label={tr("API et base de données", "API and database")}
              hint={health.data?.postgis_version ? `PostGIS ${health.data.postgis_version}` : undefined}
            >
              {health.isPending ? (
                <Skeleton className="h-3.5 w-24" />
              ) : health.data?.database_ok ? (
                <Status tone="ok">{tr("En service", "Online")}</Status>
              ) : (
                <Status tone="danger">{tr("Indisponible", "Unavailable")}</Status>
              )}
            </Row>
            <Row
              label={tr("Stockage WORM (MinIO)", "WORM storage (MinIO)")}
              hint={tr(
                "Vérifie l'accessibilité du bucket de preuves immuables (Object Lock GOVERNANCE).",
                "Checks reachability of the immutable evidence bucket (Object Lock GOVERNANCE)."
              )}
            >
              {health.isPending ? (
                <Skeleton className="h-3.5 w-24" />
              ) : health.data?.minio_ok ? (
                <Status tone="ok">{tr("Connecté", "Connected")}</Status>
              ) : (
                <Status tone="warning">{tr("À vérifier", "Needs check")}</Status>
              )}
            </Row>
            <Row
              label={tr("Santé des caméras", "Camera health")}
              hint={
                camHealth
                  ? tr(
                      `${camHealth.total} configurée(s) : ${camHealth.online} en ligne, ${camHealth.stale} signal perdu, ${camHealth.error} en erreur, ${camHealth.idle} inactive(s).`,
                      `${camHealth.total} configured: ${camHealth.online} online, ${camHealth.stale} signal lost, ${camHealth.error} in error, ${camHealth.idle} idle.`
                    )
                  : tr("Surveillance de fraîcheur des flux directs.", "Live stream freshness monitoring.")
              }
            >
              {health.isPending ? (
                <Skeleton className="h-3.5 w-24" />
              ) : camHealth && camAlerts > 0 ? (
                <Status tone="warning">
                  {tr(
                    `${camAlerts} alerte${camAlerts > 1 ? "s" : ""}`,
                    `${camAlerts} ${camAlerts > 1 ? "alerts" : "alert"}`
                  )}
                </Status>
              ) : (
                <Status tone="ok">
                  {tr(`${camHealth?.online ?? 0} en ligne`, `${camHealth?.online ?? 0} online`)}
                </Status>
              )}
            </Row>
            <Row
              label={tr("Journal d'audit", "Audit log")}
              hint={
                chain.data
                  ? chain.data.valid
                    ? tr(
                        `${chain.data.total_entries.toLocaleString(intlLocale(locale))} entrées vérifiées : aucune n'a été modifiée ni retirée.`,
                        `${chain.data.total_entries.toLocaleString(intlLocale(locale))} entries verified: none were modified or removed.`
                      )
                    : tr(
                        `Rupture à l'entrée ${chain.data.broken_at_sequence} : ${chain.data.reason}`,
                        `Chain broken at entry ${chain.data.broken_at_sequence}: ${chain.data.reason}`
                      )
                  : tr(
                      "Recalcule la chaîne d'empreintes de toutes les entrées.",
                      "Recomputes the hash chain across all entries."
                    )
              }
            >
              {chain.isPending ? (
                <Skeleton className="h-3.5 w-24" />
              ) : chain.error ? (
                <Status tone="warning">{tr("Non vérifié", "Unverified")}</Status>
              ) : chain.data.valid ? (
                <Status tone="ok">{tr("Intègre", "Intact")}</Status>
              ) : (
                <Status tone="danger">{tr("Altéré", "Tampered")}</Status>
              )}
            </Row>
            <Row
              label={tr("Analyses vidéo", "Video analyses")}
              hint={tr(
                "Le nombre de vidéos en attente ou en cours d'analyse.",
                "Number of videos queued or currently being analyzed."
              )}
            >
              {stats.data ? (
                stats.data.jobs.pending + stats.data.jobs.processing
              ) : stats.error ? (
                tr("Inconnu", "Unknown")
              ) : (
                <Skeleton className="h-3.5 w-8" />
              )}
            </Row>
          </div>
          <Button className="mt-4" onClick={() => Promise.all([health.refetch(), chain.refetch(), stats.refetch()])}>
            <RefreshCw />
            {tr("Vérifier à nouveau", "Check again")}
          </Button>
        </TabsPanel>

        <TabsPanel value="security">
          <div className={box}>
            <Row
              label={tr("Hachage des mots de passe", "Password hashing")}
              hint={tr("Algorithme résistant au cassage matériel.", "Hardware-resistant password hashing algorithm.")}
            >
              <Status tone="ok">{security.data?.password_hasher ?? "Argon2id"}</Status>
            </Row>
            <Row
              label={tr("Double authentification (2FA TOTP)", "Two-factor authentication (2FA TOTP)")}
              hint={tr(
                "Exigée sur tous les comptes avant émission du JWT.",
                "Required on all accounts before issuing a JWT."
              )}
            >
              <Status tone="ok">{tr("Obligatoire", "Required")}</Status>
            </Row>
            <Row
              label={tr("Verrouillage anti-brute-force", "Brute-force lockout")}
              hint={tr(
                "Bloque temporairement le compte après échecs consécutifs (mot de passe ou 2FA).",
                "Temporarily locks the account after consecutive failures (password or 2FA)."
              )}
            >
              {security.data
                ? tr(
                    `${security.data.lockout_max_attempts} échecs → ${security.data.lockout_minutes} min`,
                    `${security.data.lockout_max_attempts} failures → ${security.data.lockout_minutes} min`
                  )
                : <Skeleton className="h-3.5 w-28" />}
            </Row>
            <Row
              label={tr("Limitation de débit (Rate limiting)", "Rate limiting")}
              hint={tr(
                "Requêtes maximales autorisées sur les endpoints d'authentification.",
                "Maximum allowed requests on authentication endpoints."
              )}
            >
              {security.data
                ? `Login ${security.data.throttle_rates.login ?? "—"} · 2FA ${security.data.throttle_rates.verify_2fa ?? "—"}`
                : <Skeleton className="h-3.5 w-28" />}
            </Row>
            <Row
              label={tr("Échecs de connexion (24h)", "Failed sign-ins (24h)")}
              hint={tr(
                "Tentatives invalides ou bloquées enregistrées dans le journal d'audit.",
                "Invalid or blocked attempts recorded in the audit log."
              )}
            >
              {security.data ? (
                <Status tone={security.data.failed_logins_24h > 10 ? "warning" : "ok"}>
                  {security.data.failed_logins_24h}
                </Status>
              ) : (
                <Skeleton className="h-3.5 w-12" />
              )}
            </Row>
            <Row
              label={tr("En-têtes de sécurité HTTP", "HTTP security headers")}
              hint={tr(
                "Protection anti-clickjacking, nosniff et politique Referrer.",
                "Clickjacking protection, nosniff, and Referrer policy."
              )}
            >
              {security.data ? (
                <span className="text-xs text-muted-foreground">
                  X-Frame: {security.data.security_headers.x_frame_options} · nosniff:{" "}
                  {security.data.security_headers.nosniff ? "ON" : "OFF"}
                </span>
              ) : (
                <Skeleton className="h-3.5 w-28" />
              )}
            </Row>
            <Row
              label={tr("Mode environnement", "Environment mode")}
              hint={tr(
                "En production, utilisez deploy/docker-compose.prod.yml (HTTPS Caddy, DEBUG=False, DEMO=false).",
                "In production, use deploy/docker-compose.prod.yml (HTTPS Caddy, DEBUG=False, DEMO=false)."
              )}
            >
              {security.data ? (
                security.data.debug_mode || security.data.demo_mode ? (
                  <Status tone="warning">{tr("Démonstration / Dev", "Demo / Dev")}</Status>
                ) : (
                  <Status tone="ok">{tr("Production", "Production")}</Status>
                )
              ) : (
                <Skeleton className="h-3.5 w-24" />
              )}
            </Row>
          </div>

          <section className="mt-6 max-w-4xl">
            <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
              <div>
                <h2 className="flex items-center gap-2 text-sm font-semibold">
                  <ShieldCheck className="size-4 text-primary" />
                  {tr("Sessions actives", "Active sessions")} ({sessions.data?.length ?? 0})
                </h2>
                <p className="text-xs text-muted-foreground">
                  {tr(
                    "Révoquer une session invalide immédiatement son jeton JWT et empêche son renouvellement.",
                    "Revoking a session immediately invalidates its JWT token and prevents refresh."
                  )}
                </p>
              </div>
              <Button size="sm" onClick={() => void sessions.refetch()}>
                <RefreshCw />
                {tr("Actualiser", "Refresh")}
              </Button>
            </div>

            <div className="overflow-x-auto rounded-lg border">
              <table className="w-full text-left text-[13px]">
                <thead className="border-b bg-muted/60 text-xs text-muted-foreground">
                  <tr>
                    <th className="px-3 py-2 font-medium">{tr("Utilisateur", "User")}</th>
                    <th className="px-3 py-2 font-medium">{tr("Adresse IP", "IP address")}</th>
                    <th className="px-3 py-2 font-medium">{tr("Navigateur", "Browser")}</th>
                    <th className="px-3 py-2 font-medium">{tr("Dernière activité", "Last activity")}</th>
                    <th className="px-3 py-2 text-right font-medium">{tr("Action", "Action")}</th>
                  </tr>
                </thead>
                <tbody className="divide-y">
                  {sessions.isPending ? (
                    <tr>
                      <td colSpan={5} className="px-3 py-6 text-center text-muted-foreground">
                        {tr("Chargement des sessions…", "Loading sessions…")}
                      </td>
                    </tr>
                  ) : (sessions.data ?? []).length === 0 ? (
                    <tr>
                      <td colSpan={5} className="px-3 py-6 text-center text-muted-foreground">
                        {tr("Aucune session suivie active.", "No active tracked sessions.")}
                      </td>
                    </tr>
                  ) : (
                    (sessions.data ?? []).map((s) => (
                      <tr key={s.id}>
                        <td className="px-3 py-2.5">
                          <div className="font-medium">{s.username}</div>
                          <div className="text-xs text-muted-foreground">
                            {translateRole(ROLE_CODE_BY_DISPLAY[s.role_display] ?? s.role_display, s.role_display, locale)}
                          </div>
                        </td>
                        <td className="px-3 py-2.5 font-mono text-xs">{s.ip_address || "—"}</td>
                        <td className="px-3 py-2.5 text-xs text-muted-foreground">
                          {shortAgent(s.user_agent, locale)}
                        </td>
                        <td className="px-3 py-2.5 whitespace-nowrap text-xs tabular-nums">
                          {formatDateTime(s.last_seen_at, locale)}
                        </td>
                        <td className="px-3 py-2.5 text-right whitespace-nowrap">
                          {s.is_current ? (
                            <Status tone="ok">{tr("Session actuelle", "Current session")}</Status>
                          ) : (
                            <Button
                              size="sm"
                              variant="destructive"
                              onClick={() => void revokeSession(s)}
                            >
                              <LogOut />
                              {tr("Révoquer", "Revoke")}
                            </Button>
                          )}
                        </td>
                      </tr>
                    ))
                  )}
                </tbody>
              </table>
            </div>
          </section>
        </TabsPanel>

        <TabsPanel value="rules">
          {stats.error ? (
            <p role="alert" className="text-sm text-destructive">
              {tr("Les règles n'ont pas pu être chargées :", "Could not load rules:")} {stats.error.message}
            </p>
          ) : (
            <div className={box}>
              <Row
                label={tr("Dossiers en cours", "Open cases")}
                hint={tr("Durée de conservation des preuves.", "Evidence retention period.")}
              >
                {days(retention?.default_days, locale)}
              </Row>
              <Row label={tr("Dossiers rejetés", "Rejected cases")}>{days(retention?.rejected_days, locale)}</Row>
              <Row label={tr("Dossiers validés", "Validated cases")}>{days(retention?.validated_days, locale)}</Row>
              <Row
                label={tr("Lecture de plaque", "Plate recognition")}
                hint={tr(
                  "Sous cette confiance, le dossier passe devant un superviseur.",
                  "Below this confidence level, the case is routed to a supervisor."
                )}
              >
                {percent(thresholds?.ocr_confidence_min, locale)}
              </Row>
              <Row
                label={tr("Contrôle qualité", "Quality control")}
                hint={tr(
                  "Part des autres dossiers envoyés au hasard en supervision.",
                  "Share of other cases randomly sampled for supervision."
                )}
              >
                {percent(thresholds?.qa_sample_rate, locale)}
              </Row>
            </div>
          )}
          <p className="mt-3 max-w-3xl text-[13px] text-muted-foreground">
            {locale === "en" ? (
              <>
                These values are configured in the server&apos;s{" "}
                <code className="rounded bg-muted px-1 py-0.5 text-xs">.env</code> file and take effect after restarting
                the API. Each violation&apos;s own threshold is configured in the Violations section.
              </>
            ) : (
              <>
                Ces valeurs se changent dans le fichier <code className="rounded bg-muted px-1 py-0.5 text-xs">.env</code> du
                serveur, puis au redémarrage de l&apos;API. Le seuil propre à chaque infraction se règle dans la section
                Infractions.
              </>
            )}
          </p>
        </TabsPanel>

        <TabsPanel value="display">
          <div className={box}>
            <Row
              label={tr("Langue", "Language")}
              hint={tr(
                "Choisissez la langue de l'interface (mémorisée pour ce navigateur).",
                "Choose the interface language (saved in this browser)."
              )}
            >
              <LanguageSwitcher />
            </Row>
            <Row
              label={tr("Thème", "Theme")}
              hint={tr(
                "Choisissez l'apparence claire, sombre ou alignée sur votre système (mémorisé pour ce navigateur).",
                "Choose light, dark, or system-matched appearance (saved in this browser)."
              )}
            >
              <ThemeSwitcher aria-label={tr("Thème de l'interface", "Interface theme")} />
            </Row>
            <Row
              label={tr("Animations", "Animations")}
              hint={tr(
                "Pour ce navigateur seulement. Si votre système demande moins d'animations, il reste prioritaire.",
                "For this browser only. If your OS requests reduced motion, it takes precedence."
              )}
            >
              <PreferenceSwitcher
                preference={motionStyle}
                aria-label={tr("Style des animations", "Animation style")}
                labels={{
                  subtle: tr("Discret", "Subtle"),
                  calm: tr("Calme", "Calm"),
                  springy: tr("Souple", "Springy"),
                  snappy: tr("Vif", "Snappy"),
                  playful: tr("Ludique", "Playful"),
                }}
              />
            </Row>
          </div>
        </TabsPanel>
      </Tabs>
    </>
  );
}
