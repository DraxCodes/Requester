"use client";

import { useActionState, useEffect, useState } from "react";
import { useFormStatus } from "react-dom";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { saveNotify, testNotify, type SettingsState } from "../actions";

/**
 * One webhook, and the two things you can do with it.
 *
 * "Send a test" exists because a notification channel you cannot prove is a
 * notification channel you find out about on the night it fails. The action
 * posts a real message through the same code path a completed request uses.
 */
function SubmitRow() {
  const { pending } = useFormStatus();

  return (
    <div className="flex flex-wrap items-center gap-2">
      <Button type="submit" variant="outline" size="sm" disabled={pending}>
        {pending ? "Saving…" : "Save"}
      </Button>
    </div>
  );
}

function TestRow({ configured }: { configured: boolean }) {
  const { pending } = useFormStatus();

  return (
    <Button type="submit" variant="ghost" size="sm" disabled={!configured || pending}>
      {pending ? "Sending…" : "Send a test"}
    </Button>
  );
}

export function NotifyForm({
  configured,
  masked,
  source,
  readable = true,
}: {
  configured: boolean;
  masked: string;
  source: "settings" | "env" | null;
  readable?: boolean;
}) {
  const [saveState, save] = useActionState<SettingsState, FormData>(saveNotify, null);
  const [testState, test] = useActionState<SettingsState, FormData>(testNotify, null);
  const [webhook, setWebhook] = useState("");
  const [hideTestState, setHideTestState] = useState(false);

  useEffect(() => {
    if (saveState) {
      setHideTestState(true);
      if (saveState.ok) setWebhook("");
    }
  }, [saveState]);

  return (
    <section aria-labelledby="alerts-heading" className="mt-10">
      <h2 id="alerts-heading" className="text-lg font-semibold tracking-tight text-foreground">
        Alerts
      </h2>
      <p className="mt-1 max-w-[58ch] text-sm leading-relaxed text-muted">
        One message when a request becomes ready to watch. Point it at a Discord channel webhook, an
        ntfy topic or a Gotify app; leave the field empty to turn it off.
      </p>

      <p className="mt-3 text-sm text-muted" data-notify-summary>
        {configured ? (
          <>
            Currently <span className="font-mono text-foreground">{masked}</span>
            {source === "env" ? " (from the environment)" : ""}
          </>
        ) : (
          "Not set — nothing will be sent."
        )}
      </p>
      {!readable ? (
        <p role="alert" className="mt-1 text-sm text-danger">
          The stored webhook can’t be read with the current ENCRYPTION_KEY. Paste it again to replace it.
        </p>
      ) : null}

      <form action={save} className="mt-4 max-w-xl">
        <Label htmlFor="webhook">Webhook URL</Label>
        <div className="mt-1.5 flex flex-wrap items-center gap-2">
          <Input
            id="webhook"
            name="webhook"
            type="url"
            autoComplete="off"
            spellCheck={false}
            value={webhook}
            onChange={(event) => setWebhook(event.target.value)}
            placeholder="https://discord.com/api/webhooks/…"
            className="min-w-0 flex-1"
          />
          <SubmitRow />
        </div>
        {saveState ? (
          <p
            role={saveState.ok ? "status" : "alert"}
            className={`mt-2 text-sm leading-relaxed ${saveState.ok ? "text-muted" : "text-danger"}`}
          >
            {saveState.message}
          </p>
        ) : null}
      </form>

      <form action={test} onSubmit={() => setHideTestState(false)} className="mt-2">
        <TestRow configured={configured} />
        {testState && configured && !hideTestState ? (
          <p
            role={testState.ok ? "status" : "alert"}
            className={`mt-2 text-sm leading-relaxed ${testState.ok ? "text-muted" : "text-danger"}`}
          >
            {testState.message}
          </p>
        ) : null}
      </form>
    </section>
  );
}