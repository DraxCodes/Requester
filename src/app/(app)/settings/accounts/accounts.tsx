"use client";

import { useActionState, useEffect, useState } from "react";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select } from "@/components/ui/select";
import { plural } from "@/lib/format";
import {
  addAccount,
  changeAdminPassword,
  removeAccount,
  resetAccountPassword,
  revokeAccountSessions,
  setAccountBanned,
  updateRole,
  type AccountsState,
} from "../actions";

/**
 * Everyone who can sign in.
 *
 * Stacked cards, never a table: four columns of account data at 375 is a
 * sideways scroll. Role and Ban are separate forms because a banned row keeps
 * only Unban — the account's role is not offered while the account cannot use it.
 *
 * The self and last-admin rules are enforced on the server; this component only
 * declines to offer what the server would refuse, and says why in a sentence.
 */

export type AccountRow = {
  id: string;
  name: string;
  email: string;
  role: "admin" | "user";
  banned: boolean;
  isSelf: boolean;
  activeSessions: number;
  /** Non-null when the row's controls are withheld, with the reason. */
  protectedReason: string | null;
};

function Feedback({ state }: { state: AccountsState }) {
  if (!state) return null;
  return (
    <p
      role={state.ok ? "status" : "alert"}
      className={`text-sm leading-relaxed ${state.ok ? "text-success" : "text-danger"}`}
    >
      {state.message}
    </p>
  );
}

function Badge({ children, danger }: { children: React.ReactNode; danger?: boolean }) {
  return (
    <span
      className={`rounded-full border px-2 py-0.5 text-xs ${
        danger ? "border-danger/40 text-danger" : "border-border text-muted"
      }`}
    >
      {children}
    </span>
  );
}

function AddAccount() {
  const [state, action, pending] = useActionState(addAccount, null);
  const [name, setName] = useState("");
  const [email, setEmail] = useState("");
  const [role, setRole] = useState<"user" | "admin">("user");
  const [password, setPassword] = useState("");

  // The password is never left in the field after a successful create: the row
  // and the sentence are the proof, not the secret sitting on screen.
  useEffect(() => {
    if (state?.kind === "create" && state.ok) {
      setName("");
      setEmail("");
      setRole("user");
      setPassword("");
    }
  }, [state]);

  return (
    <form action={action} className="mt-5 space-y-4">
      <div className="grid gap-4 sm:grid-cols-2">
        <div className="space-y-2">
          <Label htmlFor="account-name">Name</Label>
          <Input
            id="account-name"
            name="name"
            autoComplete="off"
            maxLength={80}
            required
            value={name}
            onChange={(event) => setName(event.target.value)}
          />
        </div>
        <div className="space-y-2">
          <Label htmlFor="account-email">Email</Label>
          <Input
            id="account-email"
            name="email"
            type="email"
            autoComplete="off"
            spellCheck={false}
            required
            value={email}
            onChange={(event) => setEmail(event.target.value)}
          />
        </div>
      </div>

      <div className="grid gap-4 sm:grid-cols-2">
        <div className="space-y-2">
          <Label htmlFor="account-password">Initial password</Label>
          <Input
            id="account-password"
            name="password"
            type="password"
            autoComplete="off"
            spellCheck={false}
            minLength={10}
            required
            aria-describedby="account-password-hint"
            value={password}
            onChange={(event) => setPassword(event.target.value)}
          />
          <p id="account-password-hint" className="text-xs leading-relaxed text-muted">
            At least 10 characters. Tell them this password; you can reset it for them later.
          </p>
        </div>
        <div className="space-y-2">
          <Label htmlFor="account-role">Role</Label>
          <Select
            id="account-role"
            name="role"
            value={role}
            onChange={(event) => setRole(event.target.value === "admin" ? "admin" : "user")}
          >
            <option value="user">User</option>
            <option value="admin">Admin</option>
          </Select>
          <p className="text-xs leading-relaxed text-muted">
            Admins can manage settings, accounts and the request queue.
          </p>
        </div>
      </div>

      <Feedback state={state} />

      <Button type="submit" disabled={pending}>
        {pending ? "Adding…" : "Add account"}
      </Button>
    </form>
  );
}

function ChangeOwnPassword() {
  const [state, action, pending] = useActionState(changeAdminPassword, null);
  const [currentPassword, setCurrentPassword] = useState("");
  const [newPassword, setNewPassword] = useState("");
  const [confirmPassword, setConfirmPassword] = useState("");
  const [mismatch, setMismatch] = useState<string | null>(null);

  useEffect(() => {
    if (state?.kind === "own-password" && state.ok) {
      setCurrentPassword("");
      setNewPassword("");
      setConfirmPassword("");
      setMismatch(null);
    }
  }, [state]);

  return (
    <form
      action={action}
      onSubmit={(event) => {
        if (newPassword !== confirmPassword) {
          event.preventDefault();
          setMismatch("The new passwords don’t match.");
          return;
        }
        setMismatch(null);
      }}
      className="mt-5 space-y-4"
    >
      <div className="space-y-2">
        <Label htmlFor="own-current-password">Current password</Label>
        <Input
          id="own-current-password"
          name="currentPassword"
          type="password"
          autoComplete="current-password"
          spellCheck={false}
          required
          value={currentPassword}
          onChange={(event) => setCurrentPassword(event.target.value)}
        />
      </div>

      <div className="grid gap-4 sm:grid-cols-2">
        <div className="space-y-2">
          <Label htmlFor="own-new-password">New password</Label>
          <Input
            id="own-new-password"
            name="newPassword"
            type="password"
            autoComplete="new-password"
            spellCheck={false}
            minLength={10}
            required
            aria-describedby="own-new-password-hint"
            value={newPassword}
            onChange={(event) => setNewPassword(event.target.value)}
          />
          <p id="own-new-password-hint" className="text-xs leading-relaxed text-muted">
            At least 10 characters.
          </p>
        </div>
        <div className="space-y-2">
          <Label htmlFor="own-confirm-password">Confirm new password</Label>
          <Input
            id="own-confirm-password"
            name="confirmPassword"
            type="password"
            autoComplete="new-password"
            spellCheck={false}
            minLength={10}
            required
            value={confirmPassword}
            onChange={(event) => setConfirmPassword(event.target.value)}
          />
        </div>
      </div>

      {mismatch ? (
        <p role="alert" className="text-sm leading-relaxed text-danger">
          {mismatch}
        </p>
      ) : (
        <Feedback state={state} />
      )}

      <Button type="submit" disabled={pending}>
        {pending ? "Updating…" : "Update password"}
      </Button>
    </form>
  );
}

function AccountCard({ account }: { account: AccountRow }) {
  const [roleState, roleAction, rolePending] = useActionState(updateRole, null);
  const [banState, banAction, banPending] = useActionState(setAccountBanned, null);
  const [passwordState, passwordAction, passwordPending] = useActionState(resetAccountPassword, null);
  const [sessionsState, sessionsAction, sessionsPending] = useActionState(revokeAccountSessions, null);
  const [deleteState, deleteAction, deletePending] = useActionState(removeAccount, null);
  const [confirmingBan, setConfirmingBan] = useState(false);
  const [confirmingDelete, setConfirmingDelete] = useState(false);
  const [resettingPassword, setResettingPassword] = useState(false);
  const [newPassword, setNewPassword] = useState("");
  const [latestFeedback, setLatestFeedback] = useState<AccountsState>(null);
  const firstName = account.name.trim().split(/\s+/)[0] || account.name;
  const roleId = `role-${account.id}`;
  const passwordId = `reset-password-${account.id}`;
  const passwordHintId = `reset-password-hint-${account.id}`;

  useEffect(() => {
    setConfirmingBan(false);
    setConfirmingDelete(false);
    setResettingPassword(false);
    setNewPassword("");
  }, [account.banned]);

  useEffect(() => {
    if (roleState) setLatestFeedback(roleState);
  }, [roleState]);

  useEffect(() => {
    if (banState) {
      setLatestFeedback(banState);
      if (banState.ok) setConfirmingBan(false);
    }
  }, [banState]);

  useEffect(() => {
    if (passwordState) {
      setLatestFeedback(passwordState);
      if (passwordState.ok) {
        setNewPassword("");
        setResettingPassword(false);
      }
    }
  }, [passwordState]);

  useEffect(() => {
    if (sessionsState) setLatestFeedback(sessionsState);
  }, [sessionsState]);

  useEffect(() => {
    if (deleteState) {
      setLatestFeedback(deleteState);
      if (deleteState.ok) setConfirmingDelete(false);
    }
  }, [deleteState]);

  return (
    <Card
      className="p-5"
      data-account={account.email}
      data-account-role={account.role}
      data-account-self={account.isSelf ? "true" : undefined}
      data-account-banned={account.banned ? "true" : undefined}
    >
      <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
        <h3 className="text-base font-semibold tracking-tight text-foreground">{account.name}</h3>
        <Badge>{account.role === "admin" ? "Admin" : "User"}</Badge>
        {account.banned ? <Badge danger>Banned</Badge> : null}
      </div>
      <p className="mt-1 break-all text-sm text-muted">
        {account.email} ·{" "}
        <span className="tabular-nums">
          {account.activeSessions === 0
            ? "No active sessions"
            : plural(account.activeSessions, "active session", "active sessions")}
        </span>
      </p>

      {account.isSelf ? (
        <div className="mt-3 space-y-2">
          <p className="text-sm text-muted">This is you.</p>
          {account.protectedReason ? (
            <p className="text-sm leading-relaxed text-muted">{account.protectedReason}</p>
          ) : null}
          <form action={sessionsAction}>
            <input type="hidden" name="userId" value={account.id} />
            <Button type="submit" variant="outline" size="sm" disabled={sessionsPending}>
              {sessionsPending ? "Signing out…" : "Sign out other devices"}
            </Button>
          </form>
        </div>
      ) : account.protectedReason ? (
        <p className="mt-3 text-sm text-muted">{account.protectedReason}</p>
      ) : account.banned ? (
        <div className="mt-3 space-y-2">
          <p className="text-sm leading-relaxed text-muted">
            They can’t sign in until unbanned.
          </p>
          <div className="flex flex-wrap items-center gap-2">
            <form action={banAction}>
              <input type="hidden" name="userId" value={account.id} />
              <input type="hidden" name="intent" value="unban" />
              <Button type="submit" variant="outline" size="sm" disabled={banPending}>
                {banPending ? "Unbanning…" : "Unban"}
              </Button>
            </form>
            {confirmingDelete ? null : (
              <Button
                type="button"
                variant="ghost"
                size="sm"
                className="text-danger hover:text-danger"
                disabled={deletePending}
                onClick={() => setConfirmingDelete(true)}
              >
                Delete
              </Button>
            )}
          </div>
        </div>
      ) : (
        <div className="mt-3 flex flex-wrap items-end gap-3">
          <form action={roleAction} className="flex items-end gap-2">
            <input type="hidden" name="userId" value={account.id} />
            <div className="space-y-1">
              <Label htmlFor={roleId} className="text-xs">
                Role
              </Label>
              <Select id={roleId} name="role" defaultValue={account.role} className="w-28">
                <option value="user">User</option>
                <option value="admin">Admin</option>
              </Select>
            </div>
            <Button type="submit" variant="outline" size="sm" disabled={rolePending}>
              {rolePending ? "Saving…" : "Save role"}
            </Button>
          </form>

          {resettingPassword ? null : (
            <Button
              type="button"
              variant="outline"
              size="sm"
              disabled={passwordPending}
              onClick={() => {
                setConfirmingBan(false);
                setConfirmingDelete(false);
                setResettingPassword(true);
              }}
            >
              Reset password
            </Button>
          )}

          <form action={sessionsAction}>
            <input type="hidden" name="userId" value={account.id} />
            <Button type="submit" variant="outline" size="sm" disabled={sessionsPending}>
              {sessionsPending ? "Signing out…" : "Sign out devices"}
            </Button>
          </form>

          {confirmingBan ? null : (
            <Button
              type="button"
              variant="ghost"
              size="sm"
              disabled={banPending}
              onClick={() => {
                setResettingPassword(false);
                setConfirmingDelete(false);
                setConfirmingBan(true);
              }}
            >
              Ban
            </Button>
          )}

          {confirmingDelete ? null : (
            <Button
              type="button"
              variant="ghost"
              size="sm"
              className="text-danger hover:text-danger"
              disabled={deletePending}
              onClick={() => {
                setResettingPassword(false);
                setConfirmingBan(false);
                setConfirmingDelete(true);
              }}
            >
              Delete
            </Button>
          )}
        </div>
      )}

      {resettingPassword && !account.isSelf && !account.protectedReason && !account.banned ? (
        <form
          action={passwordAction}
          className="mt-3 space-y-3 rounded-[calc(var(--radius)-0.25rem)] border border-border bg-elevated p-3"
        >
          <input type="hidden" name="userId" value={account.id} />
          <div className="space-y-1">
            <Label htmlFor={passwordId} className="text-xs">
              New password for {firstName}
            </Label>
            <Input
              id={passwordId}
              name="password"
              type="password"
              autoComplete="new-password"
              spellCheck={false}
              minLength={10}
              required
              aria-describedby={passwordHintId}
              value={newPassword}
              onChange={(event) => setNewPassword(event.target.value)}
            />
            <p id={passwordHintId} className="text-xs text-muted">
              At least 10 characters. Tell them the new password; they can sign in with it right away.
            </p>
          </div>
          <div className="flex flex-wrap gap-2">
            <Button type="submit" size="sm" disabled={passwordPending}>
              {passwordPending ? "Saving…" : "Save password"}
            </Button>
            <Button
              type="button"
              variant="ghost"
              size="sm"
              disabled={passwordPending}
              onClick={() => {
                setNewPassword("");
                setResettingPassword(false);
              }}
            >
              Cancel
            </Button>
          </div>
        </form>
      ) : null}

      {confirmingBan && !account.isSelf && !account.protectedReason && !account.banned ? (
        <div className="mt-3 rounded-[calc(var(--radius)-0.25rem)] border border-border bg-elevated p-3">
          <p className="text-sm leading-relaxed text-foreground">
            {account.name} will be signed out and can’t sign in until unbanned.
          </p>
          <div className="mt-2 flex flex-wrap gap-2">
            <form action={banAction}>
              <input type="hidden" name="userId" value={account.id} />
              <input type="hidden" name="intent" value="ban" />
              <Button type="submit" size="sm" disabled={banPending}>
                {banPending ? "Banning…" : `Ban ${firstName}`}
              </Button>
            </form>
            <Button type="button" variant="ghost" size="sm" onClick={() => setConfirmingBan(false)}>
              Cancel
            </Button>
          </div>
        </div>
      ) : null}

      {confirmingDelete && !account.isSelf && !account.protectedReason ? (
        <div className="mt-3 rounded-[calc(var(--radius)-0.25rem)] border border-danger/30 bg-elevated p-3">
          <p className="text-sm leading-relaxed text-foreground">
            Delete {account.name}’s account? Their active sessions will end immediately. Historical
            requests will be kept without attribution.
          </p>
          <div className="mt-2 flex flex-wrap gap-2">
            <form action={deleteAction}>
              <input type="hidden" name="userId" value={account.id} />
              <Button type="submit" size="sm" disabled={deletePending}>
                {deletePending ? "Deleting…" : `Delete ${firstName}`}
              </Button>
            </form>
            <Button type="button" variant="ghost" size="sm" onClick={() => setConfirmingDelete(false)}>
              Cancel
            </Button>
          </div>
        </div>
      ) : null}

      {latestFeedback ? (
        <div className="mt-2">
          <Feedback state={latestFeedback} />
        </div>
      ) : null}
    </Card>
  );
}

export function AccountsSection({
  accounts,
  pagination,
}: {
  accounts: AccountRow[];
  /** The shared control, rendered between the roster and the add form. */
  pagination?: React.ReactNode;
}) {
  return (
    <section aria-labelledby="roster-heading" className="mt-8">
      <h2 id="roster-heading" className="text-lg font-semibold tracking-tight text-foreground">
        Roster
      </h2>

      {accounts.length === 0 ? (
        <div className="mt-5 rounded-[var(--radius)] border border-dashed border-border p-5">
          <p className="text-sm leading-relaxed text-muted">No accounts on this page.</p>
        </div>
      ) : (
        <div className="mt-5 space-y-3">
          {accounts.map((account) => (
            <AccountCard key={account.id} account={account} />
          ))}
        </div>
      )}

      {pagination}

      <Card className="mt-5" id="add-account">
        <h3 className="text-base font-semibold tracking-tight text-foreground">Add an account</h3>
        <AddAccount />
      </Card>

      <Card className="mt-5" id="change-password">
        <h3 className="text-base font-semibold tracking-tight text-foreground">Change your password</h3>
        <p className="mt-1 text-sm leading-relaxed text-muted">
          Confirm your current password before setting a new one.
        </p>
        <ChangeOwnPassword />
      </Card>
    </section>
  );
}