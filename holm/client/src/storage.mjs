export function createWorkspaceRequest(account, send = fetch) {
  return async (path, { method = "GET", body } = {}) => {
    const response = await send(path, {
      method,
      credentials: "same-origin",
      cache: "no-store",
      headers:
        body === undefined
          ? { "X-Workspace-Account": account ?? "" }
          : { "Content-Type": "application/json" },
      body:
        body === undefined ? undefined : JSON.stringify({ ...body, account }),
    });
    const data = await response.json().catch(() => null);
    if (!response.ok || !data) {
      const error = new Error(
        data?.error ?? `Workspace request failed (${response.status}).`,
      );
      error.status = response.status;
      throw error;
    }
    return data;
  };
}

export function collectionsStorage(request, initial, onChange) {
  let revision = initial.revision;
  let firstLoad = true;
  let stale = false;
  let busy = false;
  const notify = (state, extra) => onChange({ state, ...extra });
  return {
    async load() {
      if (firstLoad) {
        firstLoad = false;
        return initial.collections;
      }
      if (busy) throw new Error("Wait for the current save to finish.");
      const snapshot = await request("/api/collections");
      revision = snapshot.revision;
      stale = false;
      notify("saved", { collections: snapshot.collections });
      return snapshot.collections;
    },
    async save(collections) {
      try {
        if (stale)
          throw new Error(
            "Copy any unsaved work, then reload the saved collections before saving again.",
          );
        const payload = collections.map((collection) => ({
          ...collection,
          items: collection.items.map(({ headers, ...item }) => {
            if (
              headers !== undefined &&
              (typeof headers !== "string" ||
                !/^(?:\s*|\s*\{\s*\}\s*)$/.test(headers))
            ) {
              throw new Error(
                "Remove request headers before saving an operation.",
              );
            }
            return item;
          }),
        }));
        busy = true;
        notify("saving");
        const result = await request("/api/collections", {
          method: "PUT",
          body: { revision, collections: payload },
        });
        revision = result.revision;
        notify("saved", { collections: payload });
      } catch (error) {
        if (error.status === 409) stale = true;
        notify("error", { error: error.message });
        throw error;
      } finally {
        busy = false;
      }
    },
  };
}
