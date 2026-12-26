import { useEffect, useRef, useState } from "react";
import {
  Accessibility,
  ArrowRight,
  Award,
  Check,
  Mail,
  MessageSquare,
  Moon,
  Sparkles,
  Sun,
  X,
} from "lucide-react";
import { Link } from "wouter";

type UtilityPanel = "assistant" | "whats-new" | "support" | "accessibility" | null;

interface RightUtilityRailProps {
  workspaceName: string;
  activeRole?: string | null;
  quickLinks: Array<{ path: string; label: string }>;
  onOpenSearch: () => void;
}

const THEME_KEY = "zefohr_ui_theme";
const TEXT_SCALE_KEY = "zefohr_ui_text_scale";
const CONTRAST_KEY = "zefohr_ui_contrast";
const MOTION_KEY = "zefohr_ui_reduced_motion";

function readFlag(key: string) {
  try {
    return window.localStorage.getItem(key) === "true";
  } catch {
    return false;
  }
}

function readTheme(): "light" | "dark" {
  try {
    return window.localStorage.getItem(THEME_KEY) === "dark" ? "dark" : "light";
  } catch {
    return "light";
  }
}

export function RightUtilityRail({
  workspaceName,
  activeRole,
  quickLinks,
  onOpenSearch,
}: RightUtilityRailProps) {
  const [openPanel, setOpenPanel] = useState<UtilityPanel>(null);
  const [theme, setTheme] = useState<"light" | "dark">(readTheme);
  const [largeText, setLargeText] = useState<boolean>(() => readFlag(TEXT_SCALE_KEY));
  const [highContrast, setHighContrast] = useState<boolean>(() => readFlag(CONTRAST_KEY));
  const [reducedMotion, setReducedMotion] = useState<boolean>(() => readFlag(MOTION_KEY));
  const railRef = useRef<HTMLElement>(null);

  useEffect(() => {
    const root = document.documentElement;
    if (theme === "dark") root.dataset.theme = "dark";
    else delete root.dataset.theme;
    try { window.localStorage.setItem(THEME_KEY, theme); } catch { /* ignore storage restrictions */ }
  }, [theme]);

  useEffect(() => {
    const root = document.documentElement;
    if (largeText) root.dataset.textScale = "large";
    else delete root.dataset.textScale;
    try { window.localStorage.setItem(TEXT_SCALE_KEY, String(largeText)); } catch { /* ignore */ }
  }, [largeText]);

  useEffect(() => {
    const root = document.documentElement;
    if (highContrast) root.dataset.contrast = "high";
    else delete root.dataset.contrast;
    try { window.localStorage.setItem(CONTRAST_KEY, String(highContrast)); } catch { /* ignore */ }
  }, [highContrast]);

  useEffect(() => {
    const root = document.documentElement;
    if (reducedMotion) root.dataset.reducedMotion = "true";
    else delete root.dataset.reducedMotion;
    try { window.localStorage.setItem(MOTION_KEY, String(reducedMotion)); } catch { /* ignore */ }
  }, [reducedMotion]);

  useEffect(() => {
    if (!openPanel) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") setOpenPanel(null);
    };
    const onMouseDown = (event: MouseEvent) => {
      if (event.target instanceof Node && !railRef.current?.contains(event.target)) {
        setOpenPanel(null);
      }
    };
    document.addEventListener("keydown", onKeyDown);
    document.addEventListener("mousedown", onMouseDown);
    return () => {
      document.removeEventListener("keydown", onKeyDown);
      document.removeEventListener("mousedown", onMouseDown);
    };
  }, [openPanel]);

  const toggle = (panel: Exclude<UtilityPanel, null>) => {
    setOpenPanel((current) => (current === panel ? null : panel));
  };

  return (
    <aside ref={railRef} className="right-utility-rail" aria-label="Workspace utilities">
      <div className="right-utility-group">
        <button
          type="button"
          className={`right-utility-btn ${openPanel === "assistant" ? "is-active" : ""}`}
          aria-label="Workspace assistant"
          title="Workspace assistant"
          aria-expanded={openPanel === "assistant"}
          aria-controls="right-utility-popover"
          onClick={() => toggle("assistant")}
        >
          <Sparkles size={18} strokeWidth={1.8} />
        </button>
        <button
          type="button"
          className={`right-utility-btn ${openPanel === "whats-new" ? "is-active" : ""}`}
          aria-label="What's new"
          title="What's new"
          aria-expanded={openPanel === "whats-new"}
          aria-controls="right-utility-popover"
          onClick={() => toggle("whats-new")}
        >
          <Award size={18} strokeWidth={1.8} />
        </button>
        <button
          type="button"
          className={`right-utility-btn has-dot ${openPanel === "support" ? "is-active" : ""}`}
          aria-label="Feedback and support"
          title="Feedback and support"
          aria-expanded={openPanel === "support"}
          aria-controls="right-utility-popover"
          onClick={() => toggle("support")}
        >
          <MessageSquare size={18} strokeWidth={1.8} />
          <span className="right-utility-dot" aria-hidden="true" />
        </button>
      </div>

      <div className="right-utility-group right-utility-bottom">
        <button
          type="button"
          className={`right-utility-btn ${openPanel === "accessibility" || largeText || highContrast || reducedMotion ? "is-active" : ""}`}
          aria-label="Accessibility preferences"
          title="Accessibility"
          aria-expanded={openPanel === "accessibility"}
          aria-controls="right-utility-popover"
          onClick={() => toggle("accessibility")}
        >
          <Accessibility size={18} strokeWidth={1.8} />
        </button>
        <button
          type="button"
          className={`right-utility-btn ${theme === "dark" ? "is-active" : ""}`}
          aria-label={theme === "dark" ? "Switch to light mode" : "Switch to dark mode"}
          title={theme === "dark" ? "Light mode" : "Dark mode"}
          aria-pressed={theme === "dark"}
          onClick={() => setTheme((current) => (current === "dark" ? "light" : "dark"))}
        >
          {theme === "dark" ? <Sun size={18} strokeWidth={1.8} /> : <Moon size={18} strokeWidth={1.8} />}
        </button>
      </div>

      {openPanel && (
        <section
          id="right-utility-popover"
          className={`right-utility-popover ${openPanel === "accessibility" ? "is-bottom" : ""}`}
          aria-label={
            openPanel === "assistant"
              ? "Workspace assistant"
              : openPanel === "whats-new"
                ? "What's new"
                : openPanel === "support"
                  ? "Feedback and support"
                  : "Accessibility preferences"
          }
        >
          <header className="right-utility-popover-head">
            <div>
              <strong>
                {openPanel === "assistant" && "Workspace helper"}
                {openPanel === "whats-new" && "What's new"}
                {openPanel === "support" && "Feedback & support"}
                {openPanel === "accessibility" && "Accessibility"}
              </strong>
              <span>
                {openPanel === "assistant" && `${workspaceName}${activeRole ? ` · ${activeRole}` : ""}`}
                {openPanel === "whats-new" && "Recent ZefoHR workspace updates"}
                {openPanel === "support" && "Reach the ZefoHR people ops team"}
                {openPanel === "accessibility" && "Display preferences for this browser"}
              </span>
            </div>
            <button
              type="button"
              className="right-utility-close"
              aria-label="Close panel"
              onClick={() => setOpenPanel(null)}
            >
              <X size={15} />
            </button>
          </header>

          <div className="right-utility-popover-body">
            {openPanel === "assistant" && (
              <>
                <button
                  type="button"
                  className="utility-action-row"
                  onClick={() => {
                    setOpenPanel(null);
                    onOpenSearch();
                  }}
                >
                  <span>Jump to any screen (Ctrl+K)</span>
                  <ArrowRight size={14} />
                </button>
                {quickLinks.length > 0 && (
                  <div className="utility-link-list">
                    <p className="utility-section-label">Quick destinations</p>
                    {quickLinks.map((item) => (
                      <Link
                        key={item.path}
                        href={item.path}
                        className="utility-action-row"
                        onClick={() => setOpenPanel(null)}
                      >
                        <span>{item.label}</span>
                        <ArrowRight size={14} />
                      </Link>
                    ))}
                  </div>
                )}
              </>
            )}

            {openPanel === "whats-new" && (
              <ul className="utility-updates-list">
                <li>
                  <strong>Compact navigation rail</strong>
                  <p>Switch between Home, Employees, Recruitment, Onboarding, Leave, Attendance, Payroll, and Reports with More for additional modules.</p>
                </li>
                <li>
                  <strong>Header workspace switcher</strong>
                  <p>Jump between My Space, Team, and Organization, open quick actions from +, or search screens from the top bar.</p>
                </li>
                <li>
                  <strong>Refreshed My Profile</strong>
                  <p>Two-column identity layout with account security, session review, and activity log controls.</p>
                </li>
              </ul>
            )}

            {openPanel === "support" && (
              <div className="utility-support-copy">
                <p>Need help setting up policies, payroll runs, or user access? Send a note to our support team.</p>
                <a className="utility-primary-link" href="mailto:support@zefohr.com">
                  <Mail size={15} />
                  <span>Contact support@zefohr.com</span>
                </a>
                <a className="utility-action-row" href="/">
                  <span>Return to ZefoHR website</span>
                  <ArrowRight size={14} />
                </a>
              </div>
            )}

            {openPanel === "accessibility" && (
              <div className="utility-toggle-list">
                <button
                  type="button"
                  className={`utility-toggle-row ${largeText ? "is-on" : ""}`}
                  aria-pressed={largeText}
                  onClick={() => setLargeText((value) => !value)}
                >
                  <div>
                    <strong>Larger text</strong>
                    <span>Increase base readability across screens</span>
                  </div>
                  <span className="utility-toggle-check">{largeText && <Check size={13} />}</span>
                </button>
                <button
                  type="button"
                  className={`utility-toggle-row ${highContrast ? "is-on" : ""}`}
                  aria-pressed={highContrast}
                  onClick={() => setHighContrast((value) => !value)}
                >
                  <div>
                    <strong>Higher contrast</strong>
                    <span>Stronger borders and text separation</span>
                  </div>
                  <span className="utility-toggle-check">{highContrast && <Check size={13} />}</span>
                </button>
                <button
                  type="button"
                  className={`utility-toggle-row ${reducedMotion ? "is-on" : ""}`}
                  aria-pressed={reducedMotion}
                  onClick={() => setReducedMotion((value) => !value)}
                >
                  <div>
                    <strong>Reduce motion</strong>
                    <span>Minimize transitions and animations</span>
                  </div>
                  <span className="utility-toggle-check">{reducedMotion && <Check size={13} />}</span>
                </button>
              </div>
            )}
          </div>
        </section>
      )}
    </aside>
  );
}
