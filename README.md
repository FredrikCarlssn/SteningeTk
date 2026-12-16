# SGTK – bokning och medlemskap

Ny bokningstjänst för Stensjö-Glassvik Tennisklubb (sgtk.se). Den ersätter CogWork/idrott.se:

- **Startsida** i klubbens färger (grönt och bollgult, strandbilden från nuvarande sajt).
- **Boka bana:** välj flera banor, timmar och dagar i samma bokning, 05–24. Kostar 80 kr per bana och
  timme. Är någon spelare under 20 får man 50 % rabatt genom att kryssa i en ruta.
- **Betalning** med kort eller Swish via Stripe Checkout. Tiderna hålls medan man betalar, och dubbelbokning
  stoppas av databasen.
- **Bli medlem:** man betalar 200 kr och blir registrerad direkt för året. En medlem har **8 fria bantimmar**,
  som dras automatiskt (2 banor × 1 h = 2 timmar).
- **Inloggning** med Google eller med en inloggningslänk via e-post. Länken fungerar för alla e-postkonton,
  också Outlook, iCloud och jobbmejl.
- **Mina sidor:** fria timmar kvar, egna bokningar och avbokning. Avbokar man senast 24 h innan återbetalas
  pengarna automatiskt.
- **Admin:**
  - översikt;
  - kalender där man kan blockera tider, till exempel träning varje vecka;
  - medlemmar (sök, lägg till, ändra fria timmar, radera, exportera CSV);
  - **import från CogWork**;
  - inställningar (priser, säsong, öppettider, regler);
  - admins (bara superadmin);
  - händelselogg.

Teknik: Cloudflare Workers + D1 (SQLite), Hono, TypeScript. Det finns ingen server att sköta. Gratisnivån
räcker gott för en klubb med två banor, och tjänsten somnar inte under vinteruppehållet. Bakgrund och
alternativ finns i [RESEARCH.md](RESEARCH.md).

## Kör lokalt

Kräver Node 24 (projektet använder [mise](https://mise.jdx.dev): `mise install`).

```bash
npm install
cp .dev.vars.example .dev.vars   # sätt din e-post i SUPERADMIN_EMAILS
npm run db:local                 # skapar den lokala databasen
npm run dev                      # http://localhost:8787
```

Med `DEV_MODE=true` (gäller bara på localhost):

- Betalningar går till en **testkassa** i stället för Stripe.
- Inloggningslänken visas direkt på skärmen. Mejl skrivs till terminalen i stället för att skickas.

Säsongen är 30 april–30 september, så under vintern visar bokningssidan "säsongsuppehåll". Vill du prova att
boka nu: logga in som admin, gå till **Admin → Inställningar** och sätt säsongen till `01-01` – `12-31`.

```bash
npm test            # prislogik, säsong/tid, CSV-import
npm run typecheck
```

## Driftsätt (en gång)

Allt nedan görs med klubbens konton. Inget är driftsatt än.

### 1. Cloudflare och databas

```bash
npx wrangler login
npx wrangler d1 create sgtk
```

1. Skriv in `database_id` som `d1 create` skriver ut i `wrangler.jsonc`.
2. Skapa tabellerna och lägg upp tjänsten:

```bash
npm run db:remote
npx wrangler secret put SUPERADMIN_EMAILS
npm run deploy
```

`SUPERADMIN_EMAILS` är en kommaseparerad lista. Den som står där kan lägga till och ta bort andra admins.

Tjänsten svarar nu på `https://sgtk.<ditt-konto>.workers.dev`. Inloggning med e-post fungerar först när
Resend är på plats (steg 4).

### 2. Stripe (kort och Swish)

1. Skapa ett Stripe-konto för föreningen (org.nr 802524-6987) och aktivera det med föreningens bankkonto hos SEB.
2. **Developers → API keys:** kopiera den hemliga nyckeln och kör `npx wrangler secret put STRIPE_SECRET_KEY`.
3. **Developers → Webhooks → Add endpoint:**
   - URL: `https://new.sgtk.se/stripe/webhook` under migreringen. Byt till `https://sgtk.se/stripe/webhook`
     när sgtk.se pekar hit (steg 5).
   - Händelser: `checkout.session.completed`, `checkout.session.async_payment_succeeded`,
     `checkout.session.async_payment_failed` och `checkout.session.expired`.
   - Kopiera *signing secret* och kör `npx wrangler secret put STRIPE_WEBHOOK_SECRET`.
4. **Swish:** gå till Settings → Payment methods → Swish och ansök om att få använda det. Det kräver
   godkännande från Stripe.
   - När Swish är aktiverat dyker det upp i kassan automatiskt. Ingen kodändring behövs.
   - Tills dess: bocka ur **Visa Swish som betalsätt** under Admin → Inställningar, så att sajten bara lovar kort.
   - Säger Stripe nej är reservplanen Swish Handel via SEB. Den kräver ett avtal med banken och lite mer kod.

Kort fungerar direkt när kontot är aktiverat. Testa gärna först med Stripes testnycklar (`sk_test_…`) och
testkort `4242 4242 4242 4242`.

### 3. Google-inloggning

1. Öppna [Google Cloud Console](https://console.cloud.google.com/) och skapa ett projekt, till exempel "SGTK".
2. **APIs & Services → OAuth consent screen:**
   - typ External;
   - appnamn "Stensjö-Glassvik TK" och klubbens e-post;
   - scopes `openid`, `email` och `profile`;
   - publicera appen. Med de här scopen krävs ingen granskning.
3. **Credentials → Create credentials → OAuth client ID → Web application.** Lägg till redirect-URI:er:
   - `https://sgtk.se/auth/google/callback`
   - `https://new.sgtk.se/auth/google/callback`, under migreringen
   - `http://localhost:8787/auth/google/callback`, för lokalt
4. Kör `npx wrangler secret put GOOGLE_CLIENT_ID` och `npx wrangler secret put GOOGLE_CLIENT_SECRET`.

### 4. E-post (Resend)

1. Skapa ett konto på [resend.com](https://resend.com) och lägg till domänen `sgtk.se`.
2. Lägg in DNS-posterna som Resend visar (SPF/DKIM) där DNS:en ligger: hos Strato under migreringen,
   hos Cloudflare efter bytet (steg 5).
3. Skapa en API-nyckel och kör `npx wrangler secret put RESEND_API_KEY`.

Avsändaren ställs in med `EMAIL_FROM` i `wrangler.jsonc` (`bokning@sgtk.se`). Svar på mejlen går till
klubbens adress från inställningarna.

### 5. Domänen

**Under migreringen: new.sgtk.se.** DNS ligger kvar hos Strato. Följande påverkas inte:
WordPress-sajten på sgtk.se, www.sgtk.se (som pekar på Firebase-appen `steninge-tk.web.app`) och mejlen.

- En Worker kan bara ha en egen domän när domänens DNS ligger hos Cloudflare. Klassiska Cloudflare Pages
  tar däremot emot en subdomän via en vanlig CNAME.
- Därför finns en liten Pages-port i `gateway/` (Pages-projektet `sgtk-gateway`). Den skickar all trafik
  internt vidare till Workern via en service binding.
- Uppsättning (redan gjord):
  1. Pages-projektet skapades med `npx wrangler pages project create sgtk-gateway --production-branch main --force`.
     Utan `--force` försöker Wrangler skapa en Worker i stället, och en Worker kan inte ta emot domänen.
  2. `new.sgtk.se` lades till som custom domain i projektet (Workers & Pages → sgtk-gateway → Custom domains).
     Gör det före CNAME-posten, annars svarar adressen med fel 522.
  3. Hos Strato pekar en CNAME-post för `new` på `sgtk-gateway.pages.dev`.
  4. `SITE_URL` i `wrangler.jsonc` är `https://new.sgtk.se`.
- Ändrar du porten kör du `npm run deploy:gateway`. Ändringar i själva tjänsten driftsätts som vanligt
  med `npm run deploy`.

**Vid bytet till sgtk.se:**

1. Lägg till sgtk.se i Cloudflare (Add a domain) och byt namnservrar hos Strato till dem Cloudflare anger.
   Kontrollera först att alla befintliga DNS-poster följer med, särskilt e-posten (MX `smtp.rzone.de`).
2. Gå till **Workers & Pages → sgtk → Settings → Domains & Routes → Add → Custom domain** och lägg till
   `sgtk.se` och `www.sgtk.se`. Ta bort de gamla A-, AAAA- och CNAME-posterna för dem först.
3. Sätt `SITE_URL` till `https://sgtk.se`, kör `npm run deploy` och lägg till de nya adresserna i Google
   och Stripe (webhook).
4. Nu ersätter bokningstjänsten WordPress-sajten. Spara sådant du vill ha kvar från WordPress innan bytet.
   Pages-porten och new.sgtk.se kan tas bort efteråt.

### 6. Flytta medlemmarna från CogWork

1. Exportera medlemslistan i CogWork (Medlemmar → exportera till Excel/CSV).
2. Gå till **Admin → Import** och klistra in raderna eller välj filen.
   - Kolumnerna känns igen automatiskt och kan justeras innan något sparas.
   - Finns e-postadressen redan uppdateras personen i stället för att dubbleras.
   - Personnummer sparas aldrig, bara födelseåret.
3. Medlemmarna loggar sedan in med samma e-post, via Google eller länk. Då kopplas medlemskapet automatiskt.

## Inför varje säsong

- Kontrollera under **Admin → Inställningar**:
  - priser och medlemsavgift;
  - säsongens start och slut;
  - hur långt fram man får boka;
  - meddelandet högst upp på sidan.
- Medlemskap gäller per kalenderår. Efter säsongens slut säljs automatiskt nästa års medlemskap.
- Blockera klubbens träningar under **Admin → Bokningar**. Fyll i ett slutdatum så upprepas tiden varje vecka.

## Drift och underhåll

- **Kostnad:**
  - Cloudflare: 0 kr.
  - Resend: 0 kr.
  - Stripe: en avgift per betalning, ingen månadsavgift.
- **Säkerhetskopiera:**

  ```bash
  npx wrangler d1 export sgtk --remote --output=sgtk-backup.sql
  ```

  D1 har också inbyggd återställning bakåt i tiden (Time Travel).
- **Loggar:** följ dem live med `npx wrangler tail`, eller i Cloudflares dashboard under Observability.
- **Bakgrundsjobb:** var tionde minut släpps reserverade tider som aldrig betalades.

## Struktur

```
src/index.tsx         app, säkerhetshuvuden, CSRF, cron
src/routes/           sidor: public, auth, account, payments, api, admin*
src/lib/              logik: pricing, bookings, payments, members, csv, time, settings, auth
src/views/            layout och komponenter (Hono JSX)
gateway/              Pages-port för new.sgtk.se (DNS hos Strato), skickar vidare till Workern
public/assets/        CSS, bokningskalendern (book.js), bilder
migrations/           databasschema (D1)
test/                 enhetstester (vitest)
```

## Begränsningar och nästa steg

- Swish via Stripe kräver Stripes godkännande (se steg 2).
- Inloggning med Microsoft och Apple finns inte.
  - Inloggningslänken via e-post fungerar för alla adresser.
  - Apple kräver ett betalt utvecklarkonto.
- Medlemsavgifter återbetalas inte automatiskt när ett medlemskap tas bort. Gör det i Stripe vid behov.
- Det finns inga påminnelsemejl inför bokade tider.
- Resten av klubbinformationen från WordPress (styrelse, historik, nyheter) kan läggas till som fler sidor.
