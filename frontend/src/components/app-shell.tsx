"use client";

import React, { useEffect, useState } from "react";
import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import {
  BarChart3,
  Camera,
  CarFront,
  ChevronsUpDown,
  ClipboardCheck,
  FileSearch,
  Film,
  KeyRound,
  LayoutDashboard,
  LayoutGrid,
  LogOut,
  Map as MapIcon,
  MapPin,
  Scale,
  ScrollText,
  Settings2,
  Shield,
  ShieldCheck,
  UserCheck,
  Users,
} from "lucide-react";
import {
  ApiError,
  apiFetch,
  AuthUser,
  clearAuthSession,
  getStoredToken,
  getStoredUser,
  hasAnyPermission,
  StatsSummary,
  updateStoredUser,
} from "@/lib/api";
import { translateRole } from "@/lib/i18n";
import { TextField } from "@/components/admin/fields";
import { FormDialog, useDialogTarget } from "@/components/admin/form-dialog";
import { LanguageToggle, useI18n } from "@/components/i18n-provider";
import { toast } from "@/components/keyframery/toast";
import { ThemeToggle } from "@/components/theme-provider";
import {
  Menu,
  MenuContent,
  MenuGroup,
  MenuGroupLabel,
  MenuItem,
  MenuItemIcon,
  MenuTrigger,
} from "@/components/keyframery/menu";
import {
  Sidebar,
  SidebarContent,
  SidebarFooter,
  SidebarGroup,
  SidebarGroupContent,
  SidebarGroupLabel,
  SidebarHeader,
  SidebarInset,
  SidebarLabel,
  SidebarMenu,
  SidebarMenuBadge,
  SidebarMenuButton,
  SidebarMenuItem,
  SidebarProvider,
  SidebarTrigger,
  useSidebar,
} from "@/components/keyframery/sidebar";

interface NavItem {
  href: string;
  labelFr: string;
  labelEn: string;
  icon: React.ElementType;
  badge?: "to_review" | "pending_supervision";
  anyOf?: string[];
}

interface NavGroup {
  labelFr: string;
  labelEn: string;
  items: NavItem[];
}

const NAV_GROUPS: NavGroup[] = [
  {
    labelFr: "Traitement",
    labelEn: "Review",
    items: [
      { href: "/", labelFr: "Dossiers", labelEn: "Cases", icon: ClipboardCheck, badge: "to_review", anyOf: ["dossiers:view"] },
      {
        href: "/supervision",
        labelFr: "Supervision",
        labelEn: "Supervision",
        icon: UserCheck,
        badge: "pending_supervision",
        anyOf: ["dossiers:supervise", "dossiers:view"],
      },
      { href: "/videos", labelFr: "Vidéos et analyse", labelEn: "Videos & Analysis", icon: Film, anyOf: ["videos:submit"] },
    ],
  },
  {
    labelFr: "Contrôle",
    labelEn: "Monitoring",
    items: [
      {
        href: "/direct",
        labelFr: "Mur vidéo",
        labelEn: "Video Wall",
        icon: LayoutGrid,
        anyOf: ["cameras:view", "cameras:stream", "cameras:manage"],
      },
      {
        href: "/cameras",
        labelFr: "Carte du territoire",
        labelEn: "Territory Map",
        icon: MapIcon,
        anyOf: ["cameras:view", "cameras:manage", "sites:manage"],
      },
      { href: "/audit", labelFr: "Journal d'audit", labelEn: "Audit Log", icon: ScrollText, anyOf: ["audit:view"] },
      { href: "/evaluation", labelFr: "Évaluation de l'IA", labelEn: "AI Evaluation", icon: BarChart3, anyOf: ["evaluation:view"] },
    ],
  },
  {
    labelFr: "Administration",
    labelEn: "Administration",
    items: [
      { href: "/admin", labelFr: "Vue d'ensemble", labelEn: "Overview", icon: LayoutDashboard, anyOf: ["stats:overview"] },
      { href: "/admin/utilisateurs", labelFr: "Utilisateurs", labelEn: "Users", icon: Users, anyOf: ["users:manage"] },
      { href: "/admin/roles", labelFr: "Rôles et permissions", labelEn: "Roles & Permissions", icon: Shield, anyOf: ["roles:manage"] },
      { href: "/admin/sites", labelFr: "Sites de contrôle", labelEn: "Monitoring Sites", icon: MapPin, anyOf: ["sites:manage"] },
      { href: "/admin/cameras", labelFr: "Caméras", labelEn: "Cameras", icon: Camera, anyOf: ["cameras:manage"] },
      { href: "/admin/infractions", labelFr: "Infractions", labelEn: "Violations", icon: Scale, anyOf: ["infractions:manage"] },
      {
        href: "/admin/vehicules",
        labelFr: "Véhicules",
        labelEn: "Vehicles",
        icon: CarFront,
        anyOf: ["vehicles:manage", "vehicle_docs:manage"],
      },
      {
        href: "/admin/systeme",
        labelFr: "Système",
        labelEn: "System",
        icon: Settings2,
        anyOf: ["stats:overview", "users:manage", "roles:manage"],
      },
    ],
  },
];

function isCurrent(href: string, pathname: string): boolean {
  if (href === "/") return pathname === "/" || pathname.startsWith("/dossiers");
  if (href === "/admin") return pathname === "/admin";
  return pathname === href || pathname.startsWith(`${href}/`);
}

function ShellTrigger() {
  const { collapsed, isMobile, openMobile } = useSidebar();
  const { tr } = useI18n();
  const open = isMobile ? openMobile : !collapsed;
  return <SidebarTrigger aria-label={open ? tr("Réduire le menu", "Collapse sidebar") : tr("Ouvrir le menu", "Open sidebar")} className="-ml-1.5" />;
}

const EMPTY_PASSWORDS = { current_password: "", password: "", confirmation: "" };

function PasswordDialog({ open, visit, onOpenChange }: { open: boolean; visit: number; onOpenChange: (open: boolean) => void }) {
  const { tr } = useI18n();
  return (
    <FormDialog
      open={open}
      visit={visit}
      onOpenChange={onOpenChange}
      title={tr("Changer mon mot de passe", "Change my password")}
      description={tr("Vos sessions ouvertes sur d'autres appareils seront fermées.", "Your open sessions on other devices will be signed out.")}
      submitLabel={tr("Changer le mot de passe", "Change password")}
      fields={["current_password", "password", "confirmation"]}
      initial={EMPTY_PASSWORDS}
      onSubmit={async ({ current_password, password, confirmation }) => {
        if (password !== confirmation) {
          const message = tr("Les deux mots de passe sont différents.", "The two passwords do not match.");
          throw new ApiError(message, 400, { confirmation: message });
        }
        await apiFetch("/auth/change-password/", {
          method: "POST",
          body: JSON.stringify({ current_password, password }),
        });
        toast.success(tr("Mot de passe changé", "Password updated"));
      }}
    >
      {({ values, errors, set }) => (
        <>
          <TextField
            className="sm:col-span-2"
            name="current_password"
            label={tr("Mot de passe actuel", "Current password")}
            type="password"
            autoComplete="current-password"
            required
            value={values.current_password}
            onChange={(value) => set("current_password", value)}
            error={errors.current_password}
          />
          <TextField
            className="sm:col-span-2"
            name="password"
            label={tr("Nouveau mot de passe", "New password")}
            hint={tr("Au moins 8 caractères.", "At least 8 characters.")}
            type="password"
            autoComplete="new-password"
            minLength={8}
            required
            value={values.password}
            onChange={(value) => set("password", value)}
            error={errors.password}
          />
          <TextField
            className="sm:col-span-2"
            name="confirmation"
            label={tr("Confirmer le nouveau mot de passe", "Confirm new password")}
            type="password"
            autoComplete="new-password"
            required
            value={values.confirmation}
            onChange={(value) => set("confirmation", value)}
            error={errors.confirmation}
          />
        </>
      )}
    </FormDialog>
  );
}

export function AppShell({ children }: { children: React.ReactNode }) {
  const pathname = usePathname();
  const router = useRouter();
  const queryClient = useQueryClient();
  const { locale, tr } = useI18n();
  const [user, setUser] = useState<AuthUser | null>(null);
  const isLogin = pathname === "/login";
  const password = useDialogTarget<null>();

  useEffect(() => {
    if (isLogin) {
      setUser(null);
      return;
    }
    const stored = getStoredUser();
    if (!getStoredToken() || !stored) {
      router.replace("/login");
      return;
    }
    setUser(stored);
  }, [isLogin, router]);

  const { data: freshUser } = useQuery<AuthUser>({
    queryKey: ["auth-me"],
    queryFn: () => apiFetch("/auth/me/"),
    enabled: Boolean(user),
    staleTime: 30_000,
    refetchInterval: 60_000,
  });

  useEffect(() => {
    if (freshUser) {
      updateStoredUser(freshUser);
      setUser(freshUser);
    }
  }, [freshUser]);

  const { data: stats } = useQuery<StatsSummary>({
    queryKey: ["stats-summary"],
    queryFn: () => apiFetch("/stats/summary/"),
    enabled: Boolean(user && hasAnyPermission(user, ["dossiers:view", "dossiers:supervise", "stats:overview"])),
    refetchInterval: 20_000,
  });

  async function handleLogout() {
    try {
      await apiFetch("/auth/logout/", { method: "POST" });
    } catch {
      // ignore network errors on logout
    }
    clearAuthSession();
    setUser(null);
    queryClient.clear();
    router.push("/login");
  }

  if (isLogin) return children;

  if (!user) {
    return (
      <div className="flex min-h-dvh flex-col items-center justify-center gap-3 text-muted-foreground">
        <ShieldCheck className="size-7 text-primary" />
        <p className="text-sm">{tr("Vérification de la session…", "Checking session…")}</p>
      </div>
    );
  }

  const groups = NAV_GROUPS.map((group) => ({
    label: tr(group.labelFr, group.labelEn),
    items: group.items
      .filter((item) => !item.anyOf || hasAnyPermission(user, item.anyOf))
      .map((item) => ({ ...item, label: tr(item.labelFr, item.labelEn) })),
  })).filter((group) => group.items.length > 0);
  const fullName = [user.first_name, user.last_name].filter(Boolean).join(" ") || user.username;
  const roleDisplay = translateRole(user.role, user.role_display, locale);

  return (
    <div className="flex h-dvh flex-col">
      <div className="mali-flag-bar h-[3px] shrink-0" />
      <SidebarProvider mobileBreakpoint={900} className="min-h-0 flex-1 overflow-hidden">
        <Sidebar>
          <SidebarHeader className="h-14 px-3">
            <Link
              href="/"
              className="flex min-w-0 items-center gap-2.5 rounded-lg outline-none focus-visible:ring-2 focus-visible:ring-ring"
            >
              <span className="grid size-8 shrink-0 place-items-center rounded-lg bg-primary text-primary-foreground">
                <FileSearch className="size-[18px]" />
              </span>
              <span className="truncate text-sm font-semibold tracking-tight group-data-collapsed/sidebar:hidden">
                Verbalis
              </span>
            </Link>
          </SidebarHeader>

          <SidebarContent>
            <nav aria-label={tr("Navigation principale", "Main navigation")} className="contents">
              {groups.map((group) => (
                <SidebarGroup key={group.label}>
                  <SidebarGroupLabel>{group.label}</SidebarGroupLabel>
                  <SidebarGroupContent>
                    <SidebarMenu>
                      {group.items.map((item) => {
                        const Icon = item.icon;
                        const count = item.badge ? stats?.dossiers?.[item.badge] : undefined;
                        return (
                          <SidebarMenuItem key={item.href}>
                            <SidebarMenuButton
                              href={item.href}
                              isActive={isCurrent(item.href, pathname)}
                              tooltip={item.label}
                              render={<Link href={item.href} />}
                            >
                              <Icon />
                              <SidebarLabel>{item.label}</SidebarLabel>
                              {count ? <SidebarMenuBadge>{count}</SidebarMenuBadge> : null}
                            </SidebarMenuButton>
                          </SidebarMenuItem>
                        );
                      })}
                    </SidebarMenu>
                  </SidebarGroupContent>
                </SidebarGroup>
              ))}
            </nav>
          </SidebarContent>

          <SidebarFooter>
            <Menu
              onAction={(value) => {
                if (value === "logout") void handleLogout();
                if (value === "password") password.show(null);
              }}
            >
              <MenuTrigger
                render={
                  <button
                    type="button"
                    aria-label={tr(`Compte de ${fullName}`, `${fullName}'s account`)}
                    className="flex w-full min-w-0 cursor-pointer items-center gap-2.5 rounded-lg p-1 text-left hover:bg-foreground/[0.04] data-open:bg-foreground/[0.04]"
                  />
                }
              >
                <span className="grid size-8 shrink-0 place-items-center rounded-full bg-primary/10 text-xs font-semibold text-primary uppercase">
                  {fullName.slice(0, 2)}
                </span>
                <span className="min-w-0 flex-1 group-data-collapsed/sidebar:hidden">
                  <span className="block truncate text-[13px] leading-4 font-medium">{fullName}</span>
                  <span className="block truncate text-xs leading-4 text-muted-foreground">{roleDisplay}</span>
                </span>
                <ChevronsUpDown className="size-4 shrink-0 text-muted-foreground group-data-collapsed/sidebar:hidden" />
              </MenuTrigger>
              <MenuContent side="top" align="start" className="w-56">
                <MenuGroup>
                  <MenuGroupLabel>
                    {user.username}
                    {user.badge_number ? tr(`, matricule ${user.badge_number}`, `, badge ${user.badge_number}`) : ""}
                  </MenuGroupLabel>
                  <MenuItem value="password">
                    <MenuItemIcon>
                      <KeyRound />
                    </MenuItemIcon>
                    {tr("Changer mon mot de passe", "Change my password")}
                  </MenuItem>
                  <MenuItem value="logout">
                    <MenuItemIcon>
                      <LogOut />
                    </MenuItemIcon>
                    {tr("Se déconnecter", "Sign out")}
                  </MenuItem>
                </MenuGroup>
              </MenuContent>
            </Menu>
          </SidebarFooter>
        </Sidebar>

        <SidebarInset className="flex min-h-0 flex-col">
          <header className="flex min-h-12 shrink-0 items-center gap-2 border-b px-4 py-1.5 sm:gap-3 sm:px-6">
            <ShellTrigger />
            <p className="min-w-0 flex-1 text-xs leading-4 text-muted-foreground">
              <strong className="font-semibold text-amber-800 dark:text-amber-300">
                {tr("Données fictives uniquement.", "Fictional data only.")}
              </strong>{" "}
              {tr("L'IA signale, l'agent décide : aucune sanction automatique.", "AI flags, an officer decides: no automatic fine.")}
            </p>
            <div className="ml-auto flex shrink-0 items-center gap-1">
              <LanguageToggle />
              <ThemeToggle />
            </div>
          </header>
          <div className="min-h-0 flex-1 overflow-x-hidden overflow-y-auto">
            <div className="mx-auto w-full max-w-[90rem] px-4 py-6 sm:px-6">{children}</div>
          </div>
        </SidebarInset>
      </SidebarProvider>
      <PasswordDialog open={password.target.open} visit={password.target.visit} onOpenChange={password.setOpen} />
    </div>
  );
}
