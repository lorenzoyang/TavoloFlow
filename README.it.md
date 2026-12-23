[English](README.md) · **Italiano** · [中文](README.zh-CN.md)

# Qiao TavoloFlow

Un'app di ordinazione al tavolo tramite QR per piccoli ristoranti, da installare sul proprio server,
che accetta anche ordini online da ritirare o da consegnare. I clienti scansionano il QR del tavolo e
ordinano dal telefono; chi non è al ristorante ordina dal link del locale, e lo staff accetta ogni
ordine online prima che arrivi in cucina. Cucina e pass vedono i piatti appena arrivano; il titolare
chiude il conto dopo aver incassato alla cassa, al ritiro o alla consegna. Gli ordini online si possono
anche pagare con la carta, sull'account Stripe del ristorante.

[![CI](https://github.com/lorenzoyang/TavoloFlow/actions/workflows/ci.yml/badge.svg)](https://github.com/lorenzoyang/TavoloFlow/actions/workflows/ci.yml)
[![Licenza: AGPL-3.0](https://img.shields.io/badge/license-AGPL--3.0-blue.svg)](LICENSE)
[![.NET 10](https://img.shields.io/badge/.NET-10-512BD4)](https://dotnet.microsoft.com)
[![React 19](https://img.shields.io/badge/React-19-61DAFB)](https://react.dev)
[![PostgreSQL 18](https://img.shields.io/badge/PostgreSQL-18-4169E1)](https://www.postgresql.org)

![Lo schermo Cucina su un tablet, con il menu del cliente su un telefono](docs/images/hero-it.webp)

**[Prova il menu del cliente](https://app.qiaotavoloflow.it/r/demohotpot)** dal telefono: un ristorante hotpot
dimostrativo con gli ordini disattivati, solo da sfogliare. Per provare tutta l'app, vedi la
[demo veloce](#demo-veloce).

Tutte le interfacce (cliente, staff, amministratore) sono in italiano, inglese e cinese. L'area staff
si installa come PWA su telefoni e tablet della cucina, e può ricevere le notifiche a schermo
bloccato dei nuovi ordini online. L'area amministratore si installa come PWA per ricevere gli avvisi
di rinnovo a schermo bloccato. Il pagamento online è facoltativo: l'importo resta bloccato sulla carta
del cliente e viene addebitato solo quando lo staff accetta l'ordine, sull'account Stripe del
ristorante stesso. L'app non sostituisce il registratore di cassa.

## Cosa fa

- **I clienti** scansionano il QR fisso del tavolo, consultano il menu con foto e allergeni, entrano
  nella visita del tavolo con un codice di quattro caratteri e ordinano tutte le volte che vogliono
  durante il pasto.
- **I clienti online** ordinano dal link del ristorante per il ritiro il prima possibile, il ritiro
  programmato se attivo o la consegna dove disponibile. Se il calcolo per l'indirizzo riesce, vedono
  il costo prima di ordinare. Altrimenti vedono
  il listino per distanza e il ristorante conferma il costo quando accetta. Se il calcolo trova
  l'indirizzo fuori zona, la cassa blocca la consegna. I clienti possono usare un codice per uno
  sconto percentuale sui piatti, pagare al ritiro o alla consegna oppure online con la carta, se il
  ristorante lo offre, e seguire l'ordine dalla pagina di stato.
- **Lo staff** apre i tavoli e prende le ordinazioni in Sala anche quando gli ordini via QR sono in pausa.
  Segue gli ordini in Cucina (raggruppati per piatto o per ordine,
  con un avviso sonoro e le categorie filtrate per schermo) e, con l'ordinazione al tavolo, segna i
  piatti serviti dal Pass, dove un ordine online si consegna intero con un tocco. Accetta
  o rifiuta gli ordini online; quelli già pagati online portano l'etichetta «Pagato» e vengono
  addebitati quando li accetta. Per gli ordini da preparare subito sceglie il tempo previsto e per un
  ritiro programmato quando iniziare a prepararlo. Per le consegne senza preventivo sceglie anche
  la fascia. Finché ci sono ordini da accettare un banner suona in ogni pagina dello staff,
  e i dispositivi che le attivano ricevono anche le notifiche a schermo bloccato.
- **Il titolare** gestisce il menu, con opzioni condivise come formato, zucchero, topping o
  piccantezza che possono avere un supplemento, e i prezzi scontati che ogni menu mostra accanto al
  prezzo pieno barrato, e i tavoli, scarica i QR e i segnatavolo da stampare, chiude il conto dopo
  l'incasso e consulta lo storico dei conti. Per gli ordini online imposta telefono, orari, preavviso
  per il ritiro programmato e regole di consegna. Ogni fascia di distanza può avere un proprio ordine
  minimo e una soglia per la consegna gratuita, calcolati sui piatti dopo lo sconto. Il titolare
  crea i codici sconto, corregge il costo di
  consegna e chiude gli ordini ritirati o consegnati; se c'è qualcosa da rimborsare, il
  rimborso parte da solo. Nella Home vede gli avvisi di abbonamento del
  proprio ristorante e può confermarne la lettura.
- **L'amministratore della piattaforma** crea i ristoranti e i loro account, sceglie il tema di colori,
  le festività che decorano il menu dei clienti e la lingua predefinita del menu di ogni ristorante,
  attiva per ognuno l'ordinazione al tavolo con QR e gli ordini online con il loro link e la posizione
  del ristorante per le consegne, collega l'account Stripe del ristorante per il pagamento online e
  sceglie come pagano i clienti online. Imposta il canone mensile, registra anche più mesi in un unico
  periodo e conferma il pagamento ricevuto fuori dall'app.

Non ci sono stampa delle comande, pagamento online al tavolo, divisione del conto, gestione del magazzino,
programmi fedeltà né piattaforme di consegna esterne. Le consegne partono appena possibile. I
[requisiti del prodotto](docs/reference/product-requirements.md), in inglese, descrivono tutto il
perimetro.

## Schermate

**Un tavolo dall'inizio alla fine** (circa 20 secondi): apertura del tavolo, ordine dal telefono,
cucina, pass e conto.

![Una visita completa: apertura del tavolo, ordine dal telefono, cucina, pass e conto](docs/images/walkthrough-it.webp)

**Clienti**: il menu con foto e allergeni, un piatto aperto con la descrizione completa e le opzioni (qui piccantezza e aggiunte) e il carrello.

![Menu, scheda del piatto e carrello su un telefono](docs/images/guest-it.webp)

**Un ordine online dall'inizio alla fine** (circa 25 secondi): un cliente apre il link del ristorante,
calcola il costo di consegna alla cassa e invia l'ordine. Lo staff lo accetta scegliendo l'orario
previsto per la consegna, poi cucina, pass e conto.

![Una consegna online: il cliente ordina, lo staff accetta, cucina, pass e conto](docs/images/walkthrough-online-it.webp)

**Clienti online**: il menu online del ristorante, la conferma con un codice sconto e la scelta tra
ritiro e consegna, e la pagina dello stato dell'ordine.

![Menu online, conferma con codice sconto e consegna e stato dell'ordine su un telefono](docs/images/online-it.webp)

**Staff e titolare**: Ordini online, Pass, Conto e modifica di un piatto su un tablet.

![Ordini online, Pass, Conto e modifica di un piatto su un tablet](docs/images/staff-it.webp)

**Temi**: cinque palette di colori, scelte per ogni ristorante dall'amministratore della piattaforma.

![Il menu del cliente nei cinque temi](docs/images/themes-it.webp)

**Festività**: a Natale, Capodanno cinese, Pasqua e Halloween il menu dei clienti si decora da solo.
L'amministratore della piattaforma sceglie le festività di ogni ristorante.

![Il menu del cliente a Natale, Capodanno cinese, Pasqua e Halloween](docs/images/holidays-it.webp)

Tutte le schermate mostrano il ristorante fittizio Demo Ramen della [demo veloce](#demo-veloce) qui
sotto.

## Demo veloce

Servono Git e Docker con Compose v2 (su Windows, Docker Desktop con i container Linux). Non servono
.NET, Node né un file `.env`.

```bash
git clone https://github.com/lorenzoyang/TavoloFlow.git
cd TavoloFlow
docker compose -f demo/compose.yaml up -d
```

Docker scarica le immagini già pronte dell'ultima release, oppure le costruisce dal tuo checkout se non
riesce a scaricarle (qualche minuto); aggiungi `--build` per costruirle sempre dal checkout. Poi apri
<http://127.0.0.1:8080>.

| Ruolo                            | Utente             | Password | Dove si entra                                           |
| -------------------------------- | ------------------ | -------- | ------------------------------------------------------- |
| Titolare                         | `demo.ramen.owner` | `123456` | [/staff/login](http://127.0.0.1:8080/staff/login)       |
| Staff                            | `demo.ramen.staff` | `123456` | [/staff/login](http://127.0.0.1:8080/staff/login)       |
| Amministratore della piattaforma | `demo.admin`       | `123456` | [/platform/login](http://127.0.0.1:8080/platform/login) |

Il ristorante inventato **Demo Ramen** ha otto tavoli liberi e dodici piatti con foto generate
dall'AI. Un giro di cinque minuti: da titolare copia il link del tavolo T01 da **Tavoli e QR**; apri
T01 in **Sala**; incolla il link in un'altra scheda, inserisci il codice del tavolo e ordina; segna i
piatti **Pronto** in **Cucina** e **Servito** dal **Pass**; chiudi il conto da **Conto**. La
[guida all'esecuzione in locale](docs/it/local-development.md) spiega la demo nei dettagli, anche come
azzerarla e modificarne i dati.

## Architettura

```mermaid
flowchart LR
  G["Cliente<br>/q/{token}"] --> C
  O["Cliente online<br>/r/{slug}, /o/{token}"] --> C
  S["Staff e titolare<br>/staff/*"] --> C
  P["Amministratore<br>/platform/*"] --> C
  C["Caddy<br>HTTPS e file della SPA"] -->|"/api/*"| A["API ASP.NET Core"]
  A --> D[("PostgreSQL")]
  A --> K["Chiavi di Data Protection"]
  O -.->|"pagamento online"| T["Stripe"]
  A --> T
  T -->|"webhook"| C
```

Una single-page app React e un'API ASP.NET Core condividono un'unica origine HTTPS dietro Caddy:
niente CORS, e i cookie non passano mai da un dominio all'altro. Un solo processo API serve tre tipi
di utenti, e il percorso della richiesta decide quale cookie usare: `/api/public` per i clienti al
tavolo e online, `/api/platform` per gli amministratori, tutto il resto per lo staff del ristorante.
L'API invia anche le notifiche a schermo bloccato attraverso i servizi push dei browser e, se
configurati, calcola il costo di consegna con Geoapify e verifica gli ordini online con Cloudflare
Turnstile. Per il pagamento online usa l'account Stripe di ogni ristorante: crea la pagina di
pagamento, addebita all'accettazione, sblocca e rimborsa.

Quasi tutte le scelte di progettazione rispondono a due domande: cosa succede quando due persone fanno
qualcosa nello stesso momento, e cosa succede quando la rete cade a metà di una scrittura? Le
[note di sviluppo](docs/it/development-notes.md) le spiegano una per una; in breve:

- **Lock di riga in un ordine fisso.** I service bloccano le righe da cui dipende una decisione con
  `SELECT ... FOR SHARE/FOR UPDATE`, sempre nell'ordine ristorante → tavolo → visita: le scritture
  concorrenti si mettono in fila invece di andare in deadlock. Gli UPDATE condizionali sono una
  seconda difesa.
- **Regole garantite dal database.** Un indice unico parziale permette una sola visita aperta per
  tavolo, le chiavi esterne composte tengono separati i dati dei ristoranti e i check constraint
  mantengono coerenti gli stati.
- **Una versione ottimistica del conto.** Il titolare conferma la versione e il totale che ha visto;
  se nel frattempo è arrivato un ordine, il server risponde `BILL_CHANGED` invece di chiudere il conto
  sbagliato.
- **Ordini idempotenti.** Ogni ordine porta un ID di richiesta generato dal browser e protetto da un
  indice unico: una riprova dopo una risposta persa non crea mai un ordine doppio.
- **Recupero solo con GET.** Dopo una scrittura con risultato sconosciuto, il browser legge soltanto
  la risorsa originale e chiede a una persona di confermare di nuovo; non rimanda mai una POST da solo.
- **Polling invece di WebSocket.** Gli schermi si aggiornano ogni 10–30 secondi e scoprono il lavoro
  nuovo da un watermark letto da un indice: per un ristorante piccolo basta, ed è molto più semplice
  da gestire.
- **Cookie e token CSRF per identità**, invece di JWT in `localStorage`: HttpOnly, revocabili grazie a
  una versione delle credenziali, e ogni token CSRF vale solo per la sua identità.
- **Migrazioni esplicite.** L'API non migra mai all'avvio; ogni rilascio applica un bundle di
  migrazioni di EF Core dopo aver fatto un backup.

## Stack tecnologico

| Area          | Tecnologie                                                                                             |
| ------------- | ------------------------------------------------------------------------------------------------------ |
| Backend       | C#, ASP.NET Core 10 (controller), EF Core con Npgsql, SkiaSharp per le foto dei piatti                 |
| Database      | PostgreSQL 18                                                                                          |
| Frontend      | React 19, TypeScript, Vite, TanStack Router e Query, Tailwind CSS, shadcn/ui su Base UI                |
| Test          | test di integrazione xUnit su PostgreSQL vero (Testcontainers), test runner di Node per la logica pura |
| Distribuzione | Docker Compose e Caddy su una sola VPS, pacchetti di rilascio costruiti in locale                      |

## Struttura del repository

| Cartella    | Contenuto                                                                |
| ----------- | ------------------------------------------------------------------------ |
| `backend/`  | l'API, le entità e le migrazioni, i test di integrazione su PostgreSQL   |
| `frontend/` | la SPA di clienti, staff e amministratori, i test della logica e la PWA  |
| `demo/`     | la demo Docker autonoma e i suoi dati inventati                          |
| `deploy/`   | Compose di produzione, script di rilascio, migrazioni, backup e rollback |
| `docs/`     | le guide (italiano, inglese, cinese) e il riferimento in inglese         |

## Eseguire in locale

Per sviluppare servono il .NET SDK indicato in `global.json`, Node 24 e Docker. Dalla cartella del
repository:

```bash
cp .env.example .env
# Imposta POSTGRES_PASSWORD in .env, poi avvia il database
docker compose up -d db
dotnet tool restore
dotnet user-secrets set 'ConnectionStrings:Default' \
  'Host=localhost;Port=5432;Database=tavoloflow_dev;Username=tavoloflow;Password=LA_TUA_PASSWORD' \
  --project backend/TavoloFlow.Api
dotnet ef database update --project backend/TavoloFlow.Api
# Facoltativo: importa i dati della demo nel database vuoto
Demo__DataPath="$PWD/demo" dotnet run --project backend/TavoloFlow.Api --launch-profile http -- --seed-demo
# Avvia l'API su http://localhost:5093
dotnet run --project backend/TavoloFlow.Api --launch-profile http
```

In un secondo terminale:

```bash
cd frontend
npm ci
npm run dev
```

Apri <http://localhost:5173/staff/login>; Vite inoltra `/api` all'API. La
[guida all'esecuzione in locale](docs/it/local-development.md) spiega ogni passo, i test e come
provare l'app da un telefono sulla tua rete Wi-Fi.

## Distribuzione

Il pacchetto di rilascio si costruisce in locale per un'origine pubblica e si installa sul server con
uno script:

```bash
PUBLIC_ORIGIN=https://app.esempio.it bash deploy/build-release.sh
```

La [guida al self-hosting](docs/it/self-hosting.md) accompagna nella prima installazione su una VPS
Ubuntu: DNS e HTTPS, migrazioni esplicite, backup notturni, ripristini e rollback. La
[guida ai rilasci](docs/it/releasing.md) spiega i rilasci di tutti i giorni con due script: uno
carica il pacchetto dal tuo computer, l'altro lo installa sul server.

## Test

```bash
# Test di integrazione del backend (Docker deve essere avviato)
dotnet test TavoloFlow.slnx
# Frontend
cd frontend
node --test --test-isolation=none tests/*.test.ts
npm run build
npm run lint
```

Ogni classe di test del backend avvia un suo PostgreSQL usa e getta, con le migrazioni vere.

## Documentazione

- **Guide**, scritte in italiano e tradotte: note di sviluppo, esecuzione in locale, self-hosting e
  rilasci, in [italiano](docs/it/), [inglese](docs/en/) e [cinese](docs/zh-CN/).
- **Riferimento**, in inglese: [requisiti del prodotto](docs/reference/product-requirements.md),
  [schema del database](docs/reference/er-diagram.png) e i contratti delle funzionalità elencati
  nell'[indice della documentazione](docs/README.md).
- Le convenzioni di codice e interfaccia sono in [AGENTS.md](AGENTS.md); come contribuire è in
  [CONTRIBUTING.md](CONTRIBUTING.md), in inglese.

## Come è nato

È il mio primo progetto full stack. Ho progettato il prodotto e preso le decisioni di architettura; la
maggior parte del codice l'ho scritta insieme ad agenti AI di programmazione (Claude Code e Codex).
L'ho pensato per i ristoranti cinesi in Italia, e continuo a offrirlo come servizio su
[qiaotavoloflow.it](https://qiaotavoloflow.it). Visitando i ristoranti ho capito che quasi
tutti vogliono le comande stampate, una funzione che ho deciso di non realizzare. Ho reso il codice
open source perché chiunque possa studiarlo o installarlo sul proprio server. Le
[note di sviluppo](docs/it/development-notes.md) raccontano tutta la storia e spiegano il perché di
ogni scelta.

## Licenza

Copyright (c) 2026 lorenzoyang. Distribuito con licenza [GNU Affero General Public License
v3.0](LICENSE): se modifichi TavoloFlow e lo offri agli utenti tramite una rete, devi rendere
disponibile a quegli utenti il codice sorgente modificato con la stessa licenza.

La licenza riguarda il codice, non il nome Qiao TavoloFlow: se distribuisci o offri online una
versione modificata, dalle un altro nome.
