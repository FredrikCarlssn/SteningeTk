/** Prislogik. Ren funktion utan databas, så att den kan testas och delas av API och bokning. */

export interface SlotRef {
  court: number; // 1-baserat
  date: string; // YYYY-MM-DD
  hour: number; // starttimme
}

export interface PricedSlot extends SlotRef {
  price: number; // öre
  free: boolean;
}

export interface Quote {
  slots: PricedSlot[];
  hours: number;
  freeUsed: number;
  youth: boolean;
  fullPrice: number; // öre per timme utan rabatt
  slotPrice: number; // öre per timme efter ev. ungdomsrabatt
  subtotal: number; // öre för alla timmar innan fria timmar dras
  freeValue: number; // öre som de fria timmarna motsvarar
  total: number; // öre att betala
}

export interface QuoteInput {
  slots: SlotRef[];
  youth: boolean;
  useFreeHours: boolean;
  /** Kvarvarande fria timmar per medlemsår (bokningsdatumets år). */
  freeLeftByYear: Record<number, number>;
  hourPriceKr: number;
  youthDiscountPct: number;
}

export function slotKey(s: SlotRef): string {
  return `${s.date}|${s.court}|${s.hour}`;
}

export function compareSlots(a: SlotRef, b: SlotRef): number {
  return a.date.localeCompare(b.date) || a.hour - b.hour || a.court - b.court;
}

export function youthPrice(hourPriceKr: number, pct: number): number {
  // Avrundat till hela kronor.
  return Math.round((hourPriceKr * (100 - pct)) / 100) * 100;
}

export function quote(input: QuoteInput): Quote {
  const fullPrice = input.hourPriceKr * 100;
  const slotPrice = input.youth ? youthPrice(input.hourPriceKr, input.youthDiscountPct) : fullPrice;
  const left: Record<number, number> = { ...input.freeLeftByYear };
  const sorted = [...input.slots].sort(compareSlots);
  let freeUsed = 0;
  const slots: PricedSlot[] = sorted.map((s) => {
    const year = Number(s.date.slice(0, 4));
    if (input.useFreeHours && (left[year] ?? 0) > 0) {
      left[year] -= 1;
      freeUsed += 1;
      return { ...s, price: 0, free: true };
    }
    return { ...s, price: slotPrice, free: false };
  });
  const subtotal = slotPrice * slots.length;
  const total = slots.reduce((sum, s) => sum + s.price, 0);
  return {
    slots,
    hours: slots.length,
    freeUsed,
    youth: input.youth,
    fullPrice,
    slotPrice,
    subtotal,
    freeValue: subtotal - total,
    total,
  };
}
