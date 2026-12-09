// This module uses only Holm runtime APIs and standard Fetch/JS APIs.
const WORKSPACES = "workspaces";
const SHARES = "operation_shares";
const MAX_BYTES = 256 * 1024;
const MAX_LINKS = 30;
const DAY = 86_400_000;
const ID = /^[a-z0-9_-]{1,100}$/i;
const TOKEN = /^[a-f0-9]{64}$/;

class ApiError extends Error {
  constructor(status, message) {
    super(message);
    this.status = status;
  }
}

const fail = (status, message) => {
  throw new ApiError(status, message);
};
const json = (body, status = 200) =>
  Response.json(body, {
    status,
    headers: {
      "Cache-Control": "private, no-store",
      "X-Content-Type-Options": "nosniff",
    },
  });
const isRecord = (value) =>
  value !== null && typeof value === "object" && !Array.isArray(value);
const matches = (value, regex) =>
  typeof value === "string" && regex.test(value);
const safeInteger = (value) => Number.isSafeInteger(value) && value >= 0;

async function readJSON(request) {
  if (
    request.headers.get("content-type")?.split(";")[0].trim().toLowerCase() !==
    "application/json"
  ) {
    fail(415, "Expected application/json.");
  }
  if (Number(request.headers.get("content-length")) > MAX_BYTES)
    fail(413, "Collections exceed the storage limit.");
  const bytes = await request.arrayBuffer();
  if (bytes.byteLength > MAX_BYTES)
    fail(413, "Collections exceed the storage limit.");
  let value;
  try {
    value = JSON.parse(new TextDecoder().decode(bytes));
  } catch {
    fail(400, "Invalid JSON.");
  }
  if (!isRecord(value)) fail(400, "Expected a JSON object.");
  return value;
}

function bounded(value, max, label) {
  if (typeof value !== "string" || value.length > max)
    fail(400, `Invalid ${label}.`);
  return value;
}

// Older snapshots can materialize absent optional fields as null. Keep
// them absent both in stored data and in the CollectionsStorage response.
function optionalText(entry, key, max) {
  const value = entry[key];
  return value == null ? {} : { [key]: bounded(value, max, key) };
}

function metadata(entry, ids) {
  if (
    !isRecord(entry) ||
    !matches(entry.id, ID) ||
    ids.has(entry.id) ||
    !safeInteger(entry.createdAt) ||
    !safeInteger(entry.updatedAt)
  )
    fail(400, "Invalid or duplicate collection item.");
  ids.add(entry.id);
  return {
    id: entry.id,
    name: bounded(entry.name, 256, "name"),
    ...optionalText(entry, "description", 4000),
    createdAt: entry.createdAt,
    updatedAt: entry.updatedAt,
  };
}

function validateCollections(collections) {
  if (!Array.isArray(collections) || collections.length > 100)
    fail(400, "Expected at most 100 collections.");
  const collectionIds = new Set(),
    itemIds = new Set();
  return collections.map((collection) => {
    const group = metadata(collection, collectionIds);
    if (!Array.isArray(collection.items) || collection.items.length > 500)
      fail(400, "Expected at most 500 operations per collection.");
    const items = collection.items.map((item) => {
      const info = metadata(item, itemIds);
      if (
        item.headers !== undefined &&
        (typeof item.headers !== "string" ||
          !/^(?:\s*|\s*\{\s*\}\s*)$/.test(item.headers))
      ) {
        fail(400, "Remove request headers before saving an operation.");
      }
      return {
        ...info,
        query: bounded(item.query, 64_000, "operation text"),
        ...optionalText(item, "variables", 32_000),
      };
    });
    return { ...group, items };
  });
}

const snapshot = (ds) => ds.findOne(WORKSPACES, { key: "collections" });
const shareFields = ({ token, name, expiresAt, itemId }) => ({
  token,
  name,
  expiresAt,
  itemId,
});
const itemForShare = (ds, itemId) => {
  if (!matches(itemId, ID)) fail(400, "Choose a saved operation.");
  for (const collection of snapshot(ds)?.collections ?? []) {
    const item = collection.items.find((candidate) => candidate.id === itemId);
    if (item) return item;
  }
  fail(404, "Saved operation not found.");
};

const routes = {
  "/api/session": ["GET"],
  "/api/collections": ["GET", "PUT"],
  "/api/shares": ["GET", "POST", "DELETE"],
  "/api/shared-operation": ["POST"],
};

async function api(request, holm, url) {
  const { method } = request;
  const route = url.pathname;
  const methods = Object.hasOwn(routes, route) ? routes[route] : null;
  if (!methods) fail(404, "Not found.");
  if (!methods.includes(method))
    return new Response(null, {
      status: 405,
      headers: { Allow: methods.join(", "), "Cache-Control": "no-store" },
    });

  const member = holm.auth.isLoggedIn() ? holm.auth.getMember() : null;
  if (route === "/api/session")
    return json({
      member: member
        ? {
            id: member.id,
            name: member.name ?? "",
            picture: member.picture ?? null,
          }
        : null,
      loginURL: holm.auth.getLoginURL("/"),
      accountURL: member ? holm.auth.getAccountURL("/") : null,
      logoutURL: member ? holm.auth.getLogoutURL() : null,
    });
  if (!member?.id) fail(401, "Sign in to access this workspace.");

  let body;
  if (method !== "GET") {
    if (request.headers.get("origin") !== url.origin)
      fail(403, "Only same-origin requests are accepted.");
    body = await readJSON(request);
    if (body.account !== member.id)
      fail(403, "Your account changed. Reload this page.");
  } else if (request.headers.get("x-workspace-account") !== member.id) {
    fail(403, "Your account changed. Reload this page.");
  }

  if (route === "/api/collections") {
    const ds = holm.app.member.ds;
    if (method === "GET") {
      const row = snapshot(ds);
      return json({
        revision: row?.revision ?? 0,
        collections: validateCollections(row?.collections ?? []),
      });
    }
    if (!safeInteger(body.revision)) fail(400, "Invalid collection revision.");
    const collections = validateCollections(body.collections);
    return json(
      ds.transaction((tx) => {
        const row = snapshot(tx);
        const revision = row?.revision ?? 0;
        if (body.revision !== revision) return null;
        const next = { revision: revision + 1, collections };
        if (row) tx.update(WORKSPACES, { id: row.id }, { $set: next });
        else tx.insert(WORKSPACES, { key: "collections", ...next });
        return { revision: next.revision };
      }) ??
        fail(
          409,
          "Collections changed in another session. Copy any unsaved work, then refresh this page.",
        ),
    );
  }

  const ds = holm.app.ds;
  const now = Date.now();
  if (route === "/api/shared-operation") {
    if (!matches(body.token, TOKEN)) fail(404, "Link unavailable.");
    const share = ds.findOne(SHARES, { token: body.token });
    if (!share || share.expiresAt <= now)
      fail(404, "This link has expired, was revoked, or does not exist.");
    return json({
      name: share.name,
      query: share.query,
      expiresAt: share.expiresAt,
    });
  }

  const owner = member.id;
  if (method === "GET")
    return json({
      links: ds
        .find(SHARES, { owner, expiresAt: { $gt: now } }, { limit: MAX_LINKS })
        .map(shareFields),
    });
  if (method === "DELETE") {
    if (!matches(body.token, TOKEN)) fail(400, "Invalid link.");
    ds.delete(SHARES, { owner, token: body.token });
    return json({ ok: true });
  }

  const item = itemForShare(holm.app.member.ds, body.itemId);
  if (!item.query.trim())
    fail(400, "The saved operation has no query text to share.");
  const { name, query } = item;
  if (body.expectedQuery !== query || body.expectedName !== name) {
    fail(
      409,
      "This operation changed after the preview was loaded. Reload collections and review it again.",
    );
  }
  if (body.token !== undefined) {
    if (!matches(body.token, TOKEN)) fail(400, "Invalid link.");
    const refreshed = ds.transaction((tx) => {
      const link = tx.findOne(SHARES, {
        owner,
        token: body.token,
        expiresAt: { $gt: now },
      });
      if (!link || link.itemId !== item.id) return null;
      tx.update(SHARES, { id: link.id }, { $set: { name, query } });
      return shareFields({ ...link, name });
    });
    return json(refreshed ?? fail(404, "No active link for this operation."));
  }
  const token = (crypto.randomUUID() + crypto.randomUUID()).replaceAll("-", "");
  const link = {
    token,
    owner,
    itemId: item.id,
    name,
    query,
    expiresAt: now + 7 * DAY,
  };
  const created = ds.transaction((tx) => {
    tx.delete(SHARES, { owner, expiresAt: { $lte: now } });
    if (tx.count(SHARES, { owner }) >= MAX_LINKS) return false;
    tx.insert(SHARES, link);
    return true;
  });
  if (!created)
    fail(
      409,
      "You have 30 active links. Revoke a link before creating another.",
    );
  return json(shareFields(link), 201);
}

export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    if (!url.pathname.startsWith("/api/")) return env.holm.web.fetch(request);
    try {
      return await api(request, env.holm, url);
    } catch (error) {
      if (error instanceof ApiError)
        return json({ error: error.message }, error.status);
      return json(
        { error: "Workspace storage is unavailable. Try again later." },
        503,
      );
    }
  },
};
