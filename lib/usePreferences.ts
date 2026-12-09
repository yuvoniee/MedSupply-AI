import { useEffect, useState } from "react";
import type { UiLang } from "./i18n.tsx";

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

/** Theme and high contrast are classes on <html>; a small script in the layout sets them before first paint. */
function useHtmlClass(className: string, storageKey: string, on: string, off: string) {
  const [active, setActive] = useState(() => document.documentElement.classList.contains(className));
  const toggle = () => {
    const next = !active;
    document.documentElement.classList.toggle(className, next);
    write(storageKey, next ? on : off);
    setActive(next);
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

/** The user's display choices, remembered in this browser. Call only after the page has hydrated. */
export function usePreferences(): Preferences {
  const [lang, setLang] = useState<UiLang>(() => (read("medsupply-lang") === "hi" ? "hi" : "en"));
  const [focus, setFocusState] = useState(() => read("medsupply-focus") === "1");
  const [welcome, setWelcome] = useState(() => !read("medsupply-welcomed"));
  const [dark, toggleTheme] = useHtmlClass("dark", "medsupply-theme", "dark", "light");
  const [highContrast, toggleHighContrast] = useHtmlClass("hc", "medsupply-hc", "1", "0");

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
      setWelcome(false);
    },
  };
}
