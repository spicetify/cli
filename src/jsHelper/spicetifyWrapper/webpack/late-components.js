import { fnStr } from "../shared/string.js";
import { cardName, cardTypes, findBaseCards, findCards } from "./cards.js";
import { findDropdownComponent, wrapProvider } from "./component-resolvers.js";
import { createModuleInventoryScanner, getObjectValues, hasPendingChunks } from "./module-inventory.js";

const cardComponentNames = ["FeatureCard", "Hero", "CardImage", ...cardTypes.map(cardName)];
const LATE_COMPONENTS = ["Slider", "Dropdown", "Toggle", ...cardComponentNames.map((name) => `Cards.${name}`)];

function hasComponent(component) {
  return Boolean(component.split(".").reduce((owner, key) => owner?.[key], Spicetify.ReactComponent));
}

function hasLateComponents() {
  return Spicetify.ReactHook.useExtractedColor !== undefined && LATE_COMPONENTS.every(hasComponent);
}

export function waitForLateComponents({ require, refreshNavLinks }) {
  const inventory = createModuleInventoryScanner();

  (function waitForChunks(attempt = 0) {
    if (hasLateComponents()) return;

    const retry = () => setTimeout(() => waitForChunks(attempt + 1), Math.min(100 * 2 ** Math.min(attempt, 4), 1000));
    if (hasPendingChunks()) {
      retry();
      return;
    }

    const { chunks: newChunks, modules: newModules, functionModules: newFunctionModules } = inventory.scan(require);

    const cardInventory = { modules: newModules, functionModules: newFunctionModules };
    const remainingCardTypes = cardTypes.filter((type) => Spicetify.ReactComponent.Cards[cardName(type)] === undefined);
    const discoveredCards = {
      ...findBaseCards(cardInventory),
      ...Object.fromEntries(findCards(cardInventory, remainingCardTypes)),
    };
    for (const [name, component] of Object.entries(discoveredCards))
      if (Spicetify.ReactComponent.Cards[name] === undefined) Spicetify.ReactComponent.Cards[name] = component;

    if (!Spicetify.ReactHook.useExtractedColor)
      Spicetify.ReactHook.useExtractedColor = newFunctionModules.find(
        (m) => fnStr(m).includes("extracted-color") || (fnStr(m).includes("colorRaw") && fnStr(m).includes("useEffect")),
      );
    if (!Spicetify.ReactComponent.Slider)
      Spicetify.ReactComponent.Slider = wrapProvider(newFunctionModules.find((m) => fnStr(m).includes("progressBarRef")));
    if (!Spicetify.ReactComponent.Toggle)
      Spicetify.ReactComponent.Toggle = newFunctionModules.find((m) => fnStr(m).includes("onSelected") && fnStr(m).includes('type:"checkbox"'));
    if (!Spicetify.ReactComponent.Dropdown)
      Spicetify.ReactComponent.Dropdown = findDropdownComponent({ modules: newModules, chunks: newChunks, require });
    if (!Spicetify.ReactComponent.Toggle) {
      const toggleChunk = newChunks.find(([, value]) => fnStr(value).includes("onSelected") && fnStr(value).includes('type:"checkbox"'));
      if (toggleChunk) {
        Spicetify.ReactComponent.Toggle = getObjectValues(require(toggleChunk[0]))[0]?.render;
      }
    }

    if (!hasLateComponents()) {
      retry();
      return;
    }

    if (Spicetify.ReactComponent.ScrollableContainer) setTimeout(() => refreshNavLinks?.(), 100);
  })();
}
