import React from 'react';
import {Composition, registerRoot} from 'remotion';
import {Ad, b, TOTAL_BEATS, FPS} from './Ad';
import {QaDemo} from './QaDemo';

const Root: React.FC = () => (
  <>
    <Composition id="AladinAd" component={Ad} durationInFrames={b(TOTAL_BEATS)} fps={FPS} width={1080} height={1920} />
    {/* layout-QA self-check, 4s, no client assets (see QaDemo.tsx) */}
    <Composition id="QaDemo" component={QaDemo} durationInFrames={120} fps={30} width={1080} height={1920} defaultProps={{bad: false}} />
  </>
);
registerRoot(Root);
