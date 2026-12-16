# SGTK bokningstjänst – förstudie (2026-12-16)

## 1. Nuläge sgtk.se

- **Sajt:** WordPress 7 med Astra-tema. Tre sidor: Hem, Boka, Bli medlem.
- **Bokning:** inbäddad lista från **CogWork / idrott.se** (`idrott.se/sgtk/shop/...`).
  Varje bana × variant är ett eget "event":
  - Bana 1, 60 min (80 kr) / Bana 1, 60 min ungdom
  - Bana 2, 60 min / Bana 2, 60 min ungdom
  - Båda banorna 60 min / Båda banorna ungdom
  - "Bokning blir giltig först efter betalning." Ingen riktig kalendervy, ingen flerval av timmar.
- **Medlemskap:** länk till `idrott.se/sgtk/mship/new` (CogWork-formulär).
- **Regler enligt nuvarande text:**
  - 80 kr/timme och bana.
  - **Om minst en spelare är under 20 år: 40 kr/timme.**
  - Medlem: **8 timmar utan avgift**, årsavgift **200 kr**.
- **Säsong:** Valborg → ca slutet av september.
- **Plats:** Kustvägen, 311 69 Ugglarp (mellan Steninge och Ugglarp), cykel via Kattegattleden, parkering söder om banorna.
- **Förening:** Stensjö-Glassvik Tennisklubb, org.nr 802524-6987, sgtennisklubb@gmail.com.

## 2. Branding

| Token | Värde | Källa |
|---|---|---|
| Primär grön | `#4C673F` (logotyp ~`#4D6A3F`) | logotyp / tema |
| Accent gul (tennisboll i S:et) | ~`#F2D300` | logotyp |
| Text | `#334155` | tema |
| Bakgrund | `#F0F5FA` | tema |
| Typsnitt | system-ui | tema |

Bilder (sparade i `assets/`): `logo.png` (SGTK-ordmärke, 689×231, transparent) och
`hero.jpeg` (stenstrand mot Kattegatt, 1024×576 – för låg upplösning för en
fullbreddshero på retina; be om originalet eller nya bilder på banorna).

## 3. Hosting – rekommendation

**Cloudflare Workers (+ statiska assets) + D1 (SQLite) – 0 kr/mån.**

- Free: 100 000 requests/dag, D1 5 GB, 5 M läsningar & 100 k skrivningar/dag. Långt över behovet.
- **Pausas inte vid inaktivitet** – viktigt eftersom banorna är stängda okt–april.
  (Supabase Free pausar projekt efter 7 dagars inaktivitet → sämre val här.)
- Egen domän gratis: flytta sgtk.se:s DNS till Cloudflare när ni tar över domänen.
- 7 dagars point-in-time-återställning av D1 ingår.
- Stöd för mTLS-klientcertifikat (behövs om vi kör Swish Handel direkt).
- Mejl (bokningsbekräftelser): Resend free (3 000 mejl/mån) eller Cloudflare Email.

Inloggning: **Better Auth** (körs i Workern, data i D1) med Google, Apple, Microsoft
och e-post-länk (magic link) för de som inte vill använda ett konto.

Föreslagen stack: SvelteKit (eller React Router) på Workers, Drizzle ORM mot D1, Stripe SDK.

## 4. Betalning – Swish + kort

| Alternativ | Kort | Swish | Kostnad | Kommentar |
|---|---|---|---|---|
| **A. Stripe Checkout** | ✅ | ⚠️ *Private preview* – måste ansöka | Ingen månadsavgift, avgift per köp | Enklast. Stripe blir mottagare i Swish-appen. Swish stöds inte i subscription-läge → årsavgift tas som engångsbetalning (fungerar fint). |
| **B. Stripe (kort) + Swish Handel direkt via klubbens bank** | ✅ | ✅ | Handelsbanken: 85 kr/mån + 1,95 kr/st. Swedbank: 50 kr/mån + 3 kr/st + 1 000 kr uppstart | Kräver avtal Swish Handel + certifikat. Klubben står som mottagare. |
| C. PSP med båda (t.ex. Nexi/Svea/Zimpler) | ✅ | ✅ | Ofta månadsavgift | Mer avtal och administration för en liten förening. |

**Rekommendation:** Bygg mot Stripe Checkout (kort direkt), ansök om Swish hos Stripe
samtidigt. Abstrahera betallagret så att vi kan koppla in Swish Handel (B) om Stripe
inte godkänner. Med ~16 kr/mån i snitt per säsong (B, Handelsbanken) blir det ändå billigt.

## 5. Funktioner (krav → design)

- **Landing:** hero med strand/banor, "Boka bana", "Bli medlem", priser, hitta hit (karta), kontakt.
- **Bokning:** veckokalender, 2 banor × timslots. Välj valfritt antal celler (flera banor och
  timmar) → en varukorg → en betalning. Ruta "minst en spelare under X år" → 50 %.
- **Medlem:** "Bli medlem" → logga in → betala 200 kr → webhook markerar medlemskap aktivt för
  året automatiskt. Medlemssida visar kvarvarande fria timmar (8/år) och egna bokningar.
- **Prislogik i korgen:** fria timmar dras först, resten 80 kr (40 kr ungdom). Totalt 0 kr → ingen betalning.
- **Slot-låsning:** bokning skapas som "pending" och håller tiderna i 35 min (Stripe Checkout måste gälla minst 30 min); bekräftas av webhook; släpps annars.
- **Admin:** medlemslista (sök, export CSV, lägg till/ta bort, markera betald manuellt, justera fria
  timmar), alla bokningar, blockera tider (träning/underhåll), säsongs- och öppettider, priser, återbetalning.

## 6. Öppna frågor

1. **Ungdomsgräns:** sajten säger *under 20*, kravet säger både "under 20" och "spelare under 18". Vilken gäller?
2. **8 fria:** timmar eller bokningstillfällen? Räknas 2 banor × 1 h som 2? Gäller rabatten/fria timmar per medlem
   även om medspelaren inte är medlem?
3. **Öppettider** per dag och sista bokningsbara datum? Hur långt fram får man boka? Max timmar per bokning/dag?
4. **Avbokning/återbetalning:** tillåtet fram till X timmar innan? Fria timmar tillbaka?
5. Vilken **bank** har klubben, och finns redan Swish företag/Handel?
6. Ska **befintliga medlemmar** migreras från CogWork (CSV-export)?
7. Vem ska vara **admin** (vilka Google-konton/mejl)?
8. Ska resten av WordPress-sajten ersättas helt, eller bara boka/bli medlem?

## 7. Beslut (2026-12-16)

| Fråga | Beslut |
| --- | --- |
| Ungdomsgräns | Svaret var "10"; tolkat som skrivfel för **20** (som på nuvarande sajt). Ändras under Admin → Inställningar. |
| Fria timmar | **8 bantimmar** per medlem och år. 2 banor × 1 h = 2 timmar. Medlemmen kan välja att spara dem. |
| Speltider | **05–24**, bokas per hel timme. |
| Hur långt fram | 30 dagar (inställning). Max 12 bantimmar per bokning (inställning). |
| Avbokning | Fram till **24 h** innan; betalt återbetalas automatiskt, fria timmar läggs tillbaka (inställning). |
| Bank / Swish | SEB, ingen Swish idag. Kort via Stripe direkt; Swish via Stripe kräver ansökan. Plan B: Swish Handel via SEB. |
| Migrering | Ja – import av CogWork-export (CSV eller inklistrat från Excel) med förhandsgranskning, inga dubbletter. |
| Admin | Superadmins anges i `SUPERADMIN_EMAILS` och kan lägga till/ta bort andra admins. |
| Inloggning | Google + inloggningslänk via e-post (täcker alla andra konton). Apple/Microsoft hoppas över: Apple kräver betalt utvecklarkonto, Microsofts e-postanspråk är osäkert för kontokoppling. |
| Övriga WordPress-sajten | Ersätts av startsidan i bokningstjänsten (fråga 8 ej besvarad – klubbinfo kan läggas till som fler sidor). |

