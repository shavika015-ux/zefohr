import { useState } from "react";
import { Page } from "./owner-admin-shell";
import { appearanceAttributes, contrastWithWhite, defaultAppearance, isHexColour, themes, useAppearance, type Appearance } from "./appearance";
import { Card, Heading, Note, Split } from "./ui";

const brandColours = [
  { label: "Theme default", value: "" }, { label: "Sky", value: "#0a6fae" }, { label: "Green", value: "#1b7a3a" },
  { label: "Amber", value: "#a44d0a" }, { label: "Purple", value: "#6d2fb3" }, { label: "Red", value: "#b32121" },
];
const layout = [
  { key: "spacing", label: "Spacing", options: [["compact", "Compact"], ["comfortable", "Comfortable"], ["spacious", "Spacious"]] },
  { key: "width", label: "Content width", options: [["full", "Full width"], ["boxed", "Boxed, 1100"], ["narrow", "Narrow, 860"]] },
  { key: "corners", label: "Corners", options: [["square", "Square"], ["rounded", "Rounded"], ["round", "Extra round"]] },
] as const;

export function OwnerAdminTheme() {
  const [saved, save] = useAppearance();
  const [draft, setDraft] = useState<Appearance>(saved);
  const [notice, setNotice] = useState("");
  const set = (patch: Partial<Appearance>) => { setDraft((current) => ({ ...current, ...patch })); setNotice(""); };
  const warnings = [["Brand colour", draft.brand], ["Sidebar colour", draft.sidebar]]
    .filter(([, value]) => value && !(isHexColour(value!) && contrastWithWhite(value!) >= 4.5));
  const preview = appearanceAttributes(draft);

  return <Page title="System settings" crumb="Theme and layout">
    {notice && <Note tone="good">{notice}</Note>}
    <Heading title="Theme and layout">Pick a theme, set your own colour and choose how the pages are laid out.</Heading>
    <Split side={<>
      <Card title="Live preview">
        <div className="oa-frame oa-preview" {...preview}><i /><div>
          <strong>Tenants</strong>
          <span className="oa-btn primary">+ Add tenant</span>
          <div className="oa-card oa-card-body"><span>Company name</span><span>Status</span></div>
        </div></div>
      </Card>
      <Card title="Apply"><div className="oa-card-body">
        <p>Saved for Owner Admin in this browser only.</p>
        <div className="oa-actions">
          <button type="button" className="oa-btn" onClick={() => { setDraft(defaultAppearance); save(defaultAppearance); setNotice("Appearance reset."); }}>Reset to default</button>
          <button type="button" className="oa-btn primary" disabled={warnings.length > 0} onClick={() => { save({ ...draft, mode: saved.mode }); setNotice("Appearance saved."); }}>Save appearance</button>
        </div>
      </div></Card>
    </>}>
      <Card title="Theme"><div className="oa-card-body"><div className="oa-choices">
        {themes.map((theme) => <button key={theme.id} type="button" aria-pressed={draft.theme === theme.id} onClick={() => set({ theme: theme.id })}>
          <span className="oa-swatch" style={{ background: `linear-gradient(90deg, ${theme.rail} 50%, ${theme.brand} 50%)` }} />{theme.label}
        </button>)}
      </div></div></Card>
      <Card title="Custom colour"><div className="oa-card-body">
        <div className="oa-choices">{brandColours.map((colour) => <button key={colour.label} type="button" aria-pressed={draft.brand === colour.value} onClick={() => set({ brand: colour.value })}>
          {colour.value && <span className="oa-swatch" style={{ background: colour.value }} />}{colour.label}
        </button>)}</div>
        <div className="oa-pair">
          <label>Brand colour (hex)<input value={draft.brand} placeholder="#00297A" maxLength={7} onChange={(event) => set({ brand: event.target.value })} /></label>
          <label>Sidebar colour (hex)<input value={draft.sidebar} placeholder="#0A1D52" maxLength={7} onChange={(event) => set({ sidebar: event.target.value })} /></label>
        </div>
        {warnings.map(([label]) => <Note key={label} tone="bad">{label} needs a six-digit hex value with a contrast ratio of at least 4.5 to 1 against white.</Note>)}
      </div></Card>
      <Card title="Layout"><div className="oa-card-body">
        {layout.map((group) => <div key={group.key}>
          <p>{group.label}</p>
          <div className="oa-choices" role="group" aria-label={group.label}>
            {group.options.map(([value, label]) => <button key={value} type="button" aria-pressed={draft[group.key] === value} onClick={() => set({ [group.key]: value })}>{label}</button>)}
          </div>
        </div>)}
      </div></Card>
    </Split>
  </Page>;
}
