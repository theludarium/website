// The Cube Night Profit Calculator, on /cube-as-a-service/ (the small one in the hero)
// and /cube-as-a-service/calculator/ (the full one). Load it from a page with:
//   <script> import '@/scripts/cube-night'; </script>
//
// The page is plain HTML drawn at the starting numbers. This script reads every slider
// (data-cn-in), then redraws the pods of seats (data-cn-scene) and every number that
// follows from them, anywhere on the page:
//   data-cn-value="entryFee"            the label beside a slider
//   data-cn-out="entryPerNight"         a result (see `outputs` below for the names)
//   data-cn-payback="strategy-session"  how long a product takes to pay back
//   data-cn-payback-price="1000"        the same, for any price (the pilot offer)
//   data-cn-none="None"                 what a payback says instead when entry fees leave nothing
//   data-cn-link                        a link that should carry the visitor's numbers
//   data-cn-reset                       a button that puts the starting numbers back
//   data-cn-copy                        a button that copies a link to these numbers
//   data-cn-copy-status                 where "Link copied" is said
//   data-cn-status                      a hidden line that says the result once the sliders rest
//   data-cn-address                     on the page that keeps the numbers in its own address
//
// The math is in src/lib/cube-night-calculator.ts; prices, limits and starting numbers
// are in src/lib/cube-as-a-service.ts. Nothing is stored and nothing is sent anywhere,
// apart from one Google Analytics event the first time each slider moves.
import { CUBE_CALC_DEFAULTS, CUBE_CALC_LIMITS, CUBE_PRODUCTS } from '@/lib/cube-as-a-service';
import {
  aboutDollars,
  addressQuery,
  clampInputs,
  cubeNightNumbers,
  dollars,
  hasCalculatorNumbers,
  inputLabel,
  inputsFromQuery,
  nightSummary,
  payback,
  queryFromInputs,
  seatAngle,
  spokenSummary,
  tableSummary,
  type CubeNightInputs,
} from '@/lib/cube-night-calculator';

const KEYS = Object.keys(CUBE_CALC_DEFAULTS) as (keyof CubeNightInputs)[];
const sliders = Array.from(document.querySelectorAll<HTMLInputElement>('[data-cn-in]'));

if (sliders.length > 0) {
  const all = <T extends Element = HTMLElement>(selector: string) => Array.from(document.querySelectorAll<T>(selector));
  const scenes = all('[data-cn-scene]');
  const values = all('[data-cn-value]');
  const outs = all('[data-cn-out]');
  const paybacks = all('[data-cn-payback], [data-cn-payback-price]');
  const links = all<HTMLAnchorElement>('a[data-cn-link]');
  const resets = all<HTMLButtonElement>('[data-cn-reset]');
  const copies = all<HTMLButtonElement>('[data-cn-copy]');
  const copyStatus = document.querySelector<HTMLElement>('[data-cn-copy-status]');
  const status = document.querySelector<HTMLElement>('[data-cn-status]');
  /** A page that keeps its numbers in its own address (the full calculator). */
  const keepsAddress = document.querySelector('[data-cn-address]') !== null;

  // One Google Analytics event for the first time each slider is set. gtag only exists on
  // the live site and follows the visitor's cookie choice. The number goes in `choice`,
  // never `value`: GA4 keeps that name for money amounts. Widget names are kebab-case
  // ("entry-fee"), like the other values in the shared Widget dimension.
  const widgetName = (key: string) => key.replace(/[A-Z]/g, (letter) => `-${letter.toLowerCase()}`);
  const sent = new Set<string>();
  const track = (widget: string, choice: string | number) => {
    if (sent.has(widget)) return;
    sent.add(widget);
    (window as unknown as { gtag?: (...args: unknown[]) => void }).gtag?.('event', 'cube_night_calc', {
      widget,
      choice: String(choice),
    });
  };

  const read = (): CubeNightInputs => {
    const raw: Partial<Record<keyof CubeNightInputs, unknown>> = {};
    for (const slider of sliders) raw[slider.dataset.cnIn as keyof CubeNightInputs] = slider.value;
    return clampInputs(raw, CUBE_CALC_LIMITS, CUBE_CALC_DEFAULTS);
  };

  const write = (inputs: CubeNightInputs) => {
    for (const slider of sliders) slider.value = String(inputs[slider.dataset.cnIn as keyof CubeNightInputs]);
  };

  const setText = (el: HTMLElement, text: string, bump = true) => {
    if (el.textContent === text) return;
    el.textContent = text;
    if (!bump) return;
    el.classList.remove('cn-bump');
    void el.offsetWidth; // restart the fade
    el.classList.add('cn-bump');
  };

  // The address changes a moment after the sliders rest: Safari refuses more than
  // 100 address changes in 30 seconds, and a dragged slider would pass that. Only the six
  // numbers change; anything else in the address (an email's tracking tags) stays.
  let addressTimer = 0;
  const saveAddress = (inputs: CubeNightInputs) => {
    window.clearTimeout(addressTimer);
    addressTimer = window.setTimeout(() => {
      try {
        history.replaceState(null, '', location.pathname + addressQuery(location.search, inputs, CUBE_CALC_DEFAULTS) + location.hash);
      } catch {
        // The numbers still work; only the bookmark is stale.
      }
    }, 400);
  };

  // Screen readers hear one sentence when the sliders rest. The numbers on the page are not
  // live regions: a dragged slider would read every step, three times over.
  let statusTimer = 0;
  const say = (text: string) => {
    if (!status) return;
    window.clearTimeout(statusTimer);
    statusTimer = window.setTimeout(() => {
      status.textContent = text;
    }, 700);
  };

  let drawn = false;
  let spoken = '';
  /** The numbers last drawn, as a query, so a second draw can tell whether anything changed. */
  let lastQuery = '';
  const render = () => {
    const inputs = read();
    const numbers = cubeNightNumbers(inputs);

    const outputs: Record<string, string> = {
      playersPerPod: String(inputs.playersPerPod),
      playersPerNight: String(numbers.playersPerNight),
      tableSummary: tableSummary(inputs),
      nightSummary: nightSummary(inputs),
      entryPerNight: dollars(numbers.entryPerNight),
      prizesPerNight: dollars(numbers.prizesPerNight),
      keptPerNight: dollars(numbers.keptPerNight),
      entryPerWeek: dollars(numbers.entryPerWeek),
      keptPerWeek: dollars(numbers.keptPerWeek),
      entryPerMonth: dollars(numbers.entryPerMonth),
      entryPerMonthAbout: aboutDollars(numbers.entryPerMonth),
      prizesPerMonth: dollars(numbers.prizesPerMonth),
      keptPerMonth: dollars(numbers.keptPerMonth),
      keptPerMonthAbout: aboutDollars(numbers.keptPerMonth),
      addOnSalesPerMonth: dollars(numbers.addOnSalesPerMonth),
    };
    for (const key of KEYS) outputs[`in:${key}`] = inputLabel(key, inputs[key]);

    for (const slider of sliders) {
      const key = slider.dataset.cnIn as keyof CubeNightInputs;
      slider.setAttribute('aria-valuetext', inputLabel(key, inputs[key]));
    }
    for (const el of values) setText(el, inputLabel(el.dataset.cnValue as keyof CubeNightInputs, inputs[el.dataset.cnValue as keyof CubeNightInputs]), false);
    for (const el of outs) {
      const text = outputs[el.dataset.cnOut ?? ''];
      if (text !== undefined) setText(el, text, drawn);
    }
    for (const el of paybacks) {
      const price = el.dataset.cnPaybackPrice
        ? Number(el.dataset.cnPaybackPrice)
        : (CUBE_PRODUCTS.find((product) => product.id === el.dataset.cnPayback)?.price ?? NaN);
      if (!Number.isFinite(price)) continue;
      const { weeks, label } = payback(price, numbers.keptPerWeek);
      setText(el, weeks === null ? (el.dataset.cnNone ?? label) : label, drawn);
    }

    for (const scene of scenes) {
      scene.dataset.pods = String(inputs.podsPerNight);
      scene.querySelectorAll<HTMLElement>('[data-cn-pod]').forEach((pod, podIndex) => {
        pod.hidden = podIndex >= inputs.podsPerNight;
        pod.querySelectorAll<HTMLElement>('[data-cn-seat]').forEach((seat, seatIndex) => {
          seat.toggleAttribute('data-off', seatIndex >= inputs.playersPerPod);
          seat.style.setProperty('--a', `${seatAngle(seatIndex, inputs.playersPerPod)}deg`);
        });
      });
    }

    // Links to the calculator (and its printable sheet) carry the visitor's numbers along.
    const query = queryFromInputs(inputs, CUBE_CALC_DEFAULTS);
    for (const link of links) {
      const url = new URL(link.getAttribute('href') ?? '', location.href);
      url.search = query;
      link.href = url.pathname + url.search + url.hash;
    }
    for (const button of resets) button.hidden = query === '';
    if (keepsAddress && drawn) saveAddress(inputs);
    lastQuery = query;
    if (copyStatus && drawn) copyStatus.textContent = '';
    // Said only when the result changes, so a page load or a second draw stays quiet.
    const summary = spokenSummary(inputs);
    if (drawn && summary !== spoken) say(summary);
    spoken = summary;
    drawn = true;
  };

  // A link with numbers in it (from the hero, an email, or a store's own bookmark) sets the
  // sliders. Tracking tags alone do not: they would put the starting numbers over the ones
  // a browser restores on reload.
  if (keepsAddress && hasCalculatorNumbers(location.search)) {
    write(inputsFromQuery(location.search, CUBE_CALC_LIMITS, CUBE_CALC_DEFAULTS));
  }

  for (const slider of sliders) {
    slider.addEventListener('input', render);
    // Counted when the slider is let go, so the event carries the number the visitor chose.
    slider.addEventListener('change', () => track(widgetName(slider.dataset.cnIn ?? 'slider'), slider.value));
  }
  for (const button of resets) {
    button.addEventListener('click', () => {
      write({ ...CUBE_CALC_DEFAULTS });
      render();
      sliders[0]?.focus();
    });
  }

  for (const button of copies) {
    button.addEventListener('click', async () => {
      const link = new URL(location.pathname + queryFromInputs(read(), CUBE_CALC_DEFAULTS), location.origin).href;
      let said = 'Link copied. Paste it anywhere to share these numbers.';
      try {
        await navigator.clipboard.writeText(link);
      } catch {
        said = `Copy this link to share these numbers: ${link}`;
      }
      if (copyStatus) copyStatus.textContent = said;
      track('copy-link', 'copied');
    });
  }

  // A browser may restore the sliders after a reload; start from what they show.
  render();
  // Some browsers restore form values only after this runs, and pageshow also fires on a
  // plain first load. Redraw only if the sliders changed, so a load the visitor has not
  // touched leaves the address, and anything in it, alone.
  window.addEventListener('pageshow', () => {
    if (queryFromInputs(read(), CUBE_CALC_DEFAULTS) !== lastQuery) render();
  });
}
