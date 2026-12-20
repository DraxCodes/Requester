import { AdminSectionNav } from "@/components/admin/section-nav";
import { Pagination } from "@/components/ui/pagination";
import { plural } from "@/lib/format";
import { countActiveSessions, countAccounts } from "@/server/admin/overview";
import { DEFAULT_PAGE_SIZE, parsePage } from "@/server/admin/page";
import {
  countActiveSessionsByUser,
  lastAdminReasonFromCount,
  listUsersPage,
} from "@/server/auth/users";
import { requireAdmin } from "@/server/auth/session";
import { AccountsSection, type AccountRow } from "./accounts";

export const dynamic = "force-dynamic";
export const metadata = { title: "Accounts" };

export default async function AccountsPage({
  searchParams,
}: {
  searchParams: Promise<{ page?: string | string[] }>;
}) {
  const current = await requireAdmin();
  const { page: rawPage } = await searchParams;

  const counts = countAccounts();
  const page = parsePage(rawPage, counts.total, DEFAULT_PAGE_SIZE);
  const users = listUsersPage({ limit: page.pageSize, offset: page.offset });
  const sessionsByUser = countActiveSessionsByUser(users.map((account) => account.id));

  const rows: AccountRow[] = users.map((account) => {
    const isSelf = account.id === current.id;
    return {
      ...account,
      isSelf,
      activeSessions: sessionsByUser.get(account.id) ?? 0,
      // Only your own row can be the last admin in practice: anyone else who is
      // an active admin has you beside them. The sentence still comes from the
      // seam, so the page cannot disagree with the mutation that would refuse it.
      protectedReason: isSelf ? lastAdminReasonFromCount(account, counts.admins) : null,
    };
  });

  return (
    <main className="mx-auto w-full max-w-5xl px-4 pb-24 pt-10 sm:px-6 sm:pt-14">
      <div className="max-w-3xl">
        <h1 className="text-2xl font-semibold tracking-tight text-foreground sm:text-3xl">
          Accounts
        </h1>
        <p className="mt-2 max-w-[58ch] text-sm leading-relaxed text-muted">
          Everyone who can sign in. New accounts are created here; there is no public sign-up.
        </p>

        <AdminSectionNav current="accounts" />

        <div className="mt-6 flex flex-wrap items-center justify-between gap-3">
          <p className="text-sm text-muted" data-account-summary>
            <span className="tabular-nums text-foreground">{plural(counts.total, "account", "accounts")}</span>
            {" · "}
            <span className="tabular-nums text-foreground">{plural(counts.admins, "admin", "admins")}</span>
            {" · "}
            <span className="tabular-nums text-foreground">
              {plural(countActiveSessions(), "active session", "active sessions")}
            </span>
          </p>
          <a
            href="#add-account"
            className="rounded text-sm text-foreground underline underline-offset-4 hover:text-accent"
          >
            Add an account
          </a>
        </div>

        <AccountsSection
          accounts={rows}
          pagination={
            <Pagination
              label="accounts"
              page={page.page}
              pageCount={page.pageCount}
              from={page.from}
              to={page.to}
              total={page.total}
              hrefFor={(target) => `/settings/accounts?page=${target}`}
            />
          }
        />
      </div>
    </main>
  );
}