import { useEffect, useState, type CSSProperties } from "react";

// Owner Admin appearance is a per-browser preference; nothing is written to the server.
export type Appearance = {
  mode: "light" | "dark" | "system";
  theme: "light" | "midnight" | "slate" | "forest" | "sand" | "contrast";
  brand: string;
  sidebar: string;
  spacing: "compact" | "comfortable" | "spacious";
  width: "full" | "boxed" | "narrow";
  corners: "square" | "rounded" | "round";
};
export const defaultAppearance: Appearance = {
  mode: "light", theme: "light", brand: "", sidebar: "",
  spacing: "comfortable", width: "full", corners: "rounded",
};
export const themes: { id: Appearance["theme"]; label: string; rail: string; brand: string }[] = [
  { id: "light", label: "ZefoHR Light", rail: "#0a1d52", brand: "#00297a" },
  { id: "midnight", label: "Midnight dark", rail: "#0b1020", brand: "#1565b8" },
  { id: "slate", label: "Slate blue", rail: "#263159", brand: "#3b4a8c" },
  { id: "forest", label: "Forest", rail: "#12382a", brand: "#1c6b45" },
  { id: "sand", label: "Warm sand", rail: "#4a2c14", brand: "#9a4a10" },
  { id: "contrast", label: "High contrast", rail: "#000000", brand: "#0000b3" },
];
const KEY = "zefohr_owner_appearance";
const EVENT = "zefohr-owner-appearance";

export function isHexColour(value: string) {
  return /^#[0-9a-f]{6}$/i.test(value);
}
export function contrastWithWhite(hex: string) {
  const [r, g, b] = [1, 3, 5].map((start) => {
    const channel = parseInt(hex.slice(start, start + 2), 16) / 255;
    return channel <= 0.03928 ? channel / 12.92 : ((channel + 0.055) / 1.055) ** 2.4;
  });
  return 1.05 / (0.2126 * r! + 0.7152 * g! + 0.0722 * b! + 0.05);
}
function read(): Appearance {
  try {
    return { ...defaultAppearance, ...(JSON.parse(window.localStorage.getItem(KEY) ?? "{}") as Partial<Appearance>) };
  } catch {
    return defaultAppearance;
  }
}
export function useAppearance() {
  const [value, setValue] = useState<Appearance>(read);
  useEffect(() => {
    const sync = () => setValue(read());
    window.addEventListener(EVENT, sync);
    return () => window.removeEventListener(EVENT, sync);
  }, []);
  function save(next: Appearance) {
    try { window.localStorage.setItem(KEY, JSON.stringify(next)); } catch { /* storage unavailable */ }
    setValue(next);
    window.dispatchEvent(new Event(EVENT));
  }
  return [value, save] as const;
}
export function appearanceAttributes(value: Appearance) {
  const theme = themes.find((item) => item.id === value.theme) ?? themes[0]!;
  const brand = isHexColour(value.brand) && contrastWithWhite(value.brand) >= 4.5 ? value.brand : theme.brand;
  const rail = isHexColour(value.sidebar) && contrastWithWhite(value.sidebar) >= 4.5 ? value.sidebar : theme.rail;
  const dark = value.theme === "midnight" || value.mode === "dark" ||
    (value.mode === "system" && window.matchMedia?.("(prefers-color-scheme: dark)").matches);
  return {
    "data-mode": dark ? "dark" : "light",
    "data-spacing": value.spacing,
    "data-width": value.width,
    "data-corners": value.corners,
    style: { "--oa-brand": brand, "--oa-rail": rail } as CSSProperties,
  };
}
