/**
 * One turn, filmed: the map, placing armies, a move, the secret pledge, locking in and the
 * paper. For the player who would rather watch than read.
 *
 * The film is made by `pnpm howto` (scripts/howto.mjs), which plays a real local game and
 * records it, so it is made again whenever the board changes. Nothing loads until it is
 * played: the still is all a lobby costs.
 */
export function HowToVideo() {
  return (
    <video
      className="how-video"
      controls
      playsInline
      preload="none"
      poster="/how-to-play.jpg"
      aria-label="How to play: one turn, start to finish"
    >
      <source src="/how-to-play.mp4" type="video/mp4" />
    </video>
  );
}

/** The same film, folded away beside the board's other explanations. */
export function HowToVideoPanel() {
  return (
    <details className="panel how-to-win">
      <summary>Watch a turn being played — 80 seconds</summary>
      <HowToVideo />
    </details>
  );
}
