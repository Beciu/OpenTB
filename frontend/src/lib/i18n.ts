// Interface language. The English copy in the components doubles as
// the lookup key, so a missing translation renders the English rather
// than a key name, and adding a language means adding one dictionary.
//
// Placeholders are {braces}: t('{n} stops', { n: 12 }). A Romanian
// string can write {n:de} instead, which adds the "de" that Romanian
// requires when a count ends above nineteen — 3 stații, but 27 de
// stații.

import { useCallback, useSyncExternalStore } from 'react';
import { useSettings, type LanguagePref } from '../store';
import type { VehicleClass } from '../types';

export type Lang = 'en' | 'ro';

export const LANGUAGE_OPTIONS: Array<{ value: Lang; label: string }> = [
  { value: 'en', label: 'English' },
  { value: 'ro', label: 'Română' },
];

// BCP-47 tag for Intl (dates, number formats).
export const LOCALE: Record<Lang, string> = { en: 'en-GB', ro: 'ro-RO' };

const RO: Record<string, string> = {
  // --- Navigation / page titles
  'Map': 'Hartă',
  'Lines': 'Linii',
  'Alerts': 'Anunțuri',
  'AC': 'AC',
  'Settings': 'Setări',
  'Primary navigation': 'Navigare principală',
  'Close': 'Închide',
  'Clear': 'Șterge',

  // --- Arrivals panel
  'Arrivals': 'Sosiri',
  'Loading…': 'Se încarcă…',
  'Pick a stop': 'Alege o stație',
  'Couldn’t load arrivals. {error}': 'Nu s-au putut încărca sosirile. {error}',
  'No active service at this stop right now.': 'Nicio cursă activă în această stație acum.',
  'Timetable for now: live times are loading…': 'Deocamdată orarul: timpii live se încarcă…',
  'Open line {name}': 'Deschide linia {name}',
  'Open line {name} ({dir})': 'Deschide linia {name} ({dir})',
  'Live': 'În timp real',
  'Scheduled': 'Programat',
  'Live position': 'Poziție în timp real',
  'Schedule': 'Orar',
  '{n} on board': 'la bord: {n}',
  'Now': '0 min',
  'AC confirmed': 'AC confirmat',
  'AC broken': 'AC defect',
  'No AC': 'Fără AC',

  // --- Vehicle panel
  'Vehicle': 'Vehicul',
  'Unknown': 'Necunoscut',
  'Line': 'Linia',
  'Line {name}': 'Linia {name}',
  'Model': 'Model',
  'Fleet number': 'Număr de parc',
  'Type': 'Tip',
  'Direction': 'Sens',
  'Tour': 'Tur',
  'Retour': 'Retur',
  'Passengers': 'Pasageri',
  'Air conditioning': 'Aer condiționat',
  'Has AC': 'Are AC',
  'Confirmed working': 'Confirmat funcțional',
  'Reported broken': 'Raportat defect',
  'Sensor offline': 'Senzor indisponibil',
  'No sensor': 'Fără senzor',
  'Was the AC actually broken on this trip?': 'AC-ul chiar era defect în această cursă?',
  'Was the AC actually working on this trip?': 'AC-ul chiar funcționa în această cursă?',
  'Submitting…': 'Se trimite…',
  'Report broken': 'Raportează defect',
  'Confirm working': 'Confirmă că merge',
  'Couldn\'t submit. Try again.': 'Trimiterea nu a reușit. Încearcă din nou.',

  // --- Ticket offices
  'Ticket office': 'Casă de bilete',
  'Ticket machine': 'Automat de bilete',
  'Opening hours': 'Program',
  'Opening hours unavailable': 'Program indisponibil',
  'Closed': 'Închis',
  'Open 24 hours': 'Deschis non-stop',
  'Open now · 24 hours': 'Deschis acum · non-stop',
  'Open now · until {time}': 'Deschis acum · până la {time}',
  'Closed · opens today at {time}': 'Închis · se deschide azi la {time}',
  'Closed · opens {when} at {time}': 'Închis · se deschide {when} la {time}',
  'See opening hours': 'Vezi programul',
  'Wheelchair accessible': 'Acces pentru scaun rulant',
  'Yes': 'Da',
  'Monday to Friday': 'Luni până vineri',
  'Saturday': 'Sâmbătă',
  'Sunday': 'Duminică',
  'Monday': 'Luni',
  'Tuesday': 'Marți',
  'Wednesday': 'Miercuri',
  'Thursday': 'Joi',
  'Friday': 'Vineri',
  'tomorrow': 'mâine',
  'on Monday': 'luni',
  'on Tuesday': 'marți',
  'on Wednesday': 'miercuri',
  'on Thursday': 'joi',
  'on Friday': 'vineri',
  'on Saturday': 'sâmbătă',
  'on Sunday': 'duminică',
  ' · today': ' · azi',

  // --- Map page
  'All': 'Toate',
  'Metro': 'Metrou',
  'Tram': 'Tramvai',
  'Trolley': 'Troleibuz',
  'Bus': 'Autobuz',
  'Tickets': 'Bilete',
  'Find my location': 'Găsește-mi locația',
  'Centre map on my location': 'Centrează harta pe locația mea',

  // --- Lines page
  'Rail': 'Tren',
  'Trams': 'Tramvaie',
  'Trolleybuses': 'Troleibuze',
  'Buses': 'Autobuze',
  'Other': 'Altele',
  '{n} routes, search by number': '{n:de} linii, caută după număr',
  'Search line number': 'Caută numărul liniei',
  'Failed to load lines. {error}': 'Liniile nu au putut fi încărcate. {error}',
  'No matching lines': 'Nicio linie găsită',
  'Try a different number or clear the search.': 'Încearcă alt număr sau șterge căutarea.',

  // --- Line detail page
  'Loading route…': 'Se încarcă traseul…',
  'Fetching route shape…': 'Se încarcă traseul pe hartă…',
  'Couldn’t load route': 'Traseul nu a putut fi încărcat',
  '{n} vehicles live · {stops} stops': '{n:de} vehicule în circulație · {stops:de} stații',
  '{n} vehicle live · {stops} stops': '{n} vehicul în circulație · {stops:de} stații',
  '{n} stops · timetable only': '{n:de} stații · doar orar',
  'Both': 'Ambele',
  'Show both directions': 'Arată ambele sensuri',
  'Toward {name}': 'Spre {name}',
  'Line {name} is running normally.': 'Linia {name} circulă normal.',
  '{n} alert on line {name}': '{n} anunț pe linia {name}',
  '{n} alerts on line {name}': '{n:de} anunțuri pe linia {name}',
  'Hide': 'Ascunde',
  'Show': 'Arată',
  'Polyline': 'Traseu',
  'Stops': 'Stații',
  'Vehicles': 'Vehicule',
  'degraded': 'degradat',
  'no data': 'fără date',

  // --- Alerts page
  'Couldn’t reach the alerts feed.': 'Fluxul de anunțuri nu poate fi accesat.',
  'Fetching from STB…': 'Se preiau datele de la STB…',
  'All systems running normally.': 'Totul funcționează normal.',
  '{n} active alert': '{n} anunț activ',
  '{n} active alerts': '{n:de} anunțuri active',
  ' · just updated': ' · tocmai actualizat',
  'No active alerts': 'Niciun anunț activ',
  'The STB feed shows no service disruptions right now.':
    'Fluxul STB nu semnalează nicio perturbare în acest moment.',

  // --- AC report page
  'Report AC status': 'Raportează starea AC',
  'Help others know what to expect': 'Ajută-i pe ceilalți să știe la ce să se aștepte',
  'Rode a vehicle with broken AC, or one that turned out to be working despite an earlier report? Drop the fleet number here. The latest report wins, so confirmations and broken reports can flip each other freely.':
    'Ai călătorit cu un vehicul cu AC-ul defect sau cu unul care funcționa, deși fusese raportat defect? Scrie numărul de parc aici. Contează ultimul raport, așa că o confirmare și un raport de defecțiune se pot răsturna oricând.',
  'Where do I find this number?': 'Unde găsesc acest număr?',
  'On board': 'La bord',
  'Look above the driver\u2019s cab, or on the panel beside the front door. The fleet number is usually printed on a small plate there.':
    'Uită-te deasupra cabinei șoferului sau pe panoul de lângă ușa din față. Acolo este trecut de obicei numărul de parc, pe o plăcuță mică.',
  'Many vehicles repeat it on a sticker above the doors or next to the ticket validators.':
    'Multe vehicule îl repetă pe un autocolant de deasupra ușilor sau de lângă validatoare.',
  'From outside': 'De afară',
  'It is painted beside the front door and on the back of the vehicle, so you can also read it before boarding.':
    'Este scris lângă ușa din față și în spatele vehiculului, așa că îl poți citi și înainte de urcare.',
  'Three to five digits, like 4521. It is not the registration plate, and not the line number on the front display.':
    'Are între trei și cinci cifre, de exemplu 4521. Nu este numărul de înmatriculare și nici numărul liniei de pe afișaj.',
  'Vehicle ID': 'Număr vehicul',
  'e.g. 4521': 'ex. 4521',
  'Enter a vehicle ID first.': 'Introdu mai întâi numărul vehiculului.',
  'Reported broken. Thanks!': 'Raportat ca defect. Mulțumim!',
  'Confirmed working. Thanks!': 'Confirmat ca funcțional. Mulțumim!',
  'That doesn\'t look like a valid vehicle number.': 'Acesta nu pare un număr de vehicul valid.',
  'Request rejected (too large).': 'Cerere respinsă (prea mare).',

  // --- Not found
  'Page not found': 'Pagina nu a fost găsită',
  'This address does not lead anywhere in OpenTB.': 'Această adresă nu duce nicăieri în OpenTB.',
  'Back to the map': 'Înapoi la hartă',

  // --- Settings page
  'Saved on this device': 'Salvate pe acest dispozitiv',
  'Data source': 'Sursa datelor',
  'Live = real GPS only. Schedule = timetable only. Both = the richest view.':
    'În timp real = doar GPS. Orar = doar orarul. Ambele = cele mai complete informații.',
  'Vehicles per line': 'Vehicule pe linie',
  'How many upcoming arrivals to show under each line at a stop. Live entries fill first.':
    'Câte sosiri să apară sub fiecare linie într-o stație. Cele în timp real au prioritate.',
  'Map vehicles per line': 'Vehicule pe hartă, pe linie',
  'When a stop is selected, how many live vehicles per line to plot on the map. 0 disables the overlay entirely. Capped by the panel setting above.':
    'Când o stație e selectată, câte vehicule în timp real să apară pe hartă pentru fiecare linie. 0 dezactivează complet afișarea. Limitat de setarea de mai sus.',
  'Look-ahead window': 'Interval de căutare',
  'How far into the future arrivals can surface, night lines included. A shorter window keeps the panel to what is about to happen.':
    'Cât de departe în viitor pot apărea sosirile, inclusiv ale liniilor de noapte. Un interval scurt păstrează în panou doar ce urmează imediat.',
  'Appearance': 'Aspect',
  'Theme': 'Temă',
  'Dark': 'Întunecat',
  'Light': 'Luminos',
  'AMOLED': 'AMOLED',
  'Dark is the default. Light swaps the palette and lightens the map. AMOLED drops the same dark palette onto true black, which saves power on OLED phone screens.':
    'Întunecat este varianta implicită. Luminos schimbă paleta și luminează harta. AMOLED așază aceeași paletă întunecată pe negru pur, ceea ce consumă mai puțin pe ecranele OLED.',
  'Language': 'Limbă',
  'Language of the interface.': 'Limba interfeței.',
  'Use the device language': 'Folosește limba dispozitivului',
  'Romanian if your phone or browser is set to Romanian, English otherwise. Picking a language above turns this off.':
    'Română dacă telefonul sau browserul e în română, altfel engleză. Dacă alegi o limbă mai sus, opțiunea se oprește.',
  'App logo': 'Logo-ul aplicației',
  'Changes the logo in the app and the browser tab right away. The home-screen icon uses the logo chosen when you install the app; reinstall to change it.':
    'Schimbă imediat logo-ul din aplicație și din fila browserului. Pictograma de pe ecranul principal folosește logo-ul ales la instalare; reinstalează aplicația ca să o schimbi.',
  'A · Black, green O': 'A · Negru, O verde',
  'B · Green, white O': 'B · Verde, O alb',
  'C · White, black O': 'C · Alb, O negru',
  'D · Black, white O': 'D · Negru, O alb',
  'In-app logo': 'Logo-ul din aplicație',
  'Home-screen icon': 'Pictograma de pe ecranul principal',
  'In the app': 'În aplicație',
  'Home screen': 'Ecran principal',
  'Smooth vehicle movement': 'Mișcare lină a vehiculelor',
  'Live vehicles glide to each new position instead of jumping when the data refreshes.':
    'Vehiculele alunecă spre noua poziție în loc să sară atunci când datele se reîmprospătează.',
  'Debug': 'Depanare',
  'Show data source overlay': 'Arată sursa datelor pe hartă',
  'Floating badge in the corner of the map showing whether the polyline, stops, and vehicles came from info.stb or from a GTFS fallback.':
    'O etichetă în colțul hărții care arată dacă traseul, stațiile și vehiculele vin de la info.stb sau din rezerva GTFS.',
  'About': 'Despre',
  'Version': 'Versiune',
  'Map data': 'Datele hărții',
  'Weather data': 'Date meteo',
  'Lineage': 'Inspirație',
  'Inspired by NexTB': 'Inspirat de NexTB',
  'Independent project': 'Proiect independent',
  'OpenTB is an independent project. It is not an official STB app and is not affiliated with STB.':
    'OpenTB este un proiect independent. Nu este o aplicație oficială STB și nu este afiliat cu STB.',
  'Some of the vehicle pictograms in the app are graphic elements created by STB and taken from STB, one of them repainted. The others were drawn for OpenTB.':
    'O parte dintre pictogramele vehiculelor din aplicație sunt elemente grafice realizate de STB și preluate de la STB, una dintre ele recolorată. Celelalte au fost desenate pentru OpenTB.',
  'The live data API does not belong to STB. It is developed and run by TPBI (Asociatia de Dezvoltare Intercomunitara Zona Metropolitana Bucuresti) through maps.mo-bi.ro.':
    'API-ul cu date în timp real nu aparține STB. Este dezvoltat și administrat de TPBI (Asociația de Dezvoltare Intercomunitară Zona Metropolitană București), prin platforma maps.mo-bi.ro.',
  'Following the written reply from STB, no. 14310 of 26 May 2026.':
    'Conform răspunsului scris al STB, nr. 14310 din 26 mai 2026.',
  'Decrease': 'Scade',
  'Increase': 'Crește',
  'Data source debug overlay': 'Afișaj de depanare pentru sursa datelor',
  'Debug · data source': 'Depanare · sursa datelor',
  'unknown': 'necunoscut',

  // --- Deviation tags
  'Confirmed deviated': 'Deviere confirmată',
  'Likely deviated': 'Probabil deviată',
  'Confirmed back to normal': 'Revenire confirmată',
  'Likely back to normal': 'Probabil revenită',

  // --- Map attribution
  'Transit data: {sources}': 'Date de transport: {sources}',
  'Weather: {source}': 'Vremea: {source}',

  // --- Stop search
  'Search stops': 'Caută stații',
  'Search for a stop': 'Caută o stație',
  'Recent stops': 'Stații recente',
  'Did you mean {name}?': 'Ai vrut să scrii {name}?',
  'No stop matches “{q}”': 'Nicio stație nu se potrivește cu „{q}”',
  '{n} stops': '{n:de} stații',
  'Back to results': 'Înapoi la rezultate',
  'Pick the stop for your direction': 'Alege stația pentru direcția ta',
  'Stop {id}': 'Stația {id}',
  '{km} km {dir} of the centre': '{km} km {dir} de centru',

  // --- Favourite stops
  'Favourite stops': 'Stații favorite',
  'Go to {name}': 'Mergi la {name}',
  'No favourite stops yet': 'Nicio stație favorită încă',
  'Open a stop and tap the star next to its name to save it here.': 'Deschide o stație și apasă steaua de lângă numele ei ca s-o salvezi aici.',
  'Add to favourites': 'Adaugă la favorite',
  'Remove from favourites': 'Scoate din favorite',

  // --- Stop arrivals panel
  'Operated by {name}': 'Operată de {name}',
  'Hide vehicles': 'Ascunde vehiculele',
  'Show vehicles': 'Arată vehiculele',
  '{distance} away': 'la {distance}',
  'Registration plate': 'Număr de înmatriculare',
  '{n} more on the line page': 'încă {n:de} pe pagina liniei',
  'Back to normal since {time}': 'Circulă normal de la {time}',
  'Line warnings': 'Avertizări pe linii',
  'STB warnings on each line in the arrivals tab. A problem shows while it lasts, then for this long once it is solved; other notices for this long after they are posted. 0 turns them off there; the Alerts tab still lists them all.':
    'Avertizările STB de pe fiecare linie, în tabul de sosiri. O problemă apare cât durează, apoi încă atât după ce s-a rezolvat; celelalte anunțuri, atât după ce au fost publicate. 0 le ascunde acolo; tabul Alerte le arată în continuare pe toate.',
  'No AC data for this vehicle': 'Nu avem date despre AC pentru acest vehicul',
  'estimated': 'estimat',
  'OpenTB’s estimate from where the vehicle is: info.stb gives no time for it.':
    'Estimarea OpenTB după poziția vehiculului: info.stb nu dă un timp pentru el.',

  // --- Buying a ticket (TicketsPanel)
  'Back': 'Înapoi',
  'Buy a ticket': 'Cumpără bilet',
  'Points of sale': 'Puncte de vânzare',
  'Buy by SMS': 'Cumpără prin SMS',
  'Buy with 24pay': 'Cumpără prin 24pay',
  'Top up online': 'Încărcare online',
  'STB’s own app. Buy a 90-minute journey or a pass from 24 hours to 12 months. Pupils and students get their discounts once the app confirms their status.':
    'Aplicația STB. Cumperi o călătorie de 90 de minute sau un abonament de la 24 de ore la 12 luni. Elevii și studenții primesc reducerile după ce aplicația le confirmă statutul.',
  'A payment app STB works with, selling the same journeys and passes with no commission. You don’t need a transport card: the ticket is active as soon as it’s paid, with nothing to validate on board.':
    'O aplicație de plăți cu care lucrează STB, cu aceleași călătorii și abonamente, fără comision. Nu ai nevoie de card de transport: biletul e activ imediat după plată, fără validare în vehicul.',
  'Top up a personal STB Activ card on STB Online. Only passes already on the card can be renewed there; a new kind of pass has to be loaded at a sales point first.':
    'Reîncarcă un card STB Activ nominal pe STB Online. Acolo se pot reînnoi doar abonamentele aflate deja pe card; un tip nou de abonament se încarcă mai întâi la un punct de vânzare.',
  'Open STB Online': 'Deschide STB Online',
  'Tickets are sold by STB and its partners. OpenTB only points you to them and never handles payments.':
    'Biletele sunt vândute de STB și partenerii săi. OpenTB doar te trimite la ei și nu procesează nicio plată.',
  'All payment methods on stb.ro': 'Toate modalitățile de plată pe stb.ro',
  'Send the code by SMS to {number} before you board. The ticket is valid from the moment the confirmation SMS arrives.':
    'Trimite codul prin SMS la {number} înainte să urci. Biletul e valabil din momentul în care primești SMS-ul de confirmare.',
  'Tap a code: your SMS app opens with the message written, ready to send.': 'Apasă pe un cod: se deschide aplicația de SMS cu mesajul scris, gata de trimis.',
  'Write SMS {code} to {number}': 'Scrie SMS-ul {code} către {number}',
  'One journey': 'O călătorie',
  '90 minutes': '90 de minute',
  '24-hour pass': 'Abonament 24 de ore',
  '72-hour pass': 'Abonament 72 de ore',
  '7-day pass': 'Abonament 7 zile',
  '{price} EUR + VAT': '{price} EUR + TVA',
  'then send {text} to confirm': 'apoi trimite {text} pentru confirmare',
  'Valid on every bus, tram and trolleybus in Bucharest and Ilfov.': 'Valabil în toate autobuzele, tramvaiele și troleibuzele din București și Ilfov.',
  'Keep the confirmation SMS: ticket inspectors will ask for it.': 'Păstrează SMS-ul de confirmare: controlorii ți-l vor cere.',
  'The price is added to your phone bill or taken from prepaid credit. The SMS itself costs {price} EUR + VAT on Orange, Vodafone and Telekom and is free on Digi.':
    'Prețul apare pe factura de telefon sau se scade din creditul cartelei. SMS-ul costă {price} EUR + TVA în Orange, Vodafone și Telekom și e gratuit în Digi.',
  'Get it on {store}': 'Descarcă din {store}',

  // --- Paying on board (OnBoardGuide)
  'Buy your ticket on board': 'Cumpără bilet din vehicul',
  'How to use the yellow and orange machines, step by step': 'Cum folosești aparatele galbene și portocalii, pas cu pas',
  'Pay on board': 'Plata în vehicul',
  'Buses, trams and trolleybuses have one of these machines next to the doors. Only the yellow one takes bank cards.':
    'Autobuzele, tramvaiele și troleibuzele au unul dintre aceste aparate lângă uși. Doar cel galben primește carduri bancare.',
  'Yellow machine': 'Aparatul galben',
  'Bank card, phone, watch or STB card': 'Card bancar, telefon, ceas sau card STB',
  'Hold your card or phone flat on the card symbol.': 'Ține cardul sau telefonul lipit de simbolul pentru card.',
  'Wait for the green screen: “Călătorie plăcută!”. You have paid for one journey ({price}).':
    'Așteaptă ecranul verde: „Călătorie plăcută!”. Ai plătit o călătorie ({price}).',
  'It is valid 90 minutes on every bus, tram and trolleybus. Keep the same card or phone on you: the inspector checks that one.':
    'E valabilă 90 de minute în toate autobuzele, tramvaiele și troleibuzele. Păstrează la tine același card sau telefon: controlorul îl verifică pe acela.',
  'Paying for someone else? Press +, then hold your card on it again. Once for each person.':
    'Plătești și pentru altcineva? Apasă +, apoi ține din nou cardul lipit. Câte o dată pentru fiecare persoană.',
  'Red screen? The payment did not go through. Try again with another card or your phone.':
    'Ecran roșu? Plata nu a trecut. Încearcă din nou cu alt card sau cu telefonul.',
  'Orange machine': 'Aparatul portocaliu',
  'STB card only, no bank cards': 'Doar card STB, fără carduri bancare',
  'Hold your STB card flat over the round reader: half on it, half above it. Held like this, it is read at the first try.':
    'Ține cardul STB drept peste cititorul rotund: jumătate pe el, jumătate deasupra lui. Ținut așa, e citit din prima.',
  'Wait for the beep, the green light and “Călătorie plăcută!”.': 'Așteaptă semnalul sonor, lumina verde și mesajul „Călătorie plăcută!”.',
  'Travelling with others? Press 2, then hold your card on it again. Once for each person.':
    'Călătorești cu alții? Apasă 2, apoi ține din nou cardul lipit. Câte o dată pentru fiecare persoană.',
  'To see what is left on your card, press 1, then hold your card on it.':
    'Ca să vezi ce ți-a rămas pe card, apasă 1, apoi ține cardul lipit.',
  'No STB card? Pay with your bank card or phone on the yellow machine.':
    'N-ai card STB? Plătește cu cardul bancar sau cu telefonul la aparatul galben.',
  'Which machine do you see on board?': 'Ce aparat vezi în vehicul?',
  'If you need it': 'Dacă ai nevoie',
  'Drawings by OpenTB, based on STB’s instructions.': 'Desene OpenTB, după instrucțiunile STB.',
  'STB’s own instructions': 'Instrucțiunile STB',

  // --- Map settings
  'Animate stop groups': 'Animează grupurile de stații',
  'The green circles fly apart as you zoom in and together as you zoom out. Turn off for the smoothest zooming on slower phones.':
    'Cercurile verzi se despart când mărești harta și se adună când o micșorezi. Dezactivează pentru cea mai fluidă mărire pe telefoanele mai lente.',

  // --- Weather strip on the map
  'Weather hours': 'Ore de vreme',
  'How many hours ahead the weather on the map shows, starting with the current one. 0 hides it.':
    'Câte ore arată vremea de pe hartă, începând cu ora curentă. 0 o ascunde.',
  'Off': 'Oprit',
  'Only {n} fit on this screen at once: slide the weather on the map to see the rest.':
    'Doar {n:de} încap odată pe acest ecran: glisează vremea de pe hartă ca să le vezi pe celelalte.',
  'Scroll through the weather hours': 'Derulează orele de vreme',
  'The screen space does not allow any hours here, so the weather is hidden.':
    'Spațiul de pe ecran nu permite nicio oră aici, așa că vremea e ascunsă.',
  '{n} h': '{n} h',
  'Weather in Bucharest: {summary}. Forecast by Open-Meteo. Opens your weather app':
    'Vremea în București: {summary}. Prognoză de la Open-Meteo. Deschide aplicația de vreme',
  'Forecast by Open-Meteo · tap to open your weather app': 'Prognoză de la Open-Meteo · apasă pentru aplicația de vreme',
  'Clear sky': 'Senin',
  'Mostly clear': 'Predominant senin',
  'Partly cloudy': 'Parțial noros',
  'Cloudy': 'Noros',
  'Fog': 'Ceață',
  'Drizzle': 'Burniță',
  'Rain': 'Ploaie',
  'Snow': 'Ninsoare',
  'Thunderstorm': 'Furtună',

  // --- Mode picked from a stop's badges on the map
  'Trams only': 'Doar tramvaie',
  'Trolleybuses only': 'Doar troleibuze',
  'Buses only': 'Doar autobuze',
  'Show all vehicle types': 'Arată toate tipurile de vehicule',
  'No trams approaching right now.': 'Niciun tramvai nu se apropie acum.',
  'No trolleybuses approaching right now.': 'Niciun troleibuz nu se apropie acum.',
  'No buses approaching right now.': 'Niciun autobuz nu se apropie acum.',
  '{line} only': 'Doar {line}',
  'No {line} trains approaching right now.': 'Niciun tren {line} nu se apropie acum.',
};

const DICT: Record<Lang, Record<string, string>> = { en: {}, ro: RO };

// Romanian puts "de" between a count and its noun once the count ends
// above nineteen: 3 stații, 27 de stații, 101 stații, 120 de stații.
function needsDe(n: number): boolean {
  const last = Math.abs(Math.trunc(n)) % 100;
  return last === 0 || last > 19;
}

function fill(s: string, vars?: Record<string, string | number>): string {
  if (!vars) return s;
  return s.replace(/\{(\w+)(:de)?\}/g, (m, k: string, de?: string) => {
    if (!(k in vars)) return m;
    const v = vars[k];
    if (!de) return String(v);
    const n = typeof v === 'number' ? v : Number(v);
    return Number.isFinite(n) && needsDe(n) ? `${v} de` : String(v);
  });
}

export function translate(
  lang: Lang,
  key: string,
  vars?: Record<string, string | number>,
): string {
  return fill(DICT[lang]?.[key] ?? key, vars);
}

export type Translate = (key: string, vars?: Record<string, string | number>) => string;

// The device's language, as far as the app has it: the first of the
// browser's preferred languages that is Romanian or English (so a
// "de, ro" device gets Romanian); English when none is.
export function systemLang(): Lang {
  if (typeof navigator === 'undefined') return 'en';
  const prefs = navigator.languages?.length ? navigator.languages : [navigator.language];
  for (const tag of prefs) {
    // "ro-RO", "ro_RO" and a stray "ro;q=0.8" all count as ro.
    const base = (tag ?? '').toLowerCase().split(/[-_;]/)[0];
    if (base === 'ro' || base === 'en') return base;
  }
  return 'en';
}

export function resolveLang(pref: LanguagePref): Lang {
  return pref === 'system' ? systemLang() : pref;
}

// Changing the device's language while the app is open re-renders it.
function onSystemLangChange(cb: () => void): () => void {
  window.addEventListener('languagechange', cb);
  return () => window.removeEventListener('languagechange', cb);
}

export function useLang(): Lang {
  const pref = useSettings((s) => s.language);
  const system = useSyncExternalStore(onSystemLangChange, systemLang, () => 'en' as Lang);
  return pref === 'system' ? system : pref;
}

export function useT(): Translate {
  const lang = useLang();
  return useCallback(
    (key: string, vars?: Record<string, string | number>) => translate(lang, key, vars),
    [lang],
  );
}

export function useLocale(): string {
  return LOCALE[useLang()];
}

// Vehicle classes as they read in a sentence ("Tramvai", "Autobuz").
const CLASS_LABEL: Record<Lang, Record<VehicleClass, string>> = {
  en: {
    metro: 'Metro', rail: 'Rail', tram: 'Tram',
    trolleybus: 'Trolleybus', bus: 'Bus', unknown: 'Unknown',
  },
  ro: {
    metro: 'Metrou', rail: 'Tren', tram: 'Tramvai',
    trolleybus: 'Troleibuz', bus: 'Autobuz', unknown: 'Necunoscut',
  },
};

export function vehicleClassLabel(lang: Lang, cls: VehicleClass | string): string {
  const table = CLASS_LABEL[lang];
  const known = (cls as VehicleClass) in table ? (cls as VehicleClass) : null;
  if (known) return table[known];
  return cls ? cls[0].toUpperCase() + cls.slice(1) : '';
}
