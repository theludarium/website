// Step 0 stub (lane I). The home demo's controller, the one lazy chunk: the player entry loads it by dynamic import
// on the first tap of "Try it", and nothing else does. Section 15 gives this file no interface, so `mountDemo` is
// step 0's guess for lanes E and I to code against; lane I owns its final shape.
// Spec: docs/drafts/PAGES.md sections 3.2, 8.2 and 14.

/** Draws the demo into `root` and answers a function that takes it down again. */
export function mountDemo(root: HTMLElement): () => void {
  throw new Error('not built yet');
}
