"use client";

import { useState } from "react";

export type ThemePreference = "dark" | "light" | "system";

const THEME_COOKIE = "requester-theme";
const ONE_YEAR_SECONDS = 60 * 60 * 24 * 365;

const OPTIONS: readonly { value: ThemePreference; label: string }[] = [
  { value: "dark", label: "Dark" },
  { value: "light", label: "Light" },
  { value: "system", label: "System" },
];

/**
 * Theme switcher backed by the `requester-theme` cookie so RootLayout renders
 * `data-theme` during SSR with zero flash and no inline script.
 */
export function ThemeToggle({ initialTheme }: { initialTheme: ThemePreference }) {
  const [theme, setTheme] = useState<ThemePreference>(initialTheme);

  function selectTheme(next: ThemePreference) {
    setTheme(next);
    document.documentElement.dataset.theme = next;
    const secure = window.location.protocol === "https:" ? "; secure" : "";
    document.cookie = `${THEME_COOKIE}=${next}; path=/; max-age=${ONE_YEAR_SECONDS}; samesite=lax${secure}`;
  }

  return (
    <div className="px-2 py-1.5">
      <p className="px-1 text-[11px] font-medium uppercase tracking-[0.08em] text-muted">
        Theme
      </p>
      <div
        role="group"
        aria-label="Theme"
        className="mt-1.5 grid grid-cols-3 gap-0.5 rounded-[calc(var(--radius)-0.35rem)] border border-border bg-background p-0.5"
      >
        {OPTIONS.map((option) => {
          const active = theme === option.value;
          return (
            <button
              key={option.value}
              type="button"
              aria-pressed={active}
              onClick={() => selectTheme(option.value)}
              className={`rounded-[calc(var(--radius)-0.45rem)] px-2 py-1 text-xs transition-colors ${
                active
                  ? "bg-elevated font-medium text-foreground shadow-sm"
                  : "text-muted hover:text-foreground"
              }`}
            >
              {option.label}
            </button>
          );
        })}
      </div>
    </div>
  );
}
