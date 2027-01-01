"use client";

import React, { useEffect, useState } from "react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { ShieldOff } from "lucide-react";
import { useI18n } from "@/components/i18n-provider";
import { ADMIN_SECTION_PERMISSIONS, AuthUser, getStoredUser, hasAnyPermission } from "@/lib/api";
import {
  Empty,
  EmptyContent,
  EmptyDescription,
  EmptyHeader,
  EmptyMedia,
  EmptyTitle,
} from "@/components/keyframery/empty";

const ROUTE_PERMISSIONS: { prefix: string; anyOf: string[] }[] = [
  { prefix: "/admin/utilisateurs", anyOf: ["users:manage"] },
  { prefix: "/admin/roles", anyOf: ["roles:manage"] },
  { prefix: "/admin/sites", anyOf: ["sites:manage"] },
  { prefix: "/admin/cameras", anyOf: ["cameras:manage"] },
  { prefix: "/admin/infractions", anyOf: ["infractions:manage"] },
  { prefix: "/admin/vehicules", anyOf: ["vehicles:manage", "vehicle_docs:manage"] },
  { prefix: "/admin/systeme", anyOf: ["stats:overview", "users:manage", "roles:manage"] },
  { prefix: "/admin", anyOf: ["stats:overview"] },
];

/** Spares unauthorized roles a page of refused requests; the API enforces every permission itself. */
export default function AdminLayout({ children }: { children: React.ReactNode }) {
  const { tr } = useI18n();
  const pathname = usePathname();
  const [user, setUser] = useState<AuthUser | null>(null);
  useEffect(() => setUser(getStoredUser()), [pathname]);

  if (!user) return null;
  const matched = ROUTE_PERMISSIONS.find((entry) =>
    entry.prefix === "/admin" ? pathname === "/admin" : pathname.startsWith(entry.prefix)
  );
  const required = matched?.anyOf ?? ADMIN_SECTION_PERMISSIONS;
  if (hasAnyPermission(user, required)) return children;

  return (
    <Empty className="min-h-[50vh]">
      <EmptyHeader>
        <EmptyMedia variant="icon">
          <ShieldOff />
        </EmptyMedia>
        <EmptyTitle>{tr("Accès non autorisé", "Access denied")}</EmptyTitle>
        <EmptyDescription>
          {tr(
            "Votre rôle ne dispose pas de la permission requise pour cette section. Demandez à un administrateur si vous en avez besoin.",
            "Your role does not have the required permission for this section. Ask an administrator if you need access."
          )}
        </EmptyDescription>
      </EmptyHeader>
      <EmptyContent>
        <Link href="/">{tr("Revenir aux dossiers à examiner", "Back to cases to review")}</Link>
      </EmptyContent>
    </Empty>
  );
}
