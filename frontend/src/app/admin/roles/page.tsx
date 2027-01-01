"use client";

import React, { useMemo, useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { Copy, Lock, Pencil, Plus, Trash2 } from "lucide-react";
import { useConfirm } from "@/components/admin/confirm-dialog";
import { Column, DataTable, RowTitle } from "@/components/admin/data-table";
import { TextareaField, TextField } from "@/components/admin/fields";
import { PageHeader } from "@/components/admin/page-header";
import { Status } from "@/components/admin/status";
import { Notice, Tag } from "@/components/display";
import { Button } from "@/components/keyframery/button";
import { Checkbox } from "@/components/keyframery/checkbox";
import {
  Dialog,
  DialogBackdrop,
  DialogClose,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/keyframery/dialog";
import { toast } from "@/components/keyframery/toast";
import { useI18n } from "@/components/i18n-provider";
import { send, usePermissions, useRoles } from "@/lib/admin";
import { ApiError, getStoredUser, PermissionItem, RoleItem } from "@/lib/api";
import { translatePermissionCategory, translateRole } from "@/lib/i18n";

const ADMIN_LOCKED = new Set(["roles:manage", "users:manage"]);

function slugifyCode(raw: string): string {
  return raw
    .normalize("NFKD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/[^A-Za-z0-9]+/g, "_")
    .replace(/^_+|_+$/g, "")
    .toUpperCase()
    .slice(0, 40);
}

interface RoleEditorState {
  open: boolean;
  editing: RoleItem | null;
  name: string;
  code: string;
  codeTouched: boolean;
  description: string;
  permissions: string[];
  saving: boolean;
  error: string;
  fieldErrors: Record<string, string>;
}

const CLOSED_STATE: RoleEditorState = {
  open: false,
  editing: null,
  name: "",
  code: "",
  codeTouched: false,
  description: "",
  permissions: [],
  saving: false,
  error: "",
  fieldErrors: {},
};

export default function RolesPage() {
  const { locale, tr } = useI18n();
  const queryClient = useQueryClient();
  const roles = useRoles();
  const permissionsQuery = usePermissions();
  const [confirmDialog, confirm] = useConfirm();
  const [editor, setEditor] = useState<RoleEditorState>(CLOSED_STATE);
  const [me] = useState(getStoredUser);

  const groupedPermissions = useMemo(() => {
    const groups = new Map<string, PermissionItem[]>();
    for (const perm of permissionsQuery.data ?? []) {
      const list = groups.get(perm.category) ?? [];
      list.push(perm);
      groups.set(perm.category, list);
    }
    return [...groups.entries()];
  }, [permissionsQuery.data]);

  const refresh = () => {
    void queryClient.invalidateQueries({ queryKey: ["auth-roles"] });
    void queryClient.invalidateQueries({ queryKey: ["auth-me"] });
    void queryClient.invalidateQueries({ queryKey: ["admin-users"] });
  };

  function openCreate(template?: RoleItem) {
    setEditor({
      ...CLOSED_STATE,
      open: true,
      name: template ? `${translateRole(template.code, template.name, locale)} (${tr("copie", "copy")})` : "",
      code: template ? slugifyCode(`${template.code}_${tr("COPIE", "COPY")}`) : "",
      description: template?.description ?? "",
      permissions: template ? [...template.permissions] : ["dossiers:view"],
    });
  }

  function openEdit(role: RoleItem) {
    setEditor({
      ...CLOSED_STATE,
      open: true,
      editing: role,
      name: role.name,
      code: role.code,
      codeTouched: true,
      description: role.description,
      permissions: [...role.permissions],
    });
  }

  function isLockedPermission(permCode: string): boolean {
    const target = editor.editing;
    if (!target) return false;
    if (target.code === "ADMIN" && ADMIN_LOCKED.has(permCode)) return true;
    if (me?.role === target.code && permCode === "roles:manage") return true;
    return false;
  }

  function togglePermission(code: string, checked: boolean) {
    if (isLockedPermission(code) && !checked) return;
    setEditor((prev) => ({
      ...prev,
      permissions: checked
        ? [...new Set([...prev.permissions, code])]
        : prev.permissions.filter((item) => item !== code),
    }));
  }

  function toggleCategory(items: PermissionItem[]) {
    const unlocked = items.filter((item) => !isLockedPermission(item.code));
    const allChecked = unlocked.every((item) => editor.permissions.includes(item.code));
    setEditor((prev) => {
      if (allChecked) {
        const drop = new Set(unlocked.map((item) => item.code));
        return { ...prev, permissions: prev.permissions.filter((code) => !drop.has(code)) };
      }
      return {
        ...prev,
        permissions: [...new Set([...prev.permissions, ...items.map((item) => item.code)])],
      };
    });
  }

  async function saveRole(event: React.FormEvent) {
    event.preventDefault();
    setEditor((prev) => ({ ...prev, saving: true, error: "", fieldErrors: {} }));
    const payload = {
      name: editor.name.trim(),
      code: editor.editing?.is_system ? editor.editing.code : editor.code.trim() || slugifyCode(editor.name),
      description: editor.description.trim(),
      permissions: editor.permissions,
    };
    try {
      if (editor.editing) {
        await send("PATCH", `/auth/roles/${editor.editing.id}/`, payload);
        toast.success(tr("Rôle mis à jour", "Role updated"), { description: payload.name });
      } else {
        await send("POST", "/auth/roles/", payload);
        toast.success(tr("Rôle créé", "Role created"), { description: payload.name });
      }
      setEditor(CLOSED_STATE);
      refresh();
    } catch (err) {
      if (err instanceof ApiError) {
        const fe: Record<string, string> = {};
        if (typeof err.data === "object" && err.data !== null && !Array.isArray(err.data)) {
          for (const [key, val] of Object.entries(err.data)) {
            if (typeof val === "string") fe[key] = val;
            else if (Array.isArray(val)) fe[key] = val.join(" ");
          }
        }
        setEditor((prev) => ({
          ...prev,
          saving: false,
          fieldErrors: fe,
          error: fe.detail || (Object.keys(fe).length === 0 ? err.message : ""),
        }));
      } else {
        setEditor((prev) => ({
          ...prev,
          saving: false,
          error: tr(
            "Le serveur ne répond pas. Vérifiez la connexion, puis réessayez.",
            "Server not responding. Check your connection and try again."
          ),
        }));
      }
    }
  }

  const columns: Column<RoleItem>[] = [
    {
      key: "name",
      header: tr("Rôle", "Role"),
      sort: (role) => translateRole(role.code, role.name, locale),
      cell: (role) => (
        <RowTitle title={translateRole(role.code, role.name, locale)} subtitle={role.code} onClick={() => openEdit(role)} />
      ),
    },
    {
      key: "type",
      header: tr("Type", "Type"),
      sort: (role) => (role.is_system ? 0 : 1),
      cell: (role) => (
        <Status tone={role.is_system ? "ok" : "off"}>
          {role.is_system ? tr("Système", "System") : tr("Personnalisé", "Custom")}
        </Status>
      ),
    },
    {
      key: "permissions",
      header: tr("Permissions", "Permissions"),
      sort: (role) => role.permissions_count,
      cell: (role) => (
        <div className="space-y-1">
          <span className="font-medium tabular-nums">
            {role.permissions_count}{" "}
            {role.permissions_count > 1 ? tr("permissions", "permissions") : tr("permission", "permission")}
          </span>
          <div className="flex max-w-60 flex-wrap gap-1">
            {role.permissions.slice(0, 3).map((code) => (
              <Tag key={code} className="font-mono text-[11px]">
                {code}
              </Tag>
            ))}
            {role.permissions.length > 3 ? (
              <Tag className="text-[11px]">+{role.permissions.length - 3}</Tag>
            ) : null}
          </div>
        </div>
      ),
    },
    {
      key: "users",
      header: tr("Utilisateurs", "Users"),
      sort: (role) => role.users_count,
      className: "text-right tabular-nums",
      cell: (role) => role.users_count,
    },
    {
      key: "description",
      header: tr("Description", "Description"),
      cell: (role) => (
        <span className="line-clamp-2 max-w-56 text-xs text-muted-foreground">
          {role.description || "—"}
        </span>
      ),
    },
  ];

  const createButton = (
    <Button variant="primary" onClick={() => openCreate()}>
      <Plus />
      {tr("Nouveau rôle", "New role")}
    </Button>
  );

  return (
    <>
      <PageHeader
        title={tr("Rôles et permissions", "Roles & permissions")}
        description={tr(
          "Créez des rôles sur mesure et choisissez précisément les actions autorisées. Les modifications s'appliquent immédiatement.",
          "Create custom roles and choose the exact actions permitted. Changes take effect immediately."
        )}
      >
        {createButton}
      </PageHeader>

      <DataTable
        rows={roles.data}
        error={roles.error}
        onRetry={() => void roles.refetch()}
        columns={columns}
        rowKey={(role) => role.id}
        rowLabel={(role) => translateRole(role.code, role.name, locale)}
        searchText={(role) =>
          `${role.name} ${translateRole(role.code, role.name, locale)} ${role.code} ${role.description} ${role.permissions.join(" ")}`
        }
        searchPlaceholder={tr("Rechercher un rôle ou une permission", "Search roles or permissions")}
        noun={[tr("rôle", "role"), tr("rôles", "roles")]}
        actions={(role) => [
          {
            value: "edit",
            label: tr("Modifier / Permissions", "Edit / Permissions"),
            icon: <Pencil />,
            onSelect: () => openEdit(role),
          },
          { value: "duplicate", label: tr("Dupliquer", "Duplicate"), icon: <Copy />, onSelect: () => openCreate(role) },
          ...(role.is_system
            ? []
            : [
                {
                  value: "delete",
                  label: tr("Supprimer", "Delete"),
                  icon: <Trash2 />,
                  destructive: true,
                  onSelect: () =>
                    confirm({
                      title: tr("Supprimer ce rôle ?", "Delete this role?"),
                      description: tr(
                        `Le rôle « ${role.name} » sera supprimé définitivement. Un rôle encore attribué à un utilisateur ne peut pas être supprimé.`,
                        `The role "${role.name}" will be permanently deleted. A role still assigned to users cannot be deleted.`
                      ),
                      actionLabel: tr("Supprimer", "Delete"),
                      destructive: true,
                      run: async () => {
                        await send("DELETE", `/auth/roles/${role.id}/`);
                        toast.success(tr("Rôle supprimé", "Role deleted"), { description: role.name });
                        refresh();
                      },
                    }),
                },
              ]),
        ]}
        emptyTitle={tr("Aucun rôle", "No roles")}
        emptyDescription={tr("Créez un premier rôle personnalisé.", "Create your first custom role.")}
        emptyAction={createButton}
      />

      <Dialog
        open={editor.open}
        onOpenChange={(open) => {
          if (!open && !editor.saving) setEditor(CLOSED_STATE);
        }}
        dismissible={!editor.saving}
      >
        <DialogBackdrop />
        <DialogContent style={{ "--dialog-width": "760px" } as React.CSSProperties}>
          <DialogHeader>
            <DialogTitle>
              {editor.editing
                ? translateRole(editor.editing.code, editor.editing.name, locale)
                : tr("Nouveau rôle", "New role")}
            </DialogTitle>
            <DialogDescription>
              {editor.editing?.is_system
                ? tr(
                    "Rôle système : son code est verrouillé, mais ses permissions restent configurables.",
                    "System role: its code is locked, but its permissions remain configurable."
                  )
                : tr(
                    "Attribuez uniquement les permissions nécessaires (principe du moindre privilège).",
                    "Assign only the required permissions (principle of least privilege)."
                  )}
            </DialogDescription>
          </DialogHeader>

          <form onSubmit={(e) => void saveRole(e)} className="mt-4 space-y-5">
            <div className="grid gap-4 sm:grid-cols-2">
              <TextField
                name="role_name"
                label={tr("Nom du rôle", "Role name")}
                required
                maxLength={120}
                placeholder={tr("Ex. Opérateur Mur Vidéo", "e.g. Video Wall Operator")}
                value={editor.name}
                onChange={(name) =>
                  setEditor((prev) => ({
                    ...prev,
                    name,
                    code: prev.codeTouched || prev.editing?.is_system ? prev.code : slugifyCode(name),
                  }))
                }
                error={editor.fieldErrors.name}
              />
              <TextField
                name="role_code"
                label={tr("Code technique", "Technical code")}
                required
                maxLength={40}
                spellCheck={false}
                disabled={Boolean(editor.editing?.is_system)}
                placeholder={tr("OPERATEUR_DIRECT", "LIVE_OPERATOR")}
                value={editor.code}
                onChange={(code) =>
                  setEditor((prev) => ({ ...prev, code: slugifyCode(code), codeTouched: true }))
                }
                hint={
                  editor.editing?.is_system
                    ? tr("Code système non modifiable.", "System code cannot be changed.")
                    : tr("Généré automatiquement en MAJUSCULES.", "Automatically generated in UPPERCASE.")
                }
                error={editor.fieldErrors.code}
              />
              <TextareaField
                name="role_description"
                label={tr("Description", "Description")}
                className="sm:col-span-2"
                placeholder={tr(
                  "Décrivez brièvement les responsabilités de ce rôle",
                  "Briefly describe this role's responsibilities"
                )}
                value={editor.description}
                onChange={(description) => setEditor((prev) => ({ ...prev, description }))}
                error={editor.fieldErrors.description}
              />
            </div>

            <div className="space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <h3 className="text-[13px] font-semibold">
                  {tr("Permissions attribuées", "Assigned permissions")} ({editor.permissions.length} /{" "}
                  {permissionsQuery.data?.length ?? 0})
                </h3>
              </div>

              <div className="max-h-[45vh] space-y-3 overflow-y-auto pr-1">
                {groupedPermissions.map(([category, items]) => {
                  const unlocked = items.filter((item) => !isLockedPermission(item.code));
                  const allSelected = unlocked.length > 0 && unlocked.every((item) => editor.permissions.includes(item.code));
                  return (
                    <section key={category} className="rounded-lg border">
                      <div className="flex items-center justify-between border-b bg-muted/40 px-3 py-2">
                        <h4 className="text-xs font-semibold">{translatePermissionCategory(category, locale)}</h4>
                        {unlocked.length > 0 ? (
                          <button
                            type="button"
                            onClick={() => toggleCategory(items)}
                            className="cursor-pointer text-xs font-medium text-primary hover:underline"
                          >
                            {allSelected ? tr("Tout décocher", "Uncheck all") : tr("Tout cocher", "Check all")}
                          </button>
                        ) : null}
                      </div>
                      <div className="grid gap-1 p-2 sm:grid-cols-2">
                        {items.map((perm) => {
                          const checked = editor.permissions.includes(perm.code);
                          const locked = isLockedPermission(perm.code);
                          return (
                            <label
                              key={perm.code}
                              className={`flex items-start gap-2.5 rounded-md p-2 text-[13px] transition-colors ${
                                locked ? "cursor-not-allowed opacity-75" : "cursor-pointer hover:bg-muted/50"
                              }`}
                            >
                              <Checkbox
                                checked={checked}
                                disabled={locked}
                                onCheckedChange={(next) => togglePermission(perm.code, next === true)}
                                className="mt-0.5"
                              />
                              <span className="min-w-0 flex-1">
                                <span className="flex items-center gap-1.5 font-medium">
                                  {perm.name}
                                  {locked ? <Lock className="size-3 text-muted-foreground" /> : null}
                                </span>
                                <span className="block font-mono text-[10px] text-muted-foreground">
                                  {perm.code}
                                </span>
                                <span className="mt-0.5 block text-xs text-muted-foreground">
                                  {perm.description}
                                </span>
                              </span>
                            </label>
                          );
                        })}
                      </div>
                    </section>
                  );
                })}
              </div>
            </div>

            {editor.error ? <Notice tone="danger">{editor.error}</Notice> : null}

            <DialogFooter>
              <DialogClose disabled={editor.saving}>{tr("Annuler", "Cancel")}</DialogClose>
              <Button type="submit" variant="primary" disabled={editor.saving}>
                {editor.editing ? tr("Enregistrer les permissions", "Save permissions") : tr("Créer le rôle", "Create role")}
              </Button>
            </DialogFooter>
          </form>
          <DialogClose variant="icon" aria-label={tr("Fermer", "Close")} disabled={editor.saving} />
        </DialogContent>
      </Dialog>

      {confirmDialog}
    </>
  );
}
