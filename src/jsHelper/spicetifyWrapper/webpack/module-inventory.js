export function getObjectValues(value) {
  if (typeof value !== "object" || !value) return [];
  try {
    return Object.values(value);
  } catch {
    return [];
  }
}

export function hasPendingChunks() {
  return [...document.head.querySelectorAll("script")].some((script) => script.timeout !== undefined);
}

function tryRequire(require, id) {
  try {
    return require(id);
  } catch (err) {
    console.warn(`[spicetifyWrapper] Webpack module ${id} threw while loading`, err);
    return undefined;
  }
}

export function getModuleInventory(require) {
  const chunks = Object.entries(require.m);
  const cache = Object.keys(require.m).map((id) => tryRequire(require, id));
  const webpackFactories = new Set(Object.values(require.m));
  const modules = cache.flatMap(getObjectValues);
  const functionModules = modules.flatMap((module) => {
    if (typeof module === "function") return [module];
    return getObjectValues(module).filter((value) => typeof value === "function" && !webpackFactories.has(value));
  });

  return { chunks, cache, modules, functionModules };
}

export function createModuleInventoryScanner() {
  const processedIds = new Set();
  const chunks = [];
  const cache = [];
  const modules = [];
  const functionModules = [];

  return {
    chunks,
    cache,
    modules,
    functionModules,
    scan(require) {
      const webpackFactories = new Set(Object.values(require.m));
      const newChunks = [];
      const newModules = [];
      const newFunctionModules = [];

      for (const id of Object.keys(require.m)) {
        if (processedIds.has(id)) continue;
        processedIds.add(id);

        const factory = require.m[id];
        const chunkEntry = [id, factory];
        chunks.push(chunkEntry);
        newChunks.push(chunkEntry);

        const exported = tryRequire(require, id);
        cache.push(exported);

        for (const value of getObjectValues(exported)) {
          modules.push(value);
          newModules.push(value);

          if (typeof value === "function") {
            functionModules.push(value);
            newFunctionModules.push(value);
            continue;
          }

          for (const inner of getObjectValues(value)) {
            if (typeof inner === "function" && !webpackFactories.has(inner)) {
              functionModules.push(inner);
              newFunctionModules.push(inner);
            }
          }
        }
      }

      return { chunks: newChunks, modules: newModules, functionModules: newFunctionModules };
    },
  };
}

export function groupBy(values, keyFinder) {
  if (typeof Object.groupBy === "function") return Object.groupBy(values, keyFinder);
  return values.reduce((a, b) => {
    const key = typeof keyFinder === "function" ? keyFinder(b) : b[keyFinder];
    a[key] = a[key] ? [...a[key], b] : [b];
    return a;
  }, {});
}
