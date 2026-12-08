import { useEffect, useRef } from 'react';
import { startGame } from './game/Game';

/** Thin React host: owns the container element and the lifetime of the Sovereign game shell. */
export default function App() {
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    const handle = startGame(el);
    return () => handle.dispose();
  }, []);
  return <div ref={ref} className="app-host" />;
}
