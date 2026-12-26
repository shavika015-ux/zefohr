import { useEffect, useRef, useState } from "react";

const slides = [
  {
    eyebrow: "PEOPLE. PAYROLL. PERFORMANCE.",
    headline: "One place for every part of your people operations",
    description: "Onboard, track attendance, manage leave and run reports without switching tools.",
  },
  {
    eyebrow: "ATTENDANCE & LEAVE",
    headline: "Know who is in, who is out and who is on leave",
    description: "Track check-ins, shifts and leave balances in real time, with approvals in one click.",
  },
  {
    eyebrow: "PAYROLL & PERFORMANCE",
    headline: "Run payroll on time and grow your people",
    description: "Process salaries, share payslips and run reviews and goals from the same place.",
  },
];

export function LoginBrandCarousel() {
  const [activeIndex, setActiveIndex] = useState(0);
  const [isHovered, setIsHovered] = useState(false);
  const [isDocumentVisible, setIsDocumentVisible] = useState(true);
  const [prefersReducedMotion, setPrefersReducedMotion] = useState(false);
  const touchStart = useRef<{ x: number; y: number } | null>(null);

  useEffect(() => {
    const preference = window.matchMedia("(prefers-reduced-motion: reduce)");
    const updatePreference = () => setPrefersReducedMotion(preference.matches);
    updatePreference();
    preference.addEventListener("change", updatePreference);
    return () => preference.removeEventListener("change", updatePreference);
  }, []);

  useEffect(() => {
    const updateVisibility = () => setIsDocumentVisible(!document.hidden);
    updateVisibility();
    document.addEventListener("visibilitychange", updateVisibility);
    return () => document.removeEventListener("visibilitychange", updateVisibility);
  }, []);

  useEffect(() => {
    if (prefersReducedMotion || isHovered || !isDocumentVisible) return;
    const timer = window.setInterval(() => {
      setActiveIndex((current) => (current + 1) % slides.length);
    }, 5000);
    return () => window.clearInterval(timer);
  }, [isDocumentVisible, isHovered, prefersReducedMotion]);

  const move = (direction: -1 | 1) => {
    setActiveIndex((current) => (current + direction + slides.length) % slides.length);
  };
  const slide = slides[activeIndex];

  return (
    <section
      className="platform-login-story"
      aria-label="ZefoHR platform"
      tabIndex={0}
      onPointerEnter={(event) => {
        if (event.pointerType === "mouse") setIsHovered(true);
      }}
      onPointerLeave={(event) => {
        if (event.pointerType === "mouse") setIsHovered(false);
      }}
      onKeyDown={(event) => {
        if (event.key === "ArrowLeft") {
          event.preventDefault();
          move(-1);
        } else if (event.key === "ArrowRight") {
          event.preventDefault();
          move(1);
        }
      }}
      onTouchStart={(event) => {
        const touch = event.changedTouches[0];
        if (touch) touchStart.current = { x: touch.clientX, y: touch.clientY };
      }}
      onTouchEnd={(event) => {
        const start = touchStart.current;
        const touch = event.changedTouches[0];
        touchStart.current = null;
        if (!start || !touch) return;
        const deltaX = touch.clientX - start.x;
        const deltaY = touch.clientY - start.y;
        if (Math.abs(deltaX) < 40 || Math.abs(deltaX) < Math.abs(deltaY)) return;
        move(deltaX < 0 ? 1 : -1);
      }}
    >
      <p className="platform-login-eyebrow">{slide.eyebrow}</p>
      <div className="platform-login-copy" key={activeIndex}>
        <h1>{slide.headline}</h1>
        <p>{slide.description}</p>
      </div>
      <div className="platform-login-pagination" role="group" aria-label="Brand highlights">
        {slides.map((item, index) => (
          <button
            key={item.eyebrow}
            className={index === activeIndex ? "is-active" : undefined}
            type="button"
            aria-label={`Go to slide ${index + 1}`}
            aria-current={index === activeIndex ? "true" : undefined}
            onClick={() => setActiveIndex(index)}
          >
            <span aria-hidden="true" />
          </button>
        ))}
      </div>
    </section>
  );
}
