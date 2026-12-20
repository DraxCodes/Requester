"use client";

import { useActionState, useEffect, useState } from "react";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { integrationLabel, type IntegrationType } from "@/lib/integration";
import { saveArr, savePlex, saveTmdb, type MediaServerState, type SettingsState } from "./actions";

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
  readable: boolean;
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
const mediaInitial: MediaServerState = null;

function Feedback({ state }: { state: { ok: boolean; message: string } | null }) {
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
  const [intent, setIntent] = useState<"save" | "test" | "remove" | null>(null);
  const [confirmingRemove, setConfirmingRemove] = useState(false);

  // A saved key is masked immediately: the field that held it is cleared rather
  // than left showing plaintext beside a mask that claims otherwise.
  useEffect(() => {
    if (state?.kind === "save" && state.ok) setSecret("");
    if (state?.kind === "remove" && state.ok) {
      setSecret("");
      setConfirmingRemove(false);
    }
  }, [state]);

  useEffect(() => {
    if (!pending) setIntent(null);
  }, [pending]);

  const canRemove = tmdb.source === "settings" || !tmdb.readable;

  return (
    <Card>
      <h2 className="text-lg font-semibold tracking-tight text-foreground">TMDB</h2>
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
      {!tmdb.readable ? (
        <p role="alert" className="mt-1 text-sm text-danger">
          The stored TMDB key can’t be read with the current ENCRYPTION_KEY. Paste it again to replace it.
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

        <div className="flex flex-wrap gap-3">
          <Button
            type="submit"
            name="intent"
            value="save"
            disabled={pending}
            onClick={() => setIntent("save")}
          >
            {pending && intent === "save" ? "Saving…" : "Save TMDB key"}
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
          {canRemove && !confirmingRemove ? (
            <Button
              type="button"
              variant="ghost"
              disabled={pending}
              onClick={() => setConfirmingRemove(true)}
            >
              Remove
            </Button>
          ) : null}
        </div>

        {canRemove && confirmingRemove ? (
          <div className="rounded-[calc(var(--radius)-0.25rem)] border border-border bg-elevated p-3">
            <p className="text-sm leading-relaxed text-foreground">
              Remove the saved TMDB key? Browse and search will stop until another key is saved or TMDB_API_KEY is set.
            </p>
            <div className="mt-2 flex flex-wrap gap-2">
              <Button
                type="submit"
                name="intent"
                value="remove"
                size="sm"
                disabled={pending}
                onClick={() => setIntent("remove")}
              >
                {pending && intent === "remove" ? "Removing…" : "Confirm remove"}
              </Button>
              <Button
                type="button"
                variant="ghost"
                size="sm"
                disabled={pending}
                onClick={() => setConfirmingRemove(false)}
              >
                Cancel
              </Button>
            </div>
          </div>
        ) : null}
      </form>
    </Card>
  );
}

function PlexCard({
  integration,
  check,
  sync,
}: {
  integration: IntegrationFormValue;
  check: ArrCheckValue;
  sync: ArrCheckValue;
}) {
  const [state, action, pending] = useActionState(savePlex, mediaInitial);
  const [label, setLabel] = useState(integration?.label ?? "Plex");
  const [baseUrl, setBaseUrl] = useState(integration?.baseUrl ?? "");
  const [secret, setSecret] = useState("");
  // Four submit buttons share one form; the pending word has to belong to the
  // one that was pressed.
  const [intent, setIntent] = useState<"save" | "test" | "sync" | "remove" | null>(null);
  const [confirmingRemove, setConfirmingRemove] = useState(false);

  useEffect(() => {
    setLabel(integration?.label ?? "Plex");
  }, [integration?.label]);

  useEffect(() => {
    setBaseUrl(integration?.baseUrl ?? "");
  }, [integration?.baseUrl]);

  useEffect(() => {
    if (state?.kind === "save" && state.ok) setSecret("");
    if (state?.kind === "remove" && state.ok) {
      setSecret("");
      setConfirmingRemove(false);
    }
  }, [state]);

  useEffect(() => {
    if (!pending) setIntent(null);
  }, [pending]);

  useEffect(() => {
    if (!integration) setConfirmingRemove(false);
  }, [integration]);

  return (
    <Card>
      <h2 className="text-lg font-semibold tracking-tight text-foreground">Plex</h2>
      <p className="mt-1 text-sm leading-relaxed text-muted">
        Plex tells the shelf what you already have. Only the last four characters of the token are
        shown back.
      </p>

      <p className="mt-4 text-sm">
        <span className="text-muted">Current token </span>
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
      {sync.line ? (
        <p className={`mt-1 text-sm ${sync.failed ? "text-danger" : "text-muted"}`}>{sync.line}</p>
      ) : null}
      {integration && !integration.readable ? (
        <p role="alert" className="mt-1 text-sm text-danger">
          This token can’t be read with the current ENCRYPTION_KEY. Paste it again to replace it.
        </p>
      ) : null}

      <form action={action} className="mt-5 space-y-4">
        <div className="grid gap-4 sm:grid-cols-2">
          <div className="space-y-2">
            <Label htmlFor="plex-label">Name</Label>
            <Input
              id="plex-label"
              name="label"
              value={label}
              onChange={(event) => setLabel(event.target.value)}
              autoComplete="off"
            />
          </div>
          <div className="space-y-2">
            <Label htmlFor="plex-url">Address</Label>
            <Input
              id="plex-url"
              name="baseUrl"
              inputMode="url"
              spellCheck={false}
              autoComplete="off"
              value={baseUrl}
              onChange={(event) => setBaseUrl(event.target.value)}
              placeholder="http://192.168.1.20:32400"
            />
          </div>
        </div>

        <div className="space-y-2">
          <Label htmlFor="plex-secret">Token</Label>
          <Input
            id="plex-secret"
            name="secret"
            type="password"
            autoComplete="off"
            spellCheck={false}
            value={secret}
            onChange={(event) => setSecret(event.target.value)}
            placeholder={integration ? "Leave blank to keep the current token" : "Paste the Plex token"}
          />
          {/* Where the token comes from, in the order Plex Web presents it. The
              link is Plex's own article; no token is ever copied into the page. */}
          <p className="text-xs leading-relaxed text-muted">
            Plex Web → any title → ⋯ → Get Info → View XML. The token is the{" "}
            <span className="font-mono">X-Plex-Token</span> value in the new tab’s address.{" "}
            <a
              href="https://support.plex.tv/articles/204059436-finding-an-authentication-token-x-plex-token/"
              target="_blank"
              rel="noreferrer noopener"
              className="rounded underline underline-offset-4 hover:text-foreground"
            >
              Where do I find this?
            </a>
          </p>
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
          <Button
            type="submit"
            name="intent"
            value="sync"
            variant="outline"
            disabled={pending}
            onClick={() => setIntent("sync")}
          >
            {pending && intent === "sync" ? "Syncing…" : "Sync now"}
          </Button>
          {integration && !confirmingRemove ? (
            <Button
              type="button"
              variant="ghost"
              disabled={pending}
              onClick={() => setConfirmingRemove(true)}
            >
              Remove
            </Button>
          ) : null}
        </div>

        {integration && confirmingRemove ? (
          <div className="rounded-[calc(var(--radius)-0.25rem)] border border-border bg-elevated p-3">
            <p className="text-sm leading-relaxed text-foreground">
              Remove Plex? Its stored token and synced library index will be deleted.
            </p>
            <div className="mt-2 flex flex-wrap gap-2">
              <Button
                type="submit"
                name="intent"
                value="remove"
                size="sm"
                disabled={pending}
                onClick={() => setIntent("remove")}
              >
                {pending && intent === "remove" ? "Removing…" : "Confirm remove Plex"}
              </Button>
              <Button
                type="button"
                variant="ghost"
                size="sm"
                disabled={pending}
                onClick={() => setConfirmingRemove(false)}
              >
                Cancel
              </Button>
            </div>
          </div>
        ) : null}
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
  const name = integrationLabel(type);
  const [label, setLabel] = useState(integration?.label ?? name);
  const [baseUrl, setBaseUrl] = useState(integration?.baseUrl ?? "");
  const [secret, setSecret] = useState("");
  // Which button started the run. Both submit the same form, so `pending` alone
  // would make "Save" and "Test connection" claim the same thing at once.
  const [intent, setIntent] = useState<"save" | "test" | "remove" | null>(null);
  const [confirmingRemove, setConfirmingRemove] = useState(false);

  useEffect(() => {
    setLabel(integration?.label ?? name);
  }, [integration?.label, name]);

  useEffect(() => {
    setBaseUrl(integration?.baseUrl ?? "");
  }, [integration?.baseUrl]);

  useEffect(() => {
    if (state?.kind === "save" && state.ok) setSecret("");
    if (state?.kind === "remove" && state.ok) {
      setSecret("");
      setConfirmingRemove(false);
    }
  }, [state]);

  useEffect(() => {
    if (!pending) setIntent(null);
  }, [pending]);

  useEffect(() => {
    if (!integration) setConfirmingRemove(false);
  }, [integration]);

  return (
    <Card>
      <h2 className="text-lg font-semibold tracking-tight text-foreground">{name}</h2>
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
        <p role="alert" className="mt-1 text-sm text-danger">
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
              value={label}
              onChange={(event) => setLabel(event.target.value)}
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
              value={baseUrl}
              onChange={(event) => setBaseUrl(event.target.value)}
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
          {integration && !confirmingRemove ? (
            <Button
              type="button"
              variant="ghost"
              disabled={pending}
              onClick={() => setConfirmingRemove(true)}
            >
              Remove
            </Button>
          ) : null}
        </div>

        {integration && confirmingRemove ? (
          <div className="rounded-[calc(var(--radius)-0.25rem)] border border-border bg-elevated p-3">
            <p className="text-sm leading-relaxed text-foreground">
              Remove {name}? Saved defaults and its stored key will be deleted.
            </p>
            <div className="mt-2 flex flex-wrap gap-2">
              <Button
                type="submit"
                name="intent"
                value="remove"
                size="sm"
                disabled={pending}
                onClick={() => setIntent("remove")}
              >
                {pending && intent === "remove" ? "Removing…" : `Confirm remove ${name}`}
              </Button>
              <Button
                type="button"
                variant="ghost"
                size="sm"
                disabled={pending}
                onClick={() => setConfirmingRemove(false)}
              >
                Cancel
              </Button>
            </div>
          </div>
        ) : null}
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
  plex,
  plexCheck,
  plexSync,
}: {
  tmdb: TmdbFormValue;
  radarr: IntegrationFormValue;
  sonarr: IntegrationFormValue;
  radarrCheck: ArrCheckValue;
  sonarrCheck: ArrCheckValue;
  plex: IntegrationFormValue;
  plexCheck: ArrCheckValue;
  plexSync: ArrCheckValue;
}) {
  return (
    <div className="mt-5 space-y-6">
      <TmdbCard tmdb={tmdb} />
      <PlexCard integration={plex} check={plexCheck} sync={plexSync} />
      <IntegrationCard type="radarr" integration={radarr} check={radarrCheck} />
      <IntegrationCard type="sonarr" integration={sonarr} check={sonarrCheck} />
    </div>
  );
}