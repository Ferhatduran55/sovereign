/** Bounded FIFO for host-authorized guest commands awaiting the next simulation-loop boundary. */
import type { GuestGameplayCommand } from '../../shared/types/session';

export const MAX_PENDING_GUEST_COMMANDS = 64;

export interface PendingGuestCommand {
  peerId: string;
  realmId: number;
  sequence: number;
  command: GuestGameplayCommand;
}

export class GuestCommandQueue {
  private readonly pending: PendingGuestCommand[] = [];

  get size(): number {
    return this.pending.length;
  }

  enqueue(command: PendingGuestCommand): boolean {
    if (this.pending.length >= MAX_PENDING_GUEST_COMMANDS) return false;
    this.pending.push(command);
    return true;
  }

  drain(): PendingGuestCommand[] {
    return this.pending.splice(0);
  }

  removePeer(peerId: string): void {
    for (let index = this.pending.length - 1; index >= 0; index--) {
      if (this.pending[index]?.peerId === peerId) this.pending.splice(index, 1);
    }
  }

  clear(): void {
    this.pending.length = 0;
  }
}
