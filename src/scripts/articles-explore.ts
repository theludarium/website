// The explorer and the index on /articles/. Markup: src/components/ArticlesExplorer.astro
// and src/pages/articles/index.astro. Dealing rules: src/lib/articles-deal.ts.
//
// The index rows are the article list: each row carries its category, reading time,
// and series, and this script reads them into decks. A pill or a tile picks a deck;
// the deck button deals the next three. The choice is kept in the address (#deal-...)
// so Back and shared links return to the same hand.
import { HAND_SIZE, deal, parseSeries, pathDeck, seriesDeck, shuffled, topicDeck, type DealItem } from '@/lib/articles-deal';
import type { ExplorePayload, ExploreTopic } from '@/lib/articles-explore';

type Selection =
  | { kind: 'path'; id: number }
  | { kind: 'topic'; id: string }
  | { kind: 'series'; id: string; topic: string }
  | { kind: 'new' }
  | { kind: 'random' };

interface View {
  eyebrow: string;
  title: string;
  line: string;
  deck: DealItem[];
  /** The corner number for the card at this place in the deck, if it has one. */
  number: (index: number) => number | undefined;
  all: { href: string; label: string };
  topic?: ExploreTopic;
}

const INDEX_STEP = 30;
const WORDS = ['none', 'one', 'two'];

function track(name: string, params: Record<string, unknown>): void {
  const gtag = (window as { gtag?: (...args: unknown[]) => void }).gtag;
  if (typeof gtag === 'function') gtag('event', name, params);
}

function readItems(): DealItem[] {
  return [...document.querySelectorAll<HTMLElement>('[data-index] > li')].flatMap((row) => {
    const link = row.querySelector('a');
    const slug = link?.getAttribute('href')?.split('/').filter(Boolean).pop();
    if (!link || !slug) return [];
    return [{ slug, title: link.textContent?.trim() ?? '', cat: Number(row.dataset.c ?? 0), min: Number(row.dataset.m ?? 1), series: parseSeries(row.dataset.s) }];
  });
}

function initExplorer(root: HTMLElement, items: DealItem[]): void {
  const json = root.querySelector('[data-explore-json]')?.textContent;
  const cardTemplate = root.querySelector<HTMLTemplateElement>('[data-card-template]');
  const chipTemplate = root.querySelector<HTMLTemplateElement>('[data-chip-template]');
  const feltEl = root.querySelector<HTMLElement>('[data-felt]');
  const handEl = root.querySelector<HTMLElement>('[data-hand]');
  const moreEl = root.querySelector<HTMLButtonElement>('[data-more]');
  const blankCard = cardTemplate?.content.firstElementChild;
  const blankChip = chipTemplate?.content.firstElementChild;
  if (!json || !blankCard || !blankChip || !feltEl || !handEl || !moreEl || items.length === 0) return;
  // Named again so the functions below know these are all present.
  const felt: HTMLElement = feltEl;
  const hand: HTMLElement = handEl;
  const more: HTMLButtonElement = moreEl;
  const newCard = () => blankCard.cloneNode(true) as HTMLElement;
  const newChip = () => blankChip.cloneNode(true) as HTMLElement;

  const { cats, topics, paths } = JSON.parse(json) as ExplorePayload;
  const part = (name: string) => root.querySelector<HTMLElement>(`[data-${name}]`);
  const eyebrow = part('eyebrow');
  const title = part('title');
  const line = part('line');
  const chips = part('chips');
  const chipList = part('chip-list');
  const moreLabel = part('more-label');
  const moreLeft = part('more-left');
  const all = root.querySelector<HTMLAnchorElement>('[data-all]');
  const status = part('status');

  let selection: Selection = { kind: 'path', id: 0 };
  let view: View;
  let cursor = 0;
  let hands = 1;

  const topicBySlug = (slug: string) => topics.find((t) => t.slug === slug);

  function viewFor(sel: Selection): View | undefined {
    if (sel.kind === 'path') {
      const path = paths[sel.id];
      if (!path) return undefined;
      const picks = path.pool ? (topics.find((t) => t.cat === path.pool!.cat)?.picks ?? []) : [];
      return {
        eyebrow: 'Start here',
        title: path.title,
        line: path.line,
        deck: pathDeck(items, path.slugs, path.pool, picks),
        number: (i) => (i < path.slugs.length ? i + 1 : undefined),
        all: path.more,
      };
    }
    if (sel.kind === 'topic') {
      const topic = topicBySlug(sel.id);
      if (!topic) return undefined;
      return {
        eyebrow: 'Topic',
        title: topic.name,
        line: topic.description,
        deck: topicDeck(items, topic.cat, topic.picks),
        number: () => undefined,
        all: { href: `/articles/category/${topic.slug}/`, label: `All ${topic.count} articles and series` },
        topic,
      };
    }
    if (sel.kind === 'series') {
      const topic = topicBySlug(sel.topic);
      const series = topic?.series.find((s) => s.slug === sel.id);
      if (!topic || !series) return undefined;
      return {
        eyebrow: `${topic.name} series`,
        title: series.name,
        line: series.blurb,
        // A series with a set order is numbered. Any other leads with the topic's first reads that are in it.
        deck: seriesDeck(items, series.slug, series.ordered ? [] : topic.picks),
        number: (i) => (series.ordered ? i + 1 : undefined),
        all: { href: `/articles/category/${topic.slug}/#series-${series.slug}`, label: series.ordered ? 'The whole series, in order' : 'The whole series' },
        topic,
      };
    }
    if (sel.kind === 'new') {
      return {
        eyebrow: 'Newest first',
        title: 'Just published',
        line: 'The newest articles, three at a time.',
        deck: items,
        number: () => undefined,
        all: { href: '#every', label: 'Every article' },
      };
    }
    return {
      eyebrow: 'Dealer’s choice',
      title: 'Surprise me',
      line: `Three at random from all ${items.length} articles.`,
      deck: shuffled(items),
      number: () => undefined,
      all: { href: '#every', label: 'Every article' },
    };
  }

  const token = (sel: Selection) =>
    sel.kind === 'path' ? `path-${sel.id}` : sel.kind === 'topic' ? `topic-${sel.id}` : sel.kind === 'series' ? `series-${sel.topic}--${sel.id}` : sel.kind;

  function fromHash(hash: string): Selection | undefined {
    const match = hash.match(/^#deal-(path|topic|series|new|random)(?:-(.+))?$/);
    if (!match) return undefined;
    const [, kind, rest = ''] = match;
    if (kind === 'path') return { kind, id: Number(rest) };
    if (kind === 'topic') return { kind, id: rest };
    if (kind === 'series') {
      const [topic, id] = rest.split('--');
      return topic && id ? { kind, id, topic } : undefined;
    }
    return kind === 'new' || kind === 'random' ? { kind } : undefined;
  }

  function renderPressed(): void {
    const pressedTopic = selection.kind === 'topic' ? selection.id : selection.kind === 'series' ? selection.topic : undefined;
    for (const button of root.querySelectorAll<HTMLElement>('[data-deal]')) {
      const kind = button.dataset.deal;
      const pressed =
        (kind === 'topic' && button.dataset.id === pressedTopic) ||
        (kind === 'path' && selection.kind === 'path' && Number(button.dataset.id) === selection.id) ||
        ((kind === 'new' || kind === 'random') && selection.kind === kind);
      button.setAttribute('aria-pressed', String(pressed));
    }
  }

  function renderChips(): void {
    if (!chips || !chipList) return;
    const topic = view.topic;
    chipList.replaceChildren();
    chips.hidden = !topic || topic.series.length === 0;
    if (!topic || topic.series.length === 0) return;
    const add = (label: string, series: string) => {
      const chip = newChip();
      chip.textContent = label;
      chip.dataset.series = series;
      chip.setAttribute('aria-pressed', String(selection.kind === 'series' ? selection.id === series : series === ''));
      chipList.append(chip);
    };
    add('Everything', '');
    for (const series of topic.series) add(series.name, series.slug);
  }

  function renderHand(animate: boolean): void {
    const dealt = deal(view.deck, cursor);
    const start = dealt.cursor - dealt.hand.length;
    cursor = dealt.cursor;

    const cards = dealt.hand.map((item, i) => {
      const slot = newCard();
      const link = slot.querySelector('a')!;
      const cat = cats[item.cat];
      link.href = `/articles/${item.slug}/`;
      link.dataset.slug = item.slug;
      if (cat) link.style.setProperty('--tint', cat.tint);
      const set = (name: string, text: string) => {
        const el = slot.querySelector(`[data-${name}]`);
        if (el) el.textContent = text;
      };
      set('cat', cat?.name ?? '');
      set('title', item.title);
      set('min', `${item.min} min read`);
      const number = view.number(start + i);
      const badge = slot.querySelector<HTMLElement>('.xcard__num');
      if (badge) badge.hidden = number === undefined;
      if (number !== undefined) set('num', String(number));
      return slot;
    });
    hand.classList.toggle('is-dealt', animate);
    hand.replaceChildren(...cards);

    // The deck button says what the next press does.
    const left = dealt.left;
    more.hidden = view.deck.length <= HAND_SIZE;
    if (moreLabel && moreLeft) {
      if (left === 0) {
        moreLabel.textContent = 'Deal from the top';
        moreLeft.textContent = 'That was the whole deck';
      } else {
        moreLabel.textContent = left >= HAND_SIZE ? 'Deal three more' : `Deal the last ${WORDS[left]}`;
        moreLeft.textContent = `${left} left in this deck`;
      }
    }
    if (status) status.textContent = `Dealt: ${dealt.hand.map((item) => item.title).join('; ')}.`;
  }

  function render(animate: boolean): void {
    if (eyebrow) eyebrow.textContent = view.eyebrow;
    if (title) title.textContent = view.title;
    if (line) line.textContent = view.line;
    if (all) {
      all.href = view.all.href;
      all.textContent = view.all.label;
    }
    renderPressed();
    renderChips();
    renderHand(animate);
  }

  function select(sel: Selection, byVisitor: boolean): boolean {
    const next = viewFor(sel);
    if (!next || next.deck.length === 0) return false;
    selection = sel;
    view = next;
    cursor = 0;
    hands = 1;
    render(byVisitor);
    if (byVisitor) {
      history.replaceState(null, '', `#deal-${token(sel)}`);
      const calm = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
      felt.scrollIntoView({ block: 'nearest', behavior: calm ? 'auto' : 'smooth' });
      track('articles_explore', { explore_kind: sel.kind, explore_id: token(sel) });
    }
    return true;
  }

  root.addEventListener('click', (event) => {
    const target = event.target as HTMLElement;
    const picker = target.closest<HTMLElement>('[data-deal]');
    if (picker) {
      const kind = picker.dataset.deal;
      const id = picker.dataset.id ?? '';
      if (kind === 'path') select({ kind, id: Number(id) }, true);
      else if (kind === 'topic') select({ kind, id }, true);
      else if (kind === 'new' || kind === 'random') select({ kind }, true);
      return;
    }
    const chip = target.closest<HTMLElement>('[data-series]');
    if (chip && view.topic) {
      const series = chip.dataset.series;
      select(series ? { kind: 'series', id: series, topic: view.topic.slug } : { kind: 'topic', id: view.topic.slug }, true);
      // The chips were redrawn, so put focus back on the one that was pressed.
      root.querySelector<HTMLElement>(`[data-series="${series}"]`)?.focus();
      return;
    }
    if (target.closest('[data-more]')) {
      hands += 1;
      renderHand(true);
      track('articles_deal_more', { explore_kind: selection.kind, explore_id: token(selection), hand: hands });
      return;
    }
    const card = target.closest<HTMLAnchorElement>('[data-hand] a');
    if (card) track('articles_explore_open', { explore_kind: selection.kind, explore_id: token(selection), article: card.dataset.slug ?? card.pathname });
  });

  // Start from the address if it names a hand; otherwise the page's first hand is already dealt.
  const linked = fromHash(location.hash);
  if (!linked || !select(linked, false)) {
    view = viewFor(selection)!;
    cursor = Math.min(HAND_SIZE, view.deck.length);
  }
  // A link to another hand on this same page (or an edited address) deals it too.
  window.addEventListener('hashchange', () => {
    const next = fromHash(location.hash);
    if (next && token(next) !== token(selection)) select(next, false);
  });
}

// The index shows a first screen of rows; the button opens the next thirty.
function initIndex(list: HTMLElement): void {
  const button = document.querySelector<HTMLButtonElement>('[data-index-more]');
  const count = document.querySelector<HTMLElement>('[data-index-count]');
  if (!button) return;
  const total = list.children.length;
  button.addEventListener('click', () => {
    const next = [...list.querySelectorAll<HTMLElement>(':scope > li[hidden]')].slice(0, INDEX_STEP);
    for (const row of next) row.hidden = false;
    const shown = total - list.querySelectorAll(':scope > li[hidden]').length;
    if (count) count.textContent = `Showing ${shown} of ${total}`;
    if (shown >= total) button.hidden = true;
    next[0]?.querySelector('a')?.focus();
    track('articles_index_more', { shown });
  });
}

const root = document.querySelector<HTMLElement>('[data-explore]');
const list = document.querySelector<HTMLElement>('[data-index]');
if (root) initExplorer(root, readItems());
if (list) initIndex(list);
