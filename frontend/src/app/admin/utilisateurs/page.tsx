"use client";

import React, { useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { Dices, KeyRound, LockOpen, Pencil, Plus, ShieldOff, UserCheck, UserX } from "lucide-react";
import { getStoredUser, ManagedUser, UserRole } from "@/lib/api";
import { getRoleOptions, getStateOptions, send, useRoles, useUsers } from "@/lib/admin";
import { translateRole } from "@/lib/i18n";
import { formatDate } from "@/lib/utils";
import { useI18n } from "@/components/i18n-provider";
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
  const { tr } = useI18n();
  return (
    <div className="flex items-start gap-2 sm:col-span-2">
      <TextField
        className="flex-1"
        name="password"
        label={tr("Mot de passe provisoire", "Temporary password")}
        required
        minLength={8}
        autoComplete="off"
        spellCheck={false}
        value={value}
        onChange={onChange}
        error={error}
        hint={tr(
          "8 caractères au moins. Notez-le maintenant : il ne sera plus affiché.",
          "At least 8 characters. Save it now: it will not be shown again."
        )}
      />
      <Button size="lg" className="mt-[22px]" onClick={() => onChange(generatePassword())}>
        <Dices />
        {tr("Générer", "Generate")}
      </Button>
    </div>
  );
}

export default function UsersPage() {
  const { locale, tr } = useI18n();
  const queryClient = useQueryClient();
  const users = useUsers();
  const roles = useRoles();
  const roleOptions = roles.data?.length
    ? roles.data.map((r) => ({ value: r.code, label: translateRole(r.code, r.name, locale) }))
    : getRoleOptions(locale);
  const stateOptions = getStateOptions(locale);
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
    toast.success(
      active ? tr("Compte réactivé", "Account reactivated") : tr("Compte désactivé", "Account deactivated"),
      { description: fullName(user) }
    );
    void refresh();
  }

  const columns: Column<ManagedUser>[] = [
    {
      key: "name",
      header: tr("Nom", "Name"),
      sort: fullName,
      cell: (user) => (
        <RowTitle
          title={user.id === me?.id ? `${fullName(user)} (${tr("vous", "you")})` : fullName(user)}
          subtitle={user.username}
          onClick={() => form.show(user)}
        />
      ),
    },
    {
      key: "role",
      header: tr("Rôle", "Role"),
      sort: (user) => translateRole(user.role, user.role_display, locale),
      cell: (user) => translateRole(user.role, user.role_display, locale),
    },
    { key: "badge", header: tr("Matricule", "Badge ID"), sort: (user) => user.badge_number, cell: (user) => user.badge_number || "–" },
    {
      key: "totp",
      header: "2FA",
      cell: (user) =>
        user.totp_confirmed ? (
          <Status tone="ok">{tr("Configurée", "Configured")}</Status>
        ) : (
          <Status tone="warning">{tr("À configurer", "Pending setup")}</Status>
        ),
    },
    {
      key: "state",
      header: tr("État", "Status"),
      sort: (user) => (user.is_locked ? -1 : user.is_active ? 0 : 1),
      cell: (user) =>
        user.is_locked ? (
          <Status tone="danger">{tr("Verrouillé", "Locked")}</Status>
        ) : user.is_active ? (
          <Status tone="ok">{tr("Actif", "Active")}</Status>
        ) : (
          <Status tone="off">{tr("Désactivé", "Disabled")}</Status>
        ),
    },
    {
      key: "joined",
      header: tr("Créé le", "Created"),
      sort: (user) => user.date_joined,
      className: "whitespace-nowrap tabular-nums",
      cell: (user) => formatDate(user.date_joined, locale),
    },
  ];

  return (
    <>
      <PageHeader
        title={tr("Utilisateurs", "Users")}
        description={tr(
          "Un compte n'est jamais supprimé, car le journal d'audit y fait référence : désactivez-le pour couper l'accès.",
          "Accounts are never deleted because the audit log references them: disable an account to revoke access."
        )}
      >
        <Button variant="primary" onClick={() => form.show(null)}>
          <Plus />
          {tr("Nouvel utilisateur", "New user")}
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
        searchPlaceholder={tr("Rechercher un utilisateur", "Search users")}
        filtered={role !== ALL || state !== ALL}
        onResetFilters={() => {
          setRole(ALL);
          setState(ALL);
        }}
        filters={
          <>
            <FilterSelect
              label={tr("Rôle", "Role")}
              allLabel={tr("Tous les rôles", "All roles")}
              value={role}
              onChange={setRole}
              options={roleOptions}
            />
            <FilterSelect
              label={tr("État", "Status")}
              allLabel={tr("Tous les états", "All statuses")}
              value={state}
              onChange={setState}
              options={stateOptions}
            />
          </>
        }
        actions={(user) => {
          const self = user.id === me?.id;
          return [
            { value: "edit", label: tr("Modifier", "Edit"), icon: <Pencil />, onSelect: () => form.show(user) },
            ...(user.is_locked
              ? [
                  {
                    value: "unlock",
                    label: tr("Déverrouiller le compte", "Unlock account"),
                    icon: <LockOpen />,
                    onSelect: () =>
                      confirm({
                        title: tr("Déverrouiller ce compte ?", "Unlock this account?"),
                        description: tr(
                          `Le compteur d'échecs de ${fullName(user)} sera remis à zéro.`,
                          `Failed login attempts for ${fullName(user)} will be reset to zero.`
                        ),
                        actionLabel: tr("Déverrouiller", "Unlock"),
                        run: async () => {
                          await send("POST", `/auth/users/${user.id}/unlock/`);
                          toast.success(tr("Compte déverrouillé", "Account unlocked"), { description: fullName(user) });
                          void refresh();
                        },
                      }),
                  },
                ]
              : []),
            {
              value: "password",
              label: tr("Changer le mot de passe", "Change password"),
              icon: <KeyRound />,
              onSelect: () => password.show(user),
            },
            ...(self
              ? []
              : [
                  {
                    value: "2fa",
                    label: tr("Réinitialiser la 2FA", "Reset 2FA"),
                    icon: <ShieldOff />,
                    onSelect: () =>
                      confirm({
                        title: tr("Réinitialiser la double authentification ?", "Reset two-factor authentication?"),
                        description: tr(
                          `${fullName(user)} devra scanner un nouveau QR code à sa prochaine connexion. L'ancien code cessera de fonctionner.`,
                          `${fullName(user)} will need to scan a new QR code on their next sign-in. The previous code will stop working.`
                        ),
                        actionLabel: tr("Réinitialiser", "Reset"),
                        run: async () => {
                          await send("POST", `/auth/users/${user.id}/reset-2fa/`);
                          toast.success(
                            tr("Double authentification réinitialisée", "Two-factor authentication reset"),
                            { description: fullName(user) }
                          );
                          void refresh();
                        },
                      }),
                  },
                  user.is_active
                    ? {
                        value: "deactivate",
                        label: tr("Désactiver le compte", "Disable account"),
                        icon: <UserX />,
                        destructive: true,
                        onSelect: () =>
                          confirm({
                            title: tr("Désactiver ce compte ?", "Disable this account?"),
                            description: tr(
                              `${fullName(user)} perdra l'accès immédiatement. Vous pourrez réactiver le compte à tout moment.`,
                              `${fullName(user)} will lose access immediately. You can reactivate the account at any time.`
                            ),
                            actionLabel: tr("Désactiver", "Disable"),
                            destructive: true,
                            run: () => setActive(user, false),
                          }),
                      }
                    : {
                        value: "activate",
                        label: tr("Réactiver le compte", "Reactivate account"),
                        icon: <UserCheck />,
                        onSelect: () =>
                          void setActive(user, true).catch((error: Error) =>
                            toast.error(tr("Le compte n'a pas été réactivé", "Could not reactivate account"), {
                              description: error.message,
                            })
                          ),
                      },
                ]),
          ];
        }}
        emptyTitle={tr("Aucun utilisateur", "No users")}
        emptyDescription={tr(
          "Créez un premier compte pour donner accès à la plateforme.",
          "Create the first account to grant access to the platform."
        )}
      />

      <FormDialog
        open={form.target.open}
        visit={form.target.visit}
        onOpenChange={form.setOpen}
        title={editing ? fullName(editing) : tr("Nouvel utilisateur", "New user")}
        description={
          editing
            ? tr(`Identifiant : ${editing.username}`, `Username: ${editing.username}`)
            : tr(
                "À la première connexion, la personne scannera un QR code pour activer la double authentification.",
                "On first sign-in, the user will scan a QR code to enable two-factor authentication."
              )
        }
        submitLabel={editing ? tr("Enregistrer", "Save") : tr("Créer le compte", "Create account")}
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
          toast.success(editing ? tr("Compte modifié", "Account updated") : tr("Compte créé", "Account created"), {
            description: `${common.first_name} ${common.last_name}`,
          });
          void refresh();
        }}
      >
        {({ values, errors, set }) => (
          <>
            <TextField name="first_name" label={tr("Prénom", "First name")} required maxLength={150} value={values.first_name} onChange={(v) => set("first_name", v)} error={errors.first_name} />
            <TextField name="last_name" label={tr("Nom", "Last name")} required maxLength={150} value={values.last_name} onChange={(v) => set("last_name", v)} error={errors.last_name} />
            {editing ? null : (
              <TextField name="username" label={tr("Identifiant", "Username")} required maxLength={150} autoComplete="off" spellCheck={false} hint={tr("Sert à se connecter. Il ne pourra pas être modifié.", "Used to sign in. Cannot be changed later.")} value={values.username} onChange={(v) => set("username", v)} error={errors.username} />
            )}
            <TextField name="badge_number" label={tr("Matricule", "Badge ID")} maxLength={40} value={values.badge_number} onChange={(v) => set("badge_number", v)} error={errors.badge_number} />
            <TextField name="email" label={tr("Adresse e-mail", "Email address")} type="email" autoComplete="off" value={values.email} onChange={(v) => set("email", v)} error={errors.email} />
            <SelectField
              name="role"
              label={tr("Rôle", "Role")}
              required
              disabled={Boolean(editing) && editing?.id === me?.id}
              hint={
                editing && editing.id === me?.id
                  ? tr("Un autre administrateur doit changer votre rôle.", "Another administrator must change your role.")
                  : undefined
              }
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
        title={tr("Changer le mot de passe", "Change password")}
        description={
          password.target.record
            ? tr(
                `Pour ${fullName(password.target.record)}. Ses sessions ouvertes seront fermées : il faudra se reconnecter avec ce mot de passe.`,
                `For ${fullName(password.target.record)}. Active sessions will be closed and they will need to sign in again with this password.`
              )
            : undefined
        }
        submitLabel={tr("Changer le mot de passe", "Change password")}
        fields={["password"]}
        initial={{ password: "" }}
        onSubmit={async (values) => {
          const user = password.target.record;
          if (!user) return;
          await send("POST", `/auth/users/${user.id}/reset-password/`, values);
          toast.success(tr("Mot de passe changé", "Password changed"), { description: fullName(user) });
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
