"use client";

import React from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { LogOut, RefreshCw, ShieldCheck } from "lucide-react";
import { apiFetch, SecurityStatusInfo, StatsSummary, UserSessionItem } from "@/lib/api";
import { send } from "@/lib/admin";
import { formatDateTime } from "@/lib/utils";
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
const days = (count: number | undefined) =>
  count === undefined ? <Skeleton className="h-3.5 w-14" /> : `${count} jour${count > 1 ? "s" : ""}`;
const percent = (ratio: number | undefined) =>
  ratio === undefined ? <Skeleton className="h-3.5 w-12" /> : `${Math.round(ratio * 100)} %`;

function shortAgent(ua: string): string {
  if (!ua) return "Client API";
  if (ua.includes("Edg/")) return "Microsoft Edge";
  if (ua.includes("Chrome/")) return "Google Chrome";
  if (ua.includes("Firefox/")) return "Mozilla Firefox";
  if (ua.includes("Safari/")) return "Safari";
  return ua.slice(0, 40);
}

export default function SystemPage() {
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

  async function revokeSession(session: UserSessionItem) {
    try {
      await send("POST", `/auth/sessions/${session.id}/revoke/`);
      toast.success("Session révoquée", { description: session.username });
      void queryClient.invalidateQueries({ queryKey: ["auth-sessions"] });
      void queryClient.invalidateQueries({ queryKey: ["security-status"] });
    } catch (err) {
      toast.error("Révocation impossible", {
        description: err instanceof Error ? err.message : undefined,
      });
    }
  }

  return (
    <>
      <PageHeader
        title="Système"
        description="L'état des services, la sécurité des accès, les règles de conservation et l'affichage de l'interface."
      />

      <Tabs defaultValue="state">
        <div className="-mx-1 mb-4 overflow-x-auto px-1 py-0.5 [scrollbar-width:none]">
          <TabsList aria-label="Sections du système">
            <TabsTab value="state">État</TabsTab>
            <TabsTab value="security">Sécurité &amp; Sessions</TabsTab>
            <TabsTab value="rules">Règles</TabsTab>
            <TabsTab value="display">Affichage</TabsTab>
          </TabsList>
        </div>

        <TabsPanel value="state">
          <div className={box}>
            <Row label="API et base de données" hint={health.data?.postgis_version ? `PostGIS ${health.data.postgis_version}` : undefined}>
              {health.isPending ? (
                <Skeleton className="h-3.5 w-24" />
              ) : health.data?.database_ok ? (
                <Status tone="ok">En service</Status>
              ) : (
                <Status tone="danger">Indisponible</Status>
              )}
            </Row>
            <Row
              label="Stockage WORM (MinIO)"
              hint="Vérifie l'accessibilité du bucket de preuves immuables (Object Lock GOVERNANCE)."
            >
              {health.isPending ? (
                <Skeleton className="h-3.5 w-24" />
              ) : health.data?.minio_ok ? (
                <Status tone="ok">Connecté</Status>
              ) : (
                <Status tone="warning">À vérifier</Status>
              )}
            </Row>
            <Row
              label="Santé des caméras"
              hint={
                camHealth
                  ? `${camHealth.total} configurée(s) : ${camHealth.online} en ligne, ${camHealth.stale} signal perdu, ${camHealth.error} en erreur, ${camHealth.idle} inactive(s).`
                  : "Surveillance de fraîcheur des flux directs."
              }
            >
              {health.isPending ? (
                <Skeleton className="h-3.5 w-24" />
              ) : camHealth && (camHealth.error > 0 || camHealth.stale > 0) ? (
                <Status tone="warning">
                  {camHealth.error + camHealth.stale} alerte{camHealth.error + camHealth.stale > 1 ? "s" : ""}
                </Status>
              ) : (
                <Status tone="ok">{camHealth?.online ?? 0} en ligne</Status>
              )}
            </Row>
            <Row
              label="Journal d'audit"
              hint={
                chain.data
                  ? chain.data.valid
                    ? `${chain.data.total_entries.toLocaleString("fr-FR")} entrées vérifiées : aucune n'a été modifiée ni retirée.`
                    : `Rupture à l'entrée ${chain.data.broken_at_sequence} : ${chain.data.reason}`
                  : "Recalcule la chaîne d'empreintes de toutes les entrées."
              }
            >
              {chain.isPending ? (
                <Skeleton className="h-3.5 w-24" />
              ) : chain.error ? (
                <Status tone="warning">Non vérifié</Status>
              ) : chain.data.valid ? (
                <Status tone="ok">Intègre</Status>
              ) : (
                <Status tone="danger">Altéré</Status>
              )}
            </Row>
            <Row label="Analyses vidéo" hint="Le nombre de vidéos en attente ou en cours d'analyse.">
              {stats.data ? stats.data.jobs.pending + stats.data.jobs.processing : stats.error ? "Inconnu" : <Skeleton className="h-3.5 w-8" />}
            </Row>
          </div>
          <Button className="mt-4" onClick={() => Promise.all([health.refetch(), chain.refetch(), stats.refetch()])}>
            <RefreshCw />
            Vérifier à nouveau
          </Button>
        </TabsPanel>

        <TabsPanel value="security">
          <div className={box}>
            <Row label="Hachage des mots de passe" hint="Algorithme résistant au cassage matériel.">
              <Status tone="ok">{security.data?.password_hasher ?? "Argon2id"}</Status>
            </Row>
            <Row label="Double authentification (2FA TOTP)" hint="Exigée sur tous les comptes avant émission du JWT.">
              <Status tone="ok">Obligatoire</Status>
            </Row>
            <Row label="Verrouillage anti-brute-force" hint="Bloque temporairement le compte après échecs consécutifs (mot de passe ou 2FA).">
              {security.data
                ? `${security.data.lockout_max_attempts} échecs → ${security.data.lockout_minutes} min`
                : <Skeleton className="h-3.5 w-28" />}
            </Row>
            <Row label="Limitation de débit (Rate limiting)" hint="Requêtes maximales autorisées sur les endpoints d'authentification.">
              {security.data
                ? `Login ${security.data.throttle_rates.login ?? "—"} · 2FA ${security.data.throttle_rates.verify_2fa ?? "—"}`
                : <Skeleton className="h-3.5 w-28" />}
            </Row>
            <Row label="Échecs de connexion (24h)" hint="Tentatives invalides ou bloquées enregistrées dans le journal d'audit.">
              {security.data ? (
                <Status tone={security.data.failed_logins_24h > 10 ? "warning" : "ok"}>
                  {security.data.failed_logins_24h}
                </Status>
              ) : (
                <Skeleton className="h-3.5 w-12" />
              )}
            </Row>
            <Row label="En-têtes de sécurité HTTP" hint="Protection anti-clickjacking, nosniff et politique Referrer.">
              {security.data ? (
                <span className="text-xs text-muted-foreground">
                  X-Frame: {security.data.security_headers.x_frame_options} · nosniff:{" "}
                  {security.data.security_headers.nosniff ? "ON" : "OFF"}
                </span>
              ) : (
                <Skeleton className="h-3.5 w-28" />
              )}
            </Row>
            <Row label="Mode environnement" hint="En production, utilisez deploy/docker-compose.prod.yml (HTTPS Caddy, DEBUG=False, DEMO=false).">
              {security.data ? (
                security.data.debug_mode || security.data.demo_mode ? (
                  <Status tone="warning">Démonstration / Dev</Status>
                ) : (
                  <Status tone="ok">Production</Status>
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
                  Sessions actives ({sessions.data?.length ?? 0})
                </h2>
                <p className="text-xs text-muted-foreground">
                  Révoquer une session invalide immédiatement son jeton JWT et empêche son renouvellement.
                </p>
              </div>
              <Button size="sm" onClick={() => void sessions.refetch()}>
                <RefreshCw />
                Actualiser
              </Button>
            </div>

            <div className="overflow-x-auto rounded-lg border">
              <table className="w-full text-left text-[13px]">
                <thead className="border-b bg-muted/60 text-xs text-muted-foreground">
                  <tr>
                    <th className="px-3 py-2 font-medium">Utilisateur</th>
                    <th className="px-3 py-2 font-medium">Adresse IP</th>
                    <th className="px-3 py-2 font-medium">Navigateur</th>
                    <th className="px-3 py-2 font-medium">Dernière activité</th>
                    <th className="px-3 py-2 text-right font-medium">Action</th>
                  </tr>
                </thead>
                <tbody className="divide-y">
                  {sessions.isPending ? (
                    <tr>
                      <td colSpan={5} className="px-3 py-6 text-center text-muted-foreground">
                        Chargement des sessions…
                      </td>
                    </tr>
                  ) : (sessions.data ?? []).length === 0 ? (
                    <tr>
                      <td colSpan={5} className="px-3 py-6 text-center text-muted-foreground">
                        Aucune session suivie active.
                      </td>
                    </tr>
                  ) : (
                    (sessions.data ?? []).map((s) => (
                      <tr key={s.id}>
                        <td className="px-3 py-2.5">
                          <div className="font-medium">{s.username}</div>
                          <div className="text-xs text-muted-foreground">{s.role_display}</div>
                        </td>
                        <td className="px-3 py-2.5 font-mono text-xs">{s.ip_address || "—"}</td>
                        <td className="px-3 py-2.5 text-xs text-muted-foreground">{shortAgent(s.user_agent)}</td>
                        <td className="px-3 py-2.5 whitespace-nowrap text-xs tabular-nums">
                          {formatDateTime(s.last_seen_at)}
                        </td>
                        <td className="px-3 py-2.5 text-right whitespace-nowrap">
                          {s.is_current ? (
                            <Status tone="ok">Session actuelle</Status>
                          ) : (
                            <Button
                              size="sm"
                              variant="destructive"
                              onClick={() => void revokeSession(s)}
                            >
                              <LogOut />
                              Révoquer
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
            <p role="alert" className="text-sm text-destructive">Les règles n&apos;ont pas pu être chargées : {stats.error.message}</p>
          ) : (
            <div className={box}>
              <Row label="Dossiers en cours" hint="Durée de conservation des preuves.">{days(retention?.default_days)}</Row>
              <Row label="Dossiers rejetés">{days(retention?.rejected_days)}</Row>
              <Row label="Dossiers validés">{days(retention?.validated_days)}</Row>
              <Row label="Lecture de plaque" hint="Sous cette confiance, le dossier passe devant un superviseur.">
                {percent(thresholds?.ocr_confidence_min)}
              </Row>
              <Row label="Contrôle qualité" hint="Part des autres dossiers envoyés au hasard en supervision.">
                {percent(thresholds?.qa_sample_rate)}
              </Row>
            </div>
          )}
          <p className="mt-3 max-w-3xl text-[13px] text-muted-foreground">
            Ces valeurs se changent dans le fichier <code className="rounded bg-muted px-1 py-0.5 text-xs">.env</code> du serveur, puis au
            redémarrage de l&apos;API. Le seuil propre à chaque infraction se règle dans la section Infractions.
          </p>
        </TabsPanel>

        <TabsPanel value="display">
          <div className={box}>
            <Row
              label="Thème"
              hint="Choisissez l'apparence claire, sombre ou alignée sur votre système (mémorisé pour ce navigateur)."
            >
              <ThemeSwitcher aria-label="Thème de l'interface" />
            </Row>
            <Row label="Animations" hint="Pour ce navigateur seulement. Si votre système demande moins d'animations, il reste prioritaire.">
              <PreferenceSwitcher
                preference={motionStyle}
                aria-label="Style des animations"
                labels={{ subtle: "Discret", calm: "Calme", springy: "Souple", snappy: "Vif", playful: "Ludique" }}
              />
            </Row>
          </div>
        </TabsPanel>
      </Tabs>
    </>
  );
}
