import React, { useState } from 'react';

interface CompareSliderProps {
  originalUrl: string;
  optimizedUrl: string;
  originalLabel: string;
  optimizedLabel: string;
}

export const CompareSlider: React.FC<CompareSliderProps> = ({
  originalUrl,
  optimizedUrl,
  originalLabel,
  optimizedLabel,
}) => {
  const [split, setSplit] = useState(50);

  return (
    <div className="compare-wrapper">
      <div className="compare-stage">
        <img src={optimizedUrl} alt="Optimized preview" className="compare-img" />
        <div
          className="compare-overlay"
          style={{ clipPath: `inset(0 ${100 - split}% 0 0)` }}
        >
          <img src={originalUrl} alt="Original preview" className="compare-img" />
        </div>
        <div className="compare-divider" style={{ left: `${split}%` }}>
          <span className="compare-handle">⇄</span>
        </div>
        <span className="badge badge-left">{originalLabel}</span>
        <span className="badge badge-right">{optimizedLabel}</span>
      </div>
      <input
        type="range"
        min={0}
        max={100}
        value={split}
        onChange={(e) => setSplit(Number(e.target.value))}
        aria-label="Before and after split position"
        className="compare-range"
      />
    </div>
  );
};
