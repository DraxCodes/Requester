"use client";

import { useActionState, useEffect, useState } from "react";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { integrationLabel, type IntegrationType } from "@/lib/integration";
import { saveArr, saveTmdb, type SettingsState } from "./actions";

export type IntegrationFormValue = {
  label: string;
  baseUrl: string;
  maskedSecret: string;
  readable: boolean;
} | null;

export type TmdbFormValue = {
  configured: boolean;
  masked: string;
  kindLabel: string | null;
  source: "settings" | "environment" | null;
};

/**
 * The one-line answer to "did this ever work?" — already worded on the server so
 * the client cannot turn a past check into a present claim.
 */
export type ArrCheckValue = {
  line: string | null;
  /** A persisted failure gets the danger tone, or it reads like a neutral label. */
  failed: boolean;
};

const initial: SettingsState = null;

function Feedback({ state }: { state: SettingsState }) {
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

function TmdbCard({ tmdb }: { tmdb: TmdbFormValue }) {
  const [state, action, pending] = useActionState(saveTmdb, initial);
  const [secret, setSecret] = useState("");

  // A saved key is masked immediately: the field that held it is cleared rather
  // than left showing plaintext beside a mask that claims otherwise.
  useEffect(() => {
    if (state?.kind === "save" && state.ok) setSecret("");
  }, [state]);

  return (
    <Card>
      <h3 className="text-lg font-semibold tracking-tight text-foreground">TMDB</h3>
      <p className="mt-1 text-sm leading-relaxed text-muted">
        The shelf’s source. A v4 read access token and a v3 API key both work; we detect which one you
        pasted.
      </p>

      <p className="mt-4 text-sm">
        <span className="text-muted">Current key </span>
        {tmdb.configured ? (
          <span className="font-mono text-foreground">{tmdb.masked}</span>
        ) : (
          // A missing value is prose, not data: no monospace for two words.
          <span className="text-muted">not set</span>
        )}
        {tmdb.configured && tmdb.kindLabel ? (
          <span className="text-muted"> · {tmdb.kindLabel}</span>
        ) : null}
      </p>
      {tmdb.source === "environment" ? (
        <p className="mt-1 text-xs text-muted">
          Set by TMDB_API_KEY in the environment. Saving a key here overrides it.
        </p>
      ) : null}

      <form action={action} className="mt-5 space-y-4">
        <div className="space-y-2">
          <Label htmlFor="tmdb-secret">New key</Label>
          <Input
            id="tmdb-secret"
            name="secret"
            type="password"
            autoComplete="off"
            spellCheck={false}
            value={secret}
            onChange={(event) => setSecret(event.target.value)}
            placeholder={tmdb.configured ? "Paste a new token to replace the current one" : "eyJ… or 32-character key"}
          />
          <p className="text-xs leading-relaxed text-muted">
            A v4 token starts with “eyJ”. A v3 key is 32 hexadecimal characters.
          </p>
        </div>

        <Feedback state={state} />

        <Button type="submit" disabled={pending}>
          {pending ? "Saving…" : "Save TMDB key"}
        </Button>
      </form>
    </Card>
  );
}

function IntegrationCard({
  type,
  integration,
  check,
}: {
  type: IntegrationType;
  integration: IntegrationFormValue;
  check: ArrCheckValue;
}) {
  const [state, action, pending] = useActionState(saveArr, initial);
  const [secret, setSecret] = useState("");
  // Which button started the run. Both submit the same form, so `pending` alone
  // would make "Save" and "Test connection" claim the same thing at once.
  const [intent, setIntent] = useState<"save" | "test" | null>(null);
  const name = integrationLabel(type);

  useEffect(() => {
    if (state?.kind === "save" && state.ok) setSecret("");
  }, [state]);

  return (
    <Card>
      <h3 className="text-lg font-semibold tracking-tight text-foreground">{name}</h3>
      <p className="mt-1 text-sm leading-relaxed text-muted">
        Where {name} lives on your network, and the API key from {name} → Settings → General.
      </p>

      <p className="mt-4 text-sm">
        <span className="text-muted">Current key </span>
        {integration ? (
          <span className="font-mono text-foreground">{integration.maskedSecret}</span>
        ) : (
          // Prose, not a value: two words in monospace read like a key.
          <span className="text-muted">not set</span>
        )}
      </p>
      {check.line ? (
        <p className={`mt-1 text-sm ${check.failed ? "text-danger" : "text-muted"}`}>{check.line}</p>
      ) : null}
      {integration && !integration.readable ? (
        <p className="mt-1 text-sm text-danger">
          This key can’t be read with the current ENCRYPTION_KEY. Paste it again to replace it.
        </p>
      ) : null}

      <form action={action} className="mt-5 space-y-4">
        <input type="hidden" name="type" value={type} />

        <div className="grid gap-4 sm:grid-cols-2">
          <div className="space-y-2">
            <Label htmlFor={`${type}-label`}>Name</Label>
            <Input
              id={`${type}-label`}
              name="label"
              defaultValue={integration?.label ?? name}
              autoComplete="off"
            />
          </div>
          <div className="space-y-2">
            <Label htmlFor={`${type}-url`}>Address</Label>
            <Input
              id={`${type}-url`}
              name="baseUrl"
              inputMode="url"
              spellCheck={false}
              autoComplete="off"
              defaultValue={integration?.baseUrl ?? ""}
              placeholder={type === "radarr" ? "http://192.168.1.20:7878" : "http://192.168.1.20:8989"}
            />
          </div>
        </div>

        <div className="space-y-2">
          <Label htmlFor={`${type}-secret`}>API key</Label>
          <Input
            id={`${type}-secret`}
            name="secret"
            type="password"
            autoComplete="off"
            spellCheck={false}
            value={secret}
            onChange={(event) => setSecret(event.target.value)}
            placeholder={integration ? "Leave blank to keep the current key" : "Paste the API key"}
          />
        </div>

        <Feedback state={state} />

        <div className="flex flex-wrap gap-3">
          <Button
            type="submit"
            name="intent"
            value="save"
            disabled={pending}
            onClick={() => setIntent("save")}
          >
            {pending && intent === "save" ? "Saving…" : "Save"}
          </Button>
          <Button
            type="submit"
            name="intent"
            value="test"
            variant="outline"
            disabled={pending}
            onClick={() => setIntent("test")}
          >
            {pending && intent === "test" ? "Testing…" : "Test connection"}
          </Button>
        </div>
      </form>
    </Card>
  );
}

export function SettingsForm({
  tmdb,
  radarr,
  sonarr,
  radarrCheck,
  sonarrCheck,
}: {
  tmdb: TmdbFormValue;
  radarr: IntegrationFormValue;
  sonarr: IntegrationFormValue;
  radarrCheck: ArrCheckValue;
  sonarrCheck: ArrCheckValue;
}) {
  return (
    <div className="mt-5 space-y-6">
      <TmdbCard tmdb={tmdb} />
      <IntegrationCard type="radarr" integration={radarr} check={radarrCheck} />
      <IntegrationCard type="sonarr" integration={sonarr} check={sonarrCheck} />
    </div>
  );
}