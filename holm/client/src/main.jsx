import "graphiql/setup-workers/vite";
import "graphiql/style.css";
import "@graphiql/plugin-collections/style.css";
import "./shell.css";

import React, { useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { createRoot } from "react-dom/client";
import { GraphiQL, HISTORY_PLUGIN, QUERY_BUILDER_PLUGIN } from "graphiql";
import {
  collectionsPlugin,
  createLocalStorageAdapter,
} from "@graphiql/plugin-collections";
import { createLocalStorage, createTransport } from "@graphiql/toolkit";
import { AccountMenu } from "./account-menu.jsx";
import { collectionsStorage, createWorkspaceRequest } from "./storage.mjs";

const root = createRoot(document.getElementById("root"));
const pendingShareKey = "graph-workspace:pending-share";
const validToken = (token) =>
  typeof token === "string" && /^[a-f0-9]{64}$/.test(token);
const hashToken = () =>
  new URLSearchParams(location.hash.slice(1)).get("share");
const linkURL = (token) => `${location.origin}/#share=${token}`;

function AccountActions({ session, pendingToken }) {
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  if (!session.member)
    return (
      <a
        className="workspace-account-action"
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
      <a className="workspace-account-action" href={session.accountURL}>
        Account
      </a>
      <button
        className="workspace-account-action"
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

function SharedOperation({ session, token, data, error }) {
  const [notice, setNotice] = useState("");
  return (
    <main className="workspace-card">
      <h1>{data?.name ?? "Shared operation"}</h1>
      {!session.member && (
        <p>
          Sign in to open this link. This does not grant access to the sender’s
          other collections.
        </p>
      )}
      <div className="workspace-share-account">
        <AccountActions session={session} pendingToken={token} />
      </div>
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
  );
}

function TopBarAccountSlot({ editor, children }) {
  const [topBar, setTopBar] = useState(null);
  useEffect(() => {
    // GraphiQL 6.1 exposes a brand slot, but no trailing slot. Wait for
    // its interface to mount, then append the control to the stock top bar.
    setTopBar(
      editor.current?.querySelector(":scope > .graphiql-top-bar") ?? null,
    );
  }, [editor]);
  return topBar ? createPortal(children, topBar) : null;
}

function Workspace({ session, request, initial, transport }) {
  const editor = useRef(null);
  const [status, setStatus] = useState(
    initial ? "Collections synced" : "Collections stay in this browser",
  );
  const [error, setError] = useState("");
  const [plugins] = useState(() => {
    const storage = initial
      ? collectionsStorage(request, initial, (result) => {
          setStatus(
            result.state === "saving"
              ? "Saving…"
              : result.state === "saved"
                ? "Collections synced"
                : "Collections not saved",
          );
          setError(result.error ?? "");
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
    <GraphiQL
      containerRef={editor}
      transport={transport}
      plugins={plugins}
      storage={localStorage}
    >
      <TopBarAccountSlot editor={editor}>
        <AccountMenu member={session.member} status={status} error={error}>
          <AccountActions session={session} />
        </AccountMenu>
      </TopBarAccountSlot>
    </GraphiQL>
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
  const previous = new URLSearchParams(new URL(event.oldURL).hash.slice(1)).get(
    "share",
  );
  if (previous !== hashToken()) location.reload();
});

start().catch((error) =>
  root.render(
    <main className="workspace-card">
      <h1>Workspace could not load</h1>
      <p role="alert">{error.message}</p>
      <a href="/">Try again</a>
    </main>,
  ),
);
