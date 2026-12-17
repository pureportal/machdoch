"use client";

import { useState, type FormEvent } from "react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Field } from "@/components/field";
import { api, call, type ConnectionScope } from "@/api/client";
import { ConnectedAppList } from "./connected-app-list";
import { scopeLabels } from "./connection-labels";

const dayMs = 86_400_000;

export function AccessTokens() {
  const [version, setVersion] = useState(0);
  const [pending, setPending] = useState(false);
  const [token, setToken] = useState("");
  const [error, setError] = useState("");
  async function create(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    const scopes: ConnectionScope[] =
      form.get("write") === "on" ? ["mcp:read", "mcp:write"] : ["mcp:read"];
    setPending(true);
    setError("");
    try {
      const created = await call(
        api.POST("/access-tokens", {
          body: {
            name: String(form.get("name")),
            scopes,
            expiresAt: new Date(
              Date.now() + Number(form.get("days")) * dayMs,
            ).toISOString(),
          },
        }),
      );
      setToken(created.token);
      setVersion((current) => current + 1);
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : "Creating failed.");
    } finally {
      setPending(false);
    }
  }
  return (
    <div className="cloud-settings">
      <form className="cloud-connection-setup" onSubmit={create}>
        <Field label="Name" htmlFor="token-name">
          <Input id="token-name" name="name" required maxLength={100} />
        </Field>
        <Field label="Expires in days" htmlFor="token-days">
          <Input
            id="token-days"
            name="days"
            type="number"
            min={1}
            max={365}
            defaultValue={90}
            required
          />
        </Field>
        <label>
          <input type="checkbox" name="write" /> {scopeLabels["mcp:write"]}
        </label>
        <Button type="submit" disabled={pending}>
          {pending ? "Creating…" : "Create token"}
        </Button>
        {error && (
          <p role="alert" className="cloud-error">
            {error}
          </p>
        )}
        {token && (
          <Field label="Token" htmlFor="token-value">
            <Input
              id="token-value"
              readOnly
              value={token}
              onFocus={(event) => event.target.select()}
            />
          </Field>
        )}
      </form>
      <ConnectedAppList kind="personal_access_token" version={version} />
    </div>
  );
}
