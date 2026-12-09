import { useEffect, useState } from "react";
import type { UiLang } from "./i18n.tsx";
import { useHydrated } from "./useHydrated.ts";

const read = (key: string) => {
  try {
    return localStorage.getItem(key);
  } catch {
    return null;
  }
};

const write = (key: string, value: string) => {
  try {
    localStorage.setItem(key, value);
  } catch {
    /* private browsing: the choice lasts for this visit only */
  }
};

/**
 * Theme and high contrast are classes on <html>; a small script in the layout sets them before first paint.
 * Until the page has hydrated the value is the server's (off), so the first render matches the server's HTML.
 */
function useHtmlClass(ready: boolean, className: string, storageKey: string, on: string, off: string) {
  const [chosen, setChosen] = useState<boolean | null>(null);
  const active = chosen ?? (ready && document.documentElement.classList.contains(className));
  const toggle = () => {
    const next = !active;
    document.documentElement.classList.toggle(className, next);
    write(storageKey, next ? on : off);
    setChosen(next);
  };
  return [active, toggle] as const;
}

export interface Preferences {
  lang: UiLang;
  toggleLang: () => void;
  /** Pick the English or Hindi text. */
  tr: (en: string, hi: string) => string;
  dark: boolean;
  toggleTheme: () => void;
  highContrast: boolean;
  toggleHighContrast: () => void;
  /** Focus view: only what needs a decision today. */
  focus: boolean;
  setFocus: (on: boolean) => void;
  /** First visit: show the welcome screen until dismissed. */
  welcome: boolean;
  dismissWelcome: () => void;
}

/**
 * The user's display choices, remembered in this browser. Safe to call while rendering on the server:
 * it returns the defaults there and during hydration, then the saved choices.
 */
export function usePreferences(): Preferences {
  const ready = useHydrated();
  const [langChoice, setLang] = useState<UiLang | null>(null);
  const [focusChoice, setFocusState] = useState<boolean | null>(null);
  const [welcomed, setWelcomed] = useState(false);
  const [dark, toggleTheme] = useHtmlClass(ready, "dark", "medsupply-theme", "dark", "light");
  const [highContrast, toggleHighContrast] = useHtmlClass(ready, "hc", "medsupply-hc", "1", "0");

  const lang: UiLang = langChoice ?? (ready && read("medsupply-lang") === "hi" ? "hi" : "en");
  const focus = focusChoice ?? (ready && read("medsupply-focus") === "1");
  // Shown on the server too, so first-time visitors see it at once; a script in the layout hides it for returning visitors before first paint.
  const welcome = !welcomed && !(ready && read("medsupply-welcomed"));

  useEffect(() => {
    document.documentElement.lang = lang;
  }, [lang]);

  return {
    lang,
    tr: (en, hi) => (lang === "hi" ? hi : en),
    toggleLang: () => {
      const next = lang === "hi" ? "en" : "hi";
      write("medsupply-lang", next);
      setLang(next);
    },
    dark,
    toggleTheme,
    highContrast,
    toggleHighContrast,
    focus,
    setFocus: (on) => {
      write("medsupply-focus", on ? "1" : "0");
      setFocusState(on);
    },
    welcome,
    dismissWelcome: () => {
      write("medsupply-welcomed", "1");
      setWelcomed(true);
    },
  };
}
