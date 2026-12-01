import { createContext, useContext, useMemo, type ReactNode } from "react";
import { moduleDestination, moduleEntries } from "./module-navigation.js";
import { prepareModulePage } from "./module-pages.js";

interface ModuleNavigation {
  entries: ReturnType<typeof moduleEntries>;
  openModule(id: string): boolean;
  openExternal(url: string): void;
  prepareModule(id: string): Promise<void>;
}
const NavigationContext = createContext<ModuleNavigation | null>(null);

export function ModuleNavigationProvider({ permissions, paths, onUnavailable, children }: {
  permissions: readonly string[];
  paths: Readonly<Record<string, string>>;
  onUnavailable: () => void;
  children: ReactNode;
}) {
  const navigation = useMemo<ModuleNavigation>(() => ({
    entries: moduleEntries(permissions),
    openExternal(url) {
      try {
        const target = new URL(url);
        if (["http:", "https:"].includes(target.protocol) && !target.username && !target.password) window.open(target.href, "_blank", "noopener,noreferrer");
      } catch { /* An unavailable destination never changes the current workspace. */ }
    },
    async prepareModule(id) {
      if (!moduleDestination(id, permissions, paths)) throw new Error("当前账号无法打开此模块");
      await prepareModulePage(id);
    },
    openModule(id) {
      const destination = moduleDestination(id, permissions, paths);
      if (!destination) { onUnavailable(); return false; }
      location.hash = destination;
      return true;
    },
  }), [permissions, paths, onUnavailable]);
  return <NavigationContext.Provider value={navigation}>{children}</NavigationContext.Provider>;
}

export function useModuleNavigation() {
  const navigation = useContext(NavigationContext);
  if (!navigation) throw new Error("Module navigation requires the platform provider");
  return navigation;
}
