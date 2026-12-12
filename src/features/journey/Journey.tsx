import { useEffect, useRef } from 'react';
import { STAGES, useApp, type JourneyStage } from '../../state/store';
import { PassportStage } from './PassportStage';
import { CompatibilityStage } from './Stages';
import { LoopStage } from '../circular/LoopStage';
import { OptimizationStage } from '../circular/OptimizationStage';
import { MatchStage } from '../match/MatchStage';
import './journey.css';

export function Journey({ onClose }: { onClose(): void }) {
  const { stage, setStage, passport } = useApp();
  const body = useRef<HTMLDivElement>(null);

  useEffect(() => {
    body.current?.scrollTo({ top: 0 });
  }, [stage]);

  const canEnter = (i: number) => i === 0 || passport !== null;

  return (
    <section className="sheet journey" aria-labelledby="journey-title">
      <div className="sheet__head journey__head">
        <div className="journey__top">
          <h2 id="journey-title" className="journey__title">
            Malzeme Analizi
          </h2>
          <button className="drawer__close" onClick={onClose} aria-label="Analizi kapat">
            ×
          </button>
        </div>
        <ol className="stepper">
          {STAGES.map((label, i) => (
            <li key={label}>
              <button
                className={`stepper__btn${i === stage ? ' is-current' : ''}${i < stage ? ' is-done' : ''}`}
                aria-current={i === stage ? 'step' : undefined}
                disabled={!canEnter(i)}
                onClick={() => setStage(i as JourneyStage)}
              >
                <span className="stepper__n mono">{String(i + 1).padStart(2, '0')}</span>
                <span className="stepper__label">{label}</span>
              </button>
            </li>
          ))}
        </ol>
      </div>
      <div className="sheet__body" ref={body}>
        {stage === 0 && <PassportStage />}
        {stage === 1 && passport && <CompatibilityStage passport={passport} />}
        {stage === 2 && passport && <MatchStage passport={passport} />}
        {stage === 3 && passport && <LoopStage passport={passport} />}
        {stage === 4 && passport && <OptimizationStage passport={passport} />}
      </div>
      {passport && (
        <div className="journey__foot">
          <button className="btn btn--ghost btn--small" disabled={stage === 0} onClick={() => setStage((stage - 1) as JourneyStage)}>
            ← Geri
          </button>
          {stage < 4 && (
            <button className="btn btn--primary btn--small" onClick={() => setStage((stage + 1) as JourneyStage)}>
              {STAGES[stage + 1]} →
            </button>
          )}
        </div>
      )}
    </section>
  );
}
