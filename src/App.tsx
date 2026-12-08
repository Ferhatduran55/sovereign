import { useEffect, useRef } from 'react';
import { startGame } from './game/Game';
import type { GameHandle } from './game/Game';

/**
 * Thin React host: owns the container element and the lifetime of the Sovereign game shell.
 *
 * Deliberately does *nothing* else. All gameplay, rendering and UI live outside React; this file
 * only mounts and disposes. Keep it this small — a React error boundary cannot rescue a failed
 * `startGame()`, because by then the shell has already written its own readable failure screen.
 */
export default function App() {
  const ref = useRef<HTMLDivElement>(null);
  const handle = useRef<GameHandle | null>(null);

  useEffect(() => {
    const el = ref.current;
    if (!el || handle.current) return;
    // StrictMode (dev) mounts, unmounts and remounts. Guard with a ref so a remount never builds a
    // second renderer/worker onto the same element: that leaked a whole scene graph before.
    handle.current = startGame(el);
    return () => {
      handle.current?.dispose();
      handle.current = null;
    };
  }, []);

  return <div ref={ref} className="app-host" />;
}
