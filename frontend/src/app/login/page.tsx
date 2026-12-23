"use client";

import React, { useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { FileSearch } from "lucide-react";
import { apiFetch, ApiError, AuthUser, DEMO_MODE, setAuthSession } from "@/lib/api";
import { generateTOTP } from "@/lib/totp";
import { TextField } from "@/components/admin/fields";
import { Notice } from "@/components/display";
import { Button } from "@/components/keyframery/button";
import { Field, FieldLabel } from "@/components/keyframery/field";
import { OTPInput, OTPInputGroup, OTPInputSeparator, OTPInputSlot } from "@/components/keyframery/otp-input";
import { ThemeToggle } from "@/components/theme-provider";

// Read directly from process.env so that a production build drops these accounts from the bundle.
const DEMO_ACCOUNTS = (process.env.NEXT_PUBLIC_DEMO_MODE || "true") !== "true" ? [] : [
  { username: "agent1", password: "AgentMVP!2026", role: "AGENT", label: "Agent vérificateur", secret: "JBSWY3DPEHPK3PXP" },
  { username: "superviseur1", password: "SuperMVP!2026", role: "SUPERVISOR", label: "Superviseur (2e validation)", secret: "KRSXG5CTMVRXEZLU" },
  { username: "admin1", password: "AdminMVP!2026", role: "ADMIN", label: "Administrateur", secret: "MFRGGZDFMZTWQ2LK" },
];

/** The button waits for the returned promise, so a form cannot be sent twice. */
const submit = (send: () => Promise<void>) => (event: { preventDefault: () => void; currentTarget: EventTarget | null }) => {
  event.preventDefault();
  if ((event.currentTarget as HTMLButtonElement).form?.reportValidity()) return send();
};

export default function LoginPage() {
  const router = useRouter();
  const [step, setStep] = useState<"credentials" | "totp">("credentials");
  const [username, setUsername] = useState(DEMO_ACCOUNTS[0]?.username ?? "");
  const [password, setPassword] = useState(DEMO_ACCOUNTS[0]?.password ?? "");
  const [challengeToken, setChallengeToken] = useState("");
  const [qrUrl, setQrUrl] = useState<string | null>(null);
  const [demoSecret, setDemoSecret] = useState<string | null>(null);
  const [totpCode, setTotpCode] = useState("");
  const [liveHint, setLiveHint] = useState<{ code: string; secondsRemaining: number } | null>(null);
  const [pendingUser, setPendingUser] = useState<{ username: string; role: string; role_display: string } | null>(null);
  const [error, setError] = useState("");

  useEffect(() => {
    if (!demoSecret || step !== "totp") {
      setLiveHint(null);
      return;
    }
    let active = true;
    const tick = async () => {
      try {
        const res = await generateTOTP(demoSecret);
        if (active) setLiveHint(res);
      } catch {
        // ignore Web Crypto unavailability
      }
    };
    tick();
    const timer = setInterval(tick, 1000);
    return () => {
      active = false;
      clearInterval(timer);
    };
  }, [demoSecret, step]);

  async function handleLoginSubmit() {
    setError("");
    try {
      const resp = await apiFetch<{
        mfa_required: boolean;
        mfa_challenge_token: string;
        qr_code_data_url?: string;
        demo_totp_secret?: string;
        user: { username: string; role: string; role_display: string };
      }>("/auth/login/", {
        method: "POST",
        body: JSON.stringify({ username, password }),
      });
      setChallengeToken(resp.mfa_challenge_token);
      setQrUrl(resp.qr_code_data_url || null);
      setDemoSecret(resp.demo_totp_secret || null);
      setPendingUser(resp.user);
      setStep("totp");
    } catch (err) {
      setError(err instanceof ApiError ? err.message : "Erreur de connexion au serveur API.");
    }
  }

  async function handleTotpSubmit() {
    setError("");
    try {
      const resp = await apiFetch<{
        access: string;
        refresh: string;
        user: AuthUser;
      }>("/auth/verify-2fa/", {
        method: "POST",
        body: JSON.stringify({ mfa_challenge_token: challengeToken, totp_code: totpCode }),
      });
      setAuthSession(resp.access, resp.refresh, resp.user);
      router.push("/");
    } catch (err) {
      setError(err instanceof ApiError ? err.message : "Code 2FA invalide.");
    }
  }

  function fillDemo(acc: (typeof DEMO_ACCOUNTS)[number]) {
    setUsername(acc.username);
    setPassword(acc.password);
    setStep("credentials");
    setError("");
  }

  return (
    <div className="flex h-dvh flex-col overflow-hidden bg-background">
      <div className="mali-flag-bar h-[3px] shrink-0" />
      <div className="grid min-h-0 flex-1 overflow-hidden md:grid-cols-2">
        <aside className="relative hidden h-full min-h-0 overflow-hidden bg-slate-950 md:block">
          <img
            src="/images/auth-hero.jpg"
            alt="Carrefour urbain à Bamako au crépuscule"
            className="h-full w-full object-cover object-center"
          />
          <div
            aria-hidden="true"
            className="absolute inset-0 bg-gradient-to-t from-slate-950/90 via-slate-950/30 to-slate-950/15"
          />
          <div className="absolute inset-x-0 bottom-0 flex flex-col gap-3 p-8 text-white lg:p-10">
            <div className="flex items-center gap-2.5">
              <span className="grid size-9 place-items-center rounded-lg bg-primary text-primary-foreground shadow-sm">
                <FileSearch className="size-[18px]" />
              </span>
              <span className="text-sm font-semibold tracking-tight text-white/95">
                Surveillance Mali
              </span>
            </div>
            <div className="max-w-md space-y-1.5">
              <p className="text-xl leading-snug font-semibold tracking-tight lg:text-2xl">
                L&apos;IA signale, l&apos;agent décide.
              </p>
              <p className="text-sm leading-relaxed text-white/75">
                Plateforme de surveillance routière assistée avec validation humaine obligatoire et traçabilité cryptographique.
              </p>
            </div>
          </div>
        </aside>

        <main className="relative flex h-full min-h-0 flex-col items-center justify-center overflow-y-auto px-6 py-6 sm:px-10">
          <div className="absolute top-4 right-4 z-10">
            <ThemeToggle />
          </div>
          <div className="w-full max-w-sm">
            <span className="mb-4 grid size-10 place-items-center rounded-lg bg-primary text-primary-foreground md:hidden">
              <FileSearch className="size-5" />
            </span>
            <h1 className="text-xl font-semibold tracking-tight">
              {step === "credentials" ? "Surveillance Mali" : "Code de vérification"}
            </h1>
            <p className="mt-1 text-sm text-muted-foreground">
              {step === "credentials"
                ? "Connectez-vous pour examiner les dossiers."
                : `Saisissez le code à 6 chiffres de votre application pour ${pendingUser?.username}.`}
            </p>

            {error ? (
              <Notice tone="danger" className="mt-4">
                {error}
              </Notice>
            ) : null}

            {step === "credentials" ? (
              <form onSubmit={(event) => event.preventDefault()} className="mt-5 grid gap-3.5">
                <TextField name="username" label="Identifiant" value={username} onChange={setUsername} autoComplete="username" spellCheck={false} required plain />
                <TextField name="password" label="Mot de passe" type="password" value={password} onChange={setPassword} autoComplete="current-password" required plain />
                <Button type="submit" variant="primary" size="lg" className="mt-1 w-full" pendingAnnouncement="Vérification en cours" onClick={submit(handleLoginSubmit)}>
                  Continuer
                </Button>
              </form>
            ) : (
              <form onSubmit={(event) => event.preventDefault()} className="mt-5 grid gap-4">
                {qrUrl ? (
                  <div className="flex items-center gap-4 rounded-lg border p-3">
                    <img src={qrUrl} alt="QR code à scanner" className="size-24 shrink-0" />
                    <p className="text-[13px] text-muted-foreground">
                      Première connexion : scannez ce code avec Google Authenticator ou FreeOTP.
                    </p>
                  </div>
                ) : null}

                <Field name="totp_code">
                  <FieldLabel>Code à 6 chiffres</FieldLabel>
                  <OTPInput maxLength={6} value={totpCode} onValueChange={setTotpCode} autoFocus required>
                    <OTPInputGroup>
                      <OTPInputSlot index={0} />
                      <OTPInputSlot index={1} />
                      <OTPInputSlot index={2} />
                    </OTPInputGroup>
                    <OTPInputSeparator />
                    <OTPInputGroup>
                      <OTPInputSlot index={3} />
                      <OTPInputSlot index={4} />
                      <OTPInputSlot index={5} />
                    </OTPInputGroup>
                  </OTPInput>
                </Field>

                {DEMO_MODE && liveHint ? (
                  <div className="flex items-center justify-between gap-3 rounded-lg bg-muted px-3 py-2 text-[13px]">
                    <span>
                      Code de démonstration <span className="font-semibold tabular-nums">{liveHint.code}</span>
                      <span className="text-muted-foreground tabular-nums">, encore {liveHint.secondsRemaining} s</span>
                    </span>
                    <Button size="sm" onClick={() => setTotpCode(liveHint.code)}>
                      Remplir
                    </Button>
                  </div>
                ) : null}

                <div className="flex gap-2">
                  <Button
                    size="lg"
                    onClick={() => {
                      setStep("credentials");
                      setTotpCode("");
                      setError("");
                    }}
                  >
                    Retour
                  </Button>
                  <Button type="submit" variant="primary" size="lg" className="flex-1" disabled={totpCode.length !== 6} pendingAnnouncement="Vérification en cours" onClick={submit(handleTotpSubmit)}>
                    Se connecter
                  </Button>
                </div>
              </form>
            )}

            {DEMO_MODE && step === "credentials" ? (
              <section className="mt-6 border-t pt-4">
                <h2 className="mb-2 text-[13px] font-medium">Comptes de démonstration</h2>
                <ul className="divide-y rounded-lg border text-[13px]">
                  {DEMO_ACCOUNTS.map((account) => (
                    <li key={account.username}>
                      <button
                        type="button"
                        onClick={() => fillDemo(account)}
                        className="flex w-full cursor-pointer items-center justify-between gap-3 px-3 py-2 text-left outline-none hover:bg-muted/60 focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset"
                      >
                        <span className="font-medium">{account.username}</span>
                        <span className="text-muted-foreground">{account.label}</span>
                      </button>
                    </li>
                  ))}
                </ul>
              </section>
            ) : null}

            <p className="mt-5 text-xs text-muted-foreground">
              Version d&apos;essai, données fictives uniquement. L&apos;IA signale, l&apos;agent décide : aucune sanction automatique.
            </p>
          </div>
        </main>
      </div>
    </div>
  );
}
