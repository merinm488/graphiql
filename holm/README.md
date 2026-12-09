# Graph Workspace: optional Holm deployment

Graph Workspace is a standalone app built with GraphiQL. The editor, sidebar, Collections panel, import/export, and Save button are the released GraphiQL UI. The only added editor UI is an avatar beside the operation picker. Open it for sign-in, account controls, and collection sync status. Nothing in the GraphiQL packages, existing examples, or upstream build and deploy paths depends on Holm.

## What changes on Holm

- **Signed in:** named Collections are private to the signed-in Holm member. Open the same app on another device and sign in as the same member to retrieve them. The editor still talks directly to your configured GraphQL endpoint. Holm sign-in does not authenticate requests to that endpoint.
- **Signed out:** the stock editor works with browser-local guest Collections. Nothing is migrated on sign-in. To migrate, export JSON as a guest (or from another GraphiQL instance), remove sensitive values and request headers, and import it while signed in.
- **Conflicts:** the app checks revisions before committing the full collection list. When another session has saved first, copy any unsaved work, then refresh the page. The app does not overwrite the newer server copy. Check the sync status and any save error in the account menu before closing the page.
- **Existing share links:** the editor no longer offers hosted links. Previously created links can still be opened by a signed-in user with the URL until they expire; they expose only the saved name and query text.

The app syncs saved operations and their variables, not tab drafts, settings, execution history, or results. Private saves reject non-empty request headers. **Do not put credentials or sensitive values in query text or variables.** GraphiQL’s built-in clipboard/export acts on the in-memory Collections view and may include variables or unsaved changes. Review exports before sending them. Browser-local drafts and history are not protected from someone with access to the browser profile.

## Build and deploy

Requires Node.js 22.12+ and npm to build, and a Holm node with an enabled sign-in provider to deploy. The Holm node does not run a build or need Node.js.

From the repository root:

```sh
sh holm/build.sh
node --test holm/tests/*.test.mjs
holm app identity generate ./holm
holm app validate ./holm --spec-v1
holm @<peer> app deploy ./holm --spec-v1 --host <your-app-host>
```

`build.sh` installs the pinned build dependencies in a temporary folder and emits the bundles, including Monaco workers, to `holm/web/`. Do not install `node_modules` inside the folder being passed to `holm app validate` or `deploy`. Only `web/` is served publicly; `api/main.js` runs on the node.

The demo uses the Countries GraphQL endpoint. To use your own endpoint, edit `client/public/workspace-config.json` before building, and update `connect-src` in `holm.json` for that endpoint’s exact origin. The endpoint must permit requests from the app origin (including any needed CORS preflights); the adapter does not add a proxy. No GraphQL credentials belong in the public config. For a published install, the release tag must contain the built assets (`git add -f holm/web/ holm/holm.generated.json` on the release commit). After an actual `holm/v0.1.0` tag is published on the fork:

```sh
holm @<peer> app install github.com/merinm488/graphiql/holm@v0.1.0 --host <your-app-host>
```

## Verify on a Holm node

1. Open the account menu beside the operation picker. Check that it shows **Sign in** as a guest and the member’s avatar, **Account**, and **Sign out** after sign-in. Open two browser profiles as the same user, and one as a different user. In the first, save `query Countries { countries { code name } }` to a named collection. Reload the second and open the saved operation. The different account should not see it.
2. Save competing edits from stale sessions. Verify the stale write reports a conflict instead of overwriting the newer one. Copy any unsaved work and refresh the page to recover. Check query execution, Monaco completion, and collection import/export still work with the stock UI.
3. Verify sign-out and guest Collections. Try saving an operation with a sample request header while signed in; the save should fail explicitly.

The browser-tab icon is the [SWAPI GraphQL demo’s favicon](https://github.com/graphql/swapi-graphql/blob/a3bdd9417584833daa9238c6397bb33ded1428dc/public/favicon.ico), © GraphQL Contributors, under the [MIT license](https://github.com/graphql/swapi-graphql/blob/a3bdd9417584833daa9238c6397bb33ded1428dc/LICENSE-examples). It is bundled locally; the favicon does not change the configured GraphQL endpoint.

See the upstream [GraphiQL MIT license](../LICENSE). The example is maintained separately from the upstream GraphiQL packages.
