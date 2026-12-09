import type { Tab } from "@/lib/dashboardState.ts";

/** What the dashboard should show at one step of the guided demo. Only the fields that are set change. */
export interface Scene {
  facilityView?: string;
  tab?: Tab;
  selected?: { f: string; m: string } | null;
  autoExplain?: boolean;
  assistant?: boolean;
  assistantPrompt?: string;
  scan?: boolean;
  sms?: boolean;
  /** highlight the first planned delivery run, or clear the highlight */
  highlight?: "first-run" | "none";
  /** run the 30-day comparison if it has not been run yet */
  compare?: boolean;
}

export interface DemoStep {
  title: string;
  body: string;
  scene: Scene;
}

const AMOXICILLIN_AT_CITY_GENERAL = { f: "F1", m: "M01" };

export const DEMO_STEPS: DemoStep[] = [
  {
    title: "1 · The problem",
    body: "Six facilities, fifteen medicines. Each cell shows days of stock left; red means it runs out within a week. City General runs out of Amoxicillin in 3 days, while Northside has stock that will expire unused.",
    scene: { facilityView: "", tab: "overview", selected: null, assistant: false, scan: false },
  },
  {
    title: "2 · Probability, not guesswork",
    body: "300 simulated futures per medicine, sized from each model's measured error. The forecast picks the best of four models for this series, and the band shows the uncertainty.",
    scene: { tab: "overview", autoExplain: false, selected: AMOXICILLIN_AT_CITY_GENERAL },
  },
  {
    title: "3 · Explained in plain English",
    body: "Gemini turns the engine's numbers into a recommendation a pharmacist can act on. It never invents figures: everything comes from the engine.",
    scene: { autoExplain: true, selected: AMOXICILLIN_AT_CITY_GENERAL },
  },
  {
    title: "4 · Network-wide redistribution",
    body: "An optimiser matches surplus to shortage across the whole network: near-expiry stock first, cold-chain items only between facilities with a fridge and within 60 km, then groups transfers into delivery runs by vehicle capacity.",
    scene: { selected: null, tab: "transfers", highlight: "first-run" },
  },
  {
    title: "5 · Human approval and paperwork",
    body: "Nothing moves without an authorised person. Approve a run, print the transfer order with batch numbers and signatures, and the decision is logged.",
    scene: { tab: "transfers" },
  },
  {
    title: "6 · Outbreak early warning",
    body: "Oseltamivir use has doubled at two nearby facilities: a possible flu cluster. The map pulses, and the district health officer gets an SMS before shelves are empty.",
    scene: { tab: "overview", highlight: "none", sms: true },
  },
  {
    title: "7 · Ask anything",
    body: "The assistant calls the engine as tools: it runs the scenario, updates the dashboard, and answers with real numbers.",
    scene: { sms: false, assistant: true, assistantPrompt: "What happens if flu cases double at Greenfield next week?" },
  },
  {
    title: "8 · Works with paper records",
    body: "Many rural clinics keep handwritten stock cards. Photograph one, Gemini reads it, a person confirms, and the network sees the clinic's real stock.",
    scene: { assistant: false, scan: true },
  },
  {
    title: "9 · Proof: measured impact",
    body: "Same 30 days of patient demand, replayed twice: reorder-when-empty versus following MedSupply AI.",
    scene: { scan: false, tab: "impact", compare: true },
  },
  {
    title: "10 · Proof: forecast accuracy",
    body: "Back-tested on four weeks the models never saw, compared with a naive forecast.",
    scene: { tab: "accuracy" },
  },
];
