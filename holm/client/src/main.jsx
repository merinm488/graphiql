import "graphiql/setup-workers/vite";
import "graphiql/style.css";
import "@graphiql/plugin-collections/style.css";
import "./shell.css";

import React, { useState } from "react";
import { createRoot } from "react-dom/client";
import { GraphiQL, HISTORY_PLUGIN, QUERY_BUILDER_PLUGIN } from "graphiql";
import {
  collectionsPlugin,
  collectionsStore,
  createLocalStorageAdapter,
} from "@graphiql/plugin-collections";
import { createLocalStorage, createTransport } from "@graphiql/toolkit";
import { collectionsStorage, createWorkspaceRequest } from "./storage.mjs";

const root = createRoot(document.getElementById("root"));
const pendingShareKey = "graph-workspace:pending-share";
const validToken = (token) =>
  typeof token === "string" && /^[a-f0-9]{64}$/.test(token);
const hashToken = () =>
  new URLSearchParams(location.hash.slice(1)).get("share");
const linkURL = (token) => `${location.origin}/#share=${token}`;

function Account({ session, pendingToken }) {
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  if (!session.member)
    return (
      <a
        href={session.loginURL}
        onClick={(event) => {
          if (!validToken(pendingToken)) return;
          try {
            sessionStorage.setItem(pendingShareKey, pendingToken);
          } catch {
            event.preventDefault();
            setError("Copy this link, sign in separately, then open it again.");
          }
        }}
      >
        Sign in{error && <span role="alert"> — {error}</span>}
      </a>
    );
  return (
    <>
      <span>{session.member.name || "Signed in"}</span>
      <a href={session.accountURL}>Account</a>
      <button
        type="button"
        disabled={busy}
        onClick={async () => {
          setBusy(true);
          setError("");
          try {
            const response = await fetch(session.logoutURL, {
              method: "POST",
              headers: { Accept: "application/json" },
            });
            if (!response.ok) throw new Error("Sign-out failed. Try again.");
            location.replace("/");
          } catch (error) {
            setError(error.message);
            setBusy(false);
          }
        }}
      >
        Sign out
      </button>
      {error && <span role="alert">{error}</span>}
    </>
  );
}

function Shell({ session, pendingToken, children, status }) {
  return (
    <div className="holm-app">
      <header className="holm-bar">
        <a className="holm-brand" href="/">
          Graph Workspace
        </a>
        {status && (
          <span className="holm-status" aria-live="polite">
            {status}
          </span>
        )}
        <div className="holm-account">
          <Account session={session} pendingToken={pendingToken} />
        </div>
      </header>
      {children}
    </div>
  );
}

function SharedOperation({ session, token, data, error }) {
  const [notice, setNotice] = useState("");
  return (
    <Shell session={session} pendingToken={token}>
      <main className="holm-card">
        <h1>{data?.name ?? "Shared operation"}</h1>
        {!session.member && (
          <p>
            Sign in above to open this link. Your sign-in does not grant access
            to the sender’s other collections.
          </p>
        )}
        {error && <p role="alert">{error}</p>}
        {data && (
          <>
            <p>
              Read-only query text · Expires{" "}
              {new Date(data.expiresAt).toLocaleString()}
            </p>
            <pre>{data.query}</pre>
            <button
              type="button"
              onClick={async () => {
                try {
                  await navigator.clipboard.writeText(data.query);
                  setNotice("Copied.");
                } catch {
                  setNotice(
                    "Could not copy. Select and copy the query text above.",
                  );
                }
              }}
            >
              Copy query
            </button>
            <p aria-live="polite">{notice}</p>
          </>
        )}
        <a href="/">Open the workspace</a>
      </main>
    </Shell>
  );
}

function ShareLinks({ request, collections }) {
  const [links, setLinks] = useState(null);
  const [selection, setSelection] = useState("");
  const [link, setLink] = useState("");
  const [notice, setNotice] = useState("");
  const [busy, setBusy] = useState(false);
  const operations = collections.flatMap((group) =>
    group.items.map((item) => ({ ...item, group: group.name })),
  );
  const selected = operations.find((item) => item.id === selection);
  const load = async () => setLinks((await request("/api/shares")).links);
  const run = async (action) => {
    setBusy(true);
    setNotice("");
    try {
      await action();
    } catch (error) {
      setNotice(error.message);
    } finally {
      setBusy(false);
    }
  };
  const publish = (token) =>
    run(async () => {
      const saved = await request("/api/shares", {
        method: "POST",
        body: {
          itemId: selected.id,
          token,
          expectedName: selected.name,
          expectedQuery: selected.query,
        },
      });
      setLink(linkURL(saved.token));
      setNotice(
        token
          ? "Link updated. The URL and expiry are unchanged."
          : "Link created. Only signed-in recipients with the URL can open it.",
      );
      await load();
    });
  return (
    <details
      className="holm-links"
      onToggle={(event) => {
        if (event.currentTarget.open && links === null && !busy) void run(load);
      }}
    >
      <summary>Share links</summary>
      <p>
        Share a read-only snapshot of a saved operation. Only its name and query
        text are shared, not variables or headers. Anyone signed into this app
        with the link can view it for seven days unless you revoke it sooner.
      </p>
      <label>
        Saved operation{" "}
        <select
          value={selection}
          onChange={(event) => setSelection(event.target.value)}
        >
          <option value="">Choose an operation</option>
          {operations.map((item) => (
            <option key={item.id} value={item.id}>
              {item.group} / {item.name}
            </option>
          ))}
        </select>
      </label>
      {selected && (
        <>
          <p>
            Review this query before sharing. Remove any sensitive values
            embedded in the query text and save it again first.
          </p>
          <pre>{selected.query}</pre>
          <button
            type="button"
            disabled={busy || !selected.query.trim()}
            onClick={() => publish()}
          >
            Create link
          </button>
        </>
      )}
      {link && (
        <p>
          <label>
            Share URL{" "}
            <input
              value={link}
              onFocus={(event) => event.target.select()}
              readOnly
            />
          </label>{" "}
          <button
            type="button"
            disabled={busy}
            onClick={() =>
              run(async () => {
                await navigator.clipboard.writeText(link);
                setNotice("Link copied.");
              })
            }
          >
            Copy link
          </button>
        </p>
      )}
      <p aria-live="polite">{notice}</p>
      {links === null && (
        <button type="button" disabled={busy} onClick={() => run(load)}>
          Load active links
        </button>
      )}
      {links?.length === 0 && <p>No active links.</p>}
      {links?.length > 0 && (
        <ul>
          {links.map((entry) => (
            <li key={entry.token}>
              {entry.name} · expires{" "}
              {new Date(entry.expiresAt).toLocaleString()}{" "}
              <button
                type="button"
                onClick={() => setLink(linkURL(entry.token))}
              >
                Show link
              </button>{" "}
              {selected?.id === entry.itemId && (
                <>
                  <button
                    type="button"
                    disabled={busy}
                    onClick={() => publish(entry.token)}
                  >
                    Update with previewed query
                  </button>{" "}
                </>
              )}
              <button
                type="button"
                disabled={busy}
                onClick={() =>
                  run(async () => {
                    await request("/api/shares", {
                      method: "DELETE",
                      body: { token: entry.token },
                    });
                    if (link === linkURL(entry.token)) setLink("");
                    await load();
                    setNotice("Link revoked.");
                  })
                }
              >
                Revoke
              </button>
            </li>
          ))}
        </ul>
      )}
    </details>
  );
}

function Workspace({ session, request, initial, transport }) {
  const [collections, setCollections] = useState(initial?.collections ?? []);
  const [status, setStatus] = useState(
    initial ? "Saved on Holm" : "Guest mode · Collections stay in this browser",
  );
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [plugins] = useState(() => {
    const storage = initial
      ? collectionsStorage(request, initial, (result) => {
          setBusy(result.state === "saving");
          setStatus(
            result.state === "saving"
              ? "Saving…"
              : result.state === "saved"
                ? "Saved on Holm"
                : "Not saved",
          );
          setError(result.error ?? "");
          if (result.collections) setCollections(result.collections);
        })
      : createLocalStorageAdapter("graph-workspace:guest:collections");
    return [
      HISTORY_PLUGIN,
      QUERY_BUILDER_PLUGIN,
      collectionsPlugin({ storage }),
    ];
  });
  const [localStorage] = useState(() =>
    createLocalStorage({
      namespace: `graph-workspace:${session.member?.id ?? "guest"}`,
    }),
  );
  return (
    <Shell session={session} status={status}>
      {initial && (
        <section className="holm-tools" aria-label="Holm collection controls">
          <details className="holm-help">
            <summary>Collection storage</summary>
            <p>
              Saved operations sync to your Holm account. Tabs and history stay
              in this browser. Request headers cannot be saved to Holm.
              Variables are saved privately; don’t put secrets in queries or
              variables.
            </p>
            <p>
              To move existing collections, export JSON from your old GraphiQL
              instance and import it in Collections. Remove request headers and
              sensitive values before importing.
            </p>
          </details>
          <button
            type="button"
            disabled={busy}
            onClick={async () => {
              if (
                error &&
                !window.confirm(
                  "Reload saved collections? Copy any unsaved collection changes first.",
                )
              )
                return;
              setBusy(true);
              try {
                await collectionsStore.getState().actions.reload();
              } catch (error) {
                setError(error.message);
              } finally {
                setBusy(false);
              }
            }}
          >
            Reload collections
          </button>
          <ShareLinks request={request} collections={collections} />
        </section>
      )}
      {error && (
        <p className="holm-alert" role="alert">
          {error}
        </p>
      )}
      <div className="holm-editor">
        <GraphiQL
          transport={transport}
          plugins={plugins}
          storage={localStorage}
        />
      </div>
    </Shell>
  );
}

async function start() {
  const session = await createWorkspaceRequest(null)("/api/session");
  const request = createWorkspaceRequest(session.member?.id);
  let token = hashToken();
  if (session.member && !token) {
    try {
      token = sessionStorage.getItem(pendingShareKey);
      sessionStorage.removeItem(pendingShareKey);
      if (validToken(token)) history.replaceState(null, "", linkURL(token));
    } catch {
      /* Browsers that block session storage can reopen the original link. */
    }
  }
  if (token) {
    let data, error;
    if (!validToken(token)) error = "Invalid share link.";
    else if (session.member) {
      try {
        data = await request("/api/shared-operation", {
          method: "POST",
          body: { token },
        });
      } catch (failure) {
        error = failure.message;
      }
    }
    root.render(
      <SharedOperation
        session={session}
        token={token}
        data={data}
        error={error}
      />,
    );
    return;
  }
  const [config, initial] = await Promise.all([
    fetch("/workspace-config.json", { cache: "no-store" }).then((response) => {
      if (!response.ok)
        throw new Error(
          "The GraphQL endpoint configuration could not be loaded.",
        );
      return response.json();
    }),
    session.member ? request("/api/collections") : null,
  ]);
  const endpoint = new URL(config.endpoint, location.origin);
  if (
    (endpoint.protocol !== "https:" && endpoint.origin !== location.origin) ||
    endpoint.username ||
    endpoint.password
  ) {
    throw new Error(
      "Configure an HTTPS GraphQL endpoint or a same-origin path.",
    );
  }
  const transport = createTransport({ url: endpoint.href });
  root.render(
    <Workspace
      session={session}
      request={request}
      initial={initial}
      transport={transport}
    />,
  );
}

// Opening a share URL from an existing workspace tab may change only the
// fragment. Start a fresh app session so the workspace cannot retain a prior view.
window.addEventListener("hashchange", (event) => {
  const previous = new URLSearchParams(
    new URL(event.oldURL).hash.slice(1),
  ).get("share");
  if (previous !== hashToken()) location.reload();
});

root.render(
  <p className="holm-card" role="status">
    Loading workspace…
  </p>,
);
start().catch((error) =>
  root.render(
    <main className="holm-card">
      <h1>Workspace could not load</h1>
      <p role="alert">{error.message}</p>
      <a href="/">Try again</a>
    </main>,
  ),
);
