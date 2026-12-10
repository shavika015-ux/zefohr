import { StrictMode, Component, type ErrorInfo, type ReactNode } from "react";
import { createRoot } from "react-dom/client";
import App from "./app";
import "./styles.css";

class ErrorBoundary extends Component<{ children: ReactNode }, { failed: boolean }> {
  state = { failed: false };
  static getDerivedStateFromError() { return { failed: true }; }
  componentDidCatch(_error: Error, _info: ErrorInfo) {
    // Do not log employee, payment or authentication payloads.
    console.error("The platform interface could not render.");
  }
  render() {
    return this.state.failed ? <main className="state-panel"><h1>We couldn’t open your workspace</h1><p>Please reload the page to try again.</p><button className="primary-button" onClick={() => window.location.reload()}>Reload page</button></main> : this.props.children;
  }
}

createRoot(document.getElementById("root")!).render(<StrictMode><ErrorBoundary><App /></ErrorBoundary></StrictMode>);
