import Link from "next/link";

/**
 * The panel's map. Server-rendered links, one row at 375 and up: five short
 * labels fit beside each other, so a phone is never shown a tab strip that wraps
 * or hides an item behind a scroll.
 */

export type AdminSection = "overview" | "integrations" | "accounts" | "invitations" | "vault";

const SECTIONS: Array<{ id: AdminSection; href: string; label: string }> = [
  { id: "overview", href: "/settings", label: "Overview" },
  { id: "integrations", href: "/settings/integrations", label: "Integrations" },
  { id: "accounts", href: "/settings/accounts", label: "Accounts" },
  { id: "invitations", href: "/settings/invitations", label: "Invites" },
  { id: "vault", href: "/settings/vault", label: "Vault" },
];

export function AdminSectionNav({ current }: { current: AdminSection }) {
  return (
    <nav
      aria-label="Administration sections"
      className="mt-6 flex items-center gap-3 border-b border-border sm:gap-5"
    >
      {SECTIONS.map((section) => {
        const active = section.id === current;
        return (
          <Link
            key={section.id}
            href={section.href}
            aria-current={active ? "page" : undefined}
            className={`-mb-px shrink-0 whitespace-nowrap border-b-2 px-0.5 py-2 text-xs underline-offset-4 transition-colors sm:text-sm ${
              active
                ? "border-accent font-medium text-foreground"
                : "border-transparent text-muted hover:text-foreground"
            }`}
          >
            {section.label}
          </Link>
        );
      })}
    </nav>
  );
}