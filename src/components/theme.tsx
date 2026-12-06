"use client";

import { useSyncExternalStore } from "react";
import { THEME_STORAGE_KEY } from "../lib/theme";
import { NavIcon } from "./NavIcon";

// Read the current theme straight from the <html> class via an external store,
// so there's no setState-in-effect and no flash: the inline init script in the
// layout sets the class before paint, and a MutationObserver re-renders the
// toggle whenever it changes.
function subscribe(callback: () => void) {
  const observer = new MutationObserver(callback);
  observer.observe(document.documentElement, {
    attributes: true,
    attributeFilter: ["class"],
  });
  return () => observer.disconnect();
}

const isDark = () => document.documentElement.classList.contains("dark");

export function ThemeToggle() {
  const dark = useSyncExternalStore(subscribe, isDark, () => false);

  const toggle = () => {
    const next = !isDark();
    document.documentElement.classList.toggle("dark", next);
    localStorage.setItem(THEME_STORAGE_KEY, next ? "dark" : "light");
  };

  return (
    // Styled as a sidebar row so it sits with Settings rather than as a
    // separate button at the foot of the menu.
    <button
      type="button"
      onClick={toggle}
      className="rail-item flex w-full items-center gap-2.5 rounded-lg px-3 py-1.5 text-left text-sm font-medium text-zinc-600 transition-colors group-data-[collapsed=true]/sidebar:px-2 hover:bg-zinc-100 dark:text-zinc-400 dark:hover:bg-zinc-800"
    >
      <NavIcon name={dark ? "sun" : "moon"} />
      <span className="rail-label">{dark ? "Light mode" : "Dark mode"}</span>
    </button>
  );
}
