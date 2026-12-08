/**
 * Raised when the render layer cannot start because the platform has no usable WebGL.
 *
 * It is a *typed* error so the host never has to parse message strings to decide what to show:
 * `Game.startGame` catches it and renders the "this device cannot draw the map" screen (with the
 * hardware-acceleration hint) instead of leaving the player on a blank page.
 */
export class RenderInitError extends Error {
  readonly kind: 'webgl';
  readonly cause?: unknown;

  constructor(kind: 'webgl', cause?: unknown) {
    const detail = cause instanceof Error ? cause.message : cause ? String(cause) : 'no context';
    super(`render init failed (${kind}): ${detail}`);
    this.name = 'RenderInitError';
    this.kind = kind;
    this.cause = cause;
  }
}
