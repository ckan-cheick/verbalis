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
import { send, usePermissions, useRoles } from "@/lib/admin";
import { ApiError, getStoredUser, PermissionItem, RoleItem } from "@/lib/api";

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
      name: template ? `${template.name} (copie)` : "",
      code: template ? slugifyCode(`${template.code}_COPIE`) : "",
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
        toast.success("Rôle mis à jour", { description: payload.name });
      } else {
        await send("POST", "/auth/roles/", payload);
        toast.success("Rôle créé", { description: payload.name });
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
          error: "Le serveur ne répond pas. Vérifiez la connexion, puis réessayez.",
        }));
      }
    }
  }

  const columns: Column<RoleItem>[] = [
    {
      key: "name",
      header: "Rôle",
      sort: (role) => role.name,
      cell: (role) => (
        <RowTitle title={role.name} subtitle={role.code} onClick={() => openEdit(role)} />
      ),
    },
    {
      key: "type",
      header: "Type",
      sort: (role) => (role.is_system ? 0 : 1),
      cell: (role) => (
        <Status tone={role.is_system ? "ok" : "off"}>
          {role.is_system ? "Système" : "Personnalisé"}
        </Status>
      ),
    },
    {
      key: "permissions",
      header: "Permissions",
      sort: (role) => role.permissions_count,
      cell: (role) => (
        <div className="space-y-1">
          <span className="font-medium tabular-nums">
            {role.permissions_count} permission{role.permissions_count > 1 ? "s" : ""}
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
      header: "Utilisateurs",
      sort: (role) => role.users_count,
      className: "text-right tabular-nums",
      cell: (role) => role.users_count,
    },
    {
      key: "description",
      header: "Description",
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
      Nouveau rôle
    </Button>
  );

  return (
    <>
      <PageHeader
        title="Rôles et permissions"
        description="Créez des rôles sur mesure et choisissez précisément les actions autorisées. Les modifications s'appliquent immédiatement."
      >
        {createButton}
      </PageHeader>

      <DataTable
        rows={roles.data}
        error={roles.error}
        onRetry={() => void roles.refetch()}
        columns={columns}
        rowKey={(role) => role.id}
        rowLabel={(role) => role.name}
        searchText={(role) => `${role.name} ${role.code} ${role.description} ${role.permissions.join(" ")}`}
        searchPlaceholder="Rechercher un rôle ou une permission"
        noun={["rôle", "rôles"]}
        actions={(role) => [
          { value: "edit", label: "Modifier / Permissions", icon: <Pencil />, onSelect: () => openEdit(role) },
          { value: "duplicate", label: "Dupliquer", icon: <Copy />, onSelect: () => openCreate(role) },
          ...(role.is_system
            ? []
            : [
                {
                  value: "delete",
                  label: "Supprimer",
                  icon: <Trash2 />,
                  destructive: true,
                  onSelect: () =>
                    confirm({
                      title: "Supprimer ce rôle ?",
                      description: `Le rôle « ${role.name} » sera supprimé définitivement. Un rôle encore attribué à un utilisateur ne peut pas être supprimé.`,
                      actionLabel: "Supprimer",
                      destructive: true,
                      run: async () => {
                        await send("DELETE", `/auth/roles/${role.id}/`);
                        toast.success("Rôle supprimé", { description: role.name });
                        refresh();
                      },
                    }),
                },
              ]),
        ]}
        emptyTitle="Aucun rôle"
        emptyDescription="Créez un premier rôle personnalisé."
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
            <DialogTitle>{editor.editing ? editor.editing.name : "Nouveau rôle"}</DialogTitle>
            <DialogDescription>
              {editor.editing?.is_system
                ? "Rôle système : son code est verrouillé, mais ses permissions restent configurables."
                : "Attribuez uniquement les permissions nécessaires (principe du moindre privilège)."}
            </DialogDescription>
          </DialogHeader>

          <form onSubmit={(e) => void saveRole(e)} className="mt-4 space-y-5">
            <div className="grid gap-4 sm:grid-cols-2">
              <TextField
                name="role_name"
                label="Nom du rôle"
                required
                maxLength={120}
                placeholder="Ex. Opérateur Mur Vidéo"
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
                label="Code technique"
                required
                maxLength={40}
                spellCheck={false}
                disabled={Boolean(editor.editing?.is_system)}
                placeholder="OPERATEUR_DIRECT"
                value={editor.code}
                onChange={(code) =>
                  setEditor((prev) => ({ ...prev, code: slugifyCode(code), codeTouched: true }))
                }
                hint={editor.editing?.is_system ? "Code système non modifiable." : "Généré automatiquement en MAJUSCULES."}
                error={editor.fieldErrors.code}
              />
              <TextareaField
                name="role_description"
                label="Description"
                className="sm:col-span-2"
                placeholder="Décrivez brièvement les responsabilités de ce rôle"
                value={editor.description}
                onChange={(description) => setEditor((prev) => ({ ...prev, description }))}
                error={editor.fieldErrors.description}
              />
            </div>

            <div className="space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <h3 className="text-[13px] font-semibold">
                  Permissions attribuées ({editor.permissions.length} / {permissionsQuery.data?.length ?? 0})
                </h3>
              </div>

              <div className="max-h-[45vh] space-y-3 overflow-y-auto pr-1">
                {groupedPermissions.map(([category, items]) => {
                  const unlocked = items.filter((item) => !isLockedPermission(item.code));
                  const allSelected = unlocked.length > 0 && unlocked.every((item) => editor.permissions.includes(item.code));
                  return (
                    <section key={category} className="rounded-lg border">
                      <div className="flex items-center justify-between border-b bg-muted/40 px-3 py-2">
                        <h4 className="text-xs font-semibold">{category}</h4>
                        {unlocked.length > 0 ? (
                          <button
                            type="button"
                            onClick={() => toggleCategory(items)}
                            className="cursor-pointer text-xs font-medium text-primary hover:underline"
                          >
                            {allSelected ? "Tout décocher" : "Tout cocher"}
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
              <DialogClose disabled={editor.saving}>Annuler</DialogClose>
              <Button type="submit" variant="primary" disabled={editor.saving}>
                {editor.editing ? "Enregistrer les permissions" : "Créer le rôle"}
              </Button>
            </DialogFooter>
          </form>
          <DialogClose variant="icon" aria-label="Fermer" disabled={editor.saving} />
        </DialogContent>
      </Dialog>

      {confirmDialog}
    </>
  );
}
