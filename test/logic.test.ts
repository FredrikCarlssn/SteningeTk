import { describe, expect, it } from 'vitest';
import { guessMapping, mapRows, parseBirthYear, parseCsv, toCsv } from '../src/lib/csv';
import { quote } from '../src/lib/pricing';
import { bookingWindow, inSeason, localNow, membershipYear, minutesUntil } from '../src/lib/time';

const base = { youth: false, useFreeHours: true, freeLeftByYear: {}, hourPriceKr: 80, youthDiscountPct: 50 };
const slot = (court: number, hour: number, date = '2027-05-10') => ({ court, date, hour });

describe('prislogik', () => {
  it('80 kr per bana och timme', () => {
    const q = quote({ ...base, slots: [slot(1, 18), slot(2, 18), slot(1, 19)] });
    expect(q.total).toBe(24000);
    expect(q.hours).toBe(3);
  });

  it('ungdom ger 50 % rabatt', () => {
    const q = quote({ ...base, youth: true, slots: [slot(1, 18), slot(1, 19)] });
    expect(q.slotPrice).toBe(4000);
    expect(q.total).toBe(8000);
  });

  it('två banor i en timme drar två fria timmar', () => {
    const q = quote({ ...base, freeLeftByYear: { 2027: 8 }, slots: [slot(1, 18), slot(2, 18)] });
    expect(q.freeUsed).toBe(2);
    expect(q.total).toBe(0);
  });

  it('fria timmar räcker inte till allt – resten betalas', () => {
    const q = quote({ ...base, freeLeftByYear: { 2027: 1 }, slots: [slot(1, 18), slot(2, 18), slot(1, 19)] });
    expect(q.freeUsed).toBe(1);
    expect(q.total).toBe(16000);
    expect(q.slots.filter((s) => s.free)).toHaveLength(1);
  });

  it('medlem kan välja att spara sina fria timmar', () => {
    const q = quote({ ...base, useFreeHours: false, freeLeftByYear: { 2027: 8 }, slots: [slot(1, 18)] });
    expect(q.freeUsed).toBe(0);
    expect(q.total).toBe(8000);
  });

  it('fria timmar gäller bara bokningsdatumets år', () => {
    const q = quote({ ...base, freeLeftByYear: { 2026: 8 }, slots: [slot(1, 18, '2027-05-10')] });
    expect(q.freeUsed).toBe(0);
  });
});

describe('tid och säsong', () => {
  it('räknar svensk tid (sommar och vinter)', () => {
    expect(localNow(new Date('2027-07-01T10:30:00Z'))).toMatchObject({ date: '2027-07-01', hour: 12, minute: 30 });
    expect(localNow(new Date('2026-12-31T23:30:00Z'))).toMatchObject({ date: '2027-01-01', hour: 0 });
  });

  it('säsong och medlemsår', () => {
    expect(inSeason('2027-04-30', '04-30', '09-30')).toBe(true);
    expect(inSeason('2027-10-01', '04-30', '09-30')).toBe(false);
    expect(membershipYear(localNow(new Date('2026-12-16T12:00:00Z')), '09-30')).toBe(2027);
    expect(membershipYear(localNow(new Date('2026-06-16T12:00:00Z')), '09-30')).toBe(2026);
  });

  it('bokningsfönster stängt under vintern och öppet under säsongen', () => {
    const winter = bookingWindow(localNow(new Date('2026-12-16T12:00:00Z')), '04-30', '09-30', 30);
    expect(winter.first).toBeNull();
    expect(winter.opensOn).toBe('2027-03-31');
    const summer = bookingWindow(localNow(new Date('2027-09-20T12:00:00Z')), '04-30', '09-30', 30);
    expect(summer).toMatchObject({ first: '2027-09-20', last: '2027-09-30' });
  });

  it('minuter till en tidslucka', () => {
    const now = localNow(new Date('2027-06-01T08:15:00Z')); // 10:15 lokal tid
    expect(minutesUntil(now, '2027-06-02', 10)).toBe(24 * 60 - 15);
  });
});

describe('CSV-import', () => {
  it('läser Excel-export med semikolon och rubriker', () => {
    const rows = parseCsv('﻿Förnamn;Efternamn;E-postadress;Mobil;Födelsedatum\r\nAnna;Andersson;Anna@Exempel.se;070-1234567;19900512-1234\r\n');
    const { hasHeader, mapping } = guessMapping(rows);
    expect(hasHeader).toBe(true);
    expect(mapping).toEqual(['firstName', 'lastName', 'email', 'phone', 'birth']);
    const [r] = mapRows(rows, mapping, hasHeader);
    expect(r).toMatchObject({ name: 'Anna Andersson', email: 'anna@exempel.se', phone: '070-1234567', birthYear: 1990, problem: null });
  });

  it('klarar inklistrade rader utan rubrik (tabbar) och citattecken', () => {
    const rows = parseCsv('Bo Ek\tbo@ek.se\t0701112233\n"Lisa, Lind"\tlisa@lind.se\t');
    const { hasHeader, mapping } = guessMapping(rows);
    expect(hasHeader).toBe(false);
    expect(mapping.slice(0, 2)).toEqual(['name', 'email']);
    const mapped = mapRows(rows, mapping, hasHeader);
    expect(mapped[1]).toMatchObject({ name: 'Lisa, Lind', email: 'lisa@lind.se' });
  });

  it('flaggar dubbletter och saknad e-post', () => {
    const rows = parseCsv('Namn,E-post\nA,a@x.se\nB,\nC,A@x.se');
    const g = guessMapping(rows);
    const mapped = mapRows(rows, g.mapping, g.hasHeader);
    expect(mapped.map((m) => m.problem)).toEqual([null, 'Saknar e-post', 'Dubblett i filen']);
  });

  it('födelseår ur olika format, aldrig personnummer', () => {
    expect(parseBirthYear('2009-03-01', 2026)).toBe(2009);
    expect(parseBirthYear('090301-1234', 2026)).toBe(2009);
    expect(parseBirthYear('550301-1234', 2026)).toBe(1955);
    expect(parseBirthYear('1987', 2026)).toBe(1987);
    expect(parseBirthYear('okänt', 2026)).toBeNull();
  });

  it('export skyddar mot formler i Excel', () => {
    expect(toCsv([['=SUM(A1)', 'ok;semikolon']])).toBe("﻿'=SUM(A1);\"ok;semikolon\"\r\n");
  });
});
