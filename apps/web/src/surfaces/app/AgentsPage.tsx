import { useCallback, useEffect, useState, type FormEvent } from "react";
import { Link } from "react-router";
import {
  DEFAULT_TOKEN_EXPIRY_DAYS,
  type CreatedTokenDto,
  type TokenDto,
  type TokenScope,
} from "@testimonial-saas/shared";
import { api } from "../../api/client";
import { formErrorsFrom, type FormErrors } from "../../api/errors";
import { useMe } from "../../auth/auth-context";
import { ErrorBanner } from "../../components/ErrorBanner";
import { FormField } from "../../components/FormField";
import { useErrorFocus } from "../../components/useErrorFocus";
import { ConfirmDialog } from "./ConfirmDialog";

const FIELDS = ["name", "scope", "expiresInDays"] as const;
const date = (iso: string) => new Date(iso).toLocaleDateString();

/** FR-TOK-01..04: create, list and revoke personal access tokens. Nothing uses them yet (I13). */
export default function AgentsPage() {
  const { workspace } = useMe();
  const [tokens, setTokens] = useState<TokenDto[] | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [created, setCreated] = useState<CreatedTokenDto | null>(null);
  const [copied, setCopied] = useState<"idle" | "done" | "failed">("idle");
  const [revoking, setRevoking] = useState<TokenDto | null>(null);
  const [busy, setBusy] = useState(false);

  const [name, setName] = useState("");
  const [scope, setScope] = useState<TokenScope>("READ");
  const [days, setDays] = useState(String(DEFAULT_TOKEN_EXPIRY_DAYS));
  const [errors, setErrors] = useState<FormErrors>({ fields: {}, banner: null });
  const [pending, setPending] = useState(false);
  const [attempt, setAttempt] = useState(0);
  const { bannerRef, formRef } = useErrorFocus(attempt);

  const refresh = useCallback(async () => {
    try {
      setTokens((await api.listTokens(workspace.id)).items);
      setLoadError(null);
    } catch (e: unknown) {
      setLoadError(e instanceof Error ? e.message : "Could not load tokens");
    }
  }, [workspace.id]);

  useEffect(() => {
    let cancelled = false;
    api
      .listTokens(workspace.id)
      .then((response) => {
        if (!cancelled) setTokens(response.items);
      })
      .catch((e: unknown) => {
        if (!cancelled) setLoadError(e instanceof Error ? e.message : "Could not load tokens");
      });
    return () => {
      cancelled = true;
    };
  }, [workspace.id]);

  async function handleCreate(event: FormEvent) {
    event.preventDefault();
    if (pending) return;
    setPending(true);
    setErrors({ fields: {}, banner: null });
    try {
      const expiresInDays = Number(days);
      const token = await api.createToken(workspace.id, {
        name,
        scope,
        // NaN is sent as null by JSON and rejected by the server with a field error.
        expiresInDays: days.trim() === "" ? Number.NaN : expiresInDays,
      });
      setCreated(token);
      setCopied("idle");
      setName("");
      await refresh();
    } catch (error) {
      setErrors(formErrorsFrom(error, FIELDS));
      setAttempt((count) => count + 1);
    } finally {
      setPending(false);
    }
  }

  async function copy(value: string) {
    try {
      await navigator.clipboard.writeText(value);
      setCopied("done");
    } catch {
      setCopied("failed");
    }
  }

  async function confirmRevoke() {
    if (!revoking) return;
    setBusy(true);
    try {
      await api.revokeToken(workspace.id, revoking.id);
      setRevoking(null);
      await refresh();
    } catch (e: unknown) {
      setRevoking(null);
      setLoadError(e instanceof Error ? e.message : "Could not revoke the token");
    } finally {
      setBusy(false);
    }
  }

  return (
    <>
      <p>
        <Link to="/app">Back to Spaces</Link>
      </p>
      <h1>Connect an agent</h1>
      <p className="muted">
        A token lets your own AI agent connect to this workspace through this app&apos;s MCP
        endpoint (<code>/mcp</code>). Keep it secret. Read tokens can only read; write tokens can
        also approve and reject.
      </p>

      {created ? (
        <section aria-labelledby="new-token-title" className="notice">
          <h2 id="new-token-title">Your new token</h2>
          <p role="status">Copy it now. You will not see it again.</p>
          <label htmlFor="new-token-value" className="visually-hidden">
            New token
          </label>
          <input
            id="new-token-value"
            className="token-secret"
            readOnly
            value={created.token}
            onFocus={(event) => event.currentTarget.select()}
          />
          <div className="form-actions">
            <button
              type="button"
              className="button button-secondary"
              onClick={() => void copy(created.token)}
            >
              Copy token
            </button>
            <button type="button" className="button" onClick={() => setCreated(null)}>
              I have saved it
            </button>
          </div>
          <p role="status" className="muted">
            {copied === "done" ? "Token copied." : null}
            {copied === "failed" ? "Could not copy. Select the token and copy it manually." : null}
          </p>
        </section>
      ) : null}

      <h2>New token</h2>
      <ErrorBanner message={errors.banner} ref={bannerRef} />
      <form className="form" onSubmit={handleCreate} noValidate ref={formRef}>
        <FormField
          label="Name"
          name="name"
          required
          maxLength={80}
          hint="For example, the agent or app that will use it."
          value={name}
          onChange={setName}
          error={errors.fields["name"]}
        />
        <div className="field">
          <label htmlFor="token-scope">Access</label>
          <select
            id="token-scope"
            value={scope}
            onChange={(event) => setScope(event.target.value === "WRITE" ? "WRITE" : "READ")}
          >
            <option value="READ">Read only</option>
            <option value="WRITE">Read and write</option>
          </select>
          {scope === "WRITE" ? (
            <p role="status" className="notice">
              A write token can approve and reject testimonials. Testimonial text is written by
              strangers, so only give it to an agent you trust.
            </p>
          ) : null}
        </div>
        <FormField
          label="Expires after (days, 1–365)"
          name="expiresInDays"
          type="number"
          min={1}
          max={365}
          value={days}
          onChange={setDays}
          error={errors.fields["expiresInDays"]}
        />
        <div className="form-actions">
          <button type="submit" className="button" disabled={pending}>
            {pending ? "Creating…" : "Create token"}
          </button>
        </div>
      </form>

      <h2>Your tokens</h2>
      {loadError ? <p role="alert">{loadError}</p> : null}
      {tokens === null && !loadError ? <p role="status">Loading tokens…</p> : null}
      {tokens && tokens.length === 0 ? <p className="muted">No tokens yet.</p> : null}
      {tokens && tokens.length > 0 ? (
        <div className="table-scroll">
          <table className="token-table">
            <caption className="visually-hidden">Personal access tokens</caption>
            <thead>
              <tr>
                <th scope="col">Name</th>
                <th scope="col">Access</th>
                <th scope="col">Ends with</th>
                <th scope="col">Status</th>
                <th scope="col">Expires</th>
                <th scope="col">
                  <span className="visually-hidden">Actions</span>
                </th>
              </tr>
            </thead>
            <tbody>
              {tokens.map((token) => (
                <tr key={token.id}>
                  <th scope="row">{token.name}</th>
                  <td>{token.scope === "WRITE" ? "Read and write" : "Read only"}</td>
                  <td>…{token.lastFour}</td>
                  <td>{token.status}</td>
                  <td>{date(token.expiresAt)}</td>
                  <td>
                    {token.status === "revoked" ? null : (
                      <button
                        type="button"
                        className="button button-secondary"
                        onClick={() => setRevoking(token)}
                      >
                        Revoke<span className="visually-hidden"> {token.name}</span>
                      </button>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ) : null}

      {revoking ? (
        <ConfirmDialog
          title="Revoke this token?"
          confirmLabel="Revoke"
          busy={busy}
          onConfirm={() => void confirmRevoke()}
          onCancel={() => setRevoking(null)}
        >
          <p>
            “{revoking.name}” will stop working. This cannot be undone, but you can create a new
            token.
          </p>
        </ConfirmDialog>
      ) : null}
    </>
  );
}
