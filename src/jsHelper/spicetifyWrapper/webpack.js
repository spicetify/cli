import { refreshNavLinks } from "./custom-apps.js";
import { waitFor } from "./shared/async.js";
import { exposeReactComponentsUI } from "./webpack/component-resolvers.js";
import { waitForLateComponents } from "./webpack/late-components.js";
import { getModuleInventory, groupBy } from "./webpack/module-inventory.js";
import { exposeRuntimeResolvers } from "./webpack/runtime-resolvers.js";
import { createScrollableContainer } from "./webpack/scrollable-container.js";
import { createSpicetifyBindings, findReact, findReactFromWebpack } from "./webpack/spicetify-bindings.js";
import { waitForURI } from "./webpack/uri.js";

void (async function hotloadWebpackModules() {
  const getChunkQueue = () => window?.rspackChunk || window?.rspackChunkclient_web || window?.webpackChunkclient_web;
  let chunkQueue = getChunkQueue();
  if (!chunkQueue) chunkQueue = await waitFor(getChunkQueue, 50);

  let webpackDidCallback = false;
  // Force all webpack modules to load
  const require = chunkQueue.push([
    [Symbol()],
    {},
    (re) => {
      // The runtime flushes deferred `O` callbacks right after a pushed chunk's runtime runs, so registering here
      // runs the callback during this push. Registered after the push, it waited for a later chunk load, which
      // never comes when Spotify has already loaded every chunk.
      // https://github.com/webpack/webpack/blob/main/lib/runtime/OnChunksLoadedRuntimeModule.js
      re.O(
        null,
        [],
        () => {
          webpackDidCallback = true;
        },
        1,
      );
      return re;
    },
  ]);
  if (!require.m) await waitFor(() => require.m, 50);
  console.log("[spicetifyWrapper] Waiting for required webpack modules to load");

  Spicetify.React = findReactFromWebpack(require);

  await waitFor(() => webpackDidCallback, 100);
  console.log("[spicetifyWrapper] All required webpack modules loaded");
  const inventory = getModuleInventory(require);
  const chunks = inventory.chunks;
  const cache = inventory.cache;
  Spicetify.React = findReact(cache);
  Spicetify.Events.platformLoaded.fire();

  const { modules, functionModules } = inventory;
  const exportedReactObjects = groupBy(modules.filter(Boolean), (x) => x.$$typeof);
  const exportedMemos = exportedReactObjects[Symbol.for("react.memo")] ?? [];
  const exportedForwardRefs = exportedReactObjects[Symbol.for("react.forward_ref")] ?? [];
  const exportedMemoFRefs = exportedMemos.filter((m) => m.type.$$typeof === Symbol.for("react.forward_ref"));
  const reactComponentsUI = exposeReactComponentsUI({ modules, functionModules, exportedForwardRefs, exportedMemoFRefs });

  Object.assign(
    Spicetify,
    createSpicetifyBindings({
      cache,
      chunks,
      modules,
      functionModules,
      require,
      exportedMemos,
      exportedMemoFRefs,
      reactComponentsUI,
      scrollableContainer: createScrollableContainer(),
    }),
  );

  if (!Spicetify.ContextMenuV2._context) Spicetify.ContextMenuV2._context = Spicetify.React.createContext({});

  waitForLateComponents({ require, refreshNavLinks });

  exposeRuntimeResolvers({ cache, chunks, modules, functionModules, require });

  waitForURI({ cache, modules, functionModules });

  Spicetify.Events.webpackLoaded.fire();
  refreshNavLinks?.();
})();
