import Link from "next/link";
import { AdminSectionNav } from "@/components/admin/section-nav";
import { requireAdmin } from "@/server/auth/session";

export const dynamic = "force-dynamic";
export const metadata = { title: "Invitations" };

/**
 * The seam, not the flow.
 *
 * The route and its slot in the section nav are what the next session needs to
 * add invite links without reshaping the panel. The page deliberately stores
 * nothing: no table, no token, no service. It says what is true today instead of
 * promising a date.
 */
export default async function InvitationsPage() {
  await requireAdmin();

  return (
    <main className="mx-auto w-full max-w-5xl px-4 pb-24 pt-10 sm:px-6 sm:pt-14">
      <div className="max-w-3xl">
        <h1 className="text-2xl font-semibold tracking-tight text-foreground sm:text-3xl">
          Invitations
        </h1>
        <p className="mt-2 max-w-[58ch] text-sm leading-relaxed text-muted">
          Invite links aren’t built yet. Today an admin creates the account and sets its first
          password.
        </p>

        <AdminSectionNav current="invitations" />

        <div
          data-invitations-empty
          className="mt-8 rounded-[var(--radius)] border border-dashed border-border p-5"
        >
          <p className="text-sm font-medium text-foreground">No invitations.</p>
          <p className="mt-1 max-w-[58ch] text-sm leading-relaxed text-muted">
            When invite links ship, they will be created and revoked here. This build stores no
            invitation tokens, and no link can be created.
          </p>
          <Link
            href="/settings/accounts"
            className="mt-4 inline-flex h-10 items-center justify-center rounded-[calc(var(--radius)-0.25rem)] border border-border px-4 text-sm font-medium text-foreground hover:bg-elevated"
          >
            Add an account instead
          </Link>
        </div>
      </div>
    </main>
  );
}