import { HEALTH_LABELS, useLabHealth } from '../hooks/useLabHealth';

export default function AppHeader() {
  const { status } = useLabHealth();

  return (
    <header className="app-header">
      <div className="app-header-brand">
        <div className="app-header-titles">
          <div className="app-header-title-row">
            <h1 className="app-header-title">
              <span className="app-header-title-main">Gray Matter</span>
              <span className="app-header-title-labs">LABS</span>
            </h1>
            <div className={`app-header-status lab-status--${status}`} role="status">
              <span className="pulse-dot" aria-hidden="true" />
              {HEALTH_LABELS[status]}
            </div>
          </div>
          <p className="app-header-tagline">Advanced Research. Precise Answers.</p>
        </div>
      </div>
    </header>
  );
}
