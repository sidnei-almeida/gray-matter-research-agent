import { periodicElements } from '../data/mockData';
import { HEALTH_LABELS, useLabHealth } from '../hooks/useLabHealth';
import sideImg from '../../images/side.webp?url';

function PeriodicCell({ number, symbol, name }) {
  return (
    <div className="periodic-cell">
      <span className="periodic-number">{number}</span>
      <span className="periodic-symbol">{symbol}</span>
      <span className="periodic-name">{name}</span>
    </div>
  );
}

export default function LabVitals() {
  const { status, model, toolCount } = useLabHealth();
  const online = status === 'online';

  const vitals = [
    { label: 'Lab Status', value: HEALTH_LABELS[status], online },
    { label: 'Model', value: model ? model.split('/').pop() : '—' },
    { label: 'Research Tools', value: toolCount ?? '—' },
  ];

  return (
    <section className="lab-vitals-section">
      <div
        className="lab-vitals-card card"
        style={{ backgroundImage: `url(${sideImg})` }}
      >
        <div className="lab-vitals-inner">
          <h2 className="lab-vitals-title">Lab Vitals</h2>

          <div className="lab-vitals-stats">
            {vitals.map((item) => (
              <div key={item.label} className="vital-stat-row">
                <div className="vital-stat-header">
                  <span className="vital-label">{item.label}</span>
                  <span className={`vital-value${item.online ? ' vital-value--online' : ''}`}>
                    {item.online ? <span className="pulse-dot" aria-hidden="true" /> : null}
                    {item.value}
                  </span>
                </div>
              </div>
            ))}
          </div>

          <div className="periodic-row">
            {periodicElements.map((el) => (
              <PeriodicCell key={el.symbol} {...el} />
            ))}
          </div>
        </div>
      </div>
    </section>
  );
}
