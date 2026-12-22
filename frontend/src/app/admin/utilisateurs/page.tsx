"use client";

import React, { useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { Dices, KeyRound, LockOpen, Pencil, Plus, ShieldOff, UserCheck, UserX } from "lucide-react";
import { getStoredUser, ManagedUser, UserRole } from "@/lib/api";
import { ROLE_OPTIONS, send, STATE_OPTIONS, useRoles, useUsers } from "@/lib/admin";
import { formatDate } from "@/lib/utils";
import { useConfirm } from "@/components/admin/confirm-dialog";
import { Column, DataTable, RowTitle } from "@/components/admin/data-table";
import { ALL, FilterSelect, SelectField, TextField } from "@/components/admin/fields";
import { FormDialog, useDialogTarget } from "@/components/admin/form-dialog";
import { PageHeader } from "@/components/admin/page-header";
import { Status } from "@/components/admin/status";
import { Button } from "@/components/keyframery/button";
import { toast } from "@/components/keyframery/toast";

const fullName = (user: ManagedUser) => [user.first_name, user.last_name].filter(Boolean).join(" ") || user.username;

/** 16 characters, without the ones people misread (0/O, 1/l/I). */
function generatePassword(): string {
  const alphabet = "abcdefghjkmnpqrstuvwxyzABCDEFGHJKLMNPQRSTUVWXYZ23456789-+=";
  let password = "";
  while (password.length < 16) {
    for (const byte of crypto.getRandomValues(new Uint8Array(32))) {
      // Bytes past the last full multiple are dropped, so every character is equally likely.
      if (byte < 256 - (256 % alphabet.length) && password.length < 16) password += alphabet[byte % alphabet.length];
    }
  }
  return password;
}

function PasswordField({
  value,
  onChange,
  error,
}: {
  value: string;
  onChange: (value: string) => void;
  error?: string;
}) {
  return (
    <div className="flex items-start gap-2 sm:col-span-2">
      <TextField
        className="flex-1"
        name="password"
        label="Mot de passe provisoire"
        required
        minLength={8}
        autoComplete="off"
        spellCheck={false}
        value={value}
        onChange={onChange}
        error={error}
        hint="8 caractères au moins. Notez-le maintenant : il ne sera plus affiché."
      />
      <Button size="lg" className="mt-[22px]" onClick={() => onChange(generatePassword())}>
        <Dices />
        Générer
      </Button>
    </div>
  );
}

export default function UsersPage() {
  const queryClient = useQueryClient();
  const users = useUsers();
  const roles = useRoles();
  const roleOptions = roles.data?.length
    ? roles.data.map((r) => ({ value: r.code, label: r.name }))
    : ROLE_OPTIONS;
  const [me] = useState(getStoredUser);
  const [role, setRole] = useState(ALL);
  const [state, setState] = useState(ALL);
  const form = useDialogTarget<ManagedUser>();
  const password = useDialogTarget<ManagedUser>();
  const [confirmDialog, confirm] = useConfirm();

  const refresh = () => queryClient.invalidateQueries();
  const rows = users.data?.filter(
    (user) => (role === ALL || user.role === role) && (state === ALL || user.is_active === (state === "active"))
  );
  const editing = form.target.record;

  async function setActive(user: ManagedUser, active: boolean) {
    await send("PATCH", `/auth/users/${user.id}/`, { is_active: active });
    toast.success(active ? "Compte réactivé" : "Compte désactivé", { description: fullName(user) });
    void refresh();
  }

  const columns: Column<ManagedUser>[] = [
    {
      key: "name",
      header: "Nom",
      sort: fullName,
      cell: (user) => (
        <RowTitle
          title={user.id === me?.id ? `${fullName(user)} (vous)` : fullName(user)}
          subtitle={user.username}
          onClick={() => form.show(user)}
        />
      ),
    },
    { key: "role", header: "Rôle", sort: (user) => user.role_display, cell: (user) => user.role_display },
    { key: "badge", header: "Matricule", sort: (user) => user.badge_number, cell: (user) => user.badge_number || "–" },
    {
      key: "totp",
      header: "2FA",
      cell: (user) =>
        user.totp_confirmed ? <Status tone="ok">Configurée</Status> : <Status tone="warning">À configurer</Status>,
    },
    {
      key: "state",
      header: "État",
      sort: (user) => (user.is_locked ? -1 : user.is_active ? 0 : 1),
      cell: (user) =>
        user.is_locked ? (
          <Status tone="danger">Verrouillé</Status>
        ) : user.is_active ? (
          <Status tone="ok">Actif</Status>
        ) : (
          <Status tone="off">Désactivé</Status>
        ),
    },
    {
      key: "joined",
      header: "Créé le",
      sort: (user) => user.date_joined,
      className: "whitespace-nowrap tabular-nums",
      cell: (user) => formatDate(user.date_joined),
    },
  ];

  return (
    <>
      <PageHeader
        title="Utilisateurs"
        description="Un compte n'est jamais supprimé, car le journal d'audit y fait référence : désactivez-le pour couper l'accès."
      >
        <Button variant="primary" onClick={() => form.show(null)}>
          <Plus />
          Nouvel utilisateur
        </Button>
      </PageHeader>

      <DataTable
        rows={rows}
        error={users.error}
        onRetry={() => void users.refetch()}
        columns={columns}
        rowKey={(user) => user.id}
        rowLabel={fullName}
        searchText={(user) => `${fullName(user)} ${user.username} ${user.email} ${user.badge_number}`}
        searchPlaceholder="Rechercher un utilisateur"
        filtered={role !== ALL || state !== ALL}
        onResetFilters={() => {
          setRole(ALL);
          setState(ALL);
        }}
        filters={
          <>
            <FilterSelect label="Rôle" allLabel="Tous les rôles" value={role} onChange={setRole} options={roleOptions} />
            <FilterSelect label="État" allLabel="Tous les états" value={state} onChange={setState} options={STATE_OPTIONS} />
          </>
        }
        actions={(user) => {
          const self = user.id === me?.id;
          return [
            { value: "edit", label: "Modifier", icon: <Pencil />, onSelect: () => form.show(user) },
            ...(user.is_locked
              ? [
                  {
                    value: "unlock",
                    label: "Déverrouiller le compte",
                    icon: <LockOpen />,
                    onSelect: () =>
                      confirm({
                        title: "Déverrouiller ce compte ?",
                        description: `Le compteur d'échecs de ${fullName(user)} sera remis à zéro.`,
                        actionLabel: "Déverrouiller",
                        run: async () => {
                          await send("POST", `/auth/users/${user.id}/unlock/`);
                          toast.success("Compte déverrouillé", { description: fullName(user) });
                          void refresh();
                        },
                      }),
                  },
                ]
              : []),
            {
              value: "password",
              label: "Changer le mot de passe",
              icon: <KeyRound />,
              onSelect: () => password.show(user),
            },
            ...(self
              ? []
              : [
                  {
                    value: "2fa",
                    label: "Réinitialiser la 2FA",
                    icon: <ShieldOff />,
                    onSelect: () =>
                      confirm({
                        title: "Réinitialiser la double authentification ?",
                        description: `${fullName(user)} devra scanner un nouveau QR code à sa prochaine connexion. L'ancien code cessera de fonctionner.`,
                        actionLabel: "Réinitialiser",
                        run: async () => {
                          await send("POST", `/auth/users/${user.id}/reset-2fa/`);
                          toast.success("Double authentification réinitialisée", { description: fullName(user) });
                          void refresh();
                        },
                      }),
                  },
                  user.is_active
                    ? {
                        value: "deactivate",
                        label: "Désactiver le compte",
                        icon: <UserX />,
                        destructive: true,
                        onSelect: () =>
                          confirm({
                            title: "Désactiver ce compte ?",
                            description: `${fullName(user)} perdra l'accès immédiatement. Vous pourrez réactiver le compte à tout moment.`,
                            actionLabel: "Désactiver",
                            destructive: true,
                            run: () => setActive(user, false),
                          }),
                      }
                    : {
                        value: "activate",
                        label: "Réactiver le compte",
                        icon: <UserCheck />,
                        onSelect: () =>
                          void setActive(user, true).catch((error: Error) =>
                            toast.error("Le compte n'a pas été réactivé", { description: error.message })
                          ),
                      },
                ]),
          ];
        }}
        emptyTitle="Aucun utilisateur"
        emptyDescription="Créez un premier compte pour donner accès à la plateforme."
      />

      <FormDialog
        open={form.target.open}
        visit={form.target.visit}
        onOpenChange={form.setOpen}
        title={editing ? fullName(editing) : "Nouvel utilisateur"}
        description={
          editing
            ? `Identifiant : ${editing.username}`
            : "À la première connexion, la personne scannera un QR code pour activer la double authentification."
        }
        submitLabel={editing ? "Enregistrer" : "Créer le compte"}
        fields={["username", "password", "first_name", "last_name", "email", "role", "badge_number"]}
        initial={{
          username: editing?.username ?? "",
          password: "",
          first_name: editing?.first_name ?? "",
          last_name: editing?.last_name ?? "",
          email: editing?.email ?? "",
          role: (editing?.role ?? "AGENT") as string,
          badge_number: editing?.badge_number ?? "",
        }}
        onSubmit={async ({ username, password: secret, role: nextRole, ...common }) => {
          const self = editing?.id === me?.id;
          if (editing) {
            await send("PATCH", `/auth/users/${editing.id}/`, {
              ...common,
              ...(self ? {} : { role: nextRole as UserRole }),
            });
          } else {
            await send("POST", "/auth/users/", { ...common, role: nextRole, username, password: secret });
          }
          toast.success(editing ? "Compte modifié" : "Compte créé", {
            description: `${common.first_name} ${common.last_name}`,
          });
          void refresh();
        }}
      >
        {({ values, errors, set }) => (
          <>
            <TextField name="first_name" label="Prénom" required maxLength={150} value={values.first_name} onChange={(v) => set("first_name", v)} error={errors.first_name} />
            <TextField name="last_name" label="Nom" required maxLength={150} value={values.last_name} onChange={(v) => set("last_name", v)} error={errors.last_name} />
            {editing ? null : (
              <TextField name="username" label="Identifiant" required maxLength={150} autoComplete="off" spellCheck={false} hint="Sert à se connecter. Il ne pourra pas être modifié." value={values.username} onChange={(v) => set("username", v)} error={errors.username} />
            )}
            <TextField name="badge_number" label="Matricule" maxLength={40} value={values.badge_number} onChange={(v) => set("badge_number", v)} error={errors.badge_number} />
            <TextField name="email" label="Adresse e-mail" type="email" autoComplete="off" value={values.email} onChange={(v) => set("email", v)} error={errors.email} />
            <SelectField
              name="role"
              label="Rôle"
              required
              disabled={Boolean(editing) && editing?.id === me?.id}
              hint={editing && editing.id === me?.id ? "Un autre administrateur doit changer votre rôle." : undefined}
              value={values.role}
              onChange={(v) => set("role", v)}
              options={roleOptions}
              error={errors.role}
            />
            {editing ? null : (
              <PasswordField value={values.password} onChange={(v) => set("password", v)} error={errors.password} />
            )}
          </>
        )}
      </FormDialog>

      <FormDialog
        open={password.target.open}
        visit={password.target.visit}
        onOpenChange={password.setOpen}
        title="Changer le mot de passe"
        description={
          password.target.record
            ? `Pour ${fullName(password.target.record)}. Les sessions déjà ouvertes restent valides jusqu'à 8 heures : pour couper l'accès tout de suite, désactivez le compte.`
            : undefined
        }
        submitLabel="Changer le mot de passe"
        fields={["password"]}
        initial={{ password: "" }}
        onSubmit={async (values) => {
          const user = password.target.record;
          if (!user) return;
          await send("POST", `/auth/users/${user.id}/reset-password/`, values);
          toast.success("Mot de passe changé", { description: fullName(user) });
          void refresh();
        }}
      >
        {({ values, errors, set }) => (
          <PasswordField value={values.password} onChange={(v) => set("password", v)} error={errors.password} />
        )}
      </FormDialog>
      {confirmDialog}
    </>
  );
}
