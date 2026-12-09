import assert from "node:assert/strict";
import test from "node:test";
import app from "../api/main.js";
import {
  collectionsStorage,
  createWorkspaceRequest,
} from "../client/src/storage.mjs";

const origin = "https://workspace.example.test";
const item = {
  id: "operation-a",
  name: "Country list",
  query: "query CountryList { countries { name } }",
  variables: '{"sample":true}',
  createdAt: 1,
  updatedAt: 1,
};
const initial = [
  {
    id: "group-a",
    name: "Examples",
    createdAt: 1,
    updatedAt: 1,
    items: [item],
  },
];
const preview = {
  itemId: item.id,
  expectedQuery: item.query,
  expectedName: item.name,
};

function memoryDS() {
  let sequence = 0;
  const tables = new Map();
  function table(name) {
    if (!tables.has(name)) tables.set(name, []);
    return tables.get(name);
  }
  const matches = (row, filter) =>
    Object.entries(filter).every(([key, value]) => {
      if ("$gt" in Object(value)) return row[key] > value.$gt;
      if ("$lte" in Object(value)) return row[key] <= value.$lte;
      return row[key] === value;
    });
  const storeValue = (value) =>
    JSON.parse(JSON.stringify(value, (_key, field) => field ?? null));
  const ds = {
    find: (name, filter, { limit = Infinity } = {}) =>
      structuredClone(
        table(name)
          .filter((row) => matches(row, filter))
          .slice(0, limit),
      ),
    findOne: (name, filter) => ds.find(name, filter, { limit: 1 })[0] ?? null,
    count: (name, filter) => ds.find(name, filter).length,
    insert: (name, row) =>
      table(name).push({ ...storeValue(row), id: String(++sequence) }),
    update: (name, filter, { $set }) =>
      table(name)
        .filter((row) => matches(row, filter))
        .forEach((row) => Object.assign(row, storeValue($set))),
    delete: (name, filter) =>
      tables.set(
        name,
        table(name).filter((row) => !matches(row, filter)),
      ),
    transaction: (fn) => fn(ds),
  };
  return ds;
}

function fixture() {
  const shared = memoryDS();
  const members = new Map();
  function sendAs(id, path, init = {}) {
    if (!members.has(id)) members.set(id, memoryDS());
    const headers = new Headers(init.headers);
    if (init.body && !headers.has("origin")) headers.set("origin", origin);
    return app.fetch(new Request(new URL(path, origin), { ...init, headers }), {
      holm: {
        auth: {
          isLoggedIn: () => Boolean(id),
          getMember: () =>
            id && {
              id,
              name: id,
              picture: `${origin}/auth/avatar?seed=${id}`,
              email: `${id}@example.test`,
            },
          getLoginURL: () => "/auth/login",
          getAccountURL: () => "/auth/account",
          getLogoutURL: () => "/auth/logout",
        },
        app: { member: { ds: members.get(id) }, ds: shared },
        web: { fetch: () => new Response("static") },
      },
    });
  }
  return {
    shared,
    members,
    sendAs,
    client: (id, account = id) =>
      createWorkspaceRequest(account, (path, init) => sendAs(id, path, init)),
  };
}

const put = (client, revision, collections = initial) =>
  client("/api/collections", {
    method: "PUT",
    body: { revision, collections },
  });
const publish = (client, body = preview) =>
  client("/api/shares", { method: "POST", body });
const resolve = (client, token) =>
  client("/api/shared-operation", { method: "POST", body: { token } });
const revoke = (client, token) =>
  client("/api/shares", { method: "DELETE", body: { token } });
const isStatus = (status) => (error) => error.status === status;

test("static routes are delegated; private routes require sign-in and bind the client to the current account", async () => {
  const { sendAs, client } = fixture();
  assert.equal(await (await sendAs(null, "/")).text(), "static");
  assert.equal((await client(null)("/api/session")).member, null);
  assert.deepEqual((await client("alice")("/api/session")).member, {
    id: "alice",
    name: "alice",
    picture: `${origin}/auth/avatar?seed=alice`,
  });
  await assert.rejects(client(null)("/api/collections"), isStatus(401));
  await assert.rejects(
    client("bob", "alice")("/api/collections"),
    isStatus(403),
  );
  await assert.rejects(put(client("bob", "alice"), 0), isStatus(403));
  const crossOrigin = await sendAs("alice", "/api/collections", {
    method: "PUT",
    headers: {
      "Content-Type": "application/json",
      Origin: "https://other.example.test",
    },
    body: JSON.stringify({
      account: "alice",
      revision: 0,
      collections: initial,
    }),
  });
  assert.equal(crossOrigin.status, 403);
  assert.match(
    (await sendAs("alice", "/api/session")).headers.get("cache-control"),
    /no-store/,
  );
});

test("same member sees saved operations and variables on another session; a different member does not", async () => {
  const { client } = fixture();
  const alice1 = client("alice"),
    alice2 = client("alice"),
    bob = client("bob");
  assert.deepEqual(await alice1("/api/collections"), {
    revision: 0,
    collections: [],
  });
  assert.deepEqual(await put(alice1, 0), { revision: 1 });
  const { revision, collections } = await alice2("/api/collections");
  assert.equal(revision, 1);
  assert.deepEqual(collections, initial);
  assert.deepEqual(await bob("/api/collections"), {
    revision: 0,
    collections: [],
  });
  await assert.rejects(put(alice2, 0, []), isStatus(409));
  assert.equal(
    (await alice1("/api/collections")).collections[0].items[0].name,
    item.name,
  );
});

test("null optional text from an older snapshot does not prevent saving again", async () => {
  const { client, members } = fixture();
  const alice = client("alice");
  await alice("/api/collections");
  const { variables, ...withoutVariables } = item;
  const expected = [{ ...initial[0], items: [withoutVariables] }];
  const previous = [
    {
      ...initial[0],
      description: null,
      items: [{ ...withoutVariables, description: null, variables: null }],
    },
  ];
  members.get("alice").insert("workspaces", {
    key: "collections",
    revision: 1,
    collections: previous,
  });
  assert.deepEqual(await alice("/api/collections"), {
    revision: 1,
    collections: expected,
  });
  assert.deepEqual(await put(alice, 1, previous), { revision: 2 });
  assert.deepEqual(await alice("/api/collections"), {
    revision: 2,
    collections: expected,
  });
  await assert.rejects(
    put(alice, 2, [{ ...expected[0], description: { text: "invalid" } }]),
    /Invalid description/,
  );
  await assert.rejects(
    put(alice, 2, [
      { ...expected[0], items: [{ ...withoutVariables, name: null }] },
    ]),
    /Invalid name/,
  );
});

test("rejects real headers, duplicate IDs and oversize bodies without committing", async () => {
  const { client } = fixture();
  const alice = client("alice");
  await assert.rejects(
    put(alice, 0, [
      {
        ...initial[0],
        items: [{ ...item, headers: '{"Authorization":"example"}' }],
      },
    ]),
    isStatus(400),
  );
  await assert.rejects(
    put(alice, 0, [{ ...initial[0], items: [item, item] }]),
    isStatus(400),
  );
  await assert.rejects(
    put(alice, 0, [
      { ...initial[0], items: [{ ...item, query: "a".repeat(300_000) }] },
    ]),
    isStatus(413),
  );
  assert.equal((await alice("/api/collections")).revision, 0);
});

test("sharing exposes only reviewed query text; owner can refresh the same token and revoke it", async () => {
  const { client } = fixture();
  const alice = client("alice"),
    bob = client("bob");
  await put(alice, 0);
  await assert.rejects(
    publish(alice, { ...preview, expectedQuery: "another query" }),
    isStatus(409),
  );
  await assert.rejects(publish(bob), isStatus(404));
  const link = await publish(alice);
  await assert.rejects(resolve(client(null), link.token), isStatus(401));
  assert.deepEqual(await resolve(bob, link.token), {
    name: item.name,
    query: item.query,
    expiresAt: link.expiresAt,
  });
  assert.deepEqual((await bob("/api/shares")).links, []);
  await revoke(bob, link.token);
  assert.equal((await alice("/api/shares")).links.length, 1);
  const updated = {
    ...item,
    query: "query CountryList { countries { code } }",
  };
  await put(alice, 1, [{ ...initial[0], items: [updated] }]);
  await assert.rejects(
    publish(alice, { ...preview, token: link.token }),
    isStatus(409),
  );
  const refreshed = await publish(alice, {
    ...preview,
    token: link.token,
    expectedQuery: updated.query,
  });
  assert.equal(refreshed.token, link.token);
  assert.equal(refreshed.expiresAt, link.expiresAt);
  assert.equal((await resolve(bob, link.token)).query, updated.query);
  await revoke(alice, link.token);
  await assert.rejects(resolve(bob, link.token), isStatus(404));
});

test("expired links cannot be read or listed", async () => {
  const { client, shared } = fixture();
  const alice = client("alice");
  await put(alice, 0);
  const { token } = await publish(alice);
  shared.update("operation_shares", { token }, { $set: { expiresAt: 1 } });
  await assert.rejects(resolve(alice, token), isStatus(404));
  assert.deepEqual((await alice("/api/shares")).links, []);
});

test("client load, header rejection, conflict recovery, and saved status follow the server", async () => {
  const { client } = fixture();
  const alice = client("alice");
  const events = [];
  const adapter = collectionsStorage(
    alice,
    { revision: 0, collections: [] },
    (event) => events.push(event),
  );
  assert.deepEqual(await adapter.load(), []);
  await assert.rejects(
    adapter.save([
      {
        ...initial[0],
        items: [{ ...item, headers: '{ "Authorization": "example" }' }],
      },
    ]),
    /remove request headers/i,
  );
  assert.equal((await alice("/api/collections")).revision, 0);
  await put(alice, 0);
  await assert.rejects(adapter.save([]), isStatus(409));
  assert.equal(events.at(-1).state, "error");
  await assert.rejects(adapter.save([]), /refresh this page/);
  assert.deepEqual(await adapter.load(), initial);
  await adapter.save([
    { ...initial[0], items: [{ ...item, headers: " {} " }] },
  ]);
  assert.equal(events.at(-1).state, "saved");
  assert.deepEqual(await alice("/api/collections"), {
    revision: 2,
    collections: initial,
  });
});
