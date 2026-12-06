"use client";
/**
 * Interface language (English / Hindi). Strings are written as pairs where they
 * are used — tr("Approve", "स्वीकृत करें") — so each screen reads naturally in
 * both languages. Medicine and facility names stay as on the stock cards.
 */
import { createContext, useContext } from "react";

export type UiLang = "en" | "hi";
export const LangContext = createContext<UiLang>("en");
export function useTr() {
  const lang = useContext(LangContext);
  return Object.assign((en: string, hi: string) => (lang === "hi" ? hi : en), { lang });
}
/** Indian digit grouping for both languages (Hindi UI keeps 0-9 digits, as on stock cards). */
export const num = (n: number) => Math.round(n).toLocaleString("en-IN");
