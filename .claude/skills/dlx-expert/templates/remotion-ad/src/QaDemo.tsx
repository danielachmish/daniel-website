// 4s self-check of the layout QA (no client assets needed):
//   PROPS='{"bad":true}' node render.mjs out/qa_bad.mp4 QaDemo   -> qa_video_layout.py FAILs 3 times
//   node render.mjs out/qa_good.mp4 QaDemo                      -> PASS
// bad = headline in the top unsafe band, a caption on top of the phone screen, and the tap ring over the button text.
import React from 'react';
import {AbsoluteFill, useCurrentFrame} from 'remotion';
import {Headline, Phone} from './Ad';
import {qa, QaProbe} from './qa';

export const QaDemo: React.FC<{bad?: boolean}> = ({bad = false}) => {
  const f = useCurrentFrame();
  const ring = 0.6 + 0.4 * Math.abs(Math.sin(f / 8));
  return (
    <AbsoluteFill style={{background: '#0d110e'}}>
      <Headline words={[{t: 'כותרת'}, {t: 'בדיקה.'}]} at={0} size={120} y={bad ? 100 : 300} />
      <div style={{position: 'absolute', left: 280, top: 560}}>
        <Phone w={520}>
          <AbsoluteFill style={{background: 'linear-gradient(180deg,#e9efe4,#cfd9c8)'}} />
          <div style={{position: 'absolute', left: 40, right: 40, top: 160, direction: 'rtl', fontFamily: 'HeeboLocal', fontSize: 40, fontWeight: 700, color: '#111'}}>
            האתר בתוך הטלפון
            <div style={{position: 'relative', marginTop: 40, height: 100, borderRadius: 999, background: '#84cc2d', display: 'flex',
              alignItems: 'center', justifyContent: 'center', fontSize: 44, fontWeight: 900}}>
              שליחת הזמנה
              <div {...qa('overlay', 'tap-ring')} style={{position: 'absolute', left: bad ? 150 : -20, top: 10, width: 80, height: 80,
                borderRadius: 999, border: '6px solid rgba(255,255,255,0.95)', transform: `scale(${ring})`}} />
            </div>
          </div>
        </Phone>
      </div>
      <div style={{position: 'absolute', left: 0, right: 0, top: bad ? 900 : 440, textAlign: 'center', direction: 'rtl',
        fontFamily: 'HeeboLocal', fontWeight: 900, fontSize: 70, color: '#f4f6f2', textShadow: '0 4px 20px rgba(0,0,0,0.8)'}}>כיתוב מתחת לכותרת</div>
      <QaProbe />
    </AbsoluteFill>
  );
};
