import { createContext, useContext, useMemo, type ReactNode } from "react";
import { moduleDestination, moduleEntries } from "./module-navigation.js";

interface ModuleNavigation {
  entries: ReturnType<typeof moduleEntries>;
  openModule(id: string): boolean;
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
