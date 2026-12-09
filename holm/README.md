# Graph Workspace: optional Holm deployment

Graph Workspace is a standalone app built with GraphiQL. The editor, sidebar, Collections panel, import/export, and Save button are the released GraphiQL UI. The only added UI is a small app bar for account controls, collection sync status, and share links. Nothing in the GraphiQL packages, existing examples, or upstream build and deploy paths depends on Holm.

## What changes on Holm

- **Signed in:** named Collections are private to the signed-in Holm member. Open the same app on another device and sign in as the same member to retrieve them. The editor still talks directly to your configured GraphQL endpoint. Holm sign-in does not authenticate requests to that endpoint.
- **Signed out:** the stock editor works with browser-local guest Collections. Nothing is migrated on sign-in. To migrate, export JSON as a guest (or from another GraphiQL instance), remove sensitive values and request headers, and import it while signed in.
- **Conflicts:** the app checks revisions before committing the full collection list. When another session has saved first, copy any unsaved work and choose **Reload collections**; the app does not overwrite the newer server copy. Editor tab drafts are not reset by reloading collections. Stock collection-list edits are optimistic, so check the app bar for a persistence error before closing the page.
- **Share links:** publish a previewed, read-only copy of the name and query text of an already saved operation. A signed-in app user with the URL can read it. You can update the same URL from a new saved version, revoke it, or let it expire after seven days. A link does not grant access to your collections, run the operation, or include variables or headers. It is not restricted to specific named recipients. Changes to an operation do not automatically publish or revoke its links; copies already downloaded or copied by recipients cannot be revoked.

The app syncs saved operations and their variables, not tab drafts, settings, execution history, or results. Private saves reject non-empty request headers. **Do not put credentials or sensitive values in query text or variables.** GraphiQL’s built-in clipboard/export still acts on the in-memory Collections view; it is not the same as Holm's share-link feature and may include variables or unsaved changes. Review exports before sending them. Browser-local drafts and history are not protected from someone with access to the browser profile.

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

1. Open two browser profiles as the same user, and one as a different user. In the first, save `query Countries { countries { code name } }` to a named collection. Reload the second and open the saved operation. The different account should not see it.
2. Save competing edits from stale sessions. Verify the stale write reports a conflict instead of overwriting the newer one; use **Reload collections** to recover. Check query execution, Monaco completion, and collection import/export still work with the stock UI.
3. Create a share link, open it in the different account, and verify that only the query and name are visible. Update the saved query and use **Update with previewed query**; the old URL should serve the new version. Revoke the link and reopen it; it should no longer resolve.
4. Verify sign-out and guest Collections. Try saving an operation with a sample request header while signed in; the save should fail explicitly.

See the upstream [GraphiQL MIT license](../LICENSE). The example is maintained separately from the upstream GraphiQL packages.
