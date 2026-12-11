// The order and headings of a dropdown menu's links, for src/components/Header.astro.
// Kept apart from src/lib/site.ts so the tests can import it: Node cannot follow that
// file's extensionless imports.

/** What a menu link needs for ordering. NavLink in src/lib/site.ts fits. */
export interface MenuLink {
  /** A small heading drawn above the first link of each group. */
  group?: string;
  /** Drawn at the top of the menu, above every group heading. */
  pin?: boolean;
}

export interface MenuRow<T> {
  link: T;
  /** The group heading to draw above this link, when it starts a group. */
  heading?: string;
}

/**
 * A menu's links in the order they are drawn: pinned links first, with no heading, then
 * the rest in their own order, with a heading above the first link of each group.
 */
export function menuRows<T extends MenuLink>(links: readonly T[]): MenuRow<T>[] {
  const pinned = links.filter((link) => link.pin);
  const rest = links.filter((link) => !link.pin);
  return [
    ...pinned.map((link): MenuRow<T> => ({ link })),
    ...rest.map((link, i): MenuRow<T> =>
      link.group && link.group !== rest[i - 1]?.group ? { link, heading: link.group } : { link },
    ),
  ];
}
