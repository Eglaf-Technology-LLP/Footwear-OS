import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { ArrowLeft, Footprints, MessageCircle, Minus, PackageSearch, Plus, ShoppingBag, Trash2 } from 'lucide-react';
import { waLink } from '../../components/kit';
import { ShoeArt } from '../../components/ShoeArt';
import { Button } from '../../components/ui';
import { MAX_PAIRS_PER_SIZE, checkCart, orderTotal, publicCatalog, trackOrder, type PublicDesign, type PublicSize, type TrackedOrder } from '../../data/online';
import { cancelOwnOrder, placeOrder, useOnline, useWebCart } from '../../data/onlineStore';
import { useData } from '../../data/store';
import { formatINR } from '../../domain/money';
import { compareSizes } from '../../domain/sizes';
import { useRouteParam } from '../../lib/router';
import { formatDateTime, isValidMobile } from '../../lib/util';
import { CATEGORIES } from '../counter/ProductGrid';
import { Field, inputClass } from '../stockin/Field';
import { Source, useOpen, useSource, type CatalogSource } from './catalogSource';

/** Time that moves, so a hold that runs out frees its pairs on an open page. */
export function useNow(): number {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const t = window.setInterval(() => setNow(Date.now()), 30_000);
    return () => window.clearInterval(t);
  }, []);
  return now;
}

function Picture({ design, className }: { design: PublicDesign; className: string }) {
  const photo = design.photos[0];
  return photo ? (
    <img src={photo} alt={design.name} className={`${className} object-cover`} />
  ) : (
    <ShoeArt style={design.style} color={design.colourHex} accent={design.accentHex} className={className} />
  );
}

function priceText(sizes: readonly PublicSize[]): string {
  const on = sizes.filter((s) => s.stores.length > 0);
  const prices = (on.length > 0 ? on : sizes).map((s) => s.price);
  const min = Math.min(...prices);
  return `${min < Math.max(...prices) ? 'From ' : ''}${formatINR(min, true)}`;
}

/** The catalog of the demo shop, which lives in this browser. The live one is src/live/PublicShop.tsx. */
export function CatalogPage() {
  const data = useData();
  const { published, orders, config } = useOnline();
  const bag = useWebCart();
  const now = useNow();
  const designs = useMemo(() => publicCatalog(data, published, orders, now), [data, published, orders, now]);
  const total = useMemo(() => orderTotal(data, checkCart(data, published, orders, bag.cart, Date.now()).lines), [data, published, orders, bag.cart]);
  const { settings } = data;
  const source: CatalogSource = {
    shop: null, name: settings.businessName, phone: settings.phone, footer: `${settings.storeName}, ${settings.address} · ${settings.phone}`,
    config, designs, bag, total, version: useMemo(() => ({ orders, now }), [orders, now]),
    setBag: (patch) => useWebCart.setState(patch),
    order: async (input) => {
      const r = placeOrder(input);
      return 'order' in r ? { no: r.order.no } : r;
    },
    track: async (no, mobile) => trackOrder(useData.getState(), useOnline.getState().orders, no, mobile, Date.now()),
    cancel: async (no, mobile) => cancelOwnOrder(no, mobile),
  };
  return <CatalogView source={source} />;
}

/** What a customer sees. No PIN. */
export function CatalogView({ source }: { source: CatalogSource }) {
  return <Source value={source}><Frame /></Source>;
}

function Frame() {
  const { name, phone, footer, config, designs: catalog, bag: { cart } } = useSource();
  const open = useOpen();
  const item = useRouteParam('item');
  const view = useRouteParam('view');
  const pairs = cart.reduce((a, c) => a + c.qty, 0);
  const shown = catalog.find((d) => d.id === item);

  return (
    <div className="h-full overflow-y-auto bg-stone-50">
      <header className="sticky top-0 z-10 border-b border-stone-200 bg-white/95">
        <div className="mx-auto flex max-w-5xl items-center justify-between gap-2 px-4 py-3">
          <button type="button" className="flex min-w-0 items-center gap-2 text-left" onClick={() => open()}>
            <span className="rounded-lg bg-rose-900 p-1.5 text-white"><Footprints size={18} /></span>
            <span className="truncate font-semibold">{name}</span>
          </button>
          <div className="flex shrink-0 gap-1">
            <Button tone="ghost" onClick={() => open('view=track')}>
              <PackageSearch size={17} /> My order
            </Button>
            <Button tone="ghost" aria-label={`Bag, ${pairs} pairs`} onClick={() => open('view=bag')}>
              <ShoppingBag size={17} /> <span className="num">{pairs}</span>
            </Button>
          </div>
        </div>
      </header>
      <main className="mx-auto max-w-5xl p-4 pb-24">
        {!config.takingOrders ? <p className="mb-4 rounded-xl bg-amber-50 p-3 text-sm text-amber-900">Online orders are closed right now. You can look around, or call us on {phone}.</p> : null}
        {view === 'track' ? <Track /> : view === 'bag' ? <Bag /> : shown ? <Item key={shown.id} design={shown} /> : <Shelf catalog={catalog} />}
        <footer className="mt-10 text-center text-xs text-stone-500">
          {footer}
        </footer>
      </main>
      {pairs > 0 && !view ? (
        <div className="fixed inset-x-0 bottom-0 z-10 border-t border-stone-200 bg-white p-3">
          <button type="button" onClick={() => open('view=bag')} className="mx-auto flex w-full max-w-md items-center justify-center gap-2 rounded-xl bg-rose-900 py-3 font-medium text-white">
            <ShoppingBag size={18} /> See bag, {pairs} {pairs === 1 ? 'pair' : 'pairs'}
          </button>
        </div>
      ) : null}
    </div>
  );
}

function Chip({ on, onClick, children }: { on: boolean; onClick: () => void; children: ReactNode }) {
  return (
    <button type="button" aria-pressed={on} onClick={onClick} className={`shrink-0 rounded-full px-3.5 py-1.5 text-sm font-medium ${on ? 'bg-rose-900 text-white' : 'bg-white text-stone-700 ring-1 ring-stone-200'}`}>
      {children}
    </button>
  );
}

function Shelf({ catalog }: { catalog: readonly PublicDesign[] }) {
  const open = useOpen();
  const [category, setCategory] = useState('all');
  const [size, setSize] = useState('');
  const cats = CATEGORIES.filter((c) => c.id === 'all' || catalog.some((d) => d.category === c.id));
  const inCategory = catalog.filter((d) => category === 'all' || d.category === category);
  const sizes = [...new Set(inCategory.flatMap((d) => d.sizes.map((s) => s.size)))].filter((s) => s !== 'Free').sort(compareSizes);
  const shown = inCategory.filter((d) => !size || d.sizes.some((s) => s.size === size && s.stores.length > 0));
  if (catalog.length === 0) return <p className="py-16 text-center text-stone-500">The shop has not put its designs here yet. Please call or visit.</p>;
  return (
    <>
      <div className="flex gap-2 overflow-x-auto pb-2">
        {cats.map((c) => (
          <Chip key={c.id} on={category === c.id} onClick={() => { setCategory(c.id); setSize(''); }}>{c.label}</Chip>
        ))}
      </div>
      <label className="my-2 flex items-center gap-2 text-sm text-stone-600">
        <span className="shrink-0">My size</span>
        <select className={`${inputClass} max-w-36`} value={size} onChange={(e) => setSize(e.target.value)}>
          <option value="">Any size</option>
          {sizes.map((s) => <option key={s} value={s}>{s}</option>)}
        </select>
      </label>
      {shown.length === 0 ? <p className="py-16 text-center text-stone-500">Nothing here in this size right now. Try another size or type.</p> : null}
      <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-4">
        {shown.map((d) => {
          const soldOut = d.sizes.every((s) => s.stores.length === 0);
          return (
            <button key={d.id} type="button" onClick={() => open(`item=${d.id}`)} className="overflow-hidden rounded-2xl bg-white text-left ring-1 ring-stone-200">
              <span className="block bg-stone-100"><Picture design={d} className={`aspect-[4/3] w-full ${soldOut ? 'opacity-40' : ''}`} /></span>
              <span className="block p-3">
                <span className="block text-sm font-medium">{d.name}</span>
                <span className="num mt-0.5 block font-semibold">{priceText(d.sizes)}</span>
                {soldOut ? <span className="text-xs text-stone-500">Sold out</span> : null}
              </span>
            </button>
          );
        })}
      </div>
    </>
  );
}

function Item({ design }: { design: PublicDesign }) {
  const { phone, bag: { cart }, setBag } = useSource();
  const open = useOpen();
  const [pick, setPick] = useState<string | null>(null);
  const [photo, setPhoto] = useState(0);
  const [added, setAdded] = useState(false);
  const chosen = design.sizes.find((s) => s.variantId === pick && s.stores.length > 0);
  const colours = [...new Set(design.sizes.map((s) => s.colour))];
  const big = design.photos[photo];

  const add = () => {
    if (!chosen) return;
    const old = cart.find((c) => c.variantId === chosen.variantId);
    const line = { variantId: chosen.variantId, qty: Math.min(MAX_PAIRS_PER_SIZE, (old?.qty ?? 0) + 1), seen: chosen.price };
    setBag({ cart: [...cart.filter((c) => c !== old), line] });
    setAdded(true);
  };

  return (
    <div className="space-y-4">
      <Button tone="ghost" onClick={() => open()}><ArrowLeft size={16} /> All designs</Button>
      <div className="grid gap-5 md:grid-cols-2">
        <div>
          <div className="overflow-hidden rounded-2xl bg-stone-100">
            {big ? <img src={big} alt={design.name} className="aspect-[4/3] w-full object-contain" /> : <Picture design={design} className="aspect-[4/3] w-full" />}
          </div>
          {design.photos.length > 1 ? (
            <div className="mt-2 flex gap-2">
              {design.photos.map((p, i) => (
                <button key={i} type="button" aria-label={`Photo ${i + 1}`} onClick={() => setPhoto(i)} className={`h-14 w-14 overflow-hidden rounded-lg ring-2 ${i === photo ? 'ring-rose-900' : 'ring-transparent'}`}>
                  <img src={p} alt="" className="h-full w-full object-cover" />
                </button>
              ))}
            </div>
          ) : null}
        </div>
        <div className="space-y-4">
          <div>
            <h1 className="text-xl font-semibold">{design.name}</h1>
            <p className="num mt-1 text-lg font-semibold">
              {chosen ? formatINR(chosen.price, true) : priceText(design.sizes)}
              {chosen && chosen.mrp > chosen.price ? <span className="ml-2 text-sm font-normal text-stone-500 line-through">MRP {formatINR(chosen.mrp, true)}</span> : null}
            </p>
            <p className="text-xs text-stone-500">All taxes included</p>
          </div>
          {colours.map((colour) => (
            <div key={colour} role="group" aria-label={colour || 'Sizes'}>
              <div className="mb-1.5 text-sm text-stone-600">{colour || 'Size'}</div>
              <div className="flex flex-wrap gap-2">
                {design.sizes.filter((s) => s.colour === colour).map((s) => (
                  <button
                    key={s.variantId}
                    type="button"
                    aria-label={`Size ${s.size}${s.stores.length === 0 ? ', sold out' : ''}`}
                    aria-pressed={s.variantId === pick}
                    disabled={s.stores.length === 0}
                    onClick={() => { setPick(s.variantId); setAdded(false); }}
                    className={`min-w-12 rounded-xl px-3 py-2.5 font-medium ring-1 disabled:text-stone-300 disabled:line-through ${s.variantId === pick ? 'bg-rose-900 text-white ring-rose-900' : 'bg-white ring-stone-300'}`}
                  >
                    {s.size}
                  </button>
                ))}
              </div>
            </div>
          ))}
          <p className="min-h-5 text-sm text-stone-600">{chosen ? `Available at ${chosen.stores.join(' and ')}` : 'Choose your size'}</p>
          <button type="button" disabled={!chosen} onClick={add} className="w-full rounded-xl bg-rose-900 py-3 font-medium text-white disabled:bg-stone-300">
            {added ? 'Added. Add one more' : 'Add to bag'}
          </button>
          {isValidMobile(phone) ? (
            <a className="flex items-center justify-center gap-2 text-sm font-medium text-emerald-700" target="_blank" rel="noreferrer" href={waLink(phone, `Namaste, I want to ask about ${design.name}${chosen ? `, size ${chosen.size}` : ''}.`)}>
              <MessageCircle size={16} /> Ask the shop on WhatsApp
            </a>
          ) : null}
        </div>
      </div>
    </div>
  );
}

function Bag() {
  const { config, designs, total, bag: { cart }, setBag, order: place } = useSource();
  const open = useOpen();
  const [busy, setBusy] = useState(false);
  const [name, setName] = useState('');
  const [mobile, setMobile] = useState('');
  const [method, setMethod] = useState<'store' | 'delivery'>('store');
  const [address, setAddress] = useState('');
  const [note, setNote] = useState('');
  const [consent, setConsent] = useState(false);
  const [messages, setMessages] = useState<string[]>([]);

  const setQty = (variantId: string, qty: number) =>
    setBag({ cart: qty < 1 ? cart.filter((c) => c.variantId !== variantId) : cart.map((c) => (c.variantId === variantId ? { ...c, qty: Math.min(MAX_PAIRS_PER_SIZE, qty) } : c)) });

  const order = async () => {
    if (busy) return;
    setBusy(true);
    try {
      const r = await place({ cart, name, mobile, method, address, note, consent });
      if ('no' in r) {
        setBag({ cart: [], last: { no: r.no, mobile } });
        open('view=track');
      } else {
        setBag({ cart: r.cart });
        setMessages([...r.problems, 'Please check your bag and order again.']);
      }
    } catch (e) {
      setMessages([e instanceof Error ? e.message : 'The order was not placed']);
    } finally {
      setBusy(false);
    }
  };

  const alert = messages.length > 0 ? (
    <div role="alert" className="rounded-xl bg-amber-50 p-3 text-sm text-amber-900 ring-1 ring-amber-200">
      {messages.map((m) => <p key={m}>{m}</p>)}
    </div>
  ) : null;

  if (cart.length === 0) {
    return (
      <div className="space-y-4 py-12 text-center">
        {alert}
        <p className="text-stone-600">Your bag is empty</p>
        <Button onClick={() => open()}>See the designs</Button>
      </div>
    );
  }
  return (
    <div className="mx-auto max-w-xl space-y-4">
      <h1 className="text-xl font-semibold">Your bag</h1>
      <ul className="divide-y divide-stone-100 rounded-2xl bg-white px-3 ring-1 ring-stone-200">
        {cart.map((c) => {
          const design = designs.find((d) => d.sizes.some((s) => s.variantId === c.variantId));
          const size = design?.sizes.find((s) => s.variantId === c.variantId);
          const label = design ? `${design.name}, size ${size?.size}` : 'No longer available';
          return (
            <li key={c.variantId} className="flex items-center gap-3 py-3">
              {design ? <Picture design={design} className="h-14 w-16 shrink-0 rounded-lg" /> : null}
              <div className="min-w-0 flex-1 text-sm">
                <div className="font-medium">{label}</div>
                <div className="num text-stone-600">{formatINR(c.seen, true)}</div>
              </div>
              <div className="flex items-center">
                <Button tone="ghost" aria-label={`One less of ${label}`} onClick={() => setQty(c.variantId, c.qty - 1)}>{c.qty === 1 ? <Trash2 size={15} /> : <Minus size={15} />}</Button>
                <span className="num w-4 text-center">{c.qty}</span>
                <Button tone="ghost" aria-label={`One more of ${label}`} disabled={c.qty >= MAX_PAIRS_PER_SIZE} onClick={() => setQty(c.variantId, c.qty + 1)}><Plus size={15} /></Button>
              </div>
            </li>
          );
        })}
      </ul>
      <p className="flex justify-between text-lg font-semibold"><span>To pay</span><span className="num">{formatINR(total, true)}</span></p>
      <div className="space-y-3 rounded-2xl bg-white p-4 ring-1 ring-stone-200">
        <Field label="Your name"><input className={inputClass} autoComplete="name" value={name} onChange={(e) => setName(e.target.value)} /></Field>
        <Field label="Mobile (we reply on WhatsApp)">
          <input className={`num ${inputClass}`} inputMode="numeric" autoComplete="tel-national" value={mobile} onChange={(e) => setMobile(e.target.value.replace(/\D/g, '').slice(0, 10))} />
        </Field>
        <fieldset className="space-y-2 text-sm">
          <legend className="mb-1 text-xs font-medium text-stone-600">How do you want it?</legend>
          <label className="flex items-center gap-2"><input type="radio" name="method" checked={method === 'store'} onChange={() => setMethod('store')} /> I will come to the store and pay there</label>
          {config.delivery ? (
            <label className="flex items-start gap-2">
              <input type="radio" name="method" className="mt-1" checked={method === 'delivery'} onChange={() => setMethod('delivery')} />
              <span>Bring it home, I pay on delivery<span className="block text-xs text-stone-500">{config.deliveryNote}</span></span>
            </label>
          ) : null}
        </fieldset>
        {method === 'delivery' ? <Field label="Address"><textarea className={inputClass} autoComplete="street-address" value={address} onChange={(e) => setAddress(e.target.value)} /></Field> : null}
        <Field label="Anything to tell us (optional)"><input className={inputClass} value={note} onChange={(e) => setNote(e.target.value)} /></Field>
        <label className="flex items-start gap-2 text-sm">
          <input type="checkbox" className="mt-1" checked={consent} onChange={(e) => setConsent(e.target.checked)} /> Send me new designs and offers on WhatsApp. I can stop any time.
        </label>
        <p className="text-xs text-stone-500">We keep your name, mobile and address for this order and your bill. Ask the shop to delete them any time.</p>
      </div>
      {alert}
      <button type="button" disabled={!config.takingOrders || busy} onClick={() => void order()} className="w-full rounded-xl bg-rose-900 py-3 font-medium text-white disabled:bg-stone-300">
        {busy ? 'Sending…' : 'Place order'}
      </button>
    </div>
  );
}

function Track() {
  const { bag: { last }, track, cancel, version } = useSource();
  const [no, setNo] = useState(last?.no ?? '');
  const [mobile, setMobile] = useState(last?.mobile ?? '');
  const [asked, setAsked] = useState(last);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [found, setFound] = useState<TrackedOrder | null>(null);
  const look = useRef(track);
  look.current = track;
  const [again, setAgain] = useState(0);
  useEffect(() => {
    if (!asked) return;
    let gone = false;
    look.current(asked.no, asked.mobile).then(
      (o) => {
        if (gone) return;
        setFound(o);
        setError(o ? '' : 'No order with this number and mobile');
      },
      (e: unknown) => {
        if (!gone) setError(e instanceof Error ? e.message : 'Not found');
      },
    );
    return () => void (gone = true);
  }, [asked, version, again]);
  const o = asked ? found : null;
  const words = !o ? '' : {
    new: 'We have your order. The shop will reply on WhatsApp soon.',
    accepted: o.method === 'store' ? 'Your pairs are kept aside for you at the store.' : 'Accepted. We are getting it ready to send.',
    expired: 'The time to keep your pairs aside is over. Please call the shop.',
    out: 'On the way to you.',
    billed: 'Done. Thank you!',
    rejected: 'Sorry, the shop could not take this order.',
    cancelled: 'You cancelled this order.',
  }[o.status];

  return (
    <div className="mx-auto max-w-md space-y-4">
      <h1 className="text-xl font-semibold">My order</h1>
      {asked && o ? (
        <section aria-label="Order status" className="space-y-3 rounded-2xl bg-white p-4 ring-1 ring-stone-200">
          <p className="text-sm text-stone-600">Order <b className="num text-base text-stone-900">{o.no}</b> · {formatDateTime(o.at)}</p>
          <p className="text-lg font-medium">{words}</p>
          {o.holdUntil && o.method === 'store' ? <p className="text-sm">Please come before {formatDateTime(o.holdUntil)}.</p> : null}
          {o.reason ? <p className="text-sm">Reason: {o.reason}</p> : null}
          <ul className="text-sm text-stone-700">{o.items.map((i) => <li key={i.label}>{i.qty} × {i.label}</li>)}</ul>
          <p className="num font-semibold">{formatINR(o.total, true)}{o.status === 'new' || o.status === 'accepted' || o.status === 'out' ? (o.method === 'store' ? ', pay at the store' : ', pay on delivery') : ''}</p>
          <p className="text-xs text-stone-500">Note the order number. You need it with your mobile to see this page again.</p>
          {o.status === 'new' || o.status === 'accepted' ? (
            <Button
              disabled={busy}
              onClick={() => {
                if (!window.confirm('Cancel this order?')) return;
                setBusy(true);
                cancel(o.no, asked.mobile)
                  .then(() => setAgain((n) => n + 1), (e: unknown) => setError(e instanceof Error ? e.message : 'Not cancelled'))
                  .finally(() => setBusy(false));
              }}
            >
              Cancel my order
            </Button>
          ) : null}
        </section>
      ) : null}
      <form
        className="space-y-3 rounded-2xl bg-white p-4 ring-1 ring-stone-200"
        onSubmit={(e) => {
          e.preventDefault();
          setFound(null);
          setAsked({ no: no.trim().toUpperCase(), mobile });
        }}
      >
        <Field label="Order number"><input className={`${inputClass} uppercase`} autoComplete="off" value={no} onChange={(e) => setNo(e.target.value)} /></Field>
        <Field label="Mobile used for the order"><input className={`num ${inputClass}`} inputMode="numeric" value={mobile} onChange={(e) => setMobile(e.target.value.replace(/\D/g, '').slice(0, 10))} /></Field>
        {error ? <p role="alert" className="text-sm text-rose-700">{error}</p> : null}
        <Button type="submit" className="w-full">Show my order</Button>
      </form>
    </div>
  );
}
