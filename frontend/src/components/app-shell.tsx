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
  apiFetch,
  AuthUser,
  clearAuthSession,
  getStoredToken,
  getStoredUser,
  hasAnyPermission,
  StatsSummary,
  updateStoredUser,
} from "@/lib/api";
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
  label: string;
  icon: React.ElementType;
  badge?: "to_review" | "pending_supervision";
  anyOf?: string[];
}

interface NavGroup {
  label: string;
  items: NavItem[];
}

const NAV_GROUPS: NavGroup[] = [
  {
    label: "Traitement",
    items: [
      { href: "/", label: "Dossiers", icon: ClipboardCheck, badge: "to_review", anyOf: ["dossiers:view"] },
      {
        href: "/supervision",
        label: "Supervision",
        icon: UserCheck,
        badge: "pending_supervision",
        anyOf: ["dossiers:supervise", "dossiers:view"],
      },
      { href: "/videos", label: "Vidéos et analyse", icon: Film, anyOf: ["videos:submit"] },
    ],
  },
  {
    label: "Contrôle",
    items: [
      {
        href: "/direct",
        label: "Mur vidéo",
        icon: LayoutGrid,
        anyOf: ["cameras:view", "cameras:stream", "cameras:manage"],
      },
      {
        href: "/cameras",
        label: "Carte du territoire",
        icon: MapIcon,
        anyOf: ["cameras:view", "cameras:manage", "sites:manage"],
      },
      { href: "/audit", label: "Journal d'audit", icon: ScrollText, anyOf: ["audit:view"] },
      { href: "/evaluation", label: "Évaluation de l'IA", icon: BarChart3, anyOf: ["evaluation:view"] },
    ],
  },
  {
    label: "Administration",
    items: [
      { href: "/admin", label: "Vue d'ensemble", icon: LayoutDashboard, anyOf: ["stats:overview"] },
      { href: "/admin/utilisateurs", label: "Utilisateurs", icon: Users, anyOf: ["users:manage"] },
      { href: "/admin/roles", label: "Rôles et permissions", icon: Shield, anyOf: ["roles:manage"] },
      { href: "/admin/sites", label: "Sites de contrôle", icon: MapPin, anyOf: ["sites:manage"] },
      { href: "/admin/cameras", label: "Caméras", icon: Camera, anyOf: ["cameras:manage"] },
      { href: "/admin/infractions", label: "Infractions", icon: Scale, anyOf: ["infractions:manage"] },
      {
        href: "/admin/vehicules",
        label: "Véhicules",
        icon: CarFront,
        anyOf: ["vehicles:manage", "vehicle_docs:manage"],
      },
      {
        href: "/admin/systeme",
        label: "Système",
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
  const open = isMobile ? openMobile : !collapsed;
  return <SidebarTrigger aria-label={open ? "Réduire le menu" : "Ouvrir le menu"} className="-ml-1.5" />;
}

export function AppShell({ children }: { children: React.ReactNode }) {
  const pathname = usePathname();
  const router = useRouter();
  const queryClient = useQueryClient();
  const [user, setUser] = useState<AuthUser | null>(null);
  const isLogin = pathname === "/login";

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
        <p className="text-sm">Vérification de la session…</p>
      </div>
    );
  }

  const groups = NAV_GROUPS.map((group) => ({
    ...group,
    items: group.items.filter((item) => !item.anyOf || hasAnyPermission(user, item.anyOf)),
  })).filter((group) => group.items.length > 0);
  const fullName = [user.first_name, user.last_name].filter(Boolean).join(" ") || user.username;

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
                Surveillance Mali
              </span>
            </Link>
          </SidebarHeader>

          <SidebarContent>
            <nav aria-label="Navigation principale" className="contents">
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
              }}
            >
              <MenuTrigger
                render={
                  <button
                    type="button"
                    aria-label={`Compte de ${fullName}`}
                    className="flex w-full min-w-0 cursor-pointer items-center gap-2.5 rounded-lg p-1 text-left hover:bg-foreground/[0.04] data-open:bg-foreground/[0.04]"
                  />
                }
              >
                <span className="grid size-8 shrink-0 place-items-center rounded-full bg-primary/10 text-xs font-semibold text-primary uppercase">
                  {fullName.slice(0, 2)}
                </span>
                <span className="min-w-0 flex-1 group-data-collapsed/sidebar:hidden">
                  <span className="block truncate text-[13px] leading-4 font-medium">{fullName}</span>
                  <span className="block truncate text-xs leading-4 text-muted-foreground">{user.role_display}</span>
                </span>
                <ChevronsUpDown className="size-4 shrink-0 text-muted-foreground group-data-collapsed/sidebar:hidden" />
              </MenuTrigger>
              <MenuContent side="top" align="start" className="w-56">
                <MenuGroup>
                  <MenuGroupLabel>
                    {user.username}
                    {user.badge_number ? `, matricule ${user.badge_number}` : ""}
                  </MenuGroupLabel>
                  <MenuItem value="logout">
                    <MenuItemIcon>
                      <LogOut />
                    </MenuItemIcon>
                    Se déconnecter
                  </MenuItem>
                </MenuGroup>
              </MenuContent>
            </Menu>
          </SidebarFooter>
        </Sidebar>

        <SidebarInset className="flex min-h-0 flex-col">
          <header className="flex min-h-12 shrink-0 items-center gap-3 border-b px-4 py-1.5 sm:px-6">
            <ShellTrigger />
            <p className="min-w-0 flex-1 text-xs leading-4 text-muted-foreground">
              <strong className="font-semibold text-amber-800 dark:text-amber-300">Données fictives uniquement.</strong> L&apos;IA signale,
              l&apos;agent décide : aucune sanction automatique.
            </p>
            <ThemeToggle className="ml-auto shrink-0" />
          </header>
          <div className="min-h-0 flex-1 overflow-x-hidden overflow-y-auto">
            <div className="mx-auto w-full max-w-[90rem] px-4 py-6 sm:px-6">{children}</div>
          </div>
        </SidebarInset>
      </SidebarProvider>
    </div>
  );
}
