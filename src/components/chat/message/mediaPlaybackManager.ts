const players = new Map<string, HTMLMediaElement>();
let activePlayerId: string | null = null;

export function registerMediaPlayer(
  id: string,
  player: HTMLMediaElement | null,
) {
  if (player) {
    players.set(id, player);
    return;
  }

  players.delete(id);
  if (activePlayerId === id) activePlayerId = null;
}

export function claimMediaPlayback(id: string, player: HTMLMediaElement) {
  for (const [playerId, registeredPlayer] of players) {
    if (playerId !== id && !registeredPlayer.paused) registeredPlayer.pause();
  }

  // Also pause a player if its ref has not registered yet.
  if (activePlayerId && activePlayerId !== id) {
    players.get(activePlayerId)?.pause();
  }

  players.set(id, player);
  activePlayerId = id;
}

export function releaseMediaPlayback(id: string, player: HTMLMediaElement) {
  if (activePlayerId === id && player.paused) activePlayerId = null;
}
